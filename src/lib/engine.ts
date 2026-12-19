import { calculateStructuralStops, type StopLossChoices } from "./structural-stops";
import { M5, M15, type Candle, type Strike } from "./sim";
import { type InstrumentProfile, DEFAULT_PROFILE } from "./instruments";
import { entriesOpen, istMinutes } from "./session";
import { type EngineFlags, DEFAULT_FLAGS } from "./instrument-row";
import { evaluateCrudeTimeRules, type CrudeTimeState } from "./crude-time-rules";
import { findChartPatterns, type ChartPattern } from "./patterns";
import { computeVolumeProfile } from "./volume-profile";
import { detectGlobalSessions, type GlobalSessions } from "./session-liquidity";
import { evaluateReversalMachine, type ReversalState } from "./reversal-machine";
import { evaluateRotationFilter, type RotationState } from "./rotation-filter";

export const WALL_ZONE = 20;
export const SL_BUFFER = 2;
export const T1_RR = 1.5;

// ---------------- Multi-timeframe aggregation ----------------
export const M60 = 3600000;

export function toTF(candles: Candle[], tfMs: number): Candle[] {
  if (!candles.length) return [];
  const out: Candle[] = [];
  let cur: Candle | null = null;
  for (const c of candles) {
    const bucket = Math.floor(c.t / tfMs) * tfMs;
    if (!cur || cur.t !== bucket) {
      if (cur) out.push(cur);
      cur = { t: bucket, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, d: c.d ?? 0, ...(c.oi != null ? { oi: c.oi } : {}) };
    } else {
      cur.h = Math.max(cur.h, c.h);
      cur.l = Math.min(cur.l, c.l);
      cur.c = c.c;
      cur.v += c.v;
      cur.d = (cur.d ?? 0) + (c.d ?? 0);
      if (typeof c.oi === "number") cur.oi = c.oi;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export const to15m = (candles: Candle[]) => toTF(candles, M15);
export const to60m = (candles: Candle[]) => toTF(candles, M60);

// ---------------- Multi-timeframe Fair Value Gaps (FVG) ----------------
export type FVG = {
  t: number;
  low: number;
  high: number;
  kind: "BULL" | "BEAR";
  ce?: number;
  mitigated?: boolean;
  inverted?: boolean;
  tf?: "5m" | "15m" | "1h";
};

export function findFVGs(candles: Candle[], tf: "5m" | "15m" | "1h" = "15m"): FVG[] {
  const fvgs: FVG[] = [];
  for (let i = 2; i < candles.length; i++) {
    const c0 = candles[i - 2]!;
    const c2 = candles[i]!;
    if (c2.l > c0.h) {
      fvgs.push({ t: candles[i - 1]!.t, low: c0.h, high: c2.l, kind: "BULL", ce: (c0.h + c2.l) / 2, mitigated: false, inverted: false, tf });
    } else if (c2.h < c0.l) {
      fvgs.push({ t: candles[i - 1]!.t, low: c2.h, high: c0.l, kind: "BEAR", ce: (c2.h + c0.l) / 2, mitigated: false, inverted: false, tf });
    }
  }
  const lastClose = candles.at(-1)?.c;
  for (const f of fvgs) {
    if (lastClose == null) continue;
    if (f.kind === "BULL" && lastClose < f.low) f.inverted = true;
    else if (f.kind === "BEAR" && lastClose > f.high) f.inverted = true;
    else if (f.ce != null && ((f.kind === "BULL" && lastClose <= f.ce) || (f.kind === "BEAR" && lastClose >= f.ce))) f.mitigated = true;
  }
  return fvgs.slice(-8);
}

export function findFVGsTF(closed5m: Candle[]): { f5: FVG[]; f15: FVG[]; f60: FVG[]; all: FVG[] } {
  const f5 = findFVGs(closed5m, "5m");
  const f15 = findFVGs(to15m(closed5m), "15m");
  const f60 = findFVGs(to60m(closed5m), "1h");
  return { f5, f15, f60, all: [...f60, ...f15, ...f5] };
}

/** ICT Inversion FVG (IFVG) helper:
 * - BUY is supported by un-inverted BULL FVG (support) OR inverted BEAR FVG (flipped resistance to support).
 * - SELL is supported by un-inverted BEAR FVG (resistance) OR inverted BULL FVG (flipped support to resistance).
 */
export function fvgSupportsDir(f: FVG, dir: "BUY" | "SELL"): boolean {
  if (dir === "BUY") {
    return (!f.inverted && f.kind === "BULL") || (f.inverted === true && f.kind === "BEAR");
  } else {
    return (!f.inverted && f.kind === "BEAR") || (f.inverted === true && f.kind === "BULL");
  }
}

// ---------------- Multi-timeframe Session Anchors ----------------
export type SessionAnchors = {
  pdh: number | null;
  pdl: number | null;
  pdc: number | null;
  priorDay: string | null;
  sessionOpen: number | null;
  ibHigh: number | null;
  ibLow: number | null;
  vwap: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  pdRange: number | null;
  poc: number | null;
  vah: number | null;
  val: number | null;
};

export function istDay(tMs: number): string {
  const d = new Date(tMs + 330 * 60000);
  return d.toISOString().slice(0, 10);
}

export function computeAnchors(closed: Candle[], sessionOpenMin = 540, nowMs = Date.now()): SessionAnchors {
  if (!closed.length) {
    return { pdh: null, pdl: null, pdc: null, priorDay: null, sessionOpen: null, ibHigh: null, ibLow: null, vwap: null, dayHigh: null, dayLow: null, pdRange: null, poc: null, vah: null, val: null };
  }
  const todayKey = istDay(nowMs);
  const byDay = new Map<string, Candle[]>();
  for (const c of closed) {
    const k = istDay(c.t);
    const arr = byDay.get(k) ?? [];
    arr.push(c);
    byDay.set(k, arr);
  }
  const days = Array.from(byDay.keys()).sort();
  const priorDayKey = days.filter((d) => d < todayKey).pop() ?? null;
  let pdh: number | null = null;
  let pdl: number | null = null;
  let pdc: number | null = null;
  let pdRange: number | null = null;
  if (priorDayKey) {
    const pCandles = byDay.get(priorDayKey)!;
    pdh = Math.max(...pCandles.map((c) => c.h));
    pdl = Math.min(...pCandles.map((c) => c.l));
    pdc = pCandles.at(-1)?.c ?? null;
    pdRange = pdh - pdl;
  }
  const todayCandles = byDay.get(todayKey) ?? [];
  const sessionOpen = todayCandles[0]?.o ?? null;
  const dayHigh = todayCandles.length ? Math.max(...todayCandles.map((c) => c.h)) : null;
  const dayLow = todayCandles.length ? Math.min(...todayCandles.map((c) => c.l)) : null;

  const ibCandles = todayCandles.filter((c) => {
    const m = istMinutes(c.t);
    return m >= sessionOpenMin && m < sessionOpenMin + 60;
  });
  const ibHigh = ibCandles.length ? Math.max(...ibCandles.map((c) => c.h)) : null;
  const ibLow = ibCandles.length ? Math.min(...ibCandles.map((c) => c.l)) : null;

  let cumPv = 0;
  let cumV = 0;
  for (const c of todayCandles) {
    const typical = (c.h + c.l + c.c) / 3;
    cumPv += typical * c.v;
    cumV += c.v;
  }
  const vwap = cumV > 0 ? Math.round((cumPv / cumV) * 10) / 10 : null;

  const tick = sessionOpen != null && sessionOpen > 5000 ? Math.max(1, Math.round(sessionOpen / 2000)) : 0.1;
  const vp = todayCandles.length >= 3 ? computeVolumeProfile(todayCandles, tick) : null;

  return {
    pdh,
    pdl,
    pdc,
    priorDay: priorDayKey,
    sessionOpen,
    ibHigh,
    ibLow,
    vwap,
    dayHigh,
    dayLow,
    pdRange,
    poc: vp?.poc ?? null,
    vah: vp?.vah ?? null,
    val: vp?.val ?? null,
  };
}

export type TradeContext = SessionAnchors & {
  entryPrice: number;
  entryTime: number;
  setupType: string;
  grade: string;
  score: number;
  regime: string;
  bias: string;
  cvdSlope: number;
  futuresParticipation: string;
  volumeRatio: number;
};

export function anchorEvidence(dir: "BUY" | "SELL", a: SessionAnchors, price: number): string[] {
  const ev: string[] = [];
  if (a.pdh != null && a.pdl != null) {
    if (dir === "BUY" && price > a.pdh) ev.push(`Holding above Previous Day High (${a.pdh})`);
    if (dir === "SELL" && price < a.pdl) ev.push(`Trading below Previous Day Low (${a.pdl})`);
  }
  if (a.poc != null) {
    if (dir === "BUY" && price > a.poc) ev.push(`Trading above Session POC (${a.poc})`);
    if (dir === "SELL" && price < a.poc) ev.push(`Trading below Session POC (${a.poc})`);
  }
  if (a.vwap != null) {
    if (dir === "BUY" && price >= a.vwap) ev.push(`Above Intraday VWAP (${a.vwap})`);
    if (dir === "SELL" && price <= a.vwap) ev.push(`Below Intraday VWAP (${a.vwap})`);
  }
  return ev;
}

// ---------------- Chain & Bias analysis ----------------
export type ChainRow = Strike & { gex: number };

export type ChainAnalysis = {
  rows: ChainRow[];
  callWall: number;
  putWall: number;
  deltaWeightedCallWall?: number;
  deltaWeightedPutWall?: number;
  deltaWeightedWalls?: boolean;
  callWallOi: number;
  putWallOi: number;
  callWallDeltaWeightedOi?: number;
  putWallDeltaWeightedOi?: number;
  callWallOiChange: number;
  putWallOiChange: number;
  maxPain: number;
  netGex: number;
  pcr: number;
  atmIv: number;
  oiShift: number;
  spotOiShift?: number;
  oiCallWall: number;
  oiPutWall: number;
};

export function analyzeChain(chain: Strike[], spot: number, lot = 100, wallBand = 50): ChainAnalysis {
  if (!chain.length) {
    return {
      rows: [],
      netGex: 0,
      callWall: spot + 100,
      putWall: spot - 100,
      maxPain: spot,
      oiShift: 0,
      spotOiShift: 0,
      pcr: 1,
      atmIv: 20,
      oiCallWall: spot + 100,
      oiPutWall: spot - 100,
      deltaWeightedWalls: false,
      callWallOi: 0,
      putWallOi: 0,
      callWallOiChange: 0,
      putWallOiChange: 0,
    };
  }

  const rows: ChainRow[] = chain.map((s) => {
    const ceOI = s.ceOI ?? (s as unknown as { callOi?: number }).callOi ?? 0;
    const peOI = s.peOI ?? (s as unknown as { putOi?: number }).putOi ?? 0;
    const ceGamma = s.ceGamma ?? (s as unknown as { callGamma?: number }).callGamma ?? 0;
    const peGamma = s.peGamma ?? (s as unknown as { putGamma?: number }).putGamma ?? 0;
    const ceDelta = s.ceDelta ?? (s as unknown as { callDelta?: number }).callDelta;
    const peDelta = s.peDelta ?? (s as unknown as { putDelta?: number }).putDelta;
    const gex = ((ceGamma * ceOI - peGamma * peOI) * spot * spot * 0.01 * lot) / 1e7;
    return {
      ...s,
      ceOI,
      peOI,
      ...(ceDelta != null ? { ceDelta } : {}),
      ...(peDelta != null ? { peDelta } : {}),
      gex,
    };
  });

  const netGex = rows.reduce((a, r) => a + r.gex, 0);
  const oiCallWall = rows.reduce((b, r) => (r.ceOI > b.ceOI ? r : b), rows[0]!).strike;
  const oiPutWall = rows.reduce((b, r) => (r.peOI > b.peOI ? r : b), rows[0]!).strike;

  let maxCallOi = -1;
  let maxPutOi = -1;
  let maxCallDeltaOi = -1;
  let maxPutDeltaOi = -1;
  let callWall = oiCallWall;
  let putWall = oiPutWall;
  let deltaCallWall = oiCallWall;
  let deltaPutWall = oiPutWall;
  let callWallOi = 0;
  let putWallOi = 0;
  let callWallOiChange = 0;
  let putWallOiChange = 0;
  let totalCallOi = 0;
  let totalPutOi = 0;
  let minPain = Number.POSITIVE_INFINITY;
  let maxPain = spot;
  let atmDiff = Number.POSITIVE_INFINITY;
  let atmIv = 20;

  for (const s of rows) {
    const cOi = s.ceOI;
    const pOi = s.peOI;
    const cDelta = Math.abs(s.ceDelta ?? 0.5);
    const pDelta = Math.abs(s.peDelta ?? 0.5);
    const cDeltaOi = cOi * cDelta;
    const pDeltaOi = pOi * pDelta;
    totalCallOi += cOi;
    totalPutOi += pOi;

    if (cOi > maxCallOi) {
      maxCallOi = cOi;
      callWall = s.strike;
      callWallOi = cOi;
      callWallOiChange = s.ceChg ?? (s as unknown as { callOiChange?: number }).callOiChange ?? 0;
    }
    if (pOi > maxPutOi) {
      maxPutOi = pOi;
      putWall = s.strike;
      putWallOi = pOi;
      putWallOiChange = s.peChg ?? (s as unknown as { putOiChange?: number }).putOiChange ?? 0;
    }
    if (cDeltaOi > maxCallDeltaOi) {
      maxCallDeltaOi = cDeltaOi;
      deltaCallWall = s.strike;
    }
    if (pDeltaOi > maxPutDeltaOi) {
      maxPutDeltaOi = pDeltaOi;
      deltaPutWall = s.strike;
    }

    const diff = Math.abs(s.strike - spot);
    if (diff < atmDiff) {
      atmDiff = diff;
      atmIv = s.ceIv ?? s.peIv ?? (s as unknown as { callIv?: number }).callIv ?? 20;
    }

    let pain = 0;
    for (const other of rows) {
      if (other.strike < s.strike) pain += (s.strike - other.strike) * other.ceOI * lot;
      if (other.strike > s.strike) pain += (other.strike - s.strike) * other.peOI * lot;
    }
    if (pain < minPain) {
      minPain = pain;
      maxPain = s.strike;
    }
  }

  const effectiveCallWall = maxCallDeltaOi > 0 ? deltaCallWall : callWall;
  const effectivePutWall = maxPutDeltaOi > 0 ? deltaPutWall : putWall;
  const pcr = totalCallOi > 0 ? +(totalPutOi / totalCallOi).toFixed(2) : 1;
  const oiShift = rows.reduce((a, r) => a + (r.peChg ?? 0) - (r.ceChg ?? 0), 0);

  // Spot ±5 strikes (ATM ± 5 strikes) near-money delta
  let atmIdx = 0;
  let minDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const diff = Math.abs(rows[i]!.strike - spot);
    if (diff < minDistance) {
      minDistance = diff;
      atmIdx = i;
    }
  }
  const spotSlice = rows.slice(Math.max(0, atmIdx - 5), Math.min(rows.length, atmIdx + 6));
  let spotCeChg = 0;
  let spotPeChg = 0;
  for (const r of spotSlice) {
    spotCeChg += r.ceChg ?? 0;
    spotPeChg += r.peChg ?? 0;
  }
  const spotOiShift = spotPeChg - spotCeChg;

  return {
    rows,
    callWall: effectiveCallWall,
    putWall: effectivePutWall,
    deltaWeightedCallWall: deltaCallWall,
    deltaWeightedPutWall: deltaPutWall,
    deltaWeightedWalls: maxCallDeltaOi > 0 && maxPutDeltaOi > 0,
    callWallOi,
    putWallOi,
    callWallDeltaWeightedOi: maxCallDeltaOi,
    putWallDeltaWeightedOi: maxPutDeltaOi,
    callWallOiChange,
    putWallOiChange,
    maxPain,
    netGex: Math.round(netGex * 100) / 100,
    pcr,
    atmIv,
    oiCallWall,
    oiPutWall,
    oiShift,
    spotOiShift,
  };
}

export type MacroBias = { dir: "BULL" | "BEAR" | "NEUTRAL"; score: number; reasons: string[] };

export function macroBias(a: ChainAnalysis, spot: number, maxPainBand = 10): MacroBias {
  let score = 0;
  const reasons: string[] = [];

  // 1. Put-Call Ratio (Writer Positioning Floor vs Ceiling)
  if (a.pcr >= 1.15) {
    score += 1;
    reasons.push(`PCR bullish (${a.pcr}) — heavy put writer support floor`);
  } else if (a.pcr <= 0.85) {
    score -= 1;
    reasons.push(`PCR bearish (${a.pcr}) — heavy call writer overhead ceiling`);
  }

  // 2. Net OI Shift (Whole Chain: Put Writing vs Call Writing)
  if (a.oiShift > 0) {
    score += 1;
    reasons.push(`Net OI shift positive (+${a.oiShift}) — put additions exceed call additions`);
  } else if (a.oiShift < 0) {
    score -= 1;
    reasons.push(`Net OI shift negative (${a.oiShift}) — call additions exceed put additions`);
  }

  // 3. Near-Money Spot ±5 Strikes Delta (Actionable 5m Local Flow)
  const spotShift = a.spotOiShift ?? 0;
  if (spotShift > 0) {
    score += 1;
    reasons.push(`Spot ±5 strikes: net put writing (+${spotShift}) — local bullish delta`);
  } else if (spotShift < 0) {
    score -= 1;
    reasons.push(`Spot ±5 strikes: net call writing (${spotShift}) — local bearish delta`);
  }

  // 4. Wall OI Migration (Defensive vs Capitulating Writers)
  if (a.callWallOiChange > 0 && a.putWallOiChange <= 0) {
    score -= 1;
    reasons.push(`Call Wall expanding (+${a.callWallOiChange}) while Put Wall unwinds — bearish ceiling`);
  } else if (a.putWallOiChange > 0 && a.callWallOiChange <= 0) {
    score += 1;
    reasons.push(`Put Wall expanding (+${a.putWallOiChange}) while Call Wall unwinds — bullish floor`);
  }

  // 5. Price vs Institutional Walls
  if (spot > a.callWall) {
    score += 1;
    reasons.push(`Price holding above Call Wall (${a.callWall}) — bullish breakout territory`);
  } else if (spot < a.putWall) {
    score -= 1;
    reasons.push(`Price trading below Put Wall (${a.putWall}) — bearish breakdown territory`);
  }

  // 6. Net GEX (Gamma Regime context — NOT directional trend fuel)
  if (a.netGex > 0) {
    reasons.push(`Net GEX +${a.netGex} Cr — dealer long gamma dampens volatility (pin/range)`);
  } else if (a.netGex < 0) {
    reasons.push(`Net GEX ${a.netGex} Cr — dealer short gamma accelerates directional moves`);
  }

  // 7. Max Pain Magnet Context (Gravitational pull toward pain strike)
  if (spot > a.maxPain + maxPainBand) {
    reasons.push(`Spot above Max Pain (${a.maxPain}) — gravitational drag down toward pain`);
  } else if (spot < a.maxPain - maxPainBand) {
    reasons.push(`Spot below Max Pain (${a.maxPain}) — gravitational pull up toward pain`);
  }

  const dir = score >= 2 ? "BULL" : score <= -2 ? "BEAR" : "NEUTRAL";
  return { dir, score, reasons };
}

export type LocationCheck = { ok: boolean; nearWall: "CALL" | "PUT" | null; inside: FVG[]; label: string };

export function locationFilter(price: number, a: Pick<ChainAnalysis, "callWall" | "putWall">, fvgs: FVG[], wallZone = WALL_ZONE, anchors?: SessionAnchors): LocationCheck {
  const nearCall = Math.abs(price - a.callWall) <= wallZone;
  const nearPut = Math.abs(price - a.putWall) <= wallZone;
  // Recognizes both standard active FVGs and active Inversion FVGs (IFVGs)
  const inside = fvgs.filter((f) => price >= f.low && price <= f.high && (!f.mitigated || f.inverted));
  const nearPdh = anchors?.pdh != null && Math.abs(price - anchors.pdh) <= wallZone;
  const nearPdl = anchors?.pdl != null && Math.abs(price - anchors.pdl) <= wallZone;
  const ok = nearCall || nearPut || inside.length > 0 || nearPdh || nearPdl;
  const topFvg = inside[0];
  const label = nearCall ? `Near Call Wall (${a.callWall})`
    : nearPut ? `Near Put Wall (${a.putWall})`
    : nearPdh ? `Near PDH (${anchors!.pdh})`
    : nearPdl ? `Near PDL (${anchors!.pdl})`
    : topFvg ? (topFvg.inverted
        ? `Inside ${topFvg.tf ?? "15m"} IFVG (${topFvg.kind === "BULL" ? "Bearish Resistance" : "Bullish Support"})`
        : `Inside ${topFvg.tf ?? "15m"} ${topFvg.kind} FVG`)
    : "Mid-range";
  return { ok, nearWall: nearCall ? "CALL" : nearPut ? "PUT" : null, inside, label };
}

export type Swing = { i: number; t: number; price: number; kind: "H" | "L" };
export type StructEvent = { i: number; t: number; type: "CHoCH" | "BOS"; dir: "BULL" | "BEAR"; level: number; price: number };
export type StructureEvent = StructEvent;
export function marketStructure(candles: Candle[]): { swings: Swing[]; events: StructEvent[]; trend: "BULL" | "BEAR" | "CHOP" } {
  const swings: Swing[] = [];
  for (let i = 2; i < candles.length - 2; i++) {
    const c = candles[i]!;
    if (c.h > candles[i - 1]!.h && c.h > candles[i - 2]!.h && c.h > candles[i + 1]!.h && c.h > candles[i + 2]!.h) {
      swings.push({ i, t: c.t, price: c.h, kind: "H" });
    }
    if (c.l < candles[i - 1]!.l && c.l < candles[i - 2]!.l && c.l < candles[i + 1]!.l && c.l < candles[i + 2]!.l) {
      swings.push({ i, t: c.t, price: c.l, kind: "L" });
    }
  }
  const events: StructEvent[] = [];
  let lastH: Swing | null = null;
  let lastL: Swing | null = null;
  let trend: "BULL" | "BEAR" | "CHOP" = "CHOP";

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const newSwings = swings.filter((s) => s.i === i);
    for (const s of newSwings) {
      if (s.kind === "H") lastH = s;
      if (s.kind === "L") lastL = s;
    }
    if (lastH && c.c > lastH.price && lastH.i < i) {
      events.push({ i, t: c.t, type: trend === "BEAR" ? "CHoCH" : "BOS", dir: "BULL", level: lastH.price, price: lastH.price });
      trend = "BULL";
      lastH = null;
    } else if (lastL && c.c < lastL.price && lastL.i < i) {
      events.push({ i, t: c.t, type: trend === "BULL" ? "CHoCH" : "BOS", dir: "BEAR", level: lastL.price, price: lastL.price });
      trend = "BEAR";
      lastL = null;
    }
  }
  return { swings, events, trend };
}

export function cvdSeries(candles: Candle[]): number[] {
  const out: number[] = [];
  let sum = 0;
  for (const c of candles) {
    const range = Math.max(1e-9, c.h - c.l);
    const buyFrac = (c.c - c.l) / range;
    const delta = (2 * buyFrac - 1) * c.v;
    sum += delta;
    out.push(sum);
  }
  return out;
}

export function slope(arr: number[], n = 5): number {
  if (arr.length < n) return 0;
  const slice = arr.slice(-n);
  const xMean = (n - 1) / 2;
  const yMean = slice.reduce((a, b) => a + b, 0) / n;
  let num = 0; let den = 0;
  for (let i = 0; i < n; i++) { num += (i - xMean) * (slice[i]! - yMean); den += (i - xMean) ** 2; }
  return den ? num / den : 0;
}

export type Signal = {
  id: string;
  dir: "BUY" | "SELL";
  entry: number;
  sl: number;
  t1: number;
  t2: number;
  risk: number;
  rrT1: number;
  rrT2: number;
  setup: string;
  setupType?: SetupType;
  confidence?: number;
  grade?: "A+" | "AAA+";
  evidence?: string[];
  instrument?: string;
  contextAtEntry?: SessionAnchors;
  slBuffer?: number;
  stops?: StopLossChoices; 
};

export type SetupType =
  | "CALL_WALL_SQUEEZE_BREAKOUT"
  | "PUT_WALL_BREAKDOWN"
  | "CALL_WALL_BREAKOUT_RETEST"
  | "PUT_WALL_BREAKDOWN_RETEST"
  | "DEFENDED_CALL_WALL_REVERSAL"
  | "DEFENDED_PUT_WALL_REVERSAL"
  | "FVG_CONTINUATION"
  | "STRUCTURE_CONTINUATION"
  | "PATTERN_FIB_BREAKOUT"
  | "SESSION_ABSORPTION_REVERSAL";

export type SetupCandidate = {
  setupType: SetupType;
  dir: "BUY" | "SELL";
  score: number;
  grade: "AAA" | "A+" | "B" | "WATCH";
  qualifies: boolean;
  evidence: string[];
  blockers: string[];
};

export function buildSignal(
  dir: "BUY" | "SELL",
  entry: number,
  swings: Swing[],
  fvgs: FVG[],
  a: Pick<ChainAnalysis, "callWall" | "putWall" | "maxPain">,
  setup: string,
  metadata: Partial<Pick<Signal, "setupType" | "confidence" | "grade" | "evidence" | "instrument" | "contextAtEntry">> = {},
  limits: { slBuffer: number; minRisk: number; maxRisk: number } = { slBuffer: SL_BUFFER, minRisk: 4, maxRisk: 60 },
  /** stopAnchor replaces the swing pivot (FVG/impulse/Fib stop); t2 overrides the T2 target. */
  override: { stopAnchor?: number | undefined; t2?: number | undefined } = {},
): Signal | null {
  const bull = dir === "BUY";
  const recentSwing = [...swings].reverse().find((s) => (bull ? s.kind === "L" && s.price < entry : s.kind === "H" && s.price > entry));
  const pivot = override.stopAnchor ?? (recentSwing ? recentSwing.price : bull ? entry - 15 : entry + 15);
  const rawRisk = bull ? entry - pivot + limits.slBuffer : pivot - entry + limits.slBuffer;
  const risk = Math.min(limits.maxRisk, Math.max(limits.minRisk, Math.round(rawRisk * 10) / 10));
  const sl = Math.round((bull ? entry - risk : entry + risk) * 10) / 10;
  const oppWall = bull ? a.callWall : a.putWall;
  const wallDist = Math.abs(oppWall - entry);
  const t1 = Math.round((bull ? entry + Math.max(risk * T1_RR, Math.min(risk * 2, wallDist > risk ? wallDist : risk * T1_RR)) : entry - Math.max(risk * T1_RR, Math.min(risk * 2, wallDist > risk ? wallDist : risk * T1_RR))) * 10) / 10;
  const t2 = override.t2 != null && (bull ? override.t2 > t1 : override.t2 < t1) ? Math.round(override.t2 * 10) / 10 : Math.round((bull ? Math.max(t1 + risk, a.maxPain > entry ? a.maxPain : entry + risk * 2.5) : Math.min(t1 - risk, a.maxPain < entry ? a.maxPain : entry - risk * 2.5)) * 10) / 10;
  const rrT1 = Math.round((Math.abs(t1 - entry) / risk) * 10) / 10;
  const rrT2 = Math.round((Math.abs(t2 - entry) / risk) * 10) / 10;
  // Section 9: 3-Tier Structural Stop Loss Engine
  const stops = calculateStructuralStops(dir, entry, swings.map(() => ({}) as unknown as Candle), swings, [], fvgs, DEFAULT_PROFILE, t1, t2, override.stopAnchor);

  return {
    id: `${Date.now()}-${dir}`,
    dir,
    entry,
    sl,
    t1,
    t2,
    risk,
    rrT1,
    rrT2,
    setup,
    ...(metadata.setupType ? { setupType: metadata.setupType } : {}),
    ...(metadata.confidence ? { confidence: metadata.confidence } : {}),
    ...(metadata.grade ? { grade: metadata.grade } : {}),
    ...(metadata.evidence ? { evidence: metadata.evidence } : {}),
    ...(metadata.instrument ? { instrument: metadata.instrument } : {}),
    ...(metadata.contextAtEntry ? { contextAtEntry: metadata.contextAtEntry } : {}),
    slBuffer: limits.slBuffer,
  };
}

// ---------------- Engine Evaluator ----------------
export const STRUCTURE_RECENCY_BARS = 6;
export function evaluate(
  closed: Candle[],
  chain: Strike[],
  profile: InstrumentProfile = DEFAULT_PROFILE,
  now = Date.now(),
  flags: EngineFlags = DEFAULT_FLAGS,
) {
  const P = profile;
  const last = closed[closed.length - 1]!;
  const price = last.c;
  const analysis = analyzeChain(chain, price, P.lot, P.wallOiBand);
  const bias = macroBias(analysis, price, P.maxPainBand);
  const anchors = computeAnchors(closed, P.sessionOpenMin, now);
  const { f15, f60, all: fvgs } = findFVGsTF(closed);
  const loc = locationFilter(price, analysis, fvgs, P.wallZone, anchors);
  const ms15 = marketStructure(to15m(closed));
  const ms60 = marketStructure(to60m(closed));
  const trend15 = ms15.trend;
  const trend60 = ms60.trend;

  // Strict intraday desk: no fresh entries in the last 50 minutes of the session.
  const canEnter = entriesOpen(P.id, now);
  const ms = marketStructure(closed);
  // Structure events stay valid for 6 closed bars (30 min) so slow FVG/wall retests still qualify.
  const recentEvents = ms.events.filter((e) => e.i >= Math.max(0, closed.length - STRUCTURE_RECENCY_BARS));
  const trigger = recentEvents.at(-1) ?? null;
  const cvd = cvdSeries(closed);
  const cvdSlope = slope(cvd);
  const previous = closed.at(-2) ?? last;

  // Volume & Participation
  const priorVolumes = closed.slice(-21, -1).map((c) => c.v).filter((v) => v > 0);
  const averageVolume = priorVolumes.length ? priorVolumes.reduce((sum, v) => sum + v, 0) / priorVolumes.length : 0;
  const volumeRatio = averageVolume > 0 ? last.v / averageVolume : 1;
  const volumeExpansion = volumeRatio >= 1.25;
  const previousOiCandle = [...closed.slice(0, -1)].reverse().find((c) => typeof c.oi === "number" && Number.isFinite(c.oi));
  const currentOi = typeof last.oi === "number" && Number.isFinite(last.oi) ? last.oi : null;
  const futuresOiChange = currentOi != null && previousOiCandle?.oi != null ? currentOi - previousOiCandle.oi : null;
  const futuresPriceChange = last.c - previous.c;
  const futuresParticipation = futuresOiChange == null ? "UNAVAILABLE" as const
    : futuresOiChange > 0 && futuresPriceChange > 0 ? "LONG_BUILDUP" as const
    : futuresOiChange > 0 && futuresPriceChange < 0 ? "SHORT_BUILDUP" as const
    : futuresOiChange < 0 && futuresPriceChange > 0 ? "SHORT_COVERING" as const
    : futuresOiChange < 0 && futuresPriceChange < 0 ? "LONG_UNWINDING" as const
    : "FLAT" as const;

  // Dynamic ATR Stop Sizing
  let effectiveSlBuffer = P.slBuffer;
  if (flags.dynamicAtr && closed.length >= P.atrPeriod) {
    const trs = closed.slice(-P.atrPeriod).map((c, idx, arr) => {
      const prev = idx > 0 ? arr[idx - 1] : c;
      return Math.max(c.h - c.l, Math.abs(c.h - prev!.c), Math.abs(c.l - prev!.c));
    });
    const atr = trs.reduce((a, b) => a + b, 0) / trs.length;
    effectiveSlBuffer = Math.max(P.slBuffer, Math.round(atr * 0.25 * 10) / 10);
  }

  // Session window check
  const minNow = istMinutes(now);

  // Section 14: Custom Fixed-Time Market Rules (strictly for MCX Crude Oil)
  const crudeTime: CrudeTimeState | null =
    P.id === "CRUDEOIL" ? evaluateCrudeTimeRules(closed, now) : null;

  // Section 7: Consolidation and Directional Efficiency Rotation Filter
  const rotation: RotationState = evaluateRotationFilter(closed, { vwap: anchors.vwap, poc: anchors.poc }, P);

  const inPrimeWindow = !flags.sessionWindows || !P.primeWindows || !P.primeWindows.length
    ? true
    : P.primeWindows.some(([s, e]) => minNow >= s && minNow <= e);

  // Multi-strike Writer Migration check
  const hasWriterMigration = (dir: "BUY" | "SELL") => {
    if (!flags.strikeMigration || chain.length < 3) return false;
    if (dir === "BUY") {
      return analysis.callWallOiChange < 0 && chain.some((s) => s.strike > analysis.callWall && (s.ceChg ?? (s as unknown as { callOiChange?: number }).callOiChange ?? 0) > 0);
    } else {
      return analysis.putWallOiChange < 0 && chain.some((s) => s.strike < analysis.putWall && (s.peChg ?? (s as unknown as { putOiChange?: number }).putOiChange ?? 0) > 0);
    }
  };

  // Expiry Gamma dynamics
  const isExpiryWindow = () => {
    if (!flags.expiryGamma) return false;
    const ist = new Date(now + 330 * 60000);
    const day = ist.getUTCDay();
    const isExpiryDay = (P.exchange === "NSE" && day === 4) || (P.exchange === "MCX" && day === 5);
    return isExpiryDay && minNow >= 780; // After 13:00 IST
  };

  // 1. Wall proximity threshold: maximum points price is allowed to be past a wall
  const maxWallDistance = Math.max(P.wallZone * 1.5, P.overextendPts || P.wallZone * 1.5, P.maxRisk);
  const nearCall = Math.abs(last.c - analysis.callWall) <= P.wallZone;
  const nearPut = Math.abs(last.c - analysis.putWall) <= P.wallZone;

  // 2. Proximity gates: price must be fresh and within maxWallDistance from the wall
  const inCallBreakoutZone = last.c > analysis.callWall && last.c <= analysis.callWall + maxWallDistance;
  const inPutBreakdownZone = last.c < analysis.putWall && last.c >= analysis.putWall - maxWallDistance;

  const crossedCallWall = closed.slice(-6).some((c, i, a) => {
    const before = i === 0 ? closed[Math.max(0, closed.length - 7)] : a[i - 1];
    return before != null && before.c <= analysis.callWall && c.c > analysis.callWall;
  });
  const crossedPutWall = closed.slice(-6).some((c, i, a) => {
    const before = i === 0 ? closed[Math.max(0, closed.length - 7)] : a[i - 1];
    return before != null && before.c >= analysis.putWall && c.c < analysis.putWall;
  });
  const hasRecentStructure = (dir: "BUY" | "SELL") => recentEvents.some((event) => (dir === "BUY" ? event.dir === "BULL" : event.dir === "BEAR"));

  // 3. Wall Breakout / Breakdown only fire if price is strictly in the proximity zone
  const bullBreakout = inCallBreakoutZone && (crossedCallWall || (hasRecentStructure("BUY") && nearCall));
  const bearBreakdown = inPutBreakdownZone && (crossedPutWall || (hasRecentStructure("SELL") && nearPut));
  const bullRetest = !bullBreakout && inCallBreakoutZone && last.l <= analysis.callWall + P.retestBand && closed.slice(-7, -1).some((c) => c.c > analysis.callWall);
  const bearRetest = !bearBreakdown && inPutBreakdownZone && last.h >= analysis.putWall - P.retestBand && closed.slice(-7, -1).some((c) => c.c < analysis.putWall);
  const callRejection = last.h >= analysis.callWall && last.c < analysis.callWall && last.c < last.o;
  const putRejection = last.l <= analysis.putWall && last.c > analysis.putWall && last.c > last.o;
  const wallsOverlap = Math.abs(analysis.callWall - analysis.putWall) <= P.overlapBand;
  const candidates: SetupCandidate[] = [];

  const htfCtx = (dir: "BUY" | "SELL") => {
    const want = dir === "BUY" ? "BULL" : "BEAR";
    const opp = dir === "BUY" ? "BEAR" : "BULL";
    let adj = 0;
    const ev: string[] = [];
    const bl: string[] = [];
    if (trend60 === want) { adj += 4; ev.push("1h structure aligned"); }
    else if (trend60 === opp) { adj -= 4; bl.push("1h structure against"); }
    if (trend15 === want) { adj += 4; ev.push("15m structure aligned"); }
    else if (trend15 === opp) { adj -= 4; bl.push("15m structure against"); }
    const h1 = f60.find((f) => !f.inverted && f.kind === want && price >= f.low && price <= f.high);
    if (h1) { adj += 5; ev.push(`Inside 1h ${want} FVG ${Math.round(h1.low)}–${Math.round(h1.high)}`); }
    const blocking = f60.find((f) => !f.inverted && f.kind === opp && price >= f.low && price <= f.high);
    if (blocking) { adj -= 5; bl.push(`Inside opposing 1h ${opp} FVG`); }
    return { adj, ev, bl };
  };

  const stopAnchors = new Map<string, number>();
  const dynamicStop = (dir: "BUY" | "SELL"): number | null => {
    const f = loc.inside.find((x) => fvgSupportsDir(x, dir));
    if (f) return dir === "BUY" ? f.low : f.high;
    const impulse = closed.slice(-3);
    if (!impulse.length) return null;
    return dir === "BUY" ? Math.min(...impulse.map((c) => c.l)) : Math.max(...impulse.map((c) => c.h));
  };

  // Classical patterns (5m completed, 15m forming/confirmed) with Fibonacci confirmation.
  const c15 = to15m(closed);
  const patterns: ChartPattern[] = [
    ...findChartPatterns(closed, ms.swings, "5m"),
    ...findChartPatterns(c15, ms15.swings, "15m"),
  ];
  const patternLevels = new Map<string, { stopAnchor: number; t2: number }>();

  // Global Session Liquidity & 4-Stage Reversal State Machine
  const sessions = detectGlobalSessions(closed);
  const reversal = evaluateReversalMachine(closed, chain, sessions, anchors, P);

  const addCandidate = (setupType: SetupType, dir: "BUY" | "SELL", score: number, evidence: string[], blockers: string[]) => {
    const htf = htfCtx(dir);
    let adjusted = score + htf.adj;
    const extraEv: string[] = [];
    const extraBl: string[] = [];
    let disqualified = false;

    // Section 7: Directional Efficiency & Rotation Filter Guard
    if (
      rotation.isRotating &&
      rotation.inMiddleOfRange &&
      setupType !== "CALL_WALL_SQUEEZE_BREAKOUT" &&
      setupType !== "PUT_WALL_BREAKDOWN"
    ) {
      disqualified = true;
      extraBl.push(
        `Disqualified: Market in ${rotation.classification.replaceAll("_", " ")} (${Math.round(rotation.efficiency * 100)}% efficiency) — price in middle 40% of range [${rotation.rangeLow} - ${rotation.rangeHigh}]`
      );
    }

    // 1. OPPOSING 1H FVG ROADBLOCK GUARD (Kills Gold Trade 1)
    if (htf.bl.some((b) => b.includes("Inside opposing 1h"))) {
      disqualified = true;
      extraBl.push(`Disqualified: Sitting directly inside opposing 1h ${dir === "BUY" ? "Bearish" : "Bullish"} FVG roadblock`);
    }

    // 2. HIGHER TIMEFRAME 1H STRUCTURE GUARD (Enforced for ALL setups including reversals)
    const oppTrend = dir === "BUY" ? "BEAR" : "BULL";
    if (trend60 === oppTrend) {
      disqualified = true;
      extraBl.push(`Disqualified: Higher timeframe (1h) macro structure is ${trend60}`);
    }

    // Section 14 Crude Oil Exclusion & Bias Guards
    if (crudeTime) {
      if (crudeTime.inExclusionWindow) {
        extraBl.push(`Disqualified: ${crudeTime.exclusionReason}`);
      }
      if (crudeTime.bias !== "NEUTRAL") {
        const expectedDir = crudeTime.bias === "BULL" ? "BUY" : "SELL";
        if (dir === expectedDir) {
          extraEv.push(`Aligned with Crude ${crudeTime.activeReference?.timeStr} break (${crudeTime.bias} bias)`);
          adjusted += 10;
        } else {
          extraBl.push(`Disqualified: Fights Crude ${crudeTime.activeReference?.timeStr} bias (${crudeTime.bias})`);
        }
      }
    }

    // 3. INTRADAY VWAP INVENTORY GUARD (Kills Gold Trade 2)
    if (anchors.vwap != null && setupType !== "DEFENDED_CALL_WALL_REVERSAL" && setupType !== "DEFENDED_PUT_WALL_REVERSAL" && setupType !== "SESSION_ABSORPTION_REVERSAL") {
      if (dir === "SELL" && price > anchors.vwap + P.wallZone * 0.5) {
        disqualified = true;
        extraBl.push(`Disqualified: Price (+${Math.round(price - anchors.vwap)} pts) is above intraday VWAP (${anchors.vwap})`);
      } else if (dir === "BUY" && price < anchors.vwap - P.wallZone * 0.5) {
        disqualified = true;
        extraBl.push(`Disqualified: Price (-${Math.round(anchors.vwap - price)} pts) is below intraday VWAP (${anchors.vwap})`);
      }
    }

    // 4. OPENING 15-MINUTE PRICE DISCOVERY COOLDOWN (Kills Gold Trade 3)
    const isOpeningDiscovery = minNow < P.sessionStart + 15;
    if (isOpeningDiscovery && setupType !== "DEFENDED_CALL_WALL_REVERSAL" && setupType !== "DEFENDED_PUT_WALL_REVERSAL" && setupType !== "SESSION_ABSORPTION_REVERSAL") {
      disqualified = true;
      extraBl.push("Disqualified: Session opening 15-minute price discovery cooldown");
    }

    // 5. ANTI-CHASE PIVOT DISTANCE GUARD (Kills 250-point max stop loss traps)
    const recentPivot = [...ms.swings].reverse().find((s) => (dir === "BUY" ? s.kind === "L" && s.price < price : s.kind === "H" && s.price > price));
    if (setupType !== "PATTERN_FIB_BREAKOUT" && setupType !== "SESSION_ABSORPTION_REVERSAL" && recentPivot) {
      const rawDistance = dir === "BUY" ? price - recentPivot.price : recentPivot.price - price;
      const alt = dynamicStop(dir);
      const altDistance = alt == null ? Infinity : dir === "BUY" ? price - alt : alt - price;
      if (rawDistance + P.slBuffer >= P.maxRisk * 0.85 && altDistance > 0 && altDistance + P.slBuffer < P.maxRisk * 0.85) {
        stopAnchors.set(`${setupType}:${dir}`, alt!);
        extraEv.push(`Dynamic stop at FVG/impulse ${alt} (swing pivot ${Math.round(rawDistance)} pts away)`);
      } else if (rawDistance + P.slBuffer >= P.maxRisk * 0.85) {
        disqualified = true;
        extraBl.push(`Disqualified: Entry overextended (${Math.round(rawDistance)} pts from swing pivot) — await pullback`);
      }
    }

    // 6. AUCTION MARKET & ROTATION BOUNDARY GUARD ("Don't Sell the Floor / Buy the Ceiling")
    if (anchors.dayHigh != null && anchors.dayLow != null) {
      const sessionRange = anchors.dayHigh - anchors.dayLow;
      const floorThreshold = anchors.dayLow + Math.max(P.wallZone, sessionRange * 0.15);
      const ceilingThreshold = anchors.dayHigh - Math.max(P.wallZone, sessionRange * 0.15);

      if (dir === "SELL" && price <= floorThreshold && setupType !== "PUT_WALL_BREAKDOWN" && setupType !== "SESSION_ABSORPTION_REVERSAL" && volumeRatio < 1.75) {
        disqualified = true;
        extraBl.push(
          `Disqualified: Selling into session floor / VAL exhaustion (${Math.round(price - anchors.dayLow)} pts from Day Low ${anchors.dayLow}) — await breakout volume expansion (>=1.75x)`
        );
      }
      if (dir === "BUY" && price >= ceilingThreshold && setupType !== "CALL_WALL_SQUEEZE_BREAKOUT" && setupType !== "SESSION_ABSORPTION_REVERSAL" && volumeRatio < 1.75) {
        disqualified = true;
        extraBl.push(
          `Disqualified: Buying into session ceiling / VAH exhaustion (${Math.round(anchors.dayHigh - price)} pts from Day High ${anchors.dayHigh}) — await breakout volume expansion (>=1.75x)`
        );
      }
    }

    if (flags.sessionWindows) {
      if (inPrimeWindow) { adjusted += 3; extraEv.push("Prime session window active"); }
      else { adjusted -= 8; extraBl.push("Outside prime session window (lunch chop / off-hours)"); }
    }
    if (hasWriterMigration(dir)) { adjusted += 6; extraEv.push("Multi-strike writer migration confirmed"); }
    if (isExpiryWindow()) { adjusted += 5; extraEv.push("0DTE expiry gamma squeeze active"); }

    const finalScore = Math.max(0, Math.min(99, adjusted));
    const qualifies = !disqualified && finalScore >= 70 && (hasRecentStructure(dir) || setupType === "PATTERN_FIB_BREAKOUT" || setupType === "SESSION_ABSORPTION_REVERSAL");
    const grade: "AAA" | "A+" | "B" | "WATCH" =
      finalScore >= 82 && volumeExpansion && (futuresParticipation === "LONG_BUILDUP" || futuresParticipation === "SHORT_COVERING" || futuresParticipation === "SHORT_BUILDUP" || futuresParticipation === "LONG_UNWINDING")
        ? "AAA"
        : qualifies
          ? "A+"
          : finalScore >= 60
            ? "B"
            : "WATCH";

    candidates.push({
      setupType,
      dir,
      score: finalScore,
      grade,
      qualifies,
      evidence: [...evidence, ...htf.ev, ...extraEv],
      blockers: [...blockers, ...htf.bl, ...extraBl],
    });
  };

  const callDelta = cvdSlope > 0;
  const bearDelta = cvdSlope < 0;
  const oiSupports = (dir: "BUY" | "SELL") => dir === "BUY" ? futuresParticipation === "LONG_BUILDUP" || futuresParticipation === "SHORT_COVERING" : futuresParticipation === "SHORT_BUILDUP" || futuresParticipation === "LONG_UNWINDING";
  const advisory = (dir: "BUY" | "SELL") => dir === "BUY" ? (bias.dir === "BULL" ? 10 : bias.dir === "BEAR" ? -8 : 0) : (bias.dir === "BEAR" ? 10 : bias.dir === "BULL" ? -8 : 0);
  const wallDataBonus = analysis.deltaWeightedWalls ? 6 : 0;

  if (bullBreakout) {
    addCandidate("CALL_WALL_SQUEEZE_BREAKOUT", "BUY", 18 + 20 + (callDelta ? 15 : 0) + (volumeExpansion ? 12 : 0) + (oiSupports("BUY") ? 12 : 0) + (analysis.callWallOiChange < 0 ? 8 : 0) + advisory("BUY") + wallDataBonus,
      ["Price broke above Call Wall", ...(crossedCallWall ? ["Direct 5m breakout candle through wall"] : ["Recent bullish CHoCH/BOS above wall"]), ...(callDelta ? ["CVD proxy slope positive"] : []), ...(volumeExpansion ? ["Volume expansion >= 1.25x average"] : []), ...(oiSupports("BUY") ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : []), ...(analysis.callWallOiChange < 0 ? ["Call wall OI unwinding"] : [])],
      [...(callDelta ? [] : ["CVD slope is not yet positive"]), ...(volumeExpansion ? [] : ["Awaiting volume expansion"])]);
  }
  if (bearBreakdown) {
    addCandidate("PUT_WALL_BREAKDOWN", "SELL", 18 + 20 + (bearDelta ? 15 : 0) + (volumeExpansion ? 12 : 0) + (oiSupports("SELL") ? 12 : 0) + (analysis.putWallOiChange < 0 ? 8 : 0) + advisory("SELL") + wallDataBonus,
      ["Price broke below Put Wall", ...(crossedPutWall ? ["Direct 5m breakdown candle through wall"] : ["Recent bearish CHoCH/BOS below wall"]), ...(bearDelta ? ["CVD proxy slope negative"] : []), ...(volumeExpansion ? ["Volume expansion >= 1.25x average"] : []), ...(oiSupports("SELL") ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : []), ...(analysis.putWallOiChange < 0 ? ["Put wall OI unwinding"] : [])],
      [...(bearDelta ? [] : ["CVD slope is not yet negative"]), ...(volumeExpansion ? [] : ["Awaiting volume expansion"])]);
  }
  if (bullRetest) {
    addCandidate("CALL_WALL_BREAKOUT_RETEST", "BUY", 16 + 20 + (callDelta ? 15 : 0) + (hasRecentStructure("BUY") ? 12 : 0) + (volumeExpansion ? 10 : 0) + (oiSupports("BUY") ? 10 : 0) + advisory("BUY") + wallDataBonus,
      ["Price retested broken Call Wall zone", ...(hasRecentStructure("BUY") ? ["Bullish 5m structure confirmation"] : []), ...(callDelta ? ["CVD proxy slope positive"] : []), ...(volumeExpansion ? ["Volume expansion >= 1.25x average"] : []), ...(oiSupports("BUY") ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : [])],
      [...(hasRecentStructure("BUY") ? [] : ["Awaiting aligned 5m CHoCH/BOS confirmation"])]);
  }
  if (bearRetest) {
    addCandidate("PUT_WALL_BREAKDOWN_RETEST", "SELL", 16 + 20 + (bearDelta ? 15 : 0) + (hasRecentStructure("SELL") ? 12 : 0) + (volumeExpansion ? 10 : 0) + (oiSupports("SELL") ? 10 : 0) + advisory("SELL") + wallDataBonus,
      ["Price retested broken Put Wall zone", ...(hasRecentStructure("SELL") ? ["Bearish 5m structure confirmation"] : []), ...(bearDelta ? ["CVD proxy slope negative"] : []), ...(volumeExpansion ? ["Volume expansion >= 1.25x average"] : []), ...(oiSupports("SELL") ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : [])],
      [...(hasRecentStructure("SELL") ? [] : ["Awaiting aligned 5m CHoCH/BOS confirmation"])]);
  }
  if (nearCall && (callRejection || bias.dir === "BEAR")) {
    addCandidate("DEFENDED_CALL_WALL_REVERSAL", "SELL", 16 + 18 + (bearDelta ? 15 : 0) + (hasRecentStructure("SELL") ? 15 : 0) + (volumeExpansion ? 8 : 0) + (oiSupports("SELL") ? 8 : 0) + advisory("SELL") + wallDataBonus,
      ["Price is rejecting Call Wall resistance", ...(hasRecentStructure("SELL") ? ["Bearish 5m CHoCH/BOS trigger"] : []), ...(bearDelta ? ["CVD proxy confirms absorption / selling"] : []), ...(oiSupports("SELL") ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : [])],
      [...(hasRecentStructure("SELL") ? [] : ["Awaiting bearish 5m CHoCH/BOS trigger"])]);
  }
  if (nearPut && (putRejection || bias.dir === "BULL")) {
    addCandidate("DEFENDED_PUT_WALL_REVERSAL", "BUY", 16 + 18 + (callDelta ? 15 : 0) + (hasRecentStructure("BUY") ? 15 : 0) + (volumeExpansion ? 8 : 0) + (oiSupports("BUY") ? 8 : 0) + advisory("BUY") + wallDataBonus,
      ["Price is defending Put Wall support", ...(hasRecentStructure("BUY") ? ["Bullish 5m CHoCH/BOS trigger"] : []), ...(callDelta ? ["CVD proxy confirms absorption / buying"] : []), ...(oiSupports("BUY") ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : [])],
      [...(hasRecentStructure("BUY") ? [] : ["Awaiting bullish 5m CHoCH/BOS trigger"])]);
  }

  const directionEvent = recentEvents.at(-1);
  if (loc.inside.length && directionEvent) {
    const dir = directionEvent.dir === "BULL" ? "BUY" : "SELL";
    const matchingFvg = loc.inside.find((f) => fvgSupportsDir(f, dir));
    if (matchingFvg) {
      const cvdAligned = dir === "BUY" ? callDelta : bearDelta;
      const fvgLabel = matchingFvg.inverted
        ? `${matchingFvg.kind === "BULL" ? "Bearish" : "Bullish"} ${matchingFvg.tf ?? "15m"} IFVG`
        : `${matchingFvg.kind} ${matchingFvg.tf ?? "15m"} FVG`;
      addCandidate("FVG_CONTINUATION", dir, 12 + 20 + (cvdAligned ? 15 : 0) + (volumeExpansion ? 10 : 0) + (oiSupports(dir) ? 10 : 0) + advisory(dir) + wallDataBonus,
        [`Price is inside a ${fvgLabel}`, `Recent ${directionEvent.dir.toLowerCase()} 5m CHoCH/BOS`, ...(cvdAligned ? ["CVD proxy aligned"] : []), ...(oiSupports(dir) ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : [])], futuresOiChange == null ? ["Futures OI unavailable"] : []);
    }
  }

  if (directionEvent && loc.ok && !bullBreakout && !bearBreakdown && !bullRetest && !bearRetest && !callRejection && !putRejection) {
    const dir = directionEvent.dir === "BULL" ? "BUY" : "SELL";
    const opposingFvg = loc.inside.find((f) => !f.inverted && (dir === "BUY" ? f.kind === "BEAR" : f.kind === "BULL"));
    if (!opposingFvg) {
      addCandidate("STRUCTURE_CONTINUATION", dir, 12 + 20 + 15 + (volumeExpansion ? 10 : 0) + (oiSupports(dir) ? 10 : 0) + advisory(dir) + wallDataBonus,
        [`Recent ${directionEvent.dir.toLowerCase()} 5m CHoCH/BOS`, `At a wall/FVG location: ${loc.label}`, "CVD proxy aligned with structure", ...(oiSupports(dir) ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : [])], futuresOiChange == null ? ["Futures OI unavailable"] : []);
    }
  }

  // PATTERN_FIB_BREAKOUT: a 5m pattern whose fresh close broke its 61.8% retracement.
  for (const p of patterns.filter((x) => x.tf === "5m" && x.status === "CONFIRMED")) {
    const dir = p.dir;
    const htfPattern = patterns.find((x) => x.tf === "15m" && x.dir === dir);
    let stop = p.fib.f382;
    const pivot = [...ms.swings].reverse().find((s) => (dir === "BUY" ? s.kind === "L" && s.price < price : s.kind === "H" && s.price > price));
    if (pivot && (dir === "BUY" ? pivot.price > stop : pivot.price < stop)) stop = pivot.price;
    const riskPts = (dir === "BUY" ? price - stop : stop - price) + effectiveSlBuffer;
    const blockers: string[] = [];
    let base = 14 + 20 + 15;
    if (riskPts <= 0 || riskPts > P.maxRisk) { blockers.push(`Disqualified: Fib stop risk ${Math.round(riskPts)} pts exceeds max ${P.maxRisk}`); base = 0; }
    const cvdOk = dir === "BUY" ? cvdSlope > 0 : cvdSlope < 0;
    const name = p.kind.replaceAll("_", " ").toLowerCase();
    patternLevels.set(dir, { stopAnchor: stop, t2: p.fib.ext200 });
    addCandidate("PATTERN_FIB_BREAKOUT", dir, base + (htfPattern ? 10 : 0) + (cvdOk ? 8 : 0) + (volumeExpansion ? 8 : 0) + (oiSupports(dir) ? 8 : 0) + advisory(dir) + wallDataBonus,
      [`5m ${name} confirmed: close broke 61.8% Fib ${p.fib.f618}`, `Fib SL ${stop} · 200% target ${p.fib.ext200}`, ...(htfPattern ? [`15m ${htfPattern.kind.replaceAll("_", " ").toLowerCase()} ${htfPattern.status.toLowerCase()}`] : []), ...(cvdOk ? ["CVD proxy aligned"] : []), ...(volumeExpansion ? ["Volume expansion >= 1.25x average"] : [])],
      [...blockers, ...(htfPattern ? [] : ["No matching 15m pattern yet"])]);
  }

  // SESSION_ABSORPTION_REVERSAL: 4-stage institutional liquidity sweep + absorption + reclaim
  if (reversal.isQualified && reversal.reversalSignal) {
    const revSig = reversal.reversalSignal;
    addCandidate(
      "SESSION_ABSORPTION_REVERSAL",
      revSig.dir,
      reversal.confidenceScore ?? 90,
      revSig.evidence,
      []
    );
  }
  candidates.sort((a, b) => b.score - a.score);
  const bestCandidate = candidates.find((candidate) => candidate.qualifies && candidate.score >= 70);
  let signal: Signal | null = null;
  if (bestCandidate && canEnter) {
    const grade: "A+" | "AAA+" = bestCandidate.grade.startsWith("AAA") ? "AAA+" : "A+";
    signal = buildSignal(
      bestCandidate.dir,
      price,
      ms.swings,
      fvgs,
      analysis,
      `${P.label} · ${bestCandidate.setupType.replaceAll("_", " ")} · ${bestCandidate.grade} confluence`,
      {
        setupType: bestCandidate.setupType,
        confidence: bestCandidate.score,
        grade,
        evidence: [...bestCandidate.evidence, ...anchorEvidence(bestCandidate.dir, anchors, price)],
        instrument: P.id,
        contextAtEntry: anchors,
      },
      { slBuffer: effectiveSlBuffer, minRisk: P.minRisk, maxRisk: P.maxRisk },
      bestCandidate.setupType === "PATTERN_FIB_BREAKOUT"
        ? patternLevels.get(bestCandidate.dir) ?? {}
        : { stopAnchor: stopAnchors.get(`${bestCandidate.setupType}:${bestCandidate.dir}`) },
    );
  }

  // Precedence: Breakouts & Breakdowns override Wall Compression.
  // Compression only applies when walls are adjacent/same-strike AND price is hovering in that band.
  const inOverlapZone = wallsOverlap && Math.abs(price - (analysis.callWall + analysis.putWall) / 2) <= P.wallZone * 1.5;
  const regime = bullBreakout
    ? ("CALL_WALL_BREAKOUT" as const)
    : bearBreakdown
    ? ("PUT_WALL_BREAKDOWN" as const)
    : inOverlapZone
    ? ("WALL_COMPRESSION" as const)
    : ms.trend
    ? ("TRENDING" as const)
    : ("RANGE" as const);

  const checks = {
    bias: bias.dir !== "NEUTRAL",
    location: loc.ok,
    trigger: !!trigger,
    cvd: cvdSlope !== 0,
    hedging: futuresOiChange != null && (oiSupports("BUY") || oiSupports("SELL")),
    volume: volumeExpansion,
  };
  return {
    patterns,
    price,
    analysis,
    bias,
    anchors,
    f15,
    f60,
    fvgs,
    loc,
    ms,
    trend15,
    trend60,
    entriesOpen: canEnter,
    trigger,
    cvd,
    cvdSlope,
    checks,
    signal,
    candidates,
    regime,
    volumeRatio,
    futuresOiChange,
    futuresParticipation,
    wallsOverlap,
    profile: P,
    sessions,
    reversal,
    crudeTime,
    rotation,
  };
}
export type Evaluation = ReturnType<typeof evaluate>;

// ---------------- Trade monitor ----------------
export type LogKind = "info" | "success" | "warn" | "danger";
export type Trade = Signal & {
  id: string;
  openedAt: number;
  initialSl: number;
  status: "OPEN" | "CLOSED";
  t1Hit: boolean;
  lastPrice: number;
  log: { t: number; text: string; kind: LogKind }[];
  exit?: number;
  closedAt?: number;
  outcome?: "WIN" | "LOSS" | "BE";
  points?: number;
  rr?: number;
  autopsy?: string;
  demo?: boolean;
};

export function openTrade(s: Omit<Signal, "id" | "rrT1" | "rrT2"> & Partial<Pick<Signal, "id" | "rrT1" | "rrT2">>, t: number): Trade {
  return {
    ...s,
    rrT1: s.rrT1 ?? Math.round((Math.abs(s.t1 - s.entry) / (s.risk || 1)) * 10) / 10,
    rrT2: s.rrT2 ?? Math.round((Math.abs(s.t2 - s.entry) / (s.risk || 1)) * 10) / 10,
    id: `${t}-${s.dir}`,
    openedAt: t,
    initialSl: s.sl,
    status: "OPEN",
    t1Hit: false,
    lastPrice: s.entry,
    log: [{ t, text: `Active Trade Initialized at ${s.entry} (SL ${s.sl}, T1 ${s.t1}, T2 ${s.t2})`, kind: "info" }],
  };
}

export function closeTrade(tr: Trade, exit: number, t: number, reason: string): Trade {
  const sign = tr.dir === "BUY" ? 1 : -1;
  const points = Math.round((exit - tr.entry) * sign * 10) / 10;
  const rr = Math.round((points / tr.risk) * 10) / 10;
  const outcome: "WIN" | "LOSS" | "BE" = points >= tr.risk * 0.4 ? "WIN" : points > -tr.risk * 0.2 ? "BE" : "LOSS";
  return {
    ...tr,
    status: "CLOSED",
    exit,
    closedAt: t,
    lastPrice: exit,
    points,
    rr,
    outcome,
    autopsy: reason,
    log: [
      ...tr.log,
      {
        t,
        text: `Position Closed at ${exit} (${points >= 0 ? "+" : ""}${points} pts, ${rr}R) — ${reason}`,
        kind: outcome === "WIN" ? "success" : outcome === "BE" ? "warn" : "danger",
      },
    ],
  };
}

export function stepTrade(tr: Trade, c: Candle, ctx: { fvgs: FVG[]; cvdSlope: number; swings: Swing[] }): Trade {
  if (tr.status === "CLOSED") return tr;
  const bull = tr.dir === "BUY";
  const sign = bull ? 1 : -1;
  const next: Trade = { ...tr, lastPrice: c.c, log: [...tr.log] };
  const push = (text: string, kind: LogKind) => next.log.push({ t: c.t, text, kind });

  // 1. Stop-loss protection (Initial SL vs Trailing SL vs Post-T1 Runner SL)
  if ((bull && c.l <= next.sl) || (!bull && c.h >= next.sl)) {
    const slReason = next.t1Hit
      ? "Target 1 achieved — Trailing runner SL hit"
      : next.sl === next.initialSl
      ? "Initial SL hit"
      : "Trailing SL hit";
    return closeTrade(next, next.sl, c.t, slReason);
  }

  // 2. Full Target 2 achieved
  if ((bull && c.h >= next.t2) || (!bull && c.l <= next.t2)) {
    return closeTrade(next, next.t2, c.t, "Target 2 achieved (Runner captured full extension)");
  }

  // 3. Target 1 achieved
  const hitT1 = !next.t1Hit && ((bull && c.h >= next.t1) || (!bull && c.l <= next.t1));
  if (hitT1) {
    next.t1Hit = true;
    const lockBuffer = tr.entry + sign * Math.max(3, tr.risk * 0.4);
    next.sl = Math.round(lockBuffer * 10) / 10;
    push(`Target 1 hit at ${tr.t1} (+${(Math.abs(tr.t1 - tr.entry)).toFixed(0)} pts) — 50% locked, SL trailed to ${next.sl} (+0.4R lock)`, "success");
  }

  // 4. PRE-T1 MULTI-TIER PROFIT RATCHETS
  const peakFavorable = bull ? c.h - tr.entry : tr.entry - c.l;
  const distanceToT1 = Math.abs(tr.t1 - tr.entry);
  const progressRatio = distanceToT1 > 0 ? peakFavorable / distanceToT1 : 0;

  if (!next.t1Hit) {
    if (progressRatio >= 0.75 || peakFavorable >= 1.0 * tr.risk) {
      const lock05R = tr.entry + sign * (0.5 * tr.risk);
      const targetSl = Math.round(lock05R * 10) / 10;
      if (bull ? targetSl > next.sl : targetSl < next.sl) {
        next.sl = targetSl;
        push(`Move reached +${peakFavorable.toFixed(0)} pts (${(peakFavorable / tr.risk).toFixed(1)}R) — SL trailed to profit lock ${next.sl} (+0.5R)`, "success");
      }
    } else if (progressRatio >= 0.55 || peakFavorable >= 0.75 * tr.risk) {
      const beBuffer = tr.entry + sign * Math.min(5, tr.slBuffer ?? 2);
      const targetSl = Math.round(beBuffer * 10) / 10;
      if (bull ? targetSl > next.sl : targetSl < next.sl) {
        next.sl = targetSl;
        push(`Move reached +${peakFavorable.toFixed(0)} pts — SL ratcheted to Breakeven+ (${next.sl})`, "info");
      }
    }
  }

  // 5. POST-T1 SWING TRAILING
  if (next.t1Hit) {
    const trail = [...ctx.swings]
      .reverse()
      .find((s) => (bull ? s.kind === "L" && s.price > next.sl && s.price < c.c : s.kind === "H" && s.price < next.sl && s.price > c.c));
    if (trail) {
      const candidateSl = Math.round((trail.price - sign * (tr.slBuffer ?? SL_BUFFER)) * 10) / 10;
      if (bull ? candidateSl > next.sl : candidateSl < next.sl) {
        next.sl = candidateSl;
        push(`Trailing runner SL to new 5m swing ${bull ? "low" : "high"} → ${next.sl}`, "info");
      }
    }
  }

  if (hitT1) return next;

  // 6. Commentary
  const pnl = (c.c - tr.entry) * sign;
  const against = (c.c - c.o) * sign < 0;
  const color = c.c < c.o ? "red" : "green";
  const inFvg = ctx.fvgs.some((f) => c.l <= f.high && c.h >= f.low);
  const cvdOk = ctx.cvdSlope * sign > 0;
  const toT1 = Math.abs(tr.t1 - c.c);
  const range = Math.max(1, c.h - c.l);

  if (against && inFvg) push(`Minor ${color} candle into 15m FVG — SL holds at ${next.sl}`, "info");
  else if (against && pnl < 0)
    push(`Pullback ${pnl.toFixed(0)} pts vs entry — SL ${next.sl} intact, ${cvdOk ? "CVD supportive" : "CVD weakening"}`, cvdOk ? "warn" : "danger");
  else if (!next.t1Hit && pnl > 0 && toT1 <= Math.abs(tr.t1 - tr.entry) * 0.25)
    push(`Within ${toT1.toFixed(0)} pts of Target 1 — profits actively trailed at ${next.sl}`, "warn");
  else if (Math.abs(c.c - c.o) < range * 0.3 && pnl > 0)
    push(`Consolidation ${bull ? "above" : "below"} entry — ${cvdOk ? "volume sustained" : "momentum flat"}`, "info");
  else if (!against) push(`${color === "green" ? "Bullish" : "Bearish"} momentum (+${pnl.toFixed(0)} pts open) — trailing stop at ${next.sl}`, "success");
  else push(`Counter candle (+${pnl.toFixed(0)} pts open) — structure intact`, "info");

  return next;
}

export type RetrospectiveReport = {
  total: number;
  wins: number;
  losses: number;
  be: number;
  winRate: number;
  profitFactor: number;
  netPoints: number;
  netR: number;
  lossReasons: Record<string, number>;
  winReasons: Record<string, number>;
  trades: Trade[];
};

export function eodReport(trades: Trade[]): RetrospectiveReport {
  const closed = trades.filter((t) => t.status === "CLOSED");
  const wins = closed.filter((t) => t.outcome === "WIN");
  const losses = closed.filter((t) => t.outcome === "LOSS");
  const be = closed.filter((t) => t.outcome === "BE");
  const netPoints = Math.round(closed.reduce((s, t) => s + (t.points ?? 0), 0) * 10) / 10;
  const netR = Math.round(closed.reduce((s, t) => s + (t.rr ?? 0), 0) * 10) / 10;
  const grossWin = wins.reduce((s, t) => s + (t.points ?? 0), 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + (t.points ?? 0), 0));
  const winRate = closed.length ? Math.round((wins.length / closed.length) * 100) : 0;
  const profitFactor = grossLoss > 0 ? +(grossWin / grossLoss).toFixed(2) : grossWin > 0 ? 99 : 0;
  const lossReasons: Record<string, number> = {};
  for (const t of losses) {
    const k = t.autopsy ?? "UNKNOWN";
    lossReasons[k] = (lossReasons[k] ?? 0) + 1;
  }
  const winReasons: Record<string, number> = {};
  for (const t of wins) {
    const k = t.setupType ?? "OTHER";
    winReasons[k] = (winReasons[k] ?? 0) + 1;
  }
  return { total: closed.length, wins: wins.length, losses: losses.length, be: be.length, winRate, profitFactor, netPoints, netR, lossReasons, winReasons, trades: closed };
}

export function journalStats(trades: Trade[]) {
  const closed = trades.filter((t) => t.status === "CLOSED").sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
  const wins = closed.filter((t) => t.outcome === "WIN");
  const losses = closed.filter((t) => t.outcome === "LOSS");
  const gross = wins.reduce((a, t) => a + (t.points ?? 0), 0);
  const lossPts = Math.abs(losses.reduce((a, t) => a + (t.points ?? 0), 0));
  let eq = 0;
  const equity = closed.map((t) => ({ t: t.closedAt!, v: (eq += t.points ?? 0) }));
  return {
    total: closed.length,
    wins: wins.length,
    losses: losses.length,
    be: closed.length - wins.length - losses.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
    profitFactor: lossPts ? gross / lossPts : gross > 0 ? Infinity : 0,
    totalPoints: eq,
    avgRR: closed.length ? closed.reduce((a, t) => a + (t.rr ?? 0), 0) / closed.length : 0,
    totalR: closed.length ? +closed.reduce((a, t) => a + (t.rr ?? 0), 0).toFixed(2) : 0,
    equity,
    closed,
  };
}

// ---------------- Desk Pulse (Plain-English Natural Trader Read) ----------------
export type DeskPulse = { tone: "BULL" | "BEAR" | "NEUTRAL"; state: string; tactics: string; context?: string };

const FLOW_TEXT: Record<string, string> = {
  LONG_BUILDUP: "Buyers adding fresh longs",
  SHORT_BUILDUP: "Sellers adding fresh shorts",
  SHORT_COVERING: "Trapped shorts covering in panic",
  LONG_UNWINDING: "Buyers exiting and liquidating longs",
  FLAT: "Futures volume and OI are neutral",
  UNAVAILABLE: "Futures OI unavailable",
};

/** Plain-English, natural trader advice derived directly from the evaluation (refreshes per closed 5m candle). */
export function deskPulse(ev: Evaluation): DeskPulse {
  const { anchors: a, price, profile: P, analysis } = ev;
  const r = (v: number) => Math.round(v * 10) / 10;
  const parts: string[] = [];

  // 1. Session Open & Gap context
  if (a.pdc != null && a.sessionOpen != null) {
    const gap = a.sessionOpen - a.pdc;
    const big = Math.max(P.wallZone * 3, (a.pdRange ?? 0) * 0.3);
    if (Math.abs(gap) >= big) {
      parts.push(`Gap ${gap > 0 ? "up" : "down"} ${Math.abs(r(gap))} pts vs PDC ${a.pdc}`);
    } else {
      parts.push(`Normal open (${gap >= 0 ? "+" : ""}${r(gap)} pts vs PDC ${a.pdc})`);
    }
  }

  // 2. Acceptance relative to yesterday's range
  if (a.pdh != null && price > a.pdh) parts.push(`trading above PDH ${a.pdh}`);
  else if (a.pdl != null && price < a.pdl) parts.push(`below PDL ${a.pdl}`);
  else if (a.pdh != null && a.pdl != null) parts.push(`inside yesterday's range ${a.pdl}–${a.pdh}`);

  // 3. Fair-value VWAP alignment
  if (a.vwap != null) parts.push(`${price >= a.vwap ? "above" : "below"} fair-value VWAP ${r(a.vwap)}`);

  // 4. Who is in control: combine VWAP side, CVD slope, and 5m trend
  let s = 0;
  if (a.vwap != null) s += price >= a.vwap ? 1 : -1;
  s += ev.cvdSlope > 0 ? 1 : ev.cvdSlope < 0 ? -1 : 0;
  s += ev.ms.trend === "BULL" ? 1 : ev.ms.trend === "BEAR" ? -1 : 0;
  const tone: DeskPulse["tone"] = s >= 2 ? "BULL" : s <= -2 ? "BEAR" : "NEUTRAL";

  let controlDesc = "balanced two-way auction";
  if (tone === "BULL") {
    controlDesc = ev.volumeRatio >= 1.25 ? "aggressive buyers are dominating the auction" : "buyers are in control";
  } else if (tone === "BEAR") {
    controlDesc = ev.volumeRatio >= 1.25 ? "heavy institutional sellers are in firm control" : "sellers are in control";
  }
  const state = `${parts.join(" · ")} — ${controlDesc}.`;

  // 5. Flow, Volume, and Gamma behavior
  const flow = FLOW_TEXT[ev.futuresParticipation] ?? "";
  const volDesc =
    ev.volumeRatio >= 1.25
      ? ` with heavy volume (${ev.volumeRatio.toFixed(1)}x)`
      : ev.volumeRatio < 0.7
      ? " on thin volume"
      : "";
  const gexDesc =
    analysis.netGex < 0
      ? "negative gamma means price moves can accelerate quickly"
      : "positive gamma means moves are cushioned and prone to mean-reversion";

  // 6. Actionable Natural Language Advice (Tactics)
  const stretchedDist = a.vwap != null ? price - a.vwap : 0;
  const isStretchedBull = a.vwap != null && stretchedDist > P.wallZone * 2.5;
  const isStretchedBear = a.vwap != null && -stretchedDist > P.wallZone * 2.5;
  const nearCallWall = Math.abs(price - analysis.callWall) <= P.wallZone;
  const nearPutWall = Math.abs(price - analysis.putWall) <= P.wallZone;

  let advice: string;

  if (ev.signal) {
    // Scenario 1: Active Live Signal
    const isBuy = ev.signal.dir === "BUY";
    advice = isBuy
      ? `Hey, high-probability ${ev.signal.grade ?? "A+"} BUY trade is live now @ ${ev.signal.entry}. You should be prepared with a BUY option; your risk is strictly protected at ${ev.signal.sl}. Let the trade run toward target ${ev.signal.t1}.`
      : `Hey, high-probability ${ev.signal.grade ?? "A+"} SELL trade is live now @ ${ev.signal.entry}. You should be prepared with a SELL option; your risk is strictly protected at ${ev.signal.sl}. Let the trade run toward target ${ev.signal.t1}.`;
  } else if (!ev.entriesOpen) {
    // Scenario 2: Late-session square-off / entries closed
    advice = "The entry window is closed for the session. Do not initiate fresh BUY or SELL options now; focus strictly on trailing existing profits or squaring off before market close.";
  } else if (isStretchedBull) {
    // Scenario 3A: Overextended to the upside
    advice = `Buyers have pushed price far ahead of fair value (overstretched above VWAP). Don't chase the rally at these highs—wait for price to pull back toward ${r(a.vwap!)}${a.pdh != null && price > a.pdh ? ` or PDH ${a.pdh}` : ""} before looking for a BUY option.`;
  } else if (isStretchedBear) {
    // Scenario 3B: Overextended to the downside
    advice = `Sellers have slammed price far below fair value (overstretched below VWAP). Avoid shorting at the very bottom—wait for a relief bounce back toward ${r(a.vwap!)}${a.pdl != null && price < a.pdl ? ` or PDL ${a.pdl}` : ""} before seeking a SELL option.`;
  } else if (nearCallWall) {
    // Scenario 4A: Testing Call Wall ceiling
    advice = `Price is testing the major Call Wall ceiling at ${analysis.callWall}. If buyers fail to punch through, be prepared for a SELL rejection; if it breaks out with surging volume, expect a short squeeze rally.`;
  } else if (nearPutWall) {
    // Scenario 4B: Testing Put Wall floor
    advice = `Price is testing the major Put Wall floor at ${analysis.putWall}. If buyers step in with absorption, be prepared for a bounce BUY option; if the floor breaks down, prepare for an aggressive SELL continuation.`;
  } else if (tone === "BULL") {
    // Scenario 5: Bullish control
    if (ev.loc.ok) {
      advice = `Hey, there are more buyers stepping in and defending ${ev.loc.label}. You should be prepared for a BUY option as soon as the 5-minute candle confirms.`;
    } else {
      advice = "Hey, there are more buyers coming in and holding the market up. You should be prepared for a BUY option on the next shallow dip—do not fight this upward trend.";
    }
  } else if (tone === "BEAR") {
    // Scenario 6: Bearish control
    if (ev.loc.ok) {
      advice = `Hey, sellers are aggressively rejecting higher prices at ${ev.loc.label}. You should be prepared for a SELL option as soon as the breakdown confirms.`;
    } else {
      advice = "Hey, it looks like a SELL environment with aggressive sellers in charge. You should be prepared for a SELL option on any weak bounce—avoid trying to catch the falling knife.";
    }
  } else {
    // Scenario 7: Rangebound / Chop / Neutral
    if (analysis.netGex < 0) {
      advice = "Price is coiling in a narrow range under negative gamma. Neither side has broken out yet, but any break will move fast. Keep your hands off the keyboard until a clear breakout occurs.";
    } else {
      advice = `The market is rotating in a choppy, indecisive range; positive gamma is pinning price. Stand aside and be patient—wait for price to reach Call Wall ${analysis.callWall} or Put Wall ${analysis.putWall} before taking action.`;
    }
  }

  const prefix = flow ? `${flow}${volDesc}; ${gexDesc}. ` : "";
  const tactics = `${prefix}${advice}`;

  // Institutional Reversal & Session Sweep contextual override for Desk Pulse header
  let context: string | undefined = undefined;
  if (ev.reversal && ev.reversal.stage !== "IDLE") {
    if (ev.reversal.stage === "RECLAIMED") {
      context = `AAA+ ${ev.reversal.dir} REVERSAL: ${ev.reversal.levelSource} was swept and absorbed with ${ev.reversal.exhaustionCvdDropPercent}% CVD exhaustion and +${ev.reversal.gexRoCPercent}% GEX RoC. Reclaim complete.`;
    } else {
      context = `Reversal Radar (${ev.reversal.stage}): Tracking liquidity sweep around ${ev.reversal.levelSource}. CVD exhaustion detected; awaiting confirmed 5m close back inside boundary.`;
    }
  } else if (ev.sessions?.activeSweeps?.length) {
    const sw = ev.sessions.activeSweeps[0]!;
    context = `Session Liquidity: ${sw.session} ${sw.levelType} swept at ${sw.levelPrice} by ${sw.sweepDepthPts} pts. Watch for absorption before breakout continuation.`;
  }

  return { tone, state, tactics, ...(context ? { context } : {}) };
}

