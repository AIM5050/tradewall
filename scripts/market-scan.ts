/**
 * Standalone 5-Minute Market Scanner for GitHub Actions
 * Runs completely without a database (0 Lovable run credits).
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

export interface RunnerMarketState {
  candles: Candle[];
  chain: Strike[];
  ltp: number | null;
  expiry: string | null;
  futSymbol: string;
  updatedAt: number;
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

function loadState(): RunnerState {
  if (existsSync(STATE_FILE)) {
    try {
      const data = JSON.parse(readFileSync(STATE_FILE, "utf-8"));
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

function saveState(s: RunnerState) {
  s.closedTrades = (s.closedTrades ?? []).slice(-50);
  for (const k of Object.keys(s.snapshots ?? {})) {
    s.snapshots[k] = (s.snapshots[k] ?? []).slice(0, 150);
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
  const pts = tr.points != null ? ` · P&L: <b>${tr.points > 0 ? "+" : ""}${tr.points.toFixed(1)} pts</b>` : "";
  return (
    `${icon} <b>${headline}</b>\n` +
    `<b>${tr.instrument}</b> · <b>${tr.dir}</b> (${tr.grade ?? "A+"} ${tr.confidence ?? 80}%)\n` +
    `Setup: <i>${tr.setup}</i>\n` +
    `Entry: <code>${tr.entry}</code> · SL: <code>${tr.sl}</code>\n` +
    `T1: <code>${tr.t1}</code> · T2: <code>${tr.t2}</code>${pts}\n` +
    `Reason: ${tr.autopsy ?? tr.evidence?.[0] ?? tr.setup}`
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
      console.log("[Telegram disabled / no bot token configured] Alert payload:\n", html);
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
      console.log(`[${id}] Outside active trading session.`);
      continue;
    }

    await new Promise((r) => setTimeout(r, 200));

    // Check if previously resolved contract has expired
    const cachedScrip = state.futScrips[id];
    let isExpired = false;
    if (cachedScrip?.expiry) {
      const expTs = Date.parse(cachedScrip.expiry.replace(" ", "T") + "+05:30");
      if (Number.isFinite(expTs) && expTs <= now) {
        isExpired = true;
        console.log(`[${id}] Cached contract ${cachedScrip.symbol} expired at ${cachedScrip.expiry}. Invalidating for auto-rollover...`);
        delete state.futScrips[id];
        delete state.lastClosedT[id];
      }
    }

    let futId = process.env[`DHAN_${id}_FUT_ID`];
    if (!futId && cachedScrip?.id && !isExpired) {
      futId = cachedScrip.id;
    }

    // Autonomous rollover & scrip lookup from Dhan daily scrip master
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
        console.log(`[${id}] Auto-resolved futures ID: ${futId} (${scripInfo.symbol}, expiry: ${scripInfo.expiry})`);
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
      if (!candles || candles.length === 0) {
        console.log(`[${id}] No candles received from Dhan.`);
        continue;
      }

      const closed = candles.filter((c) => c.t + M5 <= now);
      const lastClosed = closed.at(-1);
      const ltp = ltpRes.ltp ?? candles.at(-1)?.c ?? null;

      // Always save market data for web visitors so the chart and LTP render immediately
      if (!state.market) state.market = {};
      state.market[id] = {
        candles: candles.slice(-120),
        chain,
        ltp,
        expiry: state.futScrips[id]?.expiry ?? null,
        futSymbol: state.futScrips[id]?.symbol ?? "",
        updatedAt: now,
      };

      if (!lastClosed || closed.length < 20) {
        console.log(`[${id}] Insufficient closed history for strategy evaluation (${closed.length} candles).`);
        continue;
      }

      const prevClosedT = state.lastClosedT[id] ?? 0;
      const hasNewCandle = lastClosed.t > prevClosedT;

      console.log(`[${id}] LTP: ${ltp} | Last Closed: ${new Date(lastClosed.t).toLocaleTimeString()} | New Candle: ${hasNewCandle}`);

      const ev = evaluate(closed, chain, P, now, DEFAULT_FLAGS);

      // 1. Record 5M Option Tape Snapshot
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

      // 2. Reversal Radar Instant Telegram Alert
      if (ev.reversal?.isQualified && ev.reversal.reversalSignal) {
        const lastRevAlert = state.lastReversalT?.[id] ?? 0;
        if (lastClosed.t > lastRevAlert) {
          if (!state.lastReversalT) state.lastReversalT = {};
          state.lastReversalT[id] = lastClosed.t;
          const rev = ev.reversal;
          const revDir = rev.reversalSignal === "BUY" ? "🟢 BULLISH" : "🔴 BEARISH";
          const alertHtml =
            `⚡ <b>REVERSAL RADAR CONFIRMED</b>\n` +
            `<b>${id}</b> · ${revDir} (${rev.confidenceScore ?? 85}%)\n` +
            `Type: <i>${rev.patternType}</i>\n` +
            `LTP: <code>${ltp}</code>\n` +
            `Driver: ${rev.macroConfluence ? "Institutional Option Confluence" : "Volume & Level Exhaustion"}\n` +
            `Note: Trade entry standing by for final candle trigger.`;
          await notify(alertHtml);
        }
      }

      // 3. Manage Existing Open Trade (5M bar commentary & trailing stop ratchet)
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
          state.closedTrades.unshift(closedTr);
          await notify(fmtTradeAlert(closedTr, `SESSION SQUARE-OFF (${id})`));
        } else if (stepped.status === "CLOSED") {
          delete state.openTrades[id];
          state.closedTrades.unshift(stepped);
          const headline = stepped.autopsy?.toLowerCase().includes("sl") ? `STOP LOSS HIT (${id})` : `TARGET HIT (${id})`;
          await notify(fmtTradeAlert(stepped, headline));
        } else {
          if (stepped.sl !== existingTrade.sl || stepped.t1Hit !== existingTrade.t1Hit) {
            await notify(fmtTradeAlert(stepped, `SL RATCHETED / TRAILING (${id})`));
          }
          state.openTrades[id] = stepped;
        }
      }

      // 4. Trigger Fresh High-Probability Trade Signal
      if (!state.openTrades[id] && hasNewCandle && ev.signal) {
        const newTrade = openTrade(ev.signal, lastClosed.t);
        state.openTrades[id] = newTrade;
        await notify(fmtTradeAlert(newTrade, `NEW TRADE SIGNAL: ${newTrade.dir} (${id})`));
      }

      state.lastClosedT[id] = lastClosed.t;
    } catch (errInst) {
      console.error(`[${id}] Scan error:`, errInst);
    }
  }

  saveState(state);
  console.log("Market scan complete. State updated successfully.");
}

main().catch((e) => {
  console.error("Fatal scan runner crash:", e);
  process.exit(1);
});
