/**
 * TradeWall - Breakout, Retest & Acceptance State Machine (Section 5)
 *
 * Implements a strict 13-state machine for significant Support & Resistance levels:
 * - APPROACHING
 * - TESTING
 * - WICK_BREACH
 * - BREAKOUT_PENDING
 * - BREAKOUT_CONFIRMED
 * - AWAITING_RETEST
 * - RETEST_IN_PROGRESS
 * - RETEST_SUCCESSFUL
 * - RETEST_FAILED
 * - FALSE_BREAKOUT
 * - LIQUIDITY_SWEEP
 * - INVALIDATED
 * - EXPIRED
 *
 * Tolerances:
 *   Level Tolerance = max(2 ticks, 0.10 * ATR14)
 *   Breakout Buffer = max(1 tick, 0.05 * ATR14)
 */

export type BreakoutState =
  | "APPROACHING"
  | "TESTING"
  | "WICK_BREACH"
  | "BREAKOUT_PENDING"
  | "BREAKOUT_CONFIRMED"
  | "AWAITING_RETEST"
  | "RETEST_IN_PROGRESS"
  | "RETEST_SUCCESSFUL"
  | "RETEST_FAILED"
  | "FALSE_BREAKOUT"
  | "LIQUIDITY_SWEEP"
  | "INVALIDATED"
  | "EXPIRED";

export type LevelType = "RESISTANCE" | "SUPPORT";

export type CandleSlice = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
};

export type LevelMachineConfig = {
  levelPrice: number;
  type: LevelType;
  tickSize?: number;
  atr14: number;
  maxRetestBars?: number; // Expire setup after N bars if retest never resolves
};

export type LevelMachineResult = {
  levelPrice: number;
  type: LevelType;
  state: BreakoutState;
  levelTolerance: number;
  breakoutBuffer: number;
  breakoutCandleIndex: number | null;
  retestCandleIndex: number | null;
  isActionableRetest: boolean;
  history: { barIndex: number; state: BreakoutState; reason: string }[];
  summary: string;
};

export function evaluateBreakoutMachine(
  candles: CandleSlice[],
  config: LevelMachineConfig
): LevelMachineResult {
  const tickSize = config.tickSize ?? 0.05;
  const levelTol = Math.max(2 * tickSize, 0.10 * config.atr14);
  const breakoutBuf = Math.max(1 * tickSize, 0.05 * config.atr14);
  const maxRetestBars = config.maxRetestBars ?? 12;

  const P = config.levelPrice;
  const isRes = config.type === "RESISTANCE";

  let state: BreakoutState = "APPROACHING";
  let breakoutCandleIdx: number | null = null;
  let retestCandleIdx: number | null = null;
  const history: { barIndex: number; state: BreakoutState; reason: string }[] = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!c) continue;

    if (isRes) {
      // --- RESISTANCE LEVEL LOGIC ---
      const upperBreakoutZone = P + breakoutBuf;
      const nearZoneLower = P - levelTol;

      if (breakoutCandleIdx == null) {
        // Pre-breakout state evaluation
        if (c.c > upperBreakoutZone) {
          state = "BREAKOUT_CONFIRMED";
          breakoutCandleIdx = i;
          history.push({
            barIndex: i,
            state,
            reason: `Closed above resistance ${P} + buf (${c.c} > ${upperBreakoutZone.toFixed(2)})`,
          });
        } else if (c.h > P && c.c <= P) {
          // Wick breached but closed inside or below
          if (c.h > upperBreakoutZone && c.c < nearZoneLower) {
            state = "LIQUIDITY_SWEEP";
            history.push({
              barIndex: i,
              state,
              reason: `High swept ${c.h.toFixed(2)} above ${P} but closed firmly below (${c.c.toFixed(2)})`,
            });
          } else {
            state = "WICK_BREACH";
            history.push({
              barIndex: i,
              state,
              reason: `Wick breached ${P} (high ${c.h.toFixed(2)}) but closed below`,
            });
          }
        } else if (c.h >= nearZoneLower && c.h <= P) {
          state = "TESTING";
          history.push({
            barIndex: i,
            state,
            reason: `Testing resistance within tolerance zone [${nearZoneLower.toFixed(2)}, ${P.toFixed(2)}]`,
          });
        } else {
          state = "APPROACHING";
        }
      } else {
        // Post-breakout state evaluation (candle i > breakoutCandleIdx)
        const barsSinceBreakout = i - breakoutCandleIdx;

        if (barsSinceBreakout > maxRetestBars && state !== "RETEST_SUCCESSFUL") {
          state = "EXPIRED";
          history.push({
            barIndex: i,
            state,
            reason: `Retest window expired after ${barsSinceBreakout} bars without resolution`,
          });
          break;
        }

        if (state === "BREAKOUT_CONFIRMED" || state === "AWAITING_RETEST") {
          // Check for retest in progress: price dips back into tolerance zone [P - levelTol, P + levelTol]
          if (c.l <= P + levelTol && c.l >= P - levelTol) {
            state = "RETEST_IN_PROGRESS";
            retestCandleIdx = i;
            history.push({
              barIndex: i,
              state,
              reason: `Price dipped into breakout zone for retest (low ${c.l.toFixed(2)})`,
            });
          } else if (c.c < P - levelTol) {
            // Slipped right back below resistance -> False Breakout
            state = "FALSE_BREAKOUT";
            history.push({
              barIndex: i,
              state,
              reason: `Price slipped straight back below resistance (close ${c.c.toFixed(2)} < ${P - levelTol})`,
            });
          } else {
            state = "AWAITING_RETEST";
          }
        } else if (state === "RETEST_IN_PROGRESS") {
          // Does the former resistance act as support?
          if (c.c > P && c.c >= c.o) {
            // Bullish close above level = successful retest!
            state = "RETEST_SUCCESSFUL";
            history.push({
              barIndex: i,
              state,
              reason: `Former resistance ${P} held as support; closed bullishly @ ${c.c.toFixed(2)}`,
            });
          } else if (c.c < P - levelTol) {
            state = "RETEST_FAILED";
            history.push({
              barIndex: i,
              state,
              reason: `Retest failed; closed back below level (${c.c.toFixed(2)} < ${(P - levelTol).toFixed(2)})`,
            });
          }
        }
      }
    } else {
      // --- SUPPORT LEVEL LOGIC ---
      const lowerBreakdownZone = P - breakoutBuf;
      const nearZoneUpper = P + levelTol;

      if (breakoutCandleIdx == null) {
        if (c.c < lowerBreakdownZone) {
          state = "BREAKOUT_CONFIRMED";
          breakoutCandleIdx = i;
          history.push({
            barIndex: i,
            state,
            reason: `Closed below support ${P} - buf (${c.c} < ${lowerBreakdownZone.toFixed(2)})`,
          });
        } else if (c.l < P && c.c >= P) {
          if (c.l < lowerBreakdownZone && c.c > nearZoneUpper) {
            state = "LIQUIDITY_SWEEP";
            history.push({
              barIndex: i,
              state,
              reason: `Low swept ${c.l.toFixed(2)} below ${P} but closed firmly above (${c.c.toFixed(2)})`,
            });
          } else {
            state = "WICK_BREACH";
            history.push({
              barIndex: i,
              state,
              reason: `Wick breached ${P} (low ${c.l.toFixed(2)}) but closed above`,
            });
          }
        } else if (c.l <= nearZoneUpper && c.l >= P) {
          state = "TESTING";
          history.push({
            barIndex: i,
            state,
            reason: `Testing support within tolerance zone [${P.toFixed(2)}, ${nearZoneUpper.toFixed(2)}]`,
          });
        } else {
          state = "APPROACHING";
        }
      } else {
        const barsSinceBreakdown = i - breakoutCandleIdx;

        if (barsSinceBreakdown > maxRetestBars && state !== "RETEST_SUCCESSFUL") {
          state = "EXPIRED";
          history.push({
            barIndex: i,
            state,
            reason: `Retest window expired after ${barsSinceBreakdown} bars without resolution`,
          });
          break;
        }

        if (state === "BREAKOUT_CONFIRMED" || state === "AWAITING_RETEST") {
          if (c.h >= P - levelTol && c.h <= P + levelTol) {
            state = "RETEST_IN_PROGRESS";
            retestCandleIdx = i;
            history.push({
              barIndex: i,
              state,
              reason: `Price pulled back up into breakdown zone for retest (high ${c.h.toFixed(2)})`,
            });
          } else if (c.c > P + levelTol) {
            state = "FALSE_BREAKOUT";
            history.push({
              barIndex: i,
              state,
              reason: `Price reclaimed support level (close ${c.c.toFixed(2)} > ${P + levelTol})`,
            });
          } else {
            state = "AWAITING_RETEST";
          }
        } else if (state === "RETEST_IN_PROGRESS") {
          if (c.c < P && c.c <= c.o) {
            state = "RETEST_SUCCESSFUL";
            history.push({
              barIndex: i,
              state,
              reason: `Former support ${P} held as resistance; closed bearishly @ ${c.c.toFixed(2)}`,
            });
          } else if (c.c > P + levelTol) {
            state = "RETEST_FAILED";
            history.push({
              barIndex: i,
              state,
              reason: `Retest failed; closed back above level (${c.c.toFixed(2)} > ${(P + levelTol).toFixed(2)})`,
            });
          }
        }
      }
    }
  }

  const isActionableRetest = state === "RETEST_SUCCESSFUL";
  const lastHistory = history[history.length - 1];
  const summary = lastHistory ? `${state}: ${lastHistory.reason}` : `${state} ${config.type} @ ${P}`;

  return {
    levelPrice: P,
    type: config.type,
    state,
    levelTolerance: levelTol,
    breakoutBuffer: breakoutBuf,
    breakoutCandleIndex: breakoutCandleIdx,
    retestCandleIndex: retestCandleIdx,
    isActionableRetest,
    history,
    summary,
  };
}
