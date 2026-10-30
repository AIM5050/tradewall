import { M5, type Candle, type Strike } from "./sim";
import { INSTRUMENTS, type InstrumentId } from "./instruments";
import { evaluate, openTrade, stepTrade, type Trade } from "./engine";
import { dhanRequest } from "./dhan-core";
import { isInSession } from "./session";
import { sendTelegram } from "./telegram.server";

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

  const open = (Object.keys(INSTRUMENTS) as InstrumentId[]).filter((id) => isInSession(id, now));
  if (!open.length) return { skipped: "market closed" };

  const { data: leased } = await db.rpc("acquire_desk_lease", { _seconds: 50 });
  if (!leased) return { skipped: "another run in progress" };

  const notify = async (html: string) => {
    if (!cfg.alerts_enabled || !cfg.telegram_chat_id) return;
    try { await sendTelegram(cfg.telegram_chat_id, html); } catch (e) { console.error("telegram", e); }
  };

  try {
    for (const id of open) {
      const P = INSTRUMENTS[id];
      const futId = id === "NIFTY" ? cfg.nifty_fut_id : cfg.crude_fut_id;
      if (!futId) { out[id] = "no futures ID"; continue; }
      const creds = { clientId: cfg.client_id, token: cfg.token };
      const payload = { securityId: futId, instrument: id };
      try {
        const [intra, ltpRes] = await Promise.all([
          dhanRequest({ ...creds, action: "intraday", payload }) as Promise<{ candles: Candle[] }>,
          dhanRequest({ ...creds, action: "ltp", payload }) as Promise<{ ltp: number | null }>,
        ]);
        let chainRes: { chain: Strike[]; expiry: string | null } | null = null;
        try { chainRes = (await dhanRequest({ ...creds, action: "optionchain", payload })) as unknown as { chain: Strike[]; expiry: string | null }; } catch (e) { console.error("chain", e); }

        const { data: prev } = await db.from("desk_state").select("last_closed_t, chain, expiry").eq("instrument", id).maybeSingle();
        const candles = intra.candles.slice(-400);
        const chain = chainRes?.chain ?? ((prev?.chain as Strike[] | undefined) ?? []);
        const closed = candles.filter((c) => c.t + M5 <= now);
        const lastClosedT = closed.at(-1)?.t ?? null;

        await db.from("desk_state").upsert({
          instrument: id, candles, chain, expiry: chainRes?.expiry ?? prev?.expiry ?? null,
          ltp: ltpRes.ltp, last_closed_t: lastClosedT, status: "ok", error: null, updated_at: new Date(now).toISOString(),
        });

        // First observation or no new closed candle: record only, never trade on history.
        if (lastClosedT == null || prev?.last_closed_t == null || Number(prev.last_closed_t) === lastClosedT || closed.length <= 20) {
          out[id] = "no new candle"; continue;
        }
        const ev = evaluate(closed, chain, P);
        const c = closed.at(-1)!;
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
