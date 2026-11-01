import { M5, M15, type Candle, type Strike } from "./sim";
import { type InstrumentProfile, DEFAULT_PROFILE } from "./instruments";
import { entriesOpen, istMinutes } from "./session";
import { type EngineFlags, DEFAULT_FLAGS } from "./instrument-row";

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
      cur = { t: bucket, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, oi: c.oi };
    } else {
      cur.h = Math.max(cur.h, c.h);
      cur.l = Math.min(cur.l, c.l);
      cur.c = c.c;
      cur.v += c.v;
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

export function findFVGsTF(closed5m: Candle[]): { f15: FVG[]; f60: FVG[]; all: FVG[] } {
  const f15 = findFVGs(to15m(closed5m), "15m");
  const f60 = findFVGs(to60m(closed5m), "1h");
  return { f15, f60, all: [...f60, ...f15] };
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
};

export function istDay(tMs: number): string {
  const d = new Date(tMs + 330 * 60000);
  return d.toISOString().slice(0, 10);
}

export function computeAnchors(closed: Candle[], sessionOpenMin = 540, nowMs = Date.now()): SessionAnchors {
  if (!closed.length) {
    return { pdh: null, pdl: null, pdc: null, priorDay: null, sessionOpen: null, ibHigh: null, ibLow: null, vwap: null, dayHigh: null, dayLow: null, pdRange: null };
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
  let sessionOpen: number | null = null;
  let dayHigh: number | null = null;
  let dayLow: number | null = null;
  let vwap: number | null = null;
  let ibHigh: number | null = null;
  let ibLow: number | null = null;
  if (todayCandles.length) {
    sessionOpen = todayCandles[0]!.o;
    dayHigh = Math.max(...todayCandles.map((c) => c.h));
    dayLow = Math.min(...todayCandles.map((c) => c.l));
    let cumVp = 0;
    let cumV = 0;
    for (const c of todayCandles) {
      const typ = (c.h + c.l + c.c) / 3;
      const v = c.v > 0 ? c.v : 1;
      cumVp += typ * v;
      cumV += v;
    }
    vwap = cumV > 0 ? Math.round((cumVp / cumV) * 10) / 10 : null;
    const ibCandles = todayCandles.filter((c) => {
      const min = istMinutes(c.t);
      return min >= sessionOpenMin && min < sessionOpenMin + 60;
    });
    if (ibCandles.length) {
      ibHigh = Math.max(...ibCandles.map((c) => c.h));
      ibLow = Math.min(...ibCandles.map((c) => c.l));
    }
  }
  return { pdh, pdl, pdc, priorDay: priorDayKey, sessionOpen, ibHigh, ibLow, vwap, dayHigh, dayLow, pdRange };
}

export type TradeContext = SessionAnchors & {
  netGex: number;
  callWall: number;
  putWall: number;
  maxPain: number;
  cvdSlope: number;
  volumeRatio: number;
  trend15: "BULL" | "BEAR" | "CHOP";
  trend60: "BULL" | "BEAR" | "CHOP";
};

export function anchorEvidence(dir: "BUY" | "SELL", a: SessionAnchors, price: number): string[] {
  const ev: string[] = [];
  if (dir === "BUY") {
    if (a.pdh != null && Math.abs(price - a.pdh) <= 15) ev.push(`Holding at PDH (${Math.round(a.pdh)})`);
    if (a.vwap != null && price > a.vwap) ev.push(`Trading above VWAP (${a.vwap})`);
    if (a.ibHigh != null && price > a.ibHigh) ev.push(`Trading above Initial Balance High (${a.ibHigh})`);
  } else {
    if (a.pdl != null && Math.abs(price - a.pdl) <= 15) ev.push(`Holding at PDL (${Math.round(a.pdl)})`);
    if (a.vwap != null && price < a.vwap) ev.push(`Trading below VWAP (${a.vwap})`);
    if (a.ibLow != null && price < a.ibLow) ev.push(`Trading below Initial Balance Low (${a.ibLow})`);
  }
  return ev;
}

// ---------------- Chain & Bias analysis ----------------
export type ChainAnalysis = {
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
};

export function analyzeChain(chain: Strike[], spot: number, lot = 100, oiBand = 50): ChainAnalysis {
  if (!chain.length) {
    return { callWall: spot + 100, putWall: spot - 100, callWallOi: 0, putWallOi: 0, callWallOiChange: 0, putWallOiChange: 0, maxPain: spot, netGex: 0, pcr: 1, atmIv: 20 };
  }
  let maxCallOi = -1; let maxPutOi = -1;
  let maxCallDeltaOi = -1; let maxPutDeltaOi = -1;
  let callWall = chain[0]!.strike; let putWall = chain[0]!.strike;
  let deltaCallWall = callWall; let deltaPutWall = putWall;
  let callWallOi = 0; let putWallOi = 0;
  let callWallOiChange = 0; let putWallOiChange = 0;
  let totalCallOi = 0; let totalPutOi = 0;
  let netGex = 0;
  let minPain = Number.POSITIVE_INFINITY;
  let maxPain = spot;
  let atmDiff = Number.POSITIVE_INFINITY;
  let atmIv = 20;

  for (const s of chain) {
    const cOi = s.callOi ?? 0;
    const pOi = s.putOi ?? 0;
    const cDelta = Math.abs(s.callDelta ?? 0.5);
    const pDelta = Math.abs(s.putDelta ?? 0.5);
    const cDeltaOi = cOi * cDelta;
    const pDeltaOi = pOi * pDelta;
    totalCallOi += cOi;
    totalPutOi += pOi;
    netGex += ((s.callGex ?? 0) - (s.putGex ?? 0));

    if (cOi > maxCallOi) { maxCallOi = cOi; callWall = s.strike; callWallOi = cOi; callWallOiChange = s.callOiChange ?? 0; }
    if (pOi > maxPutOi) { maxPutOi = pOi; putWall = s.strike; putWallOi = pOi; putWallOiChange = s.putOiChange ?? 0; }
    if (cDeltaOi > maxCallDeltaOi) { maxCallDeltaOi = cDeltaOi; deltaCallWall = s.strike; }
    if (pDeltaOi > maxPutDeltaOi) { maxPutDeltaOi = pDeltaOi; deltaPutWall = s.strike; }

    const diff = Math.abs(s.strike - spot);
    if (diff < atmDiff) { atmDiff = diff; atmIv = s.callIv ?? s.putIv ?? 20; }

    let pain = 0;
    for (const other of chain) {
      if (other.strike < s.strike) pain += (s.strike - other.strike) * (other.callOi ?? 0) * lot;
      if (other.strike > s.strike) pain += (other.strike - s.strike) * (other.putOi ?? 0) * lot;
    }
    if (pain < minPain) { minPain = pain; maxPain = s.strike; }
  }

  const effectiveCallWall = maxCallDeltaOi > 0 ? deltaCallWall : callWall;
  const effectivePutWall = maxPutDeltaOi > 0 ? deltaPutWall : putWall;
  const pcr = totalCallOi > 0 ? +(totalPutOi / totalCallOi).toFixed(2) : 1;

  return {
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
    netGex: Math.round(netGex / 100000) / 100,
    pcr,
    atmIv,
  };
}

export type MacroBias = { dir: "BULL" | "BEAR" | "NEUTRAL"; score: number; reasons: string[] };

export function macroBias(a: ChainAnalysis, spot: number, maxPainBand = 10): MacroBias {
  let score = 0;
  const reasons: string[] = [];
  if (a.netGex > 0) { score += 1; reasons.push(`Net GEX positive (+${a.netGex} Cr) — dealer long gamma dampens volatility`); }
  else if (a.netGex < 0) { score -= 1; reasons.push(`Net GEX negative (${a.netGex} Cr) — short gamma accelerates moves`); }
  if (spot > a.maxPain + maxPainBand) { score += 1; reasons.push(`Price above Max Pain (${a.maxPain})`); }
  else if (spot < a.maxPain - maxPainBand) { score -= 1; reasons.push(`Price below Max Pain (${a.maxPain})`); }
  if (a.pcr > 1.1) { score += 1; reasons.push(`PCR bullish (${a.pcr})`); }
  else if (a.pcr < 0.85) { score -= 1; reasons.push(`PCR bearish (${a.pcr})`); }
  const dir = score >= 2 ? "BULL" : score <= -2 ? "BEAR" : "NEUTRAL";
  return { dir, score, reasons };
}

export type LocationCheck = { ok: boolean; nearWall: "CALL" | "PUT" | null; inside: FVG[]; label: string };

export function locationFilter(price: number, a: Pick<ChainAnalysis, "callWall" | "putWall">, fvgs: FVG[], wallZone = WALL_ZONE, anchors?: SessionAnchors): LocationCheck {
  const nearCall = Math.abs(price - a.callWall) <= wallZone;
  const nearPut = Math.abs(price - a.putWall) <= wallZone;
  const inside = fvgs.filter((f) => !f.inverted && price >= f.low && price <= f.high);
  const nearPdh = anchors?.pdh != null && Math.abs(price - anchors.pdh) <= wallZone;
  const nearPdl = anchors?.pdl != null && Math.abs(price - anchors.pdl) <= wallZone;
  const ok = nearCall || nearPut || inside.length > 0 || nearPdh || nearPdl;
  const labels: string[] = [];
  if (nearCall) labels.push(`Call Wall ${a.callWall}`);
  if (nearPut) labels.push(`Put Wall ${a.putWall}`);
  if (nearPdh) labels.push(`PDH ${Math.round(anchors!.pdh!)}`);
  if (nearPdl) labels.push(`PDL ${Math.round(anchors!.pdl!)}`);
  if (inside.length) labels.push(`${inside[0]!.tf ?? "15m"} ${inside[0]!.kind} FVG`);
  return { ok, nearWall: nearCall ? "CALL" : nearPut ? "PUT" : null, inside, label: labels.join(" · ") || "none" };
}

export type Swing = { i: number; t: number; price: number; kind: "H" | "L" };
export type StructureEvent = { i: number; t: number; type: "CHoCH" | "BOS"; dir: "BULL" | "BEAR"; price: number };

export function marketStructure(candles: Candle[]): { swings: Swing[]; events: StructureEvent[]; trend: "BULL" | "BEAR" | "CHOP" } {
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
  const events: StructureEvent[] = [];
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
      events.push({ i, t: c.t, type: trend === "BEAR" ? "CHoCH" : "BOS", dir: "BULL", price: lastH.price });
      trend = "BULL";
      lastH = null;
    } else if (lastL && c.c < lastL.price && lastL.i < i) {
      events.push({ i, t: c.t, type: trend === "BULL" ? "CHoCH" : "BOS", dir: "BEAR", price: lastL.price });
      trend = "BEAR";
      lastL = null;
    }
  }
  return { swings, events, trend };
}

export function cvdSeries(candles: Candle[]): number[] {
  const series: number[] = [];
  let cum = 0;
  for (const c of candles) {
    const rng = Math.max(0.01, c.h - c.l);
    const frac = (c.c - c.l) / rng;
    cum += (2 * frac - 1) * c.v;
    series.push(cum);
  }
  return series;
}

export function slope(arr: number[], n = 5): number {
  if (arr.length < n) return 0;
  const s = arr.slice(-n);
  return +(s[s.length - 1]! - s[0]!).toFixed(1);
}

// ---------------- Signal generation ----------------
export type Signal = {
  dir: "BUY" | "SELL";
  entry: number;
  sl: number;
  t1: number;
  t2: number;
  risk: number;
  setup: string;
  setupType: SetupType;
  confidence: number;
  grade: "A+" | "AAA+" | "AAA";
  evidence: string[];
  instrument?: string;
  slBuffer?: number;
  contextAtEntry?: SessionAnchors | null;
};

export type SetupType =
  | "CALL_WALL_BREAKOUT"
  | "PUT_WALL_BREAKDOWN"
  | "CALL_WALL_RETEST"
  | "PUT_WALL_RETEST"
  | "CALL_WALL_REJECTION"
  | "PUT_WALL_REJECTION"
  | "FVG_CONTINUATION"
  | "STRUCTURE_CONTINUATION";

export type SetupCandidate = {
  setupType: SetupType;
  dir: "BUY" | "SELL";
  score: number;
  grade: "WATCH" | "A" | "A+" | "AAA+" | "AAA";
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
): Signal | null {
  const bull = dir === "BUY";
  const pivot = [...swings].reverse().find((s) => (bull ? s.kind === "L" && s.price < entry : s.kind === "H" && s.price > entry));
  if (!pivot) return null;
  const sl = bull ? pivot.price - limits.slBuffer : pivot.price + limits.slBuffer;
  const risk = Math.abs(entry - sl);
  if (risk < limits.minRisk || risk > limits.maxRisk) return null;
  const sign = bull ? 1 : -1;
  const rrT = entry + sign * T1_RR * risk;
  const fvgEdge = fvgs
    .map((f) => (bull ? f.low : f.high))
    .filter((p) => (p - entry) * sign >= risk && (p - entry) * sign < T1_RR * risk)
    .sort((x, y) => (x - y) * sign)[0];
  const t1 = fvgEdge ?? rrT;
  const opposing = bull ? a.callWall : a.putWall;
  const t2 =
    (a.maxPain - t1) * sign > risk * 0.5 ? a.maxPain : (opposing - t1) * sign > 0 ? opposing : entry + sign * 3 * risk;
  return {
    dir,
    entry,
    sl,
    t1: Math.round(t1),
    t2: Math.round(t2),
    risk,
    setup,
    setupType: metadata.setupType ?? "STRUCTURE_CONTINUATION",
    confidence: metadata.confidence ?? 65,
    grade: metadata.grade ?? "A+",
    evidence: metadata.evidence ?? [],
    ...(metadata.instrument ? { instrument: metadata.instrument } : {}),
    ...(metadata.contextAtEntry ? { contextAtEntry: metadata.contextAtEntry } : {}),
    slBuffer: limits.slBuffer,
  };
}

// ---------------- Engine Evaluator ----------------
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
  const recentEvents = ms.events.filter((e) => e.i >= Math.max(0, closed.length - 3));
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
  const oiSupports = (dir: "BUY" | "SELL") => dir === "BUY"
    ? futuresParticipation === "LONG_BUILDUP" || futuresParticipation === "SHORT_COVERING"
    : futuresParticipation === "SHORT_BUILDUP" || futuresParticipation === "LONG_UNWINDING";
  const callDelta = cvdSlope > 0;
  const bearDelta = cvdSlope < 0;
  const hasRecentStructure = (dir: "BUY" | "SELL") => recentEvents.some((e) => e.dir === (dir === "BUY" ? "BULL" : "BEAR"));

  // Dynamic ATR calculation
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
  const inPrimeWindow = !flags.sessionWindows || !P.primeWindows || !P.primeWindows.length
    ? true
    : P.primeWindows.some(([s, e]) => minNow >= s && minNow <= e);

  // Multi-strike Writer Migration check
  const hasWriterMigration = (dir: "BUY" | "SELL") => {
    if (!flags.strikeMigration || chain.length < 3) return false;
    if (dir === "BUY") {
      return analysis.callWallOiChange < 0 && chain.some((s) => s.strike > analysis.callWall && (s.callOiChange ?? 0) > 0);
    } else {
      return analysis.putWallOiChange < 0 && chain.some((s) => s.strike < analysis.putWall && (s.putOiChange ?? 0) > 0);
    }
  };

  // Expiry Gamma dynamics
  const isExpiryWindow = () => {
    if (!flags.expiryGamma) return false;
    const ist = new Date(now + 330 * 60000);
    const day = ist.getUTCDay();
    // Thursday (4) for NSE Nifty, Friday (5) or MCX expiry for Crude
    const isExpiryDay = (P.exchange === "NSE" && day === 4) || (P.exchange === "MCX" && day === 5);
    return isExpiryDay && minNow >= 780; // After 13:00 IST
  };

  const crossedCallWall = closed.slice(-6).some((c, i, a) => {
    const before = i === 0 ? closed[Math.max(0, closed.length - 7)] : a[i - 1];
    return before != null && before.c <= analysis.callWall && c.c > analysis.callWall;
  });
  const crossedPutWall = closed.slice(-6).some((c, i, a) => {
    const before = i === 0 ? closed[Math.max(0, closed.length - 7)] : a[i - 1];
    return before != null && before.c >= analysis.putWall && c.c < analysis.putWall;
  });
  const bullBreakout = last.c > analysis.callWall && (crossedCallWall || hasRecentStructure("BUY"));
  const bearBreakdown = last.c < analysis.putWall && (crossedPutWall || hasRecentStructure("SELL"));
  const bullRetest = !bullBreakout && last.c > analysis.callWall && last.l <= analysis.callWall + P.retestBand && closed.slice(-7, -1).some((c) => c.c > analysis.callWall);
  const bearRetest = !bearBreakdown && last.c < analysis.putWall && last.h >= analysis.putWall - P.retestBand && closed.slice(-7, -1).some((c) => c.c < analysis.putWall);
  const nearCall = Math.abs(last.c - analysis.callWall) <= P.wallZone;
  const nearPut = Math.abs(last.c - analysis.putWall) <= P.wallZone;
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

  const addCandidate = (setupType: SetupType, dir: "BUY" | "SELL", score: number, evidence: string[], blockers: string[]) => {
    const htf = htfCtx(dir);
    let adjusted = score + htf.adj;
    const extraEv: string[] = [];
    const extraBl: string[] = [];

    if (flags.sessionWindows) {
      if (inPrimeWindow) { adjusted += 3; extraEv.push("Prime session window active"); }
      else { adjusted -= 8; extraBl.push("Outside prime session window (lunch chop / off-hours)"); }
    }
    if (hasWriterMigration(dir)) {
      adjusted += 6;
      extraEv.push("Multi-strike writer migration confirms institutional retreat");
    }
    if (isExpiryWindow()) {
      adjusted += 5;
      extraEv.push("Expiry day afternoon gamma acceleration");
    }

    adjusted = Math.max(0, Math.min(100, adjusted));
    const required = setupType === "CALL_WALL_BREAKOUT" || setupType === "PUT_WALL_BREAKDOWN" ? 70 : 72;
    const qualifies = adjusted >= required && hasRecentStructure(dir);
    const hasInstitutionalProof = futuresOiChange != null && oiSupports(dir) && volumeExpansion;
    const grade: "WATCH" | "A" | "A+" | "AAA+" = 
      qualifies && adjusted >= 82 && hasInstitutionalProof 
        ? "AAA+" 
        : qualifies 
          ? "A+" 
          : adjusted >= 60 
            ? "A" 
            : "WATCH";

    candidates.push({
      setupType,
      dir,
      score: adjusted,
      grade,
      qualifies,
      evidence: [
        ...evidence,
        ...htf.ev,
        ...extraEv,
        ...(grade === "AAA+" ? ["AAA+ institutional confluence: Volume + Futures OI aligned"] : []),
      ],
      blockers: [
        ...blockers,
        ...htf.bl,
        ...extraBl,
        ...(!hasRecentStructure(dir) ? ["No recent aligned 5m swing break"] : []),
        ...(adjusted < required ? [`Rule score below ${required}/100`] : []),
      ],
    });
  };

  const advisory = (dir: "BUY" | "SELL") => bias.dir === "NEUTRAL" ? 0 : bias.dir === (dir === "BUY" ? "BULL" : "BEAR") ? 5 : -5;
  const gexBreakoutBonus = analysis.netGex < 0 ? 5 : 0;
  const wallDataBonus = analysis.deltaWeightedWalls ? 5 : 0;

  if (bullBreakout) {
    addCandidate("CALL_WALL_BREAKOUT", "BUY", 20 + (hasRecentStructure("BUY") ? 20 : 0) + (callDelta ? 15 : 0) + (volumeExpansion ? 10 : 0) + (oiSupports("BUY") ? 15 : 0) + (analysis.callWallOiChange < 0 ? 10 : 0) + gexBreakoutBonus + advisory("BUY") + wallDataBonus,
      ["Closed above delta-weighted Call Wall", ...(hasRecentStructure("BUY") ? ["Recent bullish 5m CHoCH/BOS"] : []), ...(callDelta ? ["CVD proxy rising"] : []), ...(volumeExpansion ? [`Futures volume ${volumeRatio.toFixed(2)}× its recent average`] : []), ...(oiSupports("BUY") ? [`Futures OI confirms ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : []), ...(analysis.callWallOiChange < 0 ? ["Call OI falling near the breached wall"] : []), ...(gexBreakoutBonus ? ["Negative net GEX can amplify directional moves"] : [])],
      [...(futuresOiChange == null ? ["Futures OI confirmation unavailable"] : !oiSupports("BUY") ? ["Futures OI does not confirm bullish participation"] : []), ...(analysis.callWallOiChange >= 0 ? ["Call OI reduction not observed at the wall"] : []), ...(!volumeExpansion ? ["No futures-volume expansion"] : [])]);
  }
  if (bearBreakdown) {
    addCandidate("PUT_WALL_BREAKDOWN", "SELL", 20 + (hasRecentStructure("SELL") ? 20 : 0) + (bearDelta ? 15 : 0) + (volumeExpansion ? 10 : 0) + (oiSupports("SELL") ? 15 : 0) + (analysis.putWallOiChange < 0 ? 10 : 0) + gexBreakoutBonus + advisory("SELL") + wallDataBonus,
      ["Closed below delta-weighted Put Wall", ...(hasRecentStructure("SELL") ? ["Recent bearish 5m CHoCH/BOS"] : []), ...(bearDelta ? ["CVD proxy falling"] : []), ...(volumeExpansion ? [`Futures volume ${volumeRatio.toFixed(2)}× its recent average`] : []), ...(oiSupports("SELL") ? [`Futures OI confirms ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : []), ...(analysis.putWallOiChange < 0 ? ["Put OI falling near the breached wall"] : []), ...(gexBreakoutBonus ? ["Negative net GEX can amplify directional moves"] : [])],
      [...(futuresOiChange == null ? ["Futures OI confirmation unavailable"] : !oiSupports("SELL") ? ["Futures OI does not confirm bearish participation"] : []), ...(analysis.putWallOiChange >= 0 ? ["Put OI reduction not observed at the wall"] : []), ...(!volumeExpansion ? ["No futures-volume expansion"] : [])]);
  }
  if (bullRetest) addCandidate("CALL_WALL_RETEST", "BUY", 18 + (hasRecentStructure("BUY") ? 20 : 0) + (callDelta ? 15 : 0) + (volumeExpansion ? 8 : 0) + (oiSupports("BUY") ? 15 : 0) + (analysis.callWallOiChange < 0 ? 8 : 0) + gexBreakoutBonus + advisory("BUY") + wallDataBonus,
    ["Price retested and held above the Call Wall", ...(hasRecentStructure("BUY") ? ["Recent bullish 5m structure"] : []), ...(callDelta ? ["CVD proxy rising"] : []), ...(oiSupports("BUY") ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : [])], futuresOiChange == null ? ["Futures OI unavailable"] : []);
  if (bearRetest) addCandidate("PUT_WALL_RETEST", "SELL", 18 + (hasRecentStructure("SELL") ? 20 : 0) + (bearDelta ? 15 : 0) + (volumeExpansion ? 8 : 0) + (oiSupports("SELL") ? 15 : 0) + (analysis.putWallOiChange < 0 ? 8 : 0) + gexBreakoutBonus + advisory("SELL") + wallDataBonus,
    ["Price retested and held below the Put Wall", ...(hasRecentStructure("SELL") ? ["Recent bearish 5m structure"] : []), ...(bearDelta ? ["CVD proxy falling"] : []), ...(oiSupports("SELL") ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : [])], futuresOiChange == null ? ["Futures OI unavailable"] : []);
  if (nearCall && callRejection) addCandidate("CALL_WALL_REJECTION", "SELL", 15 + 15 + (hasRecentStructure("SELL") ? 20 : 0) + (bearDelta ? 15 : 0) + (volumeExpansion ? 10 : 0) + (oiSupports("SELL") ? 10 : 0) + advisory("SELL") + wallDataBonus,
    ["Price rejected the Call Wall and closed back below", ...(hasRecentStructure("SELL") ? ["Recent bearish 5m structure"] : []), ...(bearDelta ? ["CVD proxy falling"] : [])], futuresOiChange == null ? ["Futures OI unavailable"] : []);
  if (nearPut && putRejection) addCandidate("PUT_WALL_REJECTION", "BUY", 15 + 15 + (hasRecentStructure("BUY") ? 20 : 0) + (callDelta ? 15 : 0) + (volumeExpansion ? 10 : 0) + (oiSupports("BUY") ? 10 : 0) + advisory("BUY") + wallDataBonus,
    ["Price rejected the Put Wall and closed back above", ...(hasRecentStructure("BUY") ? ["Recent bullish 5m structure"] : []), ...(callDelta ? ["CVD proxy rising"] : [])], futuresOiChange == null ? ["Futures OI unavailable"] : []);
  const directionEvent = [...recentEvents].reverse().find((e) => (e.dir === "BULL" && callDelta) || (e.dir === "BEAR" && bearDelta));
  if (directionEvent && loc.inside.some((f) => !f.inverted && f.kind === directionEvent.dir)) {
    const dir = directionEvent.dir === "BULL" ? "BUY" : "SELL";
    const cvdAligned = dir === "BUY" ? callDelta : bearDelta;
    addCandidate("FVG_CONTINUATION", dir, 12 + 20 + (cvdAligned ? 15 : 0) + (volumeExpansion ? 10 : 0) + (oiSupports(dir) ? 10 : 0) + advisory(dir) + wallDataBonus,
      [`Price is inside a ${directionEvent.dir} 15m FVG`, `Recent ${directionEvent.dir.toLowerCase()} 5m CHoCH/BOS`, ...(cvdAligned ? ["CVD proxy aligned"] : []), ...(oiSupports(dir) ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : [])], futuresOiChange == null ? ["Futures OI unavailable"] : []);
  }
  if (directionEvent && loc.ok && !bullBreakout && !bearBreakdown && !bullRetest && !bearRetest && !callRejection && !putRejection) {
    const dir = directionEvent.dir === "BULL" ? "BUY" : "SELL";
    addCandidate("STRUCTURE_CONTINUATION", dir, 12 + 20 + 15 + (volumeExpansion ? 10 : 0) + (oiSupports(dir) ? 10 : 0) + advisory(dir) + wallDataBonus,
      [`Recent ${directionEvent.dir.toLowerCase()} 5m CHoCH/BOS`, `At a wall/FVG location: ${loc.label}`, "CVD proxy aligned with structure", ...(oiSupports(dir) ? [`Futures OI: ${futuresParticipation.toLowerCase().replaceAll("_", " ")}`] : [])], futuresOiChange == null ? ["Futures OI unavailable"] : []);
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
    );
  }
  const regime = wallsOverlap ? "WALL_COMPRESSION" as const : bullBreakout ? "CALL_WALL_BREAKOUT" as const : bearBreakdown ? "PUT_WALL_BREAKDOWN" as const : ms.trend ? "TRENDING" as const : "RANGE" as const;
  const checks = {
    bias: bias.dir !== "NEUTRAL",
    location: loc.ok,
    trigger: !!trigger,
    cvd: cvdSlope !== 0,
    hedging: futuresOiChange != null && (oiSupports("BUY") || oiSupports("SELL")),
    volume: volumeExpansion,
  };
  return { price, analysis, bias, anchors, f15, f60, fvgs, loc, ms, trend15, trend60, entriesOpen: canEnter, trigger, cvd, cvdSlope, checks, signal, candidates, regime, volumeRatio, futuresOiChange, futuresParticipation, wallsOverlap, profile: P };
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

export function openTrade(s: Signal, t: number): Trade {
  return {
    ...s,
    id: `${t}-${s.dir}`,
    openedAt: t,
    initialSl: s.sl,
    status: "OPEN",
    t1Hit: false,
    lastPrice: s.entry,
    log: [{ t, text: `${s.dir} triggered at ${s.entry} — ${s.setup}. SL ${s.sl}, T1 ${s.t1}, T2 ${s.t2}`, kind: "info" }],
  };
}

export function closeTrade(tr: Trade, exit: number, t: number, reason: string): Trade {
  const sign = tr.dir === "BUY" ? 1 : -1;
  const points = tr.t1Hit ? 0.5 * (tr.t1 - tr.entry) * sign + 0.5 * (exit - tr.entry) * sign : (exit - tr.entry) * sign;
  const outcome = points > 1 ? "WIN" : points < -1 ? "LOSS" : "BE";
  const rr = points / tr.risk;
  const mins = Math.round((t - tr.openedAt) / 60000);
  const autopsy =
    outcome === "WIN"
      ? `${reason}. ${tr.setup} played out; ${tr.t1Hit ? "T1 partial secured edge, runner managed with breakeven stop" : "clean move to target"}. Held ${mins} min, ${rr.toFixed(2)}R.`
      : outcome === "LOSS"
        ? `${reason}. Structure at ${tr.initialSl} failed — trigger likely fought by opposing flow. Review CVD divergence and wall strength before re-entry. Held ${mins} min.`
        : `${reason}. Scratched near entry after T1 protection — risk-free outcome. Held ${mins} min.`;
  return {
    ...tr,
    status: "CLOSED",
    exit,
    closedAt: t,
    lastPrice: exit,
    outcome,
    points: +points.toFixed(1),
    rr: +rr.toFixed(2),
    autopsy,
    log: [...tr.log, { t, text: `Closed at ${exit} (${outcome} ${points >= 0 ? "+" : ""}${points.toFixed(1)} pts / ${rr.toFixed(2)}R) — ${reason}`, kind: outcome === "WIN" ? "success" : outcome === "LOSS" ? "danger" : "warn" }],
  };
}

export function stepTrade(tr: Trade, c: Candle, ctx: { fvgs: FVG[]; cvdSlope: number; swings: Swing[] }): Trade {
  if (tr.status !== "OPEN") return tr;
  const bull = tr.dir === "BUY";
  const sign = bull ? 1 : -1;
  const hitSL = bull ? c.l <= tr.sl : c.h >= tr.sl;
  const hitT1 = !tr.t1Hit && (bull ? c.h >= tr.t1 : c.l <= tr.t1);

  if (hitSL) {
    const isTrailing = tr.t1Hit || tr.sl !== tr.initialSl;
    return closeTrade(tr, tr.sl, c.t, isTrailing ? "Trailing profit-protection stop hit" : "Structural stop loss hit");
  }
  const hitT2 = bull ? c.h >= tr.t2 : c.l <= tr.t2;
  if (hitT2) {
    return closeTrade(tr, tr.t2, c.t, "Final Target T2 reached");
  }

  const log = [...tr.log];
  let nextSL = tr.sl;
  let t1Hit = tr.t1Hit;

  if (hitT1) {
    t1Hit = true;
    const lockBuffer = Math.max(1, Math.round(tr.risk * 0.4));
    const profitLock = bull ? tr.entry + lockBuffer : tr.entry - lockBuffer;
    nextSL = bull ? Math.max(nextSL, profitLock) : Math.min(nextSL, profitLock);
    log.push({
      t: c.t,
      text: `🎯 T1 ${tr.t1} HIT! Booked 50% profits. Stop ratcheted to locked profit ${nextSL} (+${lockBuffer} pts).`,
      kind: "success",
    });
  } else if (!t1Hit) {
    const movePts = (c.c - tr.entry) * sign;
    const moveRatio = movePts / tr.risk;
    if (moveRatio >= 0.75) {
      const beLevel = bull ? tr.entry + 2 : tr.entry - 2;
      const isHigher = bull ? beLevel > nextSL : beLevel < nextSL;
      if (isHigher) {
        nextSL = beLevel;
        log.push({
          t: c.t,
          text: `🛡️ +0.75R gain reached. Stop trailed to Breakeven+ (${nextSL}) to eliminate risk.`,
          kind: "info",
        });
      }
    }
  }

  if (t1Hit) {
    const recentSwings = ctx.swings.filter((s) => s.t > tr.openedAt);
    const trailPivot = [...recentSwings].reverse().find((s) => (bull ? s.kind === "L" && s.price > nextSL : s.kind === "H" && s.price < nextSL));
    if (trailPivot) {
      const candidateSL = bull ? trailPivot.price - (tr.slBuffer ?? 2) : trailPivot.price + (tr.slBuffer ?? 2);
      if (bull ? candidateSL > nextSL : candidateSL < nextSL) {
        nextSL = candidateSL;
        log.push({
          t: c.t,
          text: `📈 Trailing stop ratcheted to new 5m swing pivot ${nextSL}`,
          kind: "info",
        });
      }
    }
  }

  return { ...tr, sl: nextSL, t1Hit, lastPrice: c.c, log };
}

// ---------------- Retrospective analytics ----------------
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
  const grossWin = wins.reduce((s, t) => s + (t.points ?? 0), 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + (t.points ?? 0), 0));
  const netPoints = +(grossWin - grossLoss).toFixed(1);
  const netR = +closed.reduce((s, t) => s + (t.rr ?? 0), 0).toFixed(2);
  const winRate = closed.length ? Math.round((wins.length / closed.length) * 100) : 0;
  const profitFactor = grossLoss > 0 ? +(grossWin / grossLoss).toFixed(2) : grossWin > 0 ? 99 : 0;
  const lossReasons: Record<string, number> = {};
  for (const t of losses) {
    const k = t.setupType ?? "OTHER";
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
  const closed = trades.filter((t) => t.status === "CLOSED");
  const wins = closed.filter((t) => t.outcome === "WIN").length;
  const losses = closed.filter((t) => t.outcome === "LOSS").length;
  const winRate = closed.length ? Math.round((wins / closed.length) * 100) : 0;
  const grossWin = closed.filter((t) => (t.points ?? 0) > 0).reduce((s, t) => s + (t.points ?? 0), 0);
  const grossLoss = Math.abs(closed.filter((t) => (t.points ?? 0) < 0).reduce((s, t) => s + (t.points ?? 0), 0));
  const profitFactor = grossLoss > 0 ? +(grossWin / grossLoss).toFixed(2) : grossWin > 0 ? 99 : 0;
  const totalR = +closed.reduce((s, t) => s + (t.rr ?? 0), 0).toFixed(2);
  return { total: closed.length, wins, losses, winRate, profitFactor, totalR };
}
