import type { Candle } from "./sim";
import type { InstrumentProfile } from "./instruments";

export type ConsolidationType =
  | "TRENDING"
  | "ROTATION_RANGE"
  | "SYMMETRICAL_COMPRESSION"
  | "ASCENDING_COMPRESSION"
  | "DESCENDING_COMPRESSION"
  | "CONSOLIDATION_AFTER_BULLISH"
  | "CONSOLIDATION_AFTER_BEARISH";

export type RotationState = {
  /** Directional efficiency over 10 candles: [0..1] (net displacement / sum of candle moves) */
  efficiency: number;
  /** True when efficiency < threshold or consolidation conditions confirm chop */
  isRotating: boolean;
  /** Structural classification of range/compression */
  classification: ConsolidationType;
  /** Range High of the 10-candle window */
  rangeHigh: number;
  /** Range Low of the 10-candle window */
  rangeLow: number;
  /** Midpoint of the range */
  rangeMid: number;
  /** Total range width in points */
  rangeWidth: number;
  /** Upper rejection zone: [rangeHigh - tolerance, rangeHigh] */
  upperRejectionZone: [number, number];
  /** Lower rejection zone: [rangeLow, rangeLow + tolerance] */
  lowerRejectionZone: [number, number];
  /** Level where bullish breakout is confirmed (rangeHigh + buffer) */
  breakoutConfirmation: number;
  /** Level where bearish breakdown is confirmed (rangeLow - buffer) */
  breakdownConfirmation: number;
  /** Number of VWAP crossings in the window */
  vwapCrossings: number;
  /** True if price is in the middle 40% of the range [rangeLow + 0.3*W, rangeHigh - 0.3*W] */
  inMiddleOfRange: boolean;
  /** Count of alternating delta sign flips in window */
  deltaFlips: number;
  /** ATR(14) calculated over the period */
  atr: number;
  /** Detailed analytical reasons */
  reasons: string[];
};

/** Compute Average True Range (ATR) */
export function computeAtr(candles: Candle[], period = 14): number {
  if (candles.length < 2) return candles.length ? candles[0]!.h - candles[0]!.l : 1;
  const slice = candles.slice(-period);
  let trSum = 0;
  for (let i = 0; i < slice.length; i++) {
    const curr = slice[i]!;
    const prev = i > 0 ? slice[i - 1]! : curr;
    const tr = Math.max(curr.h - curr.l, Math.abs(curr.h - prev.c), Math.abs(curr.l - prev.c));
    trSum += tr;
  }
  return trSum / slice.length;
}

/**
 * Calculate 10-candle directional efficiency:
 * Efficiency = Absolute net price displacement / Sum of absolute candle-to-candle price movements.
 */
export function computeDirectionalEfficiency(candles: Candle[], windowSize = 10): {
  efficiency: number;
  netDisplacement: number;
  totalMovement: number;
} {
  const window = candles.slice(-windowSize);
  if (window.length < 3) return { efficiency: 1, netDisplacement: 0, totalMovement: 0 };

  const first = window[0]!;
  const last = window[window.length - 1]!;
  const netDisplacement = Math.abs(last.c - first.c);

  let totalMovement = 0;
  for (let i = 1; i < window.length; i++) {
    totalMovement += Math.abs(window[i]!.c - window[i - 1]!.c);
  }

  const efficiency = totalMovement === 0 ? 0 : Math.min(1, Math.round((netDisplacement / totalMovement) * 1000) / 1000);
  return { efficiency, netDisplacement, totalMovement };
}

/**
 * Section 7: Consolidation and Rotation Filter.
 * Evaluates 10-candle directional efficiency, compression type, and range boundaries.
 */
export function evaluateRotationFilter(
  closed: Candle[],
  anchors: { vwap?: number | null; poc?: number | null },
  profile: InstrumentProfile,
  options: { windowSize?: number; efficiencyThreshold?: number } = {},
): RotationState {
  const { windowSize = 10, efficiencyThreshold = 0.28 } = options;
  const window = closed.slice(-windowSize);
  const current = closed[closed.length - 1];
  const currentPrice = current ? current.c : 0;

  const atr = Math.max(1, computeAtr(closed, 14));
  const tickSize = profile.slBuffer > 10 ? 1 : 0.05;

  // Tolerances per Section 7:
  // Level tolerance = max(2 ticks, 0.10 * ATR)
  // Breakout buffer = max(1 tick, 0.05 * ATR)
  const levelTol = Math.max(2 * tickSize, Math.round(0.1 * atr * 10) / 10);
  const breakoutBuf = Math.max(1 * tickSize, Math.round(0.05 * atr * 10) / 10);

  if (window.length < 5) {
    return {
      efficiency: 1,
      isRotating: false,
      classification: "TRENDING",
      rangeHigh: currentPrice,
      rangeLow: currentPrice,
      rangeMid: currentPrice,
      rangeWidth: 0,
      upperRejectionZone: [currentPrice, currentPrice],
      lowerRejectionZone: [currentPrice, currentPrice],
      breakoutConfirmation: currentPrice + breakoutBuf,
      breakdownConfirmation: currentPrice - breakoutBuf,
      vwapCrossings: 0,
      inMiddleOfRange: false,
      deltaFlips: 0,
      atr,
      reasons: ["Insufficient candles for rotation evaluation"],
    };
  }

  const rangeHigh = Math.max(...window.map((c) => c.h));
  const rangeLow = Math.min(...window.map((c) => c.l));
  const rangeMid = Math.round(((rangeHigh + rangeLow) / 2) * 10) / 10;
  const rangeWidth = Math.max(tickSize, Math.round((rangeHigh - rangeLow) * 10) / 10);

  const upperRejectionZone: [number, number] = [rangeHigh - levelTol, rangeHigh];
  const lowerRejectionZone: [number, number] = [rangeLow, rangeLow + levelTol];
  const breakoutConfirmation = rangeHigh + breakoutBuf;
  const breakdownConfirmation = rangeLow - breakoutBuf;

  // 1. Directional Efficiency
  const { efficiency } = computeDirectionalEfficiency(window, windowSize);

  // 2. VWAP Crossings
  let vwapCrossings = 0;
  if (anchors.vwap != null) {
    for (let i = 1; i < window.length; i++) {
      const prevDiff = window[i - 1]!.c - anchors.vwap;
      const currDiff = window[i]!.c - anchors.vwap;
      if ((prevDiff < 0 && currDiff > 0) || (prevDiff > 0 && currDiff < 0)) {
        vwapCrossings++;
      }
    }
  }

  // 3. Alternating Delta Flips
  let deltaFlips = 0;
  for (let i = 1; i < window.length; i++) {
    const pDelta = window[i - 1]!.d;
    const cDelta = window[i]!.d;
    if ((pDelta > 0 && cDelta < 0) || (pDelta < 0 && cDelta > 0)) {
      deltaFlips++;
    }
  }

  // 4. Overlapping Candles count
  let overlappingCount = 0;
  for (let i = 1; i < window.length; i++) {
    const p = window[i - 1]!;
    const c = window[i]!;
    const overlapH = Math.min(p.h, c.h);
    const overlapL = Math.max(p.l, c.l);
    if (overlapH > overlapL) {
      const overlapSpan = overlapH - overlapL;
      const minSpan = Math.min(p.h - p.l, c.h - c.l);
      if (minSpan > 0 && overlapSpan / minSpan >= 0.5) {
        overlappingCount++;
      }
    }
  }

  // 5. Middle 40% zone check (between 30% and 70% of range)
  const lowerMidBound = rangeLow + rangeWidth * 0.3;
  const upperMidBound = rangeHigh - rangeWidth * 0.3;
  const inMiddleOfRange = currentPrice >= lowerMidBound && currentPrice <= upperMidBound;

  // 6. Near POC check
  const nearPoc = anchors.poc != null && Math.abs(currentPrice - anchors.poc) <= profile.wallZone * 0.5;

  // 7. Compression & Consolidation Classification
  const midIndex = Math.floor(window.length / 2);
  const firstHalf = window.slice(0, midIndex);
  const secondHalf = window.slice(midIndex);

  const h1 = Math.max(...firstHalf.map((c) => c.h));
  const l1 = Math.min(...firstHalf.map((c) => c.l));
  const h2 = Math.max(...secondHalf.map((c) => c.h));
  const l2 = Math.min(...secondHalf.map((c) => c.l));

  const reasons: string[] = [];
  let classification: ConsolidationType = "TRENDING";

  const isLowerHigh = h2 < h1 - tickSize;
  const isHigherLow = l2 > l1 + tickSize;
  const isFlatHigh = Math.abs(h2 - h1) <= levelTol;
  const isFlatLow = Math.abs(l2 - l1) <= levelTol;

  // Prior displacement check (prior 5 candles)
  const priorCandles = closed.slice(-windowSize - 5, -windowSize);
  const priorDisplacement =
    priorCandles.length >= 3 ? priorCandles[priorCandles.length - 1]!.c - priorCandles[0]!.c : 0;

  if (isLowerHigh && isHigherLow) {
    classification = "SYMMETRICAL_COMPRESSION";
    reasons.push("Symmetrical compression: Lower highs + higher lows converging");
  } else if (isHigherLow && isFlatHigh) {
    classification = "ASCENDING_COMPRESSION";
    reasons.push("Ascending compression: Higher lows pressing flat resistance");
  } else if (isLowerHigh && isFlatLow) {
    classification = "DESCENDING_COMPRESSION";
    reasons.push("Descending compression: Lower highs pressing flat support");
  } else if (priorDisplacement > atr * 1.5 && efficiency < 0.35) {
    classification = "CONSOLIDATION_AFTER_BULLISH";
    reasons.push("Consolidation digesting prior bullish impulse");
  } else if (priorDisplacement < -atr * 1.5 && efficiency < 0.35) {
    classification = "CONSOLIDATION_AFTER_BEARISH";
    reasons.push("Consolidation digesting prior bearish impulse");
  } else if (efficiency <= efficiencyThreshold || overlappingCount >= 6) {
    classification = "ROTATION_RANGE";
    reasons.push(`Sideways rotation range (efficiency ${Math.round(efficiency * 100)}%)`);
  }

  if (vwapCrossings >= 2) {
    reasons.push(`Frequent VWAP oscillation (${vwapCrossings} crossings in 10 candles)`);
  }
  if (nearPoc) {
    reasons.push(`Price rotating around POC (${anchors.poc})`);
  }
  if (deltaFlips >= 4) {
    reasons.push(`Alternating delta flips (${deltaFlips} flips in 10 candles)`);
  }

  // Final rotation flag:
  // True if efficiency < threshold OR (efficiency < 0.38 AND at least 2 chop conditions met)
  const isRotating =
    efficiency <= efficiencyThreshold ||
    classification.includes("COMPRESSION") ||
    (efficiency < 0.38 && (vwapCrossings >= 2 || nearPoc || deltaFlips >= 4 || overlappingCount >= 6));

  return {
    efficiency,
    isRotating,
    classification,
    rangeHigh,
    rangeLow,
    rangeMid,
    rangeWidth,
    upperRejectionZone,
    lowerRejectionZone,
    breakoutConfirmation,
    breakdownConfirmation,
    vwapCrossings,
    inMiddleOfRange,
    deltaFlips,
    atr,
    reasons,
  };
}
