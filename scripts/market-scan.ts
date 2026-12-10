import { writeFileSync, readFileSync, existsSync } from "fs";
import { resolve } from "path";
import { dhanCall } from "../src/lib/dhan-core";
import {
  INSTRUMENTS,
  type InstrumentId,
  type InstrumentProfile,
} from "../src/lib/instruments";
import { builtinProfile, DEFAULT_FLAGS } from "../src/lib/instrument-row";
import { evaluate, openTrade, stepTrade, closeTrade, type Trade } from "../src/lib/engine";
import { squareOffDueFor } from "../src/lib/session";
import type { Candle, Strike } from "../src/lib/sim";
import { extractMarketSnapshot, type MarketTapeSnapshot } from "../src/lib/snapshots";

interface RunnerMarketState {
  candles: Candle[];
  strikes: Strike[];
  ltp: number | null;
  timestamp: string;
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
  if (existsSync(STATE_FILE)) {
    try {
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
    } catch (e) {
      console.warn("Could not parse state.json, initializing fresh state:", e);
    }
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
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {
      console.warn("Could not parse journal.json:", e);
    }
  }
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
    // Ensure every trade has an instrument-prefixed ID so simultaneous trades never overwrite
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
        console.warn(`Telegram send failed for chat ${cid}:`, await res.text());
      }
    } catch (e) {
      console.warn(`Telegram error for chat ${cid}:`, e);
    }
  }
}

function fmtTradeAlert(t: Trade, headline: string, ltp?: number | null): string {
  const isClosed = t.status === "CLOSED";
  const icon = isClosed ? (t.outcome === "WIN" ? "🏆" : t.outcome === "LOSS" ? "🛑" : "⚖️") : "⚡";
  const ptsStr = t.points !== undefined ? `${t.points >= 0 ? "+" : ""}${t.points} pts` : "";
  const rrStr = t.rr !== undefined ? `(${t.rr >= 0 ? "+" : ""}${t.rr}R)` : "";
  const pnlDisplay = isClosed ? `\n<b>Result:</b> ${t.outcome} · ${ptsStr} ${rrStr}` : "";
  const priceDisplay = isClosed
    ? `\n<b>Exit Price:</b> ${t.exit ?? ltp ?? t.lastPrice}`
    : ltp
    ? `\n<b>Current Price (LTP):</b> ${ltp}`
    : "";

  return [
    `${icon} <b>${headline}</b>`,
    `<b>Instrument:</b> ${t.instrument ?? "CRUDEOIL"} (${t.dir}) · ${t.grade ?? "A+"} (${t.confidence ?? 65}%)`,
    `<b>Setup:</b> ${t.setup}`,
    `<b>Entry:</b> ${t.entry} | <b>SL:</b> ${t.sl}${t.sl !== t.initialSl ? " (Trailed)" : ""}`,
    `<b>T1:</b> ${t.t1} | <b>T2:</b> ${t.t2}${priceDisplay}${pnlDisplay}`,
    isClosed && t.autopsy ? `<b>Autopsy:</b> <i>${t.autopsy}</i>` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function main() {
  const clientId = process.env.DHAN_CLIENT_ID;
  const accessToken = process.env.DHAN_ACCESS_TOKEN;

  if (!clientId || !accessToken) {
    console.error("Missing DHAN_CLIENT_ID or DHAN_ACCESS_TOKEN in env.");
    process.exit(1);
  }

  const creds = { clientId, accessToken };
  const state = loadState();
  const journal = loadJournal(state);
  const now = Date.now();

  const instrumentIds = Object.keys(INSTRUMENTS) as InstrumentId[];

  if (!state.market) state.market = {};
  if (!state.lastReversalT) state.lastReversalT = {};

  for (const id of instrumentIds) {
    const P = builtinProfile(id) || INSTRUMENTS[id];
    console.log(`\nScanning [${id}] (${P.label})...`);

    try {
      // 1. Resolve Active Futures Contract Scrip
      let futScrip = state.futScrips[id];
      const todayStr = new Date(now).toISOString().slice(0, 10);

      if (!futScrip || (futScrip.expiry && futScrip.expiry < todayStr)) {
        console.log(`[${id}] Resolving active futures scrip...`);
        const scripRes = (await dhanCall(creds, {
          action: "scrip",
          exchange: P.scripExch,
          segment: P.futSegment,
          instrument: P.futInstrument,
          symbol: P.symbolPrefix,
        })) as { id: string; symbol: string; expiry: string } | null;

        if (scripRes?.id) {
          futScrip = scripRes;
          state.futScrips[id] = scripRes;
          console.log(`[${id}] Found contract ${futScrip.symbol} (ID: ${futScrip.id})`);
        } else {
          console.warn(`[${id}] Could not resolve futures scrip, skipping.`);
          continue;
        }
      }

      // 2. Fetch 5M Intraday Candles + Option Chain in Parallel
      const underlyingScrip =
        P.chainUnderlying.scrip === "FUT"
          ? Number(futScrip.id)
          : P.chainUnderlying.scrip;

      const [candleRes, chainRes] = (await Promise.all([
        dhanCall(creds, {
          action: "intraday",
          securityId: futScrip.id,
          exchangeSegment: P.futSegment,
          instrument: P.futInstrument,
        }),
        dhanCall(creds, {
          action: "optionchain",
          underlyingScrip,
          underlyingSeg: P.chainUnderlying.seg,
        }),
      ])) as [{ candles: Candle[] }, { chain: Strike[]; spot?: number }];

      const candles = candleRes?.candles ?? [];
      const strikes = chainRes?.chain ?? [];

      if (!candles || candles.length < 15) {
        console.warn(`[${id}] Insufficient candle data (${candles.length} bars), skipping.`);
        continue;
      }

      // Prioritize actual futures candle close over cash spot index
      const ltp =
        (candles.length > 0 ? candles[candles.length - 1]?.c : null) ??
        chainRes.spot ??
        null;

      state.market[id] = {
        candles,
        strikes,
        ltp,
        timestamp: new Date().toISOString(),
      };

      const closedCandles = candles.slice(0, -1);
      if (closedCandles.length < 12) {
        console.warn(`[${id}] Not enough closed candles, skipping.`);
        continue;
      }

      const lastClosed = closedCandles[closedCandles.length - 1]!;
      const previousClosedT = state.lastClosedT[id] ?? 0;
      const hasNewCandle = lastClosed.t > previousClosedT;

      console.log(`[${id}] Latest closed bar: ${new Date(lastClosed.t).toISOString()} (LTP: ${ltp})`);

      const ev = evaluate(closedCandles, strikes, P, now, DEFAULT_FLAGS);

      // Record 5M Market Tape snapshot
      if (hasNewCandle && ev.analysis) {
        if (!state.snapshots) state.snapshots = {};
        if (!state.snapshots[id]) state.snapshots[id] = [];
        state.snapshots[id].unshift(extractMarketSnapshot(id, lastClosed.t, ev));
        state.snapshots[id] = state.snapshots[id].slice(0, 150);
      }

      // Notify Reversal Radar alert
      if (ev.reversal?.isQualified && ev.reversal.signal !== "NONE") {
        const lastRev = state.lastReversalT[id] ?? 0;
        if (lastClosed.t > lastRev) {
          state.lastReversalT[id] = lastClosed.t;
          const revDir = ev.reversal.signal;
          const revIcon = revDir === "BULLISH" ? "🟢" : "🔴";
          const alertHtml = [
            `⚡ <b>REVERSAL RADAR CONFIRMED (${id})</b>`,
            `${revIcon} <b>Direction:</b> ${revDir} (${ev.reversal.confidence}% confidence)`,
            `<b>Trigger:</b> ${ev.reversal.catalyst}`,
            `<b>Swept Level:</b> ${ev.reversal.sweptLevel} (by ${ev.reversal.sweepDepth.toFixed(1)} pts)`,
            `<b>Delta / Absorption:</b> ${ev.reversal.volumeProfile}`,
            `<i>Standing by for candle close trigger or confirmation.</i>`,
          ].join("\n");
          await notify(alertHtml);
        }
      }

      // 3. Manage Existing Open Trade (Trailing stop ratchet & accurate autopsies)
      let existingTrade = state.openTrades[id];
      if (existingTrade) {
        const currentPrice = ltp ?? lastClosed.c;
        const stepped = stepTrade(existingTrade, lastClosed, {
          fvgs: ev.fvgs,
          cvdSlope: ev.cvdSlope,
          swings: ev.ms.swings,
        });

        if (squareOffDueFor(P, now)) {
          const closedTr = closeTrade(stepped, currentPrice, now, "EOD_SQUAREOFF");
          delete state.openTrades[id];
          journal.unshift(closedTr);
          await notify(fmtTradeAlert(closedTr, `SESSION SQUARE-OFF (${id})`, currentPrice));
        } else if (stepped.status === "CLOSED") {
          delete state.openTrades[id];
          journal.unshift(stepped);
          const isT2 = stepped.autopsy?.includes("Target 2");
          const isT1Runner = stepped.autopsy?.includes("Target 1");
          const isTrailing = stepped.autopsy?.toLowerCase().includes("trailing");
          const headline = isT2
            ? `TARGET 2 FULL EXTENSION ACHIEVED (${id})`
            : isT1Runner
            ? `T1 ACHIEVED · TRAILING RUNNER CLOSED (${id})`
            : isTrailing
            ? `TRAILING STOP LOSS HIT (${id})`
            : `STOP LOSS HIT (${id})`;
          await notify(fmtTradeAlert(stepped, headline, currentPrice));
        } else {
          if (stepped.sl !== existingTrade.sl || stepped.t1Hit !== existingTrade.t1Hit) {
            await notify(fmtTradeAlert(stepped, `SL RATCHETED / TRAILING (${id})`, currentPrice));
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
  console.log(`Market scan complete. State and journal updated (${journal.length} total closed trades in archive).`);
}

main().catch((e) => {
  console.error("Runner failed:", e);
  process.exit(1);
});
