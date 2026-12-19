import type { Candle } from "./sim";
import type { InstrumentProfile } from "./instruments";
import type { FVG, Swing, StructEvent } from "./engine";

export type StopTierType = "AGGRESSIVE" | "SETUP" | "STRUCTURAL";

export type StopTier = {
  tier: StopTierType;
  label: string;
  price: number;
  riskPts: number;
  riskRupees: number;
  rrT1: number;
  rrT2: number;
  protectedLevel: number;
  protectedTime?: number;
  significance: string;
  bufferApplied: number;
  invalidationCondition: string;
  sweepRiskWarning: boolean;
  exceedsRiskBudget: boolean;
};

export type StopLossChoices = {
  selected: StopTierType;
  aggressive: StopTier;
  setup: StopTier;
  structural: StopTier;
  atr14: number;
  tickSize: number;
};

/** Determine exchange tick size based on instrument profile */
export function getInstrumentTickSize(profile: InstrumentProfile): number {
  if (profile.id === "COPPER" || profile.id === "NIFTY" || profile.id === "BANKNIFTY") {
    return 0.05;
  }
  if (profile.id === "NATURALGAS") {
    return 0.1;
  }
  return 1.0;
}

/** Compute ATR(14) over closed candles */
export function computeAtr14(candles: Candle[], period = 14): number {
  if (candles.length < 2) return candles.length ? Math.max(1, candles[0]!.h - candles[0]!.l) : 1;
  const slice = candles.slice(-period);
  let trSum = 0;
  for (let i = 0; i < slice.length; i++) {
    const curr = slice[i]!;
    const prev = i > 0 ? slice[i - 1]! : curr;
    const tr = Math.max(curr.h - curr.l, Math.abs(curr.h - prev.c), Math.abs(curr.l - prev.c));
    trSum += tr;
  }
  return Math.max(1, trSum / slice.length);
}

/** Round price downwards outwards to the nearest valid tick (for BUY stops) */
export function roundDownToTick(price: number, tick: number): number {
  return Math.round(Math.floor(price / tick + 1e-9) * tick * 100) / 100;
}

/** Round price upwards outwards to the nearest valid tick (for SELL stops) */
export function roundUpToTick(price: number, tick: number): number {
  return Math.round(Math.ceil(price / tick - 1e-9) * tick * 100) / 100;
}

/**
 * Section 9: Structural Stop Loss Engine.
 * Calculates Aggressive, Setup, and Full Structural stops with ATR volatility buffer,
 * outwards tick-rounding, rupee risk quantification, and equal high/low sweep detection.
 */
export function calculateStructuralStops(
  dir: "BUY" | "SELL",
  entry: number,
  closed: Candle[],
  swings: Swing[],
  events: StructEvent[],
  fvgs: FVG[],
  profile: InstrumentProfile,
  t1: number,
  t2: number,
  overrideStop?: number,
): StopLossChoices {
  const isBuy = dir === "BUY";
  const tick = getInstrumentTickSize(profile);
  const atr = computeAtr14(closed, profile.atrPeriod || 14);

  // Volatility buffer per Section 9: Max(2 minimum ticks, 0.15 * execution ATR14)
  const baseBuffer = Math.max(2 * tick, Math.round(0.15 * atr * 100) / 100);
  const effectiveBuffer = Math.max(profile.slBuffer, baseBuffer);

  // Helper to test if a swing pivot forms an obvious equal high/low sweep risk
  const checkEqualSweep = (price: number): boolean => {
    const tolerance = Math.max(2 * tick, Math.round(0.2 * atr * 10) / 10);
    const relevantSwings = swings.filter((s) => (isBuy ? s.kind === "L" : s.kind === "H"));
    let matches = 0;
    for (const s of relevantSwings) {
      if (Math.abs(s.price - price) <= tolerance) {
        matches++;
      }
    }
    return matches >= 2;
  };

  // ---------------- A. Aggressive Stop ----------------
  // Longs: Below latest confirmed internal higher low
  // Shorts: Above latest confirmed internal lower high
  const recentSwings = [...swings].reverse();
  const internalSwing = recentSwings.find((s) => (isBuy ? s.kind === "L" && s.price < entry : s.kind === "H" && s.price > entry));
  const aggProtected = internalSwing ? internalSwing.price : isBuy ? entry - atr : entry + atr;
  const aggSweep = checkEqualSweep(aggProtected);
  const aggBuffer = aggSweep ? effectiveBuffer + 1 * tick : effectiveBuffer;
  const aggPrice = isBuy ? roundDownToTick(aggProtected - aggBuffer, tick) : roundUpToTick(aggProtected + aggBuffer, tick);

  // ---------------- B. Setup Stop ----------------
  // Longs: Below rejection candle low, retest low, or active FVG boundary
  // Shorts: Above rejection candle high, retest high, or active FVG boundary
  let setupProtected = aggProtected;
  let setupSignificance = "Latest internal swing pivot invalidation";

  if (overrideStop != null) {
    setupProtected = overrideStop;
    setupSignificance = "Dedicated pattern Fib / rejection anchor level";
  } else {
    // Check for active FVG boundary in entry direction
    const activeFvg = fvgs.find((f) => (isBuy ? !f.inverted && f.kind === "BULL" && f.low < entry : !f.inverted && f.kind === "BEAR" && f.high > entry));
    if (activeFvg) {
      setupProtected = isBuy ? activeFvg.low : activeFvg.high;
      setupSignificance = `${activeFvg.tf ?? "15m"} ${activeFvg.kind} FVG ${isBuy ? "lower support" : "upper resistance"} boundary`;
    } else if (closed.length >= 2) {
      // Rejection candle boundary from the last 2 candles
      const lastCandles = closed.slice(-2);
      const rejectionLevel = isBuy ? Math.min(...lastCandles.map((c) => c.l)) : Math.max(...lastCandles.map((c) => c.h));
      if (isBuy ? rejectionLevel < entry : rejectionLevel > entry) {
        setupProtected = rejectionLevel;
        setupSignificance = "Confirmation rejection candle wick";
      }
    }
  }

  const setupSweep = checkEqualSweep(setupProtected);
  const setupBuffer = setupSweep ? effectiveBuffer + 1 * tick : effectiveBuffer;
  const setupPrice = isBuy ? roundDownToTick(setupProtected - setupBuffer, tick) : roundUpToTick(setupProtected + setupBuffer, tick);

  // ---------------- C. Full Structural Stop ----------------
  // Longs: Below protected swing low responsible for the bullish structural break (BOS/CHoCH)
  // Shorts: Above protected swing high responsible for the bearish structural break (BOS/CHoCH)
  const relevantEvents = events.filter((e) => (isBuy ? e.dir === "BULL" : e.dir === "BEAR"));
  const lastEvent = relevantEvents.at(-1);
  let structProtected = setupProtected;
  let structTime: number | undefined = undefined;
  let structSignificance = "Macro structural swing boundary";

  if (lastEvent) {
    const originSwing = swings.find((s) => (isBuy ? s.kind === "L" && s.t <= lastEvent.t : s.kind === "H" && s.t <= lastEvent.t));
    if (originSwing && (isBuy ? originSwing.price < entry : originSwing.price > entry)) {
      structProtected = originSwing.price;
      structTime = originSwing.t;
      structSignificance = `Protected origin pivot of ${lastEvent.type} break at ${originSwing.price}`;
    }
  }

  if (structProtected === setupProtected && swings.length) {
    // Fallback to absolute session structural extreme
    const extremes = swings.filter((s) => (isBuy ? s.kind === "L" && s.price < entry : s.kind === "H" && s.price > entry));
    if (extremes.length) {
      const best = isBuy ? extremes.reduce((p, c) => (c.price < p.price ? c : p)) : extremes.reduce((p, c) => (c.price > p.price ? c : p));
      structProtected = best.price;
      structTime = best.t;
      structSignificance = `Major structural swing ${isBuy ? "low" : "high"} pivot`;
    }
  }

  const structSweep = checkEqualSweep(structProtected);
  const structBuffer = structSweep ? effectiveBuffer + 1 * tick : effectiveBuffer;
  const structPrice = isBuy ? roundDownToTick(structProtected - structBuffer, tick) : roundUpToTick(structProtected + structBuffer, tick);

  // Build each StopTier object
  const buildTier = (
    tier: StopTierType,
    label: string,
    price: number,
    protectedLvl: number,
    time: number | undefined,
    significance: string,
    bufferApplied: number,
    sweepWarning: boolean,
  ): StopTier => {
    const rawRisk = Math.abs(entry - price);
    const riskPts = Math.round(rawRisk * 100) / 100;
    const riskRupees = Math.round(riskPts * (profile.lot || 1) * 100) / 100;
    const rrT1 = riskPts > 0 ? Math.round((Math.abs(t1 - entry) / riskPts) * 10) / 10 : 0;
    const rrT2 = riskPts > 0 ? Math.round((Math.abs(t2 - entry) / riskPts) * 10) / 10 : 0;
    const invalidationCondition = isBuy
      ? `Confirmed 5m close below ${protectedLvl} (${significance})`
      : `Confirmed 5m close above ${protectedLvl} (${significance})`;

    return {
      tier,
      label,
      price,
      riskPts,
      riskRupees,
      rrT1,
      rrT2,
      protectedLevel: protectedLvl,
      ...(time != null ? { protectedTime: time } : {}),
      significance,
      bufferApplied,
      invalidationCondition,
      sweepRiskWarning: sweepWarning,
      exceedsRiskBudget: riskPts > profile.maxRisk,
    };
  };

  const aggressive = buildTier("AGGRESSIVE", "Aggressive Stop", aggPrice, aggProtected, internalSwing?.t, "Latest confirmed internal swing pivot", aggBuffer, aggSweep);
  const setup = buildTier("SETUP", "Setup Stop", setupPrice, setupProtected, undefined, setupSignificance, setupBuffer, setupSweep);
  const structural = buildTier("STRUCTURAL", "Full Structural Stop", structPrice, structProtected, structTime, structSignificance, structBuffer, structSweep);

  return {
    selected: "SETUP",
    aggressive,
    setup,
    structural,
    atr14: Math.round(atr * 100) / 100,
    tickSize: tick,
  };
}
