/**
 * Standalone 5-Minute Market Scanner for GitHub Actions
 * Runs completely without a database.
 *
 * 1. Reads state from state.json (open trades, 5m snapshots, futures IDs)
 * 2. Fetches live 5m candles + option chain from Dhan v2
 * 3. Evaluates pure TradeWall strategy engine (A+/AAA+ confluence gates)
 * 4. Records continuous 5M Option Tape snapshots (ATM ±5 strikes, GEX, POC)
 * 5. Tracks open trades (breakeven ratchet, trailing SL, T1 partial profit, T2 exit, EOD square-off)
 * 6. Sends instant alerts to Telegram (Personal + Group)
 * 7. Saves state back to state.json
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { INSTRUMENTS, type InstrumentProfile } from "../src/lib/instruments";
import { evaluate, openTrade, stepTrade, closeTrade, type Trade } from "../src/lib/engine";
import { isInSessionFor, squareOffDueFor } from "../src/lib/session";
import { dhanRequest } from "../src/lib/dhan-core";
import { DEFAULT_FLAGS } from "../src/lib/instrument-row";
import { M5, type Candle, type Strike } from "../src/lib/sim";
import { extractMarketSnapshot, type MarketTapeSnapshot } from "../src/lib/snapshots";

interface RunnerState {
  lastClosedT: Record<string, number>;
  openTrades: Record<string, Trade>;
  futScrips: Record<string, { id: string; symbol: string; expiry: string }>;
  closedTrades: Trade[];
  snapshots: Record<string, MarketTapeSnapshot[]>;
}

const STATE_FILE = resolve(process.cwd(), "state.json");

function loadState(): RunnerState {
  if (existsSync(STATE_FILE)) {
    try {
      const data = JSON.parse(readFileSync(STATE_FILE, "utf-8"));
      return {
        lastClosedT: data.lastClosedT ?? {},
        openTrades: data.openTrades ?? {},
        futScrips: data.futScrips ?? {},
        closedTrades: data.closedTrades ?? [],
        snapshots: data.snapshots ?? {},
      };
    } catch (e) {
      console.warn("Could not parse state.json, initializing fresh state:", e);
    }
  }
  return { lastClosedT: {}, openTrades: {}, futScrips: {}, closedTrades: [], snapshots: {} };
}

function saveState(s: RunnerState) {
  // Cap history to keep state.json compact
  s.closedTrades = s.closedTrades.slice(-50);
  for (const k of Object.keys(s.snapshots)) {
    s.snapshots[k] = (s.snapshots[k] ?? []).slice(-150);
  }
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2), "utf-8");
}

async function sendTelegram(botToken: string, chatIds: string[], html: string) {
  for (const chatId of chatIds) {
    try {
      const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: html,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        console.error(`Telegram send failed for chat ${chatId}:`, res.status, errText);
      }
    } catch (e) {
      console.error(`Telegram fetch error for chat ${chatId}:`, e);
    }
  }
}

function fmtTradeAlert(tr: Trade, headline: string): string {
  const icon = tr.dir === "BUY" ? "🟢" : "🔴";
  const pts = tr.pnlPts != null ? ` · P&L: <b>${tr.pnlPts > 0 ? "+" : ""}${tr.pnlPts.toFixed(1)} pts</b>` : "";
  return (
    `${icon} <b>${headline}</b>\n` +
    `<b>${tr.instrument}</b> · <b>${tr.dir}</b> (${tr.grade} ${tr.confidence}%)\n` +
    `Setup: <i>${tr.setup}</i>\n` +
    `Entry: <code>${tr.entry}</code> · SL: <code>${tr.sl}</code>\n` +
    `T1: <code>${tr.t1}</code> · T2: <code>${tr.t2}</code>${pts}\n` +
    `Reason: ${tr.reason}`
  );
}

async function main() {
  const clientId = process.env.DHAN_CLIENT_ID;
  const token = process.env.DHAN_ACCESS_TOKEN;
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatIdsRaw = process.env.TELEGRAM_CHAT_ID || "693156677,-1004308063589";
  const chatIds = chatIdsRaw.split(",").map((s) => s.trim()).filter(Boolean);

  if (!clientId || !token) {
    console.error("Missing DHAN_CLIENT_ID or DHAN_ACCESS_TOKEN in environment.");
    process.exit(1);
  }

  const now = Date.now();
  const state = loadState();

  const notify = async (html: string) => {
    if (!botToken || !chatIds.length) {
      console.log("[Telegram disabled / no bot token] Alert payload:\n", html);
      return;
    }
    await sendTelegram(botToken, chatIds, html);
  };

  const enabledIds = ["CRUDEOIL", "NIFTY", "BANKNIFTY", "GOLDM", "SILVERM", "NATURALGAS", "COPPER"];
  const profiles = enabledIds.map((id) => INSTRUMENTS[id as keyof typeof INSTRUMENTS]).filter(Boolean);

  console.log(`Starting scan at ${new Date(now).toISOString()} across ${profiles.length} instruments...`);

  for (const P of profiles) {
    const id = P.id;

    if (!isInSessionFor(P, now)) {
      console.log(`[${id}] Market is currently outside active trading session.`);
      continue;
    }

    await new Promise((r) => setTimeout(r, 200));

    let futId = process.env[`DHAN_${id}_FUT_ID`];
    if (!futId && state.futScrips[id]?.id) {
      futId = state.futScrips[id].id;
    }

    if (!futId) {
      console.log(`[${id}] Resolving near-month futures ID from Dhan scrip master...`);
      try {
        const scripInfo = (await dhanRequest({
          clientId,
          token,
          profile: P,
          action: "scrip",
        })) as { securityId: string; symbol: string; expiry: string };

        futId = scripInfo.securityId;
        state.futScrips[id] = { id: scripInfo.securityId, symbol: scripInfo.symbol, expiry: scripInfo.expiry };
        console.log(`[${id}] Auto-resolved futures ID: ${futId} (${scripInfo.symbol})`);
      } catch (errScrip) {
        console.error(`[${id}] Failed to auto-lookup futures scrip:`, errScrip);
        continue;
      }
    }

    const payload = { securityId: futId, instrument: id };
    const creds = { clientId, token, profile: P, payload };

    try {
      const [intra, ltpRes] = await Promise.all([
        dhanRequest({ ...creds, action: "intraday" }) as Promise<{ candles: Candle[] }>,
        dhanRequest({ ...creds, action: "ltp" }) as Promise<{ ltp: number | null }>,
      ]);

      let chain: Strike[] = [];
      try {
        const chainRes = (await dhanRequest({ ...creds, action: "optionchain" })) as unknown as { chain: Strike[] };
        chain = chainRes?.chain ?? [];
      } catch (errChain) {
        console.warn(`[${id}] Option chain unavailable:`, errChain);
      }

      const candles = intra.candles.slice(-400);
      const closed = candles.filter((c) => c.t + M5 <= now);
      const lastClosed = closed.at(-1);

      if (!lastClosed || closed.length < 20) {
        console.log(`[${id}] Insufficient closed candle history (${closed.length} candles).`);
        continue;
      }

      const ltp = ltpRes.ltp ?? lastClosed.c;
      const prevClosedT = state.lastClosedT[id] ?? 0;
      const hasNewCandle = lastClosed.t > prevClosedT;

      console.log(`[${id}] LTP: ${ltp} | Last Closed: ${new Date(lastClosed.t).toLocaleTimeString()} | New Candle: ${hasNewCandle}`);

      const ev = evaluate(closed, chain, P, now, DEFAULT_FLAGS);

      // Record 5M Option Tape Snapshot
      if (hasNewCandle && chain.length > 0) {
        try {
          const snap = extractMarketSnapshot(id, lastClosed.t, ev);
          if (!state.snapshots[id]) state.snapshots[id] = [];
          if (!state.snapshots[id].some((s) => s.t === snap.t)) {
            state.snapshots[id].unshift(snap);
            state.snapshots[id] = state.snapshots[id].slice(0, 150);
            console.log(`[${id}] Captured 5m Option Tape snapshot at ${new Date(lastClosed.t).toLocaleTimeString()}`);
          }
        } catch (snapErr) {
          console.warn(`[${id}] Failed to capture option snapshot:`, snapErr);
        }
      }

      // Session Square-off
      if (squareOffDueFor(P, now)) {
        if (state.openTrades[id]) {
          const cur = state.openTrades[id];
          const closedTr = closeTrade(cur, ltp, now, "INTRADAY EOD SQUARE-OFF (Session close)");
          state.closedTrades.push(closedTr);
          delete state.openTrades[id];

          await notify(
            `⏰ <b>${id} INTRADAY EOD SQUARE-OFF</b>\n` +
            `Closed ${cur.dir} trade at <code>${ltp}</code> before session close.\n` +
            `P&L: <b>${(closedTr.pnlPts ?? 0) > 0 ? "+" : ""}${(closedTr.pnlPts ?? 0).toFixed(1)} pts</b>`
          );
          console.log(`[${id}] EOD Square-off executed.`);
        }
        continue;
      }

      // Step Active Trade
      if (state.openTrades[id]) {
        const cur = state.openTrades[id];
        const next = stepTrade(cur, lastClosed, { fvgs: ev.fvgs, cvdSlope: ev.cvdSlope, swings: ev.ms.swings });

        const newLogs = next.log.slice(cur.log.length);
        for (const log of newLogs) {
          if (log.kind !== "info" || next.status === "CLOSED") {
            const statusIcon = next.status === "CLOSED" ? (next.outcome === "WIN" ? "🎉" : "🛑") : "⚡";
            await notify(
              `${statusIcon} <b>${id} · ${next.dir} UPDATE</b>\n` +
              `${log.text}\n` +
              `Current LTP: <code>${ltp}</code> · Active SL: <code>${next.sl}</code>`
            );
          }
        }

        if (next.status === "CLOSED") {
          console.log(`[${id}] Trade closed with outcome: ${next.outcome} (P&L: ${next.pnlPts} pts)`);
          state.closedTrades.push(next);
          delete state.openTrades[id];
        } else {
          state.openTrades[id] = next;
        }

        state.lastClosedT[id] = lastClosed.t;
        continue;
      }

      // Scan New Signal
      if (!hasNewCandle) {
        console.log(`[${id}] Candle at ${lastClosed.t} already evaluated. Standing by.`);
        continue;
      }

      if (ev.signal) {
        console.log(`[${id}] 🚨 QUALIFIED ${ev.signal.grade} ${ev.signal.dir} SIGNAL DETECTED! (${ev.signal.confidence}%)`);
        const tr = openTrade({ ...ev.signal, instrument: id }, lastClosed.t);
        tr.id = `gh-${id}-${tr.id}`;
        tr.contextAtEntry = ev.anchors;

        state.openTrades[id] = tr;
        await notify(fmtTradeAlert(tr, `🚨 NEW ${tr.grade} TRADE SIGNAL`));
      } else {
        console.log(`[${id}] Standby: Bias is ${ev.analysis.macroDir}, regime: ${ev.analysis.regime}`);
      }

      state.lastClosedT[id] = lastClosed.t;
    } catch (errInst) {
      console.error(`[${id}] Error during scan:`, errInst);
    }
  }

  saveState(state);
  console.log("Scan iteration completed successfully.");
}

main().catch((e) => {
  console.error("Fatal runner error:", e);
  process.exit(1);
});
