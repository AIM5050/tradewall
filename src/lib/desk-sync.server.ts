import { extractMarketSnapshot } from "./snapshots";
import { M5, type Candle, type Strike } from "./sim";
import { type InstrumentProfile, DEFAULT_PROFILE } from "./instruments";
import { evaluate, openTrade, stepTrade, closeTrade, type Trade } from "./engine";
import { dhanRequest } from "./dhan-core";
import { isInSessionFor, squareOffDueFor } from "./session";
import { sendTelegram } from "./telegram.server";
import { type InstrumentRow, type EngineFlags, DEFAULT_FLAGS, BUILTIN_ROWS, profileFromRow } from "./instrument-row";

type Admin = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];

const fmtTrade = (tr: Trade, head: string) =>
  `<b>${head}</b>\n<b>${tr.instrument ?? ""} · ${tr.grade} ${tr.dir}</b> (${tr.confidence}%)\n${tr.setup}\nEntry <code>${tr.entry}</code> · SL <code>${tr.sl}</code>\nT1 <code>${tr.t1}</code> · T2 <code>${tr.t2}</code>` +
  (tr.evidence?.length ? `\n✓ ${tr.evidence.slice(0, 4).join("\n✓ ")}` : "");

/** One background tick: fetch Dhan data, evaluate closed 5m candles, track trades, send Telegram alerts. */
export async function runDeskSync(db: Admin, now = Date.now()) {
  const out: Record<string, string> = {};
  const { data: cfg } = await db.from("desk_config").select("*").eq("id", 1).single();
  if (!cfg) return { skipped: "no config" };
  if (cfg.paused_reason) return { skipped: `paused: ${cfg.paused_reason}` };
  if (!cfg.client_id || !cfg.token) return { skipped: "no Dhan credentials" };

  // 1. Fetch enabled instruments from the dynamic database table
  const { data: dbInsts } = await db.from("desk_instruments").select("*").eq("enabled", true).order("sort_order");
  const rawRows: InstrumentRow[] = (dbInsts && dbInsts.length > 0) ? (dbInsts as unknown as InstrumentRow[]) : BUILTIN_ROWS;
  const profiles: InstrumentProfile[] = rawRows.map(profileFromRow);

  const openProfiles = profiles.filter((p) => isInSessionFor(p, now));
  if (!openProfiles.length) return { skipped: "all markets closed" };

  const { data: leased } = await db.rpc("acquire_desk_lease", { _seconds: 50 });
  if (!leased) return { skipped: "another run in progress" };

  const notify = async (html: string) => {
    if (!cfg.alerts_enabled || !cfg.telegram_chat_id) return;
    const targets = cfg.telegram_chat_id.split(",").map((s: string) => s.trim()).filter(Boolean);
    for (const chatId of targets) {
      try { await sendTelegram(chatId, html); } catch (e) { console.error("telegram", chatId, e); }
    }
  };


  const flags: EngineFlags = (cfg.engine_flags as EngineFlags | undefined) ?? DEFAULT_FLAGS;

  try {
    for (const P of openProfiles) {
      const id = P.id;
      // 200ms throttle to protect Dhan's 10 req/s rate limit
      await new Promise((r) => setTimeout(r, 200));

      // Legacy config IDs only apply to the two built-ins; onboarded instruments must use their own linked scrip.
      const legacy = id === "NIFTY" ? cfg.nifty_fut_id : id === "CRUDEOIL" ? cfg.crude_fut_id : "";
      const rowFutId = rawRows.find((r) => r.id === id)?.fut_id || legacy;
      if (!rowFutId) { out[id] = "no futures ID"; continue; }

      const creds = { clientId: cfg.client_id, token: cfg.token };
      const payload = { securityId: rowFutId, instrument: id };

      try {
        const [intra, ltpRes] = await Promise.all([
          dhanRequest({ ...creds, profile: P, action: "intraday", payload }) as Promise<{ candles: Candle[] }>,
          dhanRequest({ ...creds, profile: P, action: "ltp", payload }) as Promise<{ ltp: number | null }>,
        ]);
        let chainRes: { chain: Strike[]; expiry: string | null } | null = null;
        try { chainRes = (await dhanRequest({ ...creds, profile: P, action: "optionchain", payload })) as unknown as { chain: Strike[]; expiry: string | null }; } catch (e) { console.error("chain", e); }

        const { data: prev } = await db.from("desk_state").select("last_closed_t, chain, expiry").eq("instrument", id).maybeSingle();
        const candles = intra.candles.slice(-400);
        const chain = chainRes?.chain ?? ((prev?.chain as Strike[] | undefined) ?? []);
        const closed = candles.filter((c) => c.t + M5 <= now);
        const lastClosedT = closed.at(-1)?.t ?? null;

        await db.from("desk_state").upsert({
          instrument: id, candles, chain, expiry: chainRes?.expiry ?? prev?.expiry ?? null,
          ltp: ltpRes.ltp, last_closed_t: lastClosedT, status: "ok", error: null, updated_at: new Date(now).toISOString(),
        });

        // 2. Intraday auto square-off check (no overnight carry)
        if (squareOffDueFor(P, now)) {
          const { data: openRow } = await db.from("desk_trades").select("data").eq("instrument", id).eq("status", "OPEN").maybeSingle();
          if (openRow) {
            const cur = openRow.data as unknown as Trade;
            const c = closed.at(-1)!;
            const exitPrice = ltpRes.ltp ?? c.c;
            const next = closeTrade(cur, exitPrice, now, "INTRADAY EOD SQUARE-OFF (No overnight carry)");
            await db.from("desk_trades").update({ data: next as never, status: "CLOSED", updated_at: new Date().toISOString() }).eq("id", cur.id);
            await notify(`⏰ <b>${id} INTRADAY EOD SQUARE-OFF</b>\nClosed at <code>${exitPrice}</code> before market close.`);
            out[id] = "eod square-off";
            continue;
          }
        }

        // First observation or no new closed candle: record only, never trade on history.
        if (lastClosedT == null || prev?.last_closed_t == null || Number(prev.last_closed_t) === lastClosedT || closed.length <= 20) {
          out[id] = "no new candle"; continue;
        }

        const ev = evaluate(closed, chain, P, now, flags);
        const c = closed.at(-1)!;
 // ---- Record 5m Market Metrics Snapshot to DB ----
        try {
          const snap = extractMarketSnapshot(id, c.t, ev);
          await db.from("desk_snapshots").upsert({
            id: snap.id,
            instrument: id,
            t: snap.t,
            price: snap.price,
            cvd_slope: snap.cvdSlope,
            net_gex: snap.netGex,
            vah: snap.vah,
            val: snap.val,
            poc: snap.poc,
            call_wall: ev.analysis.callWall,
            put_wall: ev.analysis.putWall,
            delta_call_wall: snap.deltaCallWall,
            delta_put_wall: snap.deltaPutWall,
            max_pain: snap.maxPain,
            total_ce_chg_5: snap.totalCeChg5,
            total_pe_chg_5: snap.totalPeChg5,
            spot_strikes: snap.spotStrikes as never,
          });
        } catch (errSnap) {
          console.error("Snapshot error:", errSnap);
        }
        // -------
        const { data: openRow } = await db.from("desk_trades").select("data").eq("instrument", id).eq("status", "OPEN").maybeSingle();

        if (openRow) {
          const cur = openRow.data as unknown as Trade;
          const next = stepTrade(cur, c, { fvgs: ev.fvgs, cvdSlope: ev.cvdSlope, swings: ev.ms.swings });
          await db.from("desk_trades").update({ data: next as never, status: next.status, updated_at: new Date().toISOString() }).eq("id", cur.id);
          for (const l of next.log.slice(cur.log.length)) {
            if (l.kind !== "info" || next.status === "CLOSED") await notify(`<b>${id} · ${next.dir} update</b>\n${l.text}\nLTP <code>${ltpRes.ltp ?? c.c}</code>`);
          }
          out[id] = `stepped ${next.status}`;
        } else if (ev.signal) {
          const tr = openTrade({ ...ev.signal, instrument: id }, c.t);
          tr.id = `live-${id}-${tr.id}`;
          tr.contextAtEntry = ev.anchors;
          await db.from("desk_trades").upsert({ id: tr.id, instrument: id, status: "OPEN", data: tr as never, opened_at: new Date(c.t).toISOString() });
          await notify(fmtTrade(tr, `🚨 NEW ${tr.grade} SIGNAL`));
          out[id] = `opened ${tr.dir}`;
        } else out[id] = "scanning";
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const authFail = /\b401\b|Auth failed|invalid.*token|DH-901/i.test(msg);
        await db.from("desk_state").upsert({ instrument: id, status: "error", error: msg.slice(0, 300), updated_at: new Date(now).toISOString() });
        if (authFail) {
          await db.from("desk_config").update({ paused_reason: "Dhan token expired or invalid — save a fresh token in Admin" }).eq("id", 1);
          await notify("⚠️ <b>TradeWall paused</b>\nDhan access token expired. Paste a fresh token on the Admin page.");
          out[id] = "paused (token)";
          break;
        }
        out[id] = `error: ${msg.slice(0, 120)}`;
      }
    }
  } finally {
    await db.from("desk_config").update({ lease_until: null }).eq("id", 1);
  }
  return out;
}
