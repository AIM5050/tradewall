/**
 * Standalone 5-Minute Market Scanner for GitHub Actions
 * Runs completely without a database.
 *
 * 1. Reads state from state.json (open trades, last processed candle timestamps, cached futures IDs)
 * 2. Fetches live 5m candles + option chain from Dhan v2
 * 3. Evaluates pure TradeWall strategy engine (A+/AAA+ confluence gates)
 * 4. Tracks open trades (breakeven ratchet, trailing SL, T1 partial profit, T2 exit, EOD square-off)
 * 5. Sends instant alerts to Telegram (Personal + Group)
 * 6. Saves state back to state.json
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { INSTRUMENTS, type InstrumentProfile } from "../src/lib/instruments";
import { evaluate, openTrade, stepTrade, closeTrade, type Trade } from "../src/lib/engine";
import { isInSessionFor, squareOffDueFor } from "../src/lib/session";
import { dhanRequest } from "../src/lib/dhan-core";
import { DEFAULT_FLAGS } from "../src/lib/instrument-row";
import { M5, type Candle, type Strike } from "../src/lib/sim";

interface RunnerState {
  lastClosedT: Record<string, number>;
  openTrades: Record<string, Trade>;
  futScrips: Record<string, { id: string; symbol: string; expiry: string }>;
  closedTrades: Trade[];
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
      };
    } catch (e) {
      console.warn("Could not parse state.json, initializing fresh state:", e);
    }
  }
  return { lastClosedT: {}, openTrades: {}, futScrips: {}, closedTrades: [] };
}

function saveState(state: RunnerState) {
  // Retain only last 50 closed trades to keep state.json compact
  if (state.closedTrades.length > 50) {
    state.closedTrades = state.closedTrades.slice(-50);
  }
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf-8");
  console.log("State successfully written to state.json");
}

async function sendTelegram(botToken: string, chatIds: string[], html: string) {
  for (const chatId of chatIds) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId.trim(),
          text: html,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
      });
      if (!res.ok) {
        const txt = await res.text();
        console.error(`Telegram to ${chatId} failed [${res.status}]: ${txt}`);
      } else {
        console.log(`Telegram alert delivered to ${chatId}`);
      }
    } catch (err) {
      console.error(`Error sending Telegram to ${chatId}:`, err);
    }
  }
}

function fmtTradeAlert(tr: Trade, header: string): string {
  const symbol = tr.instrument ?? "INSTRUMENT";
  const icon = tr.dir === "BUY" ? "🟢" : "🔴";
  const gradeIcon = tr.grade === "AAA+" ? "🏆" : "⭐";
  return (
    `<b>${header}</b>\n\n` +
    `${icon} <b>${symbol} · ${tr.dir}</b> (${gradeIcon} <b>${tr.grade}</b> · ${tr.confidence}%)\n` +
    `📌 Setup: <code>${tr.setup}</code>\n` +
    `🎯 Entry: <code>${tr.entry}</code>\n` +
    `🛑 SL: <code>${tr.sl}</code> (Risk: ${(Math.abs(tr.entry - tr.sl)).toFixed(1)} pts)\n` +
    `🏁 T1: <code>${tr.t1}</code> · T2: <code>${tr.t2}</code>\n\n` +
    (tr.evidence?.length ? `<b>Confluence Evidence:</b>\n✓ ${tr.evidence.slice(0, 5).join("\n✓ ")}\n` : "") +
    `\n<i>TradeWall 5m Autonomous Engine</i>`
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

  // Enabled instruments to scan
  const enabledIds = ["CRUDEOIL", "NIFTY", "BANKNIFTY", "GOLDM", "SILVERM", "NATURALGAS", "COPPER"];
  const profiles = enabledIds.map((id) => INSTRUMENTS[id as keyof typeof INSTRUMENTS]).filter(Boolean);

  console.log(`Starting scan at ${new Date(now).toISOString()} across ${profiles.length} instruments...`);

  for (const P of profiles) {
    const id = P.id;

    // 1. Session Filter Check
    if (!isInSessionFor(P, now)) {
      console.log(`[${id}] Market is currently outside active trading session.`);
      continue;
    }

    // Rate-limit spacer (200ms) to stay within Dhan limits
    await new Promise((r) => setTimeout(r, 200));

    // 2. Resolve Futures Scrip ID (from env, cached state, or auto scrip lookup)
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
      // 3. Fetch Intraday 5m Candles & LTP
      const [intra, ltpRes] = await Promise.all([
        dhanRequest({ ...creds, action: "intraday" }) as Promise<{ candles: Candle[] }>,
        dhanRequest({ ...creds, action: "ltp" }) as Promise<{ ltp: number | null }>,
      ]);

      // 4. Fetch Option Chain (optional/safe)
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

      // 5. Intraday Session Square-off Check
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

      // 6. Manage Active Open Trade (if one exists)
      if (state.openTrades[id]) {
        const cur = state.openTrades[id];
        const ev = evaluate(closed, chain, P, now, DEFAULT_FLAGS);
        const next = stepTrade(cur, lastClosed, { fvgs: ev.fvgs, cvdSlope: ev.cvdSlope, swings: ev.ms.swings });

        // Check for new updates/logs (ratchet to BE, target hit, stop hit)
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
        continue; // Only one trade active per instrument at a time
      }

      // 7. Scan for New Signal on Newly Closed Candle
      if (!hasNewCandle) {
        console.log(`[${id}] Candle at ${lastClosed.t} already evaluated. Standing by.`);
        continue;
      }

      const ev = evaluate(closed, chain, P, now, DEFAULT_FLAGS);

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

      // Mark this candle as evaluated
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
