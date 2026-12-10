import { extractMarketSnapshot, type MarketTapeSnapshot } from "../src/lib/snapshots";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { dhanRequest } from "../src/lib/dhan-core";
import {
  INSTRUMENTS,
  type InstrumentId,
  type InstrumentProfile,
} from "../src/lib/instruments";
import { builtinProfile, DEFAULT_FLAGS } from "../src/lib/instrument-row";
import { evaluate, openTrade, stepTrade, closeTrade, type Trade } from "../src/lib/engine";
import { squareOffDueFor } from "../src/lib/session";
import type { Candle, Strike } from "../src/lib/sim";

interface RunnerMarketState {
  candles: Candle[];
  chain: Strike[];
  ltp: number | null;
  updatedAt: string;
}

interface RunnerState {
  lastClosedT: Record<string, number>;
  lastReversalT?: Record<string, number>;
  openTrades: Record<string, Trade>;
  futScrips: Record<string, { id: string; symbol: string; expiry: string }>;
  closedTrades: Trade[];
  snapshots: Record<string, MarketTapeSnapshot[]>;
  market?: Record<string, RunnerMarketState>;
}

const STATE_FILE = resolve(process.cwd(), "state.json");
const JOURNAL_FILE = resolve(process.cwd(), "journal.json");

function loadState(): RunnerState {
  try {
    if (existsSync(STATE_FILE)) {
      const raw = readFileSync(STATE_FILE, "utf-8");
      const data = JSON.parse(raw);
      return {
        lastClosedT: data.lastClosedT ?? {},
        lastReversalT: data.lastReversalT ?? {},
        openTrades: data.openTrades ?? {},
        futScrips: data.futScrips ?? {},
        closedTrades: data.closedTrades ?? [],
        snapshots: data.snapshots ?? {},
        market: data.market ?? {},
      };
    }
  } catch (e) {
    console.warn("Could not parse state.json, initializing fresh state:", e);
  }
  return {
    lastClosedT: {},
    lastReversalT: {},
    openTrades: {},
    futScrips: {},
    closedTrades: [],
    snapshots: {},
    market: {},
  };
}

function loadJournal(state: RunnerState): Trade[] {
  if (existsSync(JOURNAL_FILE)) {
    try {
      const raw = readFileSync(JOURNAL_FILE, "utf-8");
      const list = JSON.parse(raw);
      if (Array.isArray(list)) return list;
    } catch (e) {
      console.warn("Could not parse journal.json:", e);
    }
  }
  // Fallback: seed from state.json if journal.json does not exist yet
  try {
    if (Array.isArray(state.closedTrades) && state.closedTrades.length > 0) {
      return [...state.closedTrades];
    }
  } catch {}
  return [];
}

function saveStateAndJournal(s: RunnerState, j: Trade[]) {
  // 1. Maintain full, permanent history in journal.json (deduplicated by trade ID)
  const map = new Map<string, Trade>();
  for (const t of j) {
    if (!t) continue;
    // Ensure every trade has an instrument-prefixed ID so simultaneous trades never collide
    if (t.instrument && t.id && !t.id.startsWith(t.instrument)) {
      t.id = `${t.instrument}-${t.id}`;
    }
    const key = t.id || `${t.instrument ?? "UNK"}-${t.openedAt}-${t.dir}`;
    map.set(key, t);
  }
  const fullJournal = Array.from(map.values()).sort(
    (a, b) => (b.closedAt ?? b.openedAt) - (a.closedAt ?? a.openedAt)
  );
  writeFileSync(JOURNAL_FILE, JSON.stringify(fullJournal, null, 2), "utf-8");

  // 2. Keep state.json lean: only latest 10 closed trades for fast 30s dashboard polling
  s.closedTrades = fullJournal.slice(0, 10);
  for (const k of Object.keys(s.snapshots ?? {})) {
    s.snapshots[k] = (s.snapshots[k] ?? []).slice(0, 150);
  }
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2), "utf-8");
}

async function notify(text: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatIds = process.env.TELEGRAM_CHAT_ID?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!token || !chatIds || chatIds.length === 0) {
    return;
  }

  for (const cid of chatIds) {
    try {
      const url = `https://api.telegram.org/bot${token}/sendMessage`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: cid,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
      });
      if (!res.ok) {
        console.error(`Telegram alert failed for chat ${cid}:`, await res.text());
      }
    } catch (e) {
      console.error(`Telegram notification error for chat ${cid}:`, e);
    }
  }
}

function fmtTradeAlert(tr: Trade, headline: string, ltp?: number | null): string {
  const isBuy = tr.dir === "BUY";
  const icon =
    tr.status === "CLOSED"
      ? tr.outcome === "WIN"
        ? "🏆"
        : tr.outcome === "LOSS"
        ? "🛑"
        : "⚖️"
      : isBuy
      ? "🟢"
      : "🔴";
  const livePrice = ltp ?? tr.lastPrice ?? (tr.status === "CLOSED" ? tr.exit : tr.entry);

  const ptsFromEntry = livePrice ? (isBuy ? livePrice - tr.entry : tr.entry - livePrice) : 0;
  const rMultiple = tr.risk > 0 ? (ptsFromEntry / tr.risk).toFixed(1) : "0.0";
  const ptsSign = ptsFromEntry >= 0 ? "+" : "";

  let liveText = "";
  if (tr.status === "CLOSED") {
    const finalPts = tr.points != null ? `${tr.points >= 0 ? "+" : ""}${tr.points.toFixed(1)} pts` : "";
    const finalR = tr.rr != null ? `(${tr.rr}R)` : "";
    liveText = `🏁 <b>Exit Price:</b> <code>${tr.exit ?? livePrice}</code> | P&L: <b>${finalPts} ${finalR}</b>`;
  } else {
    liveText = `📍 <b>LTP:</b> <code>${livePrice}</code> (${ptsSign}${ptsFromEntry.toFixed(1)} pts · ${rMultiple}R from entry)`;
  }

  const isTrailed = tr.sl !== tr.initialSl;
  const slTag = isTrailed ? " (Trailed)" : "";

  return (
    `${icon} <b>${headline}</b>\n\n` +
    `<b>${tr.instrument}</b> · <b>${tr.dir}</b> (${tr.grade ?? "A+"} ${tr.confidence ?? 80}%)\n` +
    `${liveText}\n` +
    `🎯 <b>Order Plan:</b> Entry <code>${tr.entry}</code> | SL <code>${tr.sl}</code>${slTag}\n` +
    `🏁 <b>Targets:</b> T1 <code>${tr.t1}</code> · T2 <code>${tr.t2}</code> (Risk: ${tr.risk} pts)\n` +
    `📋 <b>Setup:</b> <i>${tr.setup}</i>\n` +
    (tr.autopsy ? `🔍 <b>Autopsy:</b> <i>${tr.autopsy}</i>` : "")
  );
}

async function main() {
  const clientId = process.env.DHAN_CLIENT_ID;
  const token = process.env.DHAN_ACCESS_TOKEN;

  if (!clientId || !token) {
    console.error("Missing DHAN_CLIENT_ID or DHAN_ACCESS_TOKEN in runner environment.");
    process.exit(1);
  }

  const state = loadState();
  const journal = loadJournal(state);
  const now = Date.now();
  const enabledInstruments: InstrumentId[] = [
    "CRUDEOIL",
    "NATURALGAS",
    "COPPER",
    "GOLDM",
    "SILVERM",
    "NIFTY",
    "BANKNIFTY",
  ];

  console.log(`Starting scan for ${enabledInstruments.length} instruments at ${new Date(now).toISOString()}`);

  for (const id of enabledInstruments) {
    const P = INSTRUMENTS[id] || builtinProfile(id);
    console.log(`\n--- Scanning ${id} (${P.label}) ---`);

    try {
      // 1. Resolve Contract Expiry & Rollover
      let futId = process.env[`DHAN_${id}_FUT_ID`];
      if (!futId && state.futScrips[id]?.id) {
        const cached = state.futScrips[id];
        const expiryDate = cached.expiry ? new Date(cached.expiry).getTime() : 0;
        if (expiryDate > 0 && expiryDate <= now) {
          console.log(`[${id}] Contract ${cached.symbol} expired at ${cached.expiry}. Discarding stale ID.`);
          delete state.futScrips[id];
          state.lastClosedT[id] = 0;
        } else {
          futId = cached.id;
        }
      }

      if (!futId) {
        console.log(`[${id}] Looking up active near-month contract via Dhan scrip master...`);
        const scripRes = (await dhanRequest({
          clientId,
          token,
          action: "scrip",
          payload: { instrument: id },
          profile: P,
        })) as { securityId?: string; symbol?: string; expiry?: string };

        if (scripRes?.securityId) {
          futId = scripRes.securityId;
          state.futScrips[id] = {
            id: futId,
            symbol: scripRes.symbol || `${id}-NEAR-FUT`,
            expiry: scripRes.expiry || "",
          };
          console.log(`[${id}] Resolved active contract: ${state.futScrips[id].symbol} (ID: ${futId})`);
        } else {
          console.warn(`[${id}] Could not resolve contract ID from scrip master. Skipping.`);
          continue;
        }
      }

      // 2. Fetch Candles & Option Chain
      const [candleRes, chainRes] = (await Promise.all([
        dhanRequest({
          clientId,
          token,
          action: "intraday",
          payload: { securityId: futId, segment: P.futSegment, days: 5 },
          profile: P,
        }),
        dhanRequest({
          clientId,
          token,
          action: "optionchain",
          payload: { securityId: futId },
          profile: P,
        }),
      ])) as [{ candles?: Candle[] }, { chain?: Strike[]; spot?: number }];

      const candles = candleRes.candles ?? [];
      const chain = chainRes.chain ?? [];
      // Prioritize futures traded candle price for accurate futures trade monitoring
      const ltp = (candles.length > 0 ? candles[candles.length - 1]?.c : null) ?? chainRes.spot ?? null;

      if (!candles || candles.length < 2) {
        console.warn(`[${id}] Insufficient candle data (${candles.length} candles).`);
        continue;
      }

      const lastClosed = candles[candles.length - 2];
      if (!lastClosed) continue;

      const hasNewCandle = lastClosed.t !== state.lastClosedT[id];

      // Save market state for frontend consumption
      if (!state.market) state.market = {};
      state.market[id] = {
        candles,
        chain,
        ltp,
        updatedAt: new Date(now).toISOString(),
      };

      const closed = candles.slice(0, -1);
      const ev = evaluate(closed, chain, P, now, DEFAULT_FLAGS);

      // Record 5M Market Tape snapshot
      if (hasNewCandle && ev.analysis) {
        if (!state.snapshots) state.snapshots = {};
        if (!state.snapshots[id]) state.snapshots[id] = [];
        state.snapshots[id].unshift(extractMarketSnapshot(id, lastClosed.t, ev));
        state.snapshots[id] = state.snapshots[id].slice(0, 150);
      }

      // Notify confirmed reversals standing by
      if (ev.reversal?.isQualified && ev.reversal.signal && ev.reversal.signal !== "NONE") {
        const rev = ev.reversal;
        const lastRevT = state.lastReversalT?.[id] ?? 0;
        if (lastClosed.t !== lastRevT) {
          if (!state.lastReversalT) state.lastReversalT = {};
          state.lastReversalT[id] = lastClosed.t;
          const revDir = rev.signal === "BULLISH" ? "🟢 BULLISH" : "🔴 BEARISH";
          const alertHtml =
            `<b>⚡ REVERSAL RADAR CONFIRMED</b>\n\n` +
            `<b>${id}</b> · ${revDir} (${rev.confidence ?? 85}%)\n` +
            `Catalyst: <i>${rev.catalyst}</i>\n` +
            `Swept Level: <code>${rev.sweptLevel}</code> (${rev.sweepDepth.toFixed(1)} pts)\n` +
            `LTP: <code>${ltp}</code>\n` +
            `Note: Standing by for candle close trigger.`;
          await notify(alertHtml);
        }
      }

      // 3. Trade Management
      const existing = state.openTrades[id];
      if (existing) {
        const stepped = stepTrade(existing, lastClosed, {
          fvgs: ev.fvgs,
          cvdSlope: ev.cvdSlope,
          swings: ev.ms.swings,
        });

        if (squareOffDueFor(P, now)) {
          const closedTrade = closeTrade(stepped, ltp ?? lastClosed.c, now, "EOD_SQUAREOFF");
          delete state.openTrades[id];
          journal.unshift(closedTrade);
          await notify(fmtTradeAlert(closedTrade, `SESSION SQUARE-OFF (${id})`, ltp));
        } else if (stepped.status === "CLOSED") {
          delete state.openTrades[id];
          journal.unshift(stepped);
          const isT2 = stepped.autopsy?.includes("Target 2");
          const isT1Runner = stepped.autopsy?.includes("Target 1");
          const isTrailing = stepped.autopsy?.toLowerCase().includes("trailing");
          const headline = isT2
            ? `TARGET 2 ACHIEVED (${id})`
            : isT1Runner
              ? `TARGET 1 RUNNER CLOSED (${id})`
              : isTrailing
                ? `TRAILING STOP HIT (${id})`
                : `STOP LOSS HIT (${id})`;
          await notify(fmtTradeAlert(stepped, headline, ltp));
        } else {
          if (stepped.sl !== existing.sl || stepped.t1Hit !== existing.t1Hit) {
            await notify(fmtTradeAlert(stepped, `SL RATCHETED / TRAILING (${id})`, ltp));
          }
          state.openTrades[id] = stepped;
        }
      }

      // 4. Trigger Fresh High-Probability Trade Signal with Instrument-Prefixed ID
      if (!state.openTrades[id] && hasNewCandle && ev.signal) {
        const newTrade = openTrade({ ...ev.signal, instrument: id }, lastClosed.t);
        newTrade.id = `${id}-${lastClosed.t}-${newTrade.dir}`;
        newTrade.instrument = id;
        state.openTrades[id] = newTrade;
        await notify(fmtTradeAlert(newTrade, `NEW TRADE SIGNAL: ${newTrade.dir} (${id})`, ltp ?? lastClosed.c));
      }

      state.lastClosedT[id] = lastClosed.t;
    } catch (errInst) {
      console.error(`[${id}] Scan error:`, errInst);
    }
  }

  saveStateAndJournal(state, journal);
  console.log(`Scan completed at ${new Date().toISOString()}`);
}

main().catch((err) => {
  console.error("Runner failed:", err);
  process.exit(1);
});
