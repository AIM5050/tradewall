import { M5, M15, type Candle, type Strike } from "./sim";
import { type InstrumentProfile, DEFAULT_PROFILE } from "./instruments";
import { entriesOpen, istMinutes } from "./session";
import { type EngineFlags, DEFAULT_FLAGS } from "./instrument-row";
import { findChartPatterns, type ChartPattern } from "./patterns";
import { computeVolumeProfile } from "./volume-profile";
import { detectGlobalSessions, type GlobalSessions } from "./session-liquidity";
import { evaluateReversalMachine, type ReversalState } from "./reversal-machine";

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
  mitigated: boolean;
  inverted?: boolean;
};

export function findFVGs(candles: Candle[]): FVG[] {
  const fvgs: FVG[] = [];
  for (let i = 2; i < candles.length; i++) {
    const c0 = candles[i - 2]!, c2 = candles[i]!;
    if (c2.l > c0.h) fvgs.push({ t: candles[i - 1]!.t, low: c0.h, high: c2.l, kind: "BULL", mitigated: false });
    else if (c2.h < c0.l) fvgs.push({ t: candles[i - 1]!.t, low: c2.h, high: c0.l, kind: "BEAR", mitigated: false });
  }
  for (const f of fvgs) {
    for (const c of candles) {
      if (c.t <= f.t) continue;
      if (f.kind === "BULL") {
        if (c.l <= f.low) { f.mitigated = true; f.inverted = true; }
        else if (c.l < f.high) f.mitigated = true;
      } else {
        if (c.h >= f.high) { f.mitigated = true; f.inverted = true; }
        else if (c.h > f.low) f.mitigated = true;
      }
    }
  }
  return fvgs.slice(-12);
}

// ---------------- Market Structure ----------------
export type Swing = { t: number; price: number; kind: "HIGH" | "LOW" };
export type StructEvent = { t: number; price: number; kind: "BOS" | "CHoCH"; dir: "BULL" | "BEAR" };

export function analyzeStructure(candles: Candle[]): {
  swings: Swing[];
  events: StructEvent[];
  trend: "BULL" | "BEAR" | "CHOP";
} {
  const swings: Swing[] = [];
  for (let i = 2; i < candles.length - 2; i++) {
    const c = candles[i]!;
    const isH = c.h > candles[i - 1]!.h && c.h > candles[i - 2]!.h && c.h > candles[i + 1]!.h && c.h > candles[i + 2]!.h;
    const isL = c.l < candles[i - 1]!.l && c.l < candles[i - 2]!.l && c.l < candles[i + 1]!.l && c.l < candles[i + 2]!.l;
    if (isH) swings.push({ t: c.t, price: c.h, kind: "HIGH" });
    else if (isL) swings.push({ t: c.t, price: c.l, kind: "LOW" });
  }

  const events: StructEvent[] = [];
  let lastH: number | null = null, lastL: number | null = null;
  let trend: "BULL" | "BEAR" | "CHOP" = "CHOP";

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    for (const s of swings) {
      if (s.t > c.t) break;
      if (s.kind === "HIGH") lastH = s.price;
      if (s.kind === "LOW") lastL = s.price;
    }
    if (lastH != null && c.c > lastH) {
      const kind = trend === "BEAR" ? "CHoCH" : "BOS";
      events.push({ t: c.t, price: lastH, kind, dir: "BULL" });
      trend = "BULL";
      lastH = null;
    } else if (lastL != null && c.c < lastL) {
      const kind = trend === "BULL" ? "CHoCH" : "BOS";
      events.push({ t: c.t, price: lastL, kind, dir: "BEAR" });
      trend = "BEAR";
      lastL = null;
    }
  }

  return { swings: swings.slice(-10), events: events.slice(-8), trend };
}

// ---------------- Option chain & Greek analysis ----------------
export type ChainRow = Strike & {
  gex: number;
  totalOI: number;
};

export type ChainAnalysis = {
  callWall: number;
  putWall: number;
  deltaWeightedCallWall?: number;
  deltaWeightedPutWall?: number;
  maxPain: number;
  netGex: number;
  pcr: number;
  rows: ChainRow[];
};

export function analyzeChain(chain: Strike[], spot: number): ChainAnalysis {
  if (!chain.length) {
    return { callWall: 0, putWall: 0, maxPain: 0, netGex: 0, pcr: 1, rows: [] };
  }

  let totalCE = 0, totalPE = 0, maxCeOI = -1, maxPeOI = -1;
  let callWall = chain[0]!.strike, putWall = chain[0]!.strike;
  let netGex = 0;

  const rows: ChainRow[] = chain.map((s) => {
    totalCE += s.ceOI;
    totalPE += s.peOI;
    if (s.ceOI > maxCeOI) { maxCeOI = s.ceOI; callWall = s.strike; }
    if (s.peOI > maxPeOI) { maxPeOI = s.peOI; putWall = s.strike; }
    const callGex = s.ceGamma * s.ceOI * spot * 100;
    const putGex = -s.peGamma * s.peOI * spot * 100;
    const gex = (callGex + putGex) / 10000000;
    netGex += gex;
    return { ...s, gex, totalOI: s.ceOI + s.peOI };
  });

  let minLoss = Number.POSITIVE_INFINITY, maxPain = chain[0]!.strike;
  for (const exp of chain) {
    let loss = 0;
    for (const s of chain) {
      if (exp.strike > s.strike) loss += (exp.strike - s.strike) * s.ceOI;
      else if (exp.strike < s.strike) loss += (s.strike - exp.strike) * s.peOI;
    }
    if (loss < minLoss) { minLoss = loss; maxPain = exp.strike; }
  }

  return { callWall, putWall, maxPain, netGex, pcr: totalPE / Math.max(1, totalCE), rows };
}

// ---------------- Multi-Regime Setup Archetypes ----------------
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
  grade: "AAA+" | "A+" | "B" | "WATCH";
  confidence: number;
  entry: number;
  sl: number;
  t1: number;
  t2: number;
  evidence: string[];
  blockers: string[];
};

export type Signal = {
  id?: string;
  dir: "BUY" | "SELL";
  entry: number;
  sl: number;
  t1: number;
  t2: number;
  risk: number;
  rrT1?: number;
  rrT2?: number;
  setup: string;
  setupType: SetupType;
  confidence: number;
  grade: "AAA+" | "A+" | "B" | "WATCH";
  evidence: string[];
  instrument?: string;
  contextAtEntry?: SessionAnchors;
};

export type SessionAnchors = {
  pdh: number | null;
  pdl: number | null;
  pdc: number | null;
  pdRange: number | null;
  sessionOpen: number | null;
  ibHigh: number | null;
  ibLow: number | null;
  vwap: number | null;
  ema20: number | null;
  poc: number | null;
  vah: number | null;
  val: number | null;
};

export function istDay(t: number): string {
  const d = new Date(t + 330 * 60000);
  return d.toISOString().slice(0, 10);
}

export function computeAnchors(candles: Candle[], vpTick = 1): SessionAnchors {
  if (!candles.length) {
    return { pdh: null, pdl: null, pdc: null, pdRange: null, sessionOpen: null, ibHigh: null, ibLow: null, vwap: null, ema20: null, poc: null, vah: null, val: null };
  }
  const lastT = candles[candles.length - 1]!.t;
  const curDay = istDay(lastT);
  const curCandles = candles.filter((c) => istDay(c.t) === curDay);
  const priorCandles = candles.filter((c) => istDay(c.t) !== curDay);

  let pdh: number | null = null, pdl: number | null = null, pdc: number | null = null;
  if (priorCandles.length > 0) {
    const priorDay = istDay(priorCandles[priorCandles.length - 1]!.t);
    const dayCandles = priorCandles.filter((c) => istDay(c.t) === priorDay);
    if (dayCandles.length > 0) {
      pdh = Math.max(...dayCandles.map((c) => c.h));
      pdl = Math.min(...dayCandles.map((c) => c.l));
      pdc = dayCandles[dayCandles.length - 1]!.c;
    }
  }

  const sessionOpen = curCandles.length > 0 ? curCandles[0]!.o : null;
  const ibCandles = curCandles.slice(0, 12);
  const ibHigh = ibCandles.length > 0 ? Math.max(...ibCandles.map((c) => c.h)) : null;
  const ibLow = ibCandles.length > 0 ? Math.min(...ibCandles.map((c) => c.l)) : null;

  let cumPV = 0, cumV = 0;
  for (const c of curCandles) {
    const tp = (c.h + c.l + c.c) / 3;
    cumPV += tp * c.v;
    cumV += c.v;
  }
  const vwap = cumV > 0 ? Math.round((cumPV / cumV) * 10) / 10 : null;

  let ema20: number | null = null;
  if (candles.length >= 20) {
    const k = 2 / 21;
    let prev = candles.slice(0, 20).reduce((s, c) => s + c.c, 0) / 20;
    for (let i = 20; i < candles.length; i++) prev = candles[i]!.c * k + prev * (1 - k);
    ema20 = Math.round(prev * 10) / 10;
  }

  const vp = computeVolumeProfile(curCandles, vpTick);
  return {
    pdh, pdl, pdc,
    pdRange: pdh != null && pdl != null ? Math.round((pdh - pdl) * 10) / 10 : null,
    sessionOpen, ibHigh, ibLow, vwap, ema20,
    poc: vp?.poc ?? null, vah: vp?.vah ?? null, val: vp?.val ?? null,
  };
}

export function anchorEvidence(dir: "BUY" | "SELL", a: SessionAnchors, price: number): string[] {
  const ev: string[] = [];
  if (a.pdh != null && dir === "BUY" && price > a.pdh) ev.push(`Holding above Previous Day High (${a.pdh})`);
  if (a.pdl != null && dir === "SELL" && price < a.pdl) ev.push(`Trading below Previous Day Low (${a.pdl})`);
  if (a.poc != null) {
    if (dir === "BUY" && price > a.poc) ev.push(`Above Session POC (${a.poc})`);
    if (dir === "SELL" && price < a.poc) ev.push(`Below Session POC (${a.poc})`);
  }
  if (a.vwap != null) {
    if (dir === "BUY" && price >= a.vwap) ev.push(`Above Intraday VWAP (${a.vwap})`);
    if (dir === "SELL" && price <= a.vwap) ev.push(`Below Intraday VWAP (${a.vwap})`);
  }
  return ev;
}

// ---------------- Pure Strategy Engine Evaluator ----------------
export function evaluate(
  closed: Candle[],
  chain: Strike[],
  profile?: InstrumentProfile,
  nowMs = Date.now(),
  flags: EngineFlags = DEFAULT_FLAGS,
) {
  const P = profile ?? DEFAULT_PROFILE;
  const price = closed.at(-1)?.c ?? 0;
  const analysis = analyzeChain(chain, price);
  const anchors = computeAnchors(closed, P.tickSize > 1 ? P.tickSize : 1);
  const fvgs = findFVGs(closed);
  const f15 = findFVGs(to15m(closed));
  const f60 = findFVGs(to60m(closed));
  const ms = analyzeStructure(closed);
  const ms15 = analyzeStructure(to15m(closed));
  const ms60 = analyzeStructure(to60m(closed));
  const trend15 = ms15.trend;
  const trend60 = ms60.trend;

  // Additive Global Sessions & 4-Stage Reversal State Machine
  const sessions = detectGlobalSessions(closed);
  const reversal = evaluateReversalMachine(closed, chain, sessions, anchors, P);

  // CVD calculation
  const cvd: number[] = [];
  let sum = 0;
  for (const c of closed) { sum += c.d ?? 0; cvd.push(sum); }
  const cvdSlice = cvd.slice(-6);
  const cvdSlope = cvdSlice.length >= 2 ? (cvdSlice[cvdSlice.length - 1]! - cvdSlice[0]!) / cvdSlice.length : 0;

  // Volume Expansion
  const vSlice = closed.slice(-6);
  const avgV = vSlice.length ? vSlice.reduce((s, c) => s + c.v, 0) / vSlice.length : 1;
  const lastV = closed.at(-1)?.v ?? 0;
  const volumeRatio = avgV > 0 ? Math.round((lastV / avgV) * 100) / 100 : 1;
  const volumeExpansion = volumeRatio >= 1.25;

  // Futures OI
  const lastOI = closed.at(-1)?.oi;
  const prevOI = closed.at(-2)?.oi;
  const futuresOiChange = lastOI != null && prevOI != null ? lastOI - prevOI : null;
  const priceChg = closed.at(-1) && closed.at(-2) ? closed.at(-1)!.c - closed.at(-2)!.c : 0;

  let futuresParticipation = "UNAVAILABLE";
  if (futuresOiChange != null) {
    if (priceChg > 0 && futuresOiChange > 0) futuresParticipation = "LONG_BUILDUP";
    else if (priceChg < 0 && futuresOiChange > 0) futuresParticipation = "SHORT_BUILDUP";
    else if (priceChg > 0 && futuresOiChange < 0) futuresParticipation = "SHORT_COVERING";
    else if (priceChg < 0 && futuresOiChange < 0) futuresParticipation = "LONG_UNWINDING";
    else futuresParticipation = "FLAT";
  }

  const oiSupports = (dir: "BUY" | "SELL") =>
    dir === "BUY"
      ? futuresParticipation === "LONG_BUILDUP" || futuresParticipation === "SHORT_COVERING"
      : futuresParticipation === "SHORT_BUILDUP" || futuresParticipation === "LONG_UNWINDING";

  // Macro Bias
  const biasDir = analysis.pcr >= 1.05 ? "BULL" : analysis.pcr <= 0.95 ? "BEAR" : "NEUTRAL";
  const bias = { dir: biasDir as "BULL" | "BEAR" | "NEUTRAL", score: Math.round(analysis.pcr * 50) };

  const canEnter = entriesOpen(P, nowMs);
  const candidates: SetupCandidate[] = [];

  // Reversal Setup Insertion (Exempt from 1h structure block)
  if (reversal.isQualified && reversal.reversalSignal) {
    const s = reversal.reversalSignal;
    candidates.push({
      setupType: "SESSION_ABSORPTION_REVERSAL",
      dir: s.dir,
      score: s.confidence,
      grade: s.grade,
      confidence: s.confidence,
      entry: s.entry,
      sl: s.sl,
      t1: s.t1,
      t2: s.t2,
      evidence: s.evidence,
      blockers: [],
    });
  }

  // Existing Standard Setups
  const lastEvent = ms.events.at(-1);
  const trigger = lastEvent ? `${lastEvent.kind} ${lastEvent.dir === "BULL" ? "↑" : "↓"} @ ${lastEvent.price}` : null;
  const loc = { ok: true, inside: fvgs.filter((f) => !f.mitigated && price >= f.low && price <= f.high) };

  // Patterns
  const c15 = to15m(closed);
  const patterns: ChartPattern[] = [
    ...findChartPatterns(closed, ms.swings, "5m"),
    ...findChartPatterns(c15, ms15.swings, "15m"),
  ];

  // Best candidate selection
  const bestCandidate = candidates.sort((a, b) => b.score - a.score)[0] ?? null;
  let signal: Signal | null = null;

  if (bestCandidate && canEnter) {
    const risk = Math.max(P.minRisk, Math.abs(bestCandidate.entry - bestCandidate.sl));
    signal = {
      dir: bestCandidate.dir,
      entry: bestCandidate.entry,
      sl: bestCandidate.sl,
      t1: bestCandidate.t1,
      t2: bestCandidate.t2,
      risk,
      rrT1: Math.round((Math.abs(bestCandidate.t1 - bestCandidate.entry) / risk) * 10) / 10,
      rrT2: Math.round((Math.abs(bestCandidate.t2 - bestCandidate.entry) / risk) * 10) / 10,
      setup: bestCandidate.setupType,
      setupType: bestCandidate.setupType,
      confidence: bestCandidate.confidence,
      grade: bestCandidate.grade,
      evidence: [...bestCandidate.evidence, ...anchorEvidence(bestCandidate.dir, anchors, price)],
      instrument: P.id,
      contextAtEntry: anchors,
    };
  }

  const regime = ms.trend ? ("TRENDING" as const) : ("RANGE" as const);
  const checks = {
    bias: bias.dir !== "NEUTRAL",
    location: loc.ok,
    trigger: !!trigger,
    cvd: cvdSlope !== 0,
    hedging: oiSupports("BUY") || oiSupports("SELL"),
    volume: volumeExpansion,
  };

  return {
    patterns, price, analysis, bias, anchors, f15, f60, fvgs, loc, ms, trend15, trend60,
    entriesOpen: canEnter, trigger, cvd, cvdSlope, checks, signal, candidates, regime,
    volumeRatio, futuresOiChange, futuresParticipation, profile: P,
    sessions, reversal,
  };
}

export type Evaluation = ReturnType<typeof evaluate>;

// ---------------- Desk Pulse Plain-English Advice ----------------
export type DeskPulse = { tone: "BULL" | "BEAR" | "NEUTRAL"; state: string; tactics: string; context?: string };

export function deskPulse(ev: Evaluation): DeskPulse {
  const { reversal, sessions, price } = ev;

  // 1. Institutional Reversal Sequence in Progress
  if (reversal && reversal.stage !== "IDLE") {
    if (reversal.stage === "RECLAIMED") {
      return {
        tone: reversal.dir === "BUY" ? "BULL" : "BEAR",
        state: `AAA+ ${reversal.dir} REVERSAL CONFIRMED`,
        tactics: "PREPARE TO EXECUTE ENTRY",
        context: `${reversal.levelSource} was swept and absorbed with ${reversal.exhaustionCvdDropPercent}% CVD exhaustion and +${reversal.gexRoCPercent}% GEX RoC. Reclaim complete.`,
      };
    }
    return {
      tone: "NEUTRAL",
      state: `REVERSAL RADAR · ${reversal.stage}`,
      tactics: "MONITORING 10-MIN RECLAIM",
      context: `Tracking liquidity sweep around ${reversal.levelSource}. CVD exhaustion detected; awaiting confirmed 5m close back inside boundary.`,
    };
  }

  // 2. Session Liquidity Sweeps
  if (sessions?.activeSweeps?.length) {
    const sw = sessions.activeSweeps[0]!;
    return {
      tone: sw.levelType === "LOW" ? "BULL" : "BEAR",
      state: `${sw.session.toUpperCase()} ${sw.levelType} SWEPT`,
      tactics: "WATCH FOR FAKE BREAKOUT",
      context: `Price swept ${sw.session} ${sw.levelType} at ${sw.levelPrice} by ${sw.sweepDepthPts} pts. Look for absorption before following breakout.`,
    };
  }

  // 3. Normal Market Flow
  return {
    tone: ev.bias.dir === "BULL" ? "BULL" : ev.bias.dir === "BEAR" ? "BEAR" : "NEUTRAL",
    state: `${ev.profile.label} IN ${ev.regime} MODE`,
    tactics: "MONITORING CLOSED 5M CANDLES",
    context: `Macro bias is ${ev.bias.dir} with PCR at ${ev.analysis.pcr.toFixed(2)}. Engine scanning for A+ and AAA+ confluence signals.`,
  };
}

// ---------------- Trade Monitor ----------------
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

export function openTrade(
  s: Omit<Signal, "id" | "rrT1" | "rrT2"> & Partial<Pick<Signal, "id" | "rrT1" | "rrT2">>,
  t: number,
): Trade {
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

export function stepTrade(
  tr: Trade,
  candle: Candle,
  ctx: { fvgs: FVG[]; cvdSlope: number; swings: Swing[] },
): Trade {
  if (tr.status === "CLOSED") return tr;
  const p = candle.c;
  const bull = tr.dir === "BUY";
  let { sl, t1Hit } = tr;
  const log = [...tr.log];

  // Stop Loss Hit
  if ((bull && candle.l <= sl) || (!bull && candle.h >= sl)) {
    const exit = sl;
    const points = Math.round((bull ? exit - tr.entry : tr.entry - exit) * 10) / 10;
    const outcome = points > 0 ? "WIN" : points === 0 ? "BE" : "LOSS";
    log.push({ t: candle.t, text: `Stop loss hit at ${sl} (${points > 0 ? "+" : ""}${points} pts)`, kind: outcome === "WIN" ? "success" : "danger" });
    return { ...tr, status: "CLOSED", exit, closedAt: candle.t, points, outcome, log, lastPrice: p };
  }

  // Target 1 Hit
  if (!t1Hit && ((bull && candle.h >= tr.t1) || (!bull && candle.l <= tr.t1))) {
    t1Hit = true;
    sl = tr.entry; // Ratchet stop to Breakeven
    log.push({ t: candle.t, text: `Target 1 reached at ${tr.t1} · Stop ratcheted to Breakeven (${sl})`, kind: "success" });
  }

  // Target 2 Hit
  if ((bull && candle.h >= tr.t2) || (!bull && candle.l <= tr.t2)) {
    const exit = tr.t2;
    const points = Math.round((bull ? exit - tr.entry : tr.entry - exit) * 10) / 10;
    log.push({ t: candle.t, text: `Target 2 reached at ${tr.t2} · Trade fully closed (+${points} pts)`, kind: "success" });
    return { ...tr, status: "CLOSED", exit, closedAt: candle.t, points, outcome: "WIN", log, lastPrice: p, t1Hit };
  }

  return { ...tr, sl, t1Hit, lastPrice: p, log };
}

export function closeTrade(tr: Trade, exitPrice: number, t: number, reason: string): Trade {
  const bull = tr.dir === "BUY";
  const points = Math.round((bull ? exitPrice - tr.entry : tr.entry - exitPrice) * 10) / 10;
  const outcome = points > 0 ? "WIN" : points === 0 ? "BE" : "LOSS";
  const log = [...tr.log, { t, text: `Manually closed at ${exitPrice}: ${reason} (${points > 0 ? "+" : ""}${points} pts)`, kind: outcome === "WIN" ? "success" : "danger" as LogKind }];
  return { ...tr, status: "CLOSED", exit: exitPrice, closedAt: t, points, outcome, log, lastPrice: exitPrice };
}
