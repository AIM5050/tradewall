/**
 * TradeWall - 14-Ratio Institutional Fibonacci Grid & Confluence Matrix (Section 2)
 *
 * All 14 Institutional Ratios:
 * [0, 0.16, 0.236, 0.382, 0.50, 0.618, 0.786, 1.00, 1.27, 1.382, 1.618, 2.00, 2.618, 4.236]
 *
 * Formula:
 *   Fib Price = Anchor A + Ratio * (Anchor B - Anchor A)
 *
 * For BULLISH structure:
 *   Anchor A = Significant Swing Low, Anchor B = Significant Swing High
 *
 * For BEARISH structure:
 *   Anchor A = Significant Swing High, Anchor B = Significant Swing Low
 */

export const INSTITUTIONAL_FIB_RATIOS = [
  0.0,
  0.16,
  0.236,
  0.382,
  0.50,
  0.618,
  0.786,
  1.0,
  1.27,
  1.382,
  1.618,
  2.0,
  2.618,
  4.236,
] as const;

export type FibRatio = (typeof INSTITUTIONAL_FIB_RATIOS)[number];

export type FibLevelType = "BASE" | "RETRACEMENT" | "GOLDEN_POCKET" | "EXTENSION";

export type FibConfluence = {
  source: string; // e.g. "POC", "Call Wall", "15m Bullish FVG", "VWAP"
  price: number;
  distancePts: number;
};

export type InstitutionalFibLevel = {
  ratio: number;
  label: string;
  price: number;
  type: FibLevelType;
  isGoldenPocket: boolean;
  confluences: FibConfluence[];
  confluenceScore: number;
};

export type KeyMarketLevel = {
  name: string;
  price: number;
};

export type InstitutionalFibGrid = {
  dir: "BULL" | "BEAR";
  anchorA: number; // Origin
  anchorB: number; // Impulse extremity
  range: number;
  levels: InstitutionalFibLevel[];
  goldenPocket: {
    upper: number;
    lower: number;
  };
  strongestConfluenceLevel: InstitutionalFibLevel | null;
};

export function classifyFibRatio(ratio: number): FibLevelType {
  if (ratio === 0 || ratio === 1.0) return "BASE";
  if (ratio >= 0.618 && ratio <= 0.786) return "GOLDEN_POCKET";
  if (ratio > 0 && ratio < 1.0) return "RETRACEMENT";
  return "EXTENSION";
}

export function formatFibLabel(ratio: number): string {
  if (ratio === 0) return "0.0% (Origin)";
  if (ratio === 1.0) return "100.0% (Impulse High/Low)";
  const pct = (ratio * 100).toFixed(1);
  if (ratio > 1.0) return `${pct}% Ext`;
  return `${pct}% Retracement`;
}

export function calculateInstitutionalFibGrid(
  anchorA: number,
  anchorB: number,
  dir: "BULL" | "BEAR",
  options: {
    reversed?: boolean;
    tickSize?: number;
    keyLevels?: KeyMarketLevel[];
    atr14?: number;
  } = {}
): InstitutionalFibGrid {
  const reversed = options.reversed ?? false;
  const tickSize = options.tickSize ?? 0.05;
  const atr14 = options.atr14 ?? Math.abs(anchorB - anchorA) * 0.1;
  const tolerance = Math.max(2 * tickSize, 0.15 * atr14);

  // If reversed orientation is selected, swap anchors
  const actualA = reversed ? anchorB : anchorA;
  const actualB = reversed ? anchorA : anchorB;
  const range = actualB - actualA;

  const roundToTick = (val: number): number => {
    return Math.round(val / tickSize) * tickSize;
  };

  const levels: InstitutionalFibLevel[] = INSTITUTIONAL_FIB_RATIOS.map((ratio) => {
    const rawPrice = actualA + ratio * range;
    const price = Math.round(roundToTick(rawPrice) * 100) / 100;
    const type = classifyFibRatio(ratio);
    const isGoldenPocket = type === "GOLDEN_POCKET";

    // Detect confluences with external levels
    const confluences: FibConfluence[] = [];
    if (options.keyLevels && options.keyLevels.length > 0) {
      for (const kl of options.keyLevels) {
        if (!kl || kl.price == null || isNaN(kl.price)) continue;
        const dist = Math.abs(kl.price - price);
        if (dist <= tolerance) {
          confluences.push({
            source: kl.name,
            price: kl.price,
            distancePts: Math.round(dist * 100) / 100,
          });
        }
      }
    }

    return {
      ratio,
      label: formatFibLabel(ratio),
      price,
      type,
      isGoldenPocket,
      confluences,
      confluenceScore: confluences.length,
    };
  });

  // Calculate Golden Pocket boundaries (0.618 to 0.786)
  const p618 = roundToTick(actualA + 0.618 * range);
  const p786 = roundToTick(actualA + 0.786 * range);
  const goldenPocket = {
    upper: Math.max(p618, p786),
    lower: Math.min(p618, p786),
  };

  // Find level with the most confluences
  let strongest: InstitutionalFibLevel | null = null;
  for (const lvl of levels) {
    if (lvl.confluenceScore > 0) {
      if (!strongest || lvl.confluenceScore > strongest.confluenceScore) {
        strongest = lvl;
      }
    }
  }

  return {
    dir,
    anchorA: actualA,
    anchorB: actualB,
    range,
    levels,
    goldenPocket,
    strongestConfluenceLevel: strongest,
  };
}
