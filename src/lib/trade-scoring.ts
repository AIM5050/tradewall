/**
 * TradeWall - 7-Pillar 100-Point Trade Quality Scoring Engine (Section 12)
 *
 * Implements a transparent, rule-based 100-point setup evaluation:
 * - Higher Timeframe Alignment      (15 pts)
 * - Market Structure Confirmation   (20 pts)
 * - Entry Location & Confluence     (15 pts)
 * - Breakout/Retest or Reversal     (15 pts)
 * - CVD & Order Flow                (15 pts)
 * - Volume & Displacement           (10 pts)
 * - Net Risk-to-Reward Ratio        (10 pts)
 *
 * Total: 100 points
 * Grade:
 *   90-100: AAA+
 *   80-89:  AAA
 *   70-79:  AA
 *   60-69:  A
 *   < 60:   NO_TRADE
 */

export type PillarScore = {
  name: string;
  earned: number;
  max: number;
  details: string[];
};

export type PillarBreakdown = {
  htfAlignment: PillarScore;
  marketStructure: PillarScore;
  locationConfluence: PillarScore;
  setupQuality: PillarScore;
  cvdOrderFlow: PillarScore;
  volumeDisplacement: PillarScore;
  riskReward: PillarScore;
};

export type TradeGrade = "AAA+" | "AAA" | "AA" | "A" | "NO_TRADE";

export type ScoringInput = {
  dir: "BUY" | "SELL";
  entry: number;
  sl: number;
  t1: number;
  t2: number;

  // Pillar 1: HTF Alignment (15 pts)
  htf1hTrend: "BULL" | "BEAR" | "NEUTRAL";
  htf15mStructure: "BULL" | "BEAR" | "NEUTRAL";

  // Pillar 2: Market Structure Confirmation (20 pts)
  bosOrChochConfirmed: boolean;
  cleanPivotOrigin: boolean;
  structureAgeBars?: number; // Fresh <= 3 bars gives full marks

  // Pillar 3: Location & Confluence (15 pts)
  distToWallPts: number;
  wallZoneThreshold: number;
  insideActiveFvg: boolean;
  alignedWithVwapPoc: boolean;

  // Pillar 4: Breakout / Retest or Reversal Quality (15 pts)
  retestOrRejectionConfirmed: boolean;
  setupType: string;
  isFreshTrigger: boolean;

  // Pillar 5: CVD & Order Flow (15 pts)
  cvdSlopeAligned: boolean;
  cvdExhaustionOrDecel: boolean;
  cvdDeltaFlip: boolean;

  // Pillar 6: Volume & Displacement (10 pts)
  volumeExpansionRatio: number; // e.g. 1.25x or 1.5x
  candleDisplacementRatio: number; // candle range / ATR14

  // Pillar 7: Net Risk-to-Reward (10 pts)
  rrT1: number;
  rrT2: number;

  // Hard Blocker Indicators
  isRotatingInMiddle?: boolean;
  fightsOpposingRoadblock?: boolean;
  isOverExtended?: boolean;
  hasInvalidStop?: boolean;
};

export type ScoringResult = {
  totalScore: number;
  grade: TradeGrade;
  pillars: PillarBreakdown;
  hardRejections: string[];
  concerns: string[];
  isQualified: boolean;
};

export function evaluateTradeQuality(input: ScoringInput): ScoringResult {
  const hardRejections: string[] = [];
  const concerns: string[] = [];

  // --- Mandatory Hard Rejection Checks ---
  if (input.isRotatingInMiddle) {
    hardRejections.push("Active range rotation in middle 40% (chop guard)");
  }
  if (input.fightsOpposingRoadblock) {
    hardRejections.push("Entry immediately into major opposing Wall or 1H FVG");
  }
  if (input.isOverExtended) {
    hardRejections.push("Trade already significantly over-extended (>1.5x ATR from trigger)");
  }
  if (
    input.hasInvalidStop ||
    input.sl === input.entry ||
    (input.dir === "BUY" ? input.sl >= input.entry : input.sl <= input.entry)
  ) {
    hardRejections.push("Invalid structural stop loss placement (risk <= 0 or inverted)");
  }
  if (input.rrT1 < 1.0) {
    hardRejections.push(`Insufficient reward-to-risk ratio (${input.rrT1.toFixed(1)}R < 1.0R to T1)`);
  }

  // --- Pillar 1: Higher Timeframe Alignment (15 pts) ---
  let p1Earned = 0;
  const p1Details: string[] = [];
  const htfAligned = input.dir === "BUY" ? input.htf1hTrend === "BULL" : input.htf1hTrend === "BEAR";
  const m15Aligned = input.dir === "BUY" ? input.htf15mStructure === "BULL" : input.htf15mStructure === "BEAR";

  if (htfAligned) {
    p1Earned += 10;
    p1Details.push(`1H dominant trend aligned (${input.htf1hTrend}) +10`);
  } else if (input.htf1hTrend === "NEUTRAL") {
    p1Earned += 5;
    p1Details.push("1H dominant trend neutral +5");
  } else {
    concerns.push(`Fights dominant 1H trend (${input.htf1hTrend})`);
  }

  if (m15Aligned) {
    p1Earned += 5;
    p1Details.push(`15M structure aligned (${input.htf15mStructure}) +5`);
  } else if (input.htf15mStructure === "NEUTRAL") {
    p1Earned += 2;
    p1Details.push("15M structure neutral +2");
  } else {
    concerns.push(`15M structure opposing (${input.htf15mStructure})`);
  }

  // --- Pillar 2: Market Structure Confirmation (20 pts) ---
  let p2Earned = 0;
  const p2Details: string[] = [];
  if (input.bosOrChochConfirmed) {
    p2Earned += 12;
    p2Details.push("Confirmed 5m BOS / CHoCH +12");
  } else {
    concerns.push("No confirmed 5m BOS or CHoCH break");
  }

  if (input.cleanPivotOrigin) {
    p2Earned += 8;
    p2Details.push("Clean protected swing pivot origin +8");
  }

  if (input.structureAgeBars != null && input.structureAgeBars > 5) {
    p2Earned = Math.max(0, p2Earned - 3);
    concerns.push(`Structural break is aging (${input.structureAgeBars} bars old)`);
  }

  // --- Pillar 3: Entry Location & Confluence (15 pts) ---
  let p3Earned = 0;
  const p3Details: string[] = [];
  if (input.distToWallPts <= input.wallZoneThreshold) {
    p3Earned += 6;
    p3Details.push(`Inside key Wall zone (dist ${input.distToWallPts} pts <= ${input.wallZoneThreshold}) +6`);
  }
  if (input.insideActiveFvg) {
    p3Earned += 5;
    p3Details.push("Confluent inside active Fair Value Gap +5");
  }
  if (input.alignedWithVwapPoc) {
    p3Earned += 4;
    p3Details.push("Confluent with VWAP or Volume Profile POC +4");
  }

  if (p3Earned === 0) {
    concerns.push("Entry location lacks institutional level confluence");
  }

  // --- Pillar 4: Breakout/Retest or Reversal Quality (15 pts) ---
  let p4Earned = 0;
  const p4Details: string[] = [];
  if (input.retestOrRejectionConfirmed) {
    p4Earned += 8;
    p4Details.push("Confirmed level retest / wick rejection +8");
  }
  if (input.isFreshTrigger) {
    p4Earned += 7;
    p4Details.push("Fresh trigger candle close (non-chase) +7");
  } else {
    concerns.push("Trigger is not on the immediate breakout/retest bar");
  }

  // --- Pillar 5: CVD & Order Flow (15 pts) ---
  let p5Earned = 0;
  const p5Details: string[] = [];
  if (input.cvdSlopeAligned) {
    p5Earned += 10;
    p5Details.push("CVD cumulative volume delta slope aligned with trade +10");
  } else {
    concerns.push("CVD slope is divergent or opposing");
  }
  if (input.cvdExhaustionOrDecel || input.cvdDeltaFlip) {
    p5Earned += 5;
    p5Details.push("Order-flow delta absorption / exhaustion confirmed +5");
  }

  // --- Pillar 6: Volume & Displacement (10 pts) ---
  let p6Earned = 0;
  const p6Details: string[] = [];
  if (input.volumeExpansionRatio >= 1.5) {
    p6Earned += 6;
    p6Details.push(`High volume expansion (${input.volumeExpansionRatio.toFixed(2)}x avg) +6`);
  } else if (input.volumeExpansionRatio >= 1.2) {
    p6Earned += 4;
    p6Details.push(`Moderate volume expansion (${input.volumeExpansionRatio.toFixed(2)}x avg) +4`);
  } else {
    concerns.push(`Sub-average volume (${input.volumeExpansionRatio.toFixed(2)}x)`);
  }

  if (input.candleDisplacementRatio >= 1.2) {
    p6Earned += 4;
    p6Details.push(`Strong candle displacement (${input.candleDisplacementRatio.toFixed(2)}x ATR) +4`);
  } else if (input.candleDisplacementRatio >= 0.8) {
    p6Earned += 2;
    p6Details.push(`Normal candle range (${input.candleDisplacementRatio.toFixed(2)}x ATR) +2`);
  } else {
    concerns.push("Weak candle displacement / narrow bar");
  }

  // --- Pillar 7: Net Risk-to-Reward (10 pts) ---
  let p7Earned = 0;
  const p7Details: string[] = [];
  if (input.rrT1 >= 2.0) {
    p7Earned += 10;
    p7Details.push(`Excellent risk:reward to T1 (${input.rrT1.toFixed(1)}R >= 2.0R) +10`);
  } else if (input.rrT1 >= 1.5) {
    p7Earned += 8;
    p7Details.push(`Healthy risk:reward to T1 (${input.rrT1.toFixed(1)}R >= 1.5R) +8`);
  } else if (input.rrT1 >= 1.2) {
    p7Earned += 5;
    p7Details.push(`Acceptable risk:reward to T1 (${input.rrT1.toFixed(1)}R >= 1.2R) +5`);
  } else {
    p7Earned += 2;
    concerns.push(`Tight risk:reward to T1 (${input.rrT1.toFixed(1)}R)`);
  }

  const rawTotal = p1Earned + p2Earned + p3Earned + p4Earned + p5Earned + p6Earned + p7Earned;
  const totalScore = Math.min(100, Math.max(0, rawTotal));

  let grade: TradeGrade = "NO_TRADE";
  if (hardRejections.length === 0) {
    if (totalScore >= 90) grade = "AAA+";
    else if (totalScore >= 80) grade = "AAA";
    else if (totalScore >= 70) grade = "AA";
    else if (totalScore >= 60) grade = "A";
  }

  const isQualified = grade !== "NO_TRADE" && hardRejections.length === 0;

  return {
    totalScore,
    grade,
    pillars: {
      htfAlignment: { name: "Higher Timeframe Alignment", earned: p1Earned, max: 15, details: p1Details },
      marketStructure: { name: "Market Structure Confirmation", earned: p2Earned, max: 20, details: p2Details },
      locationConfluence: { name: "Entry Location & Confluence", earned: p3Earned, max: 15, details: p3Details },
      setupQuality: { name: "Breakout/Retest or Reversal Quality", earned: p4Earned, max: 15, details: p4Details },
      cvdOrderFlow: { name: "CVD & Order Flow", earned: p5Earned, max: 15, details: p5Details },
      volumeDisplacement: { name: "Volume & Displacement", earned: p6Earned, max: 10, details: p6Details },
      riskReward: { name: "Net Risk-to-Reward Ratio", earned: p7Earned, max: 10, details: p7Details },
    },
    hardRejections,
    concerns,
    isQualified,
  };
}
