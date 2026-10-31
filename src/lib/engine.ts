// 3-tier strategy engine + active trade monitor (pure functions).
import { M15, type Candle, type Strike } from "./sim";
import { DEFAULT_PROFILE, type InstrumentProfile } from "./instruments";
import { istMinutes, entriesOpen } from "./session";

export const WALL_ZONE = 20;
export const T1_RR = 1.5;
export const SL_BUFFER = 2;

export type Dir = "BULL" | "BEAR" | "NEUTRAL";
export type ChainRow = Strike & { gex: number };
export type ChainAnalysis = {
  rows: ChainRow[];
  netGex: number;
  callWall: number;
  putWall: number;
  maxPain: number;
  oiShift: number;
  pcr: number;
  oiCallWall: number;
  oiPutWall: number;
  deltaWeightedWalls: boolean;
  callWallOiChange: number;
  putWallOiChange: number;
};
export const M60 = 60 * 60 * 1000;
export type FVG = { t: number; low: number; high: number; kind: "BULL" | "BEAR"; tf?: string; ce?: number; mitigated?: boolean; inverted?: boolean };
export type Swing = { i: number; t: number; price: number; kind: "H" | "L" };
export type StructEvent = { i: number; t: number; dir: "BULL" | "BEAR"; type: "BOS" | "CHoCH"; level: number };

export function analyzeChain(chain: Strike[], spot: number, lot = 100, wallBand = 50): ChainAnalysis {
  if (!chain.length)
    return { rows: [], netGex: 0, callWall: spot, putWall: spot, maxPain: spot, oiShift: 0, pcr: 1, oiCallWall: spot, oiPutWall: spot, deltaWeightedWalls: false, callWallOiChange: 0, putWallOiChange: 0 };
  const rows = chain.map((s) => ({
    ...s,
    gex: ((s.ceGamma * s.ceOI - s.peGamma * s.peOI) * spot * spot * 0.01 * lot) / 1e7,
  }));
  const netGex = rows.reduce((a, r) => a + r.gex, 0);
  const oiCallWall = rows.reduce((b, r) => (r.ceOI > b.ceOI ? r : b), rows[0]!).strike;
  const oiPutWall = rows.reduce((b, r) => (r.peOI > b.peOI ? r : b), rows[0]!).strike;
  const hasCallDelta = rows.some((r) => typeof r.ceDelta === "number" && Number.isFinite(r.ceDelta));
  const hasPutDelta = rows.some((r) => typeof r.peDelta === "number" && Number.isFinite(r.peDelta));
  const callWall = hasCallDelta
    ? rows.reduce((best, row) => row.ceOI * Math.abs(row.ceDelta ?? 0) > best.ceOI * Math.abs(best.ceDelta ?? 0) ? row : best, rows[0]!).strike
    : oiCallWall;
  const putWall = hasPutDelta
    ? rows.reduce((best, row) => row.peOI * Math.abs(row.peDelta ?? 0) > best.peOI * Math.abs(best.peDelta ?? 0) ? row : best, rows[0]!).strike
    : oiPutWall;
  let maxPain = rows[0]!.strike;
  let best = Infinity;
  for (const k of rows) {
    const pay = rows.reduce(
      (a, s) => a + s.ceOI * Math.max(0, k.strike - s.strike) + s.peOI * Math.max(0, s.strike - k.strike),
      0,
    );
    if (pay < best) {
      best = pay;
      maxPain = k.strike;
    }
  }
  const oiShift = rows.reduce((a, r) => a + r.peChg - r.ceChg, 0);
  const pcr = rows.reduce((a, r) => a + r.peOI, 0) / Math.max(1, rows.reduce((a, r) => a + r.ceOI, 0));
  const callWallOiChange = rows.filter((r) => Math.abs(r.strike - callWall) <= wallBand).reduce((sum, r) => sum + r.ceChg, 0);
  const putWallOiChange = rows.filter((r) => Math.abs(r.strike - putWall) <= wallBand).reduce((sum, r) => sum + r.peChg, 0);
  return { rows, netGex, callWall, putWall, maxPain, oiShift, pcr, oiCallWall, oiPutWall, deltaWeightedWalls: hasCallDelta && hasPutDelta, callWallOiChange, putWallOiChange };
}

export function macroBias(a: ChainAnalysis, spot: number, band = 10) {
  const reasons: string[] = [];
  let score = 0;
  if (a.oiShift > 0) {
    score++;
    reasons.push(`Put addition outpaces calls (+${a.oiShift.toLocaleString()}) — support building`);
  } else if (a.oiShift < 0) {
    score--;
    reasons.push(`Call addition outpaces puts (${a.oiShift.toLocaleString()}) — supply building`);
  }
  if (spot < a.maxPain - band) {
    score++;
    reasons.push(`Below Max Pain ${a.maxPain} — upward gravitational pull`);
  } else if (spot > a.maxPain + band) {
    score--;
    reasons.push(`Above Max Pain ${a.maxPain} — downward pull`);
  }
  if (spot - a.putWall < a.callWall - spot) {
    score++;
    reasons.push(`Closer to Put Wall ${a.putWall} than Call Wall ${a.callWall}`);
  } else {
    score--;
    reasons.push(`Closer to Call Wall ${a.callWall} than Put Wall ${a.putWall}`);
  }
  const regime = a.netGex >= 0 ? "Positive GEX — mean-reverting, walls likely to hold" : "Negative GEX — trend-amplifying, breaks extend";
  const dir: Dir = score >= 2 ? "BULL" : score <= -2 ? "BEAR" : "NEUTRAL";
  return { dir, score, reasons, regime };
}

/** Aggregate 5m candles to any higher timeframe (minutes). */
export function toTF(c: Candle[], ms: number): Candle[] {
  const out: Candle[] = [];
  for (const k of c) {
    const t = Math.floor(k.t / ms) * ms;
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, k.h);
      last.l = Math.min(last.l, k.l);
      last.c = k.c;
      last.v += k.v;
      last.d += k.d;
    } else out.push({ ...k, t });
  }
  return out;
}

export function to15m(c: Candle[]): Candle[] {
  return toTF(c, M15);
}

export function to60m(c: Candle[]): Candle[] {
  return toTF(c, M60);
}

/**
 * Fair value gaps on one timeframe, with institutional metadata:
 * ce = consequent encroachment (50% mitigation level), mitigated = price already traded to ce,
 * inverted = closes traded fully through the gap, flipping it into an opposing zone (IFVG).
 */
export function findFVGs(c: Candle[], tf = "15m"): FVG[] {
  const out: FVG[] = [];
  for (let i = 2; i < c.length; i++) {
    const a = c[i - 2]!;
    const b = c[i]!;
    let g: FVG | null = null;
    if (b.l > a.h) g = { t: c[i - 1]!.t, low: a.h, high: b.l, kind: "BULL" };
    else if (b.h < a.l) g = { t: c[i - 1]!.t, low: b.h, high: a.l, kind: "BEAR" };
    if (!g) continue;
    g.tf = tf;
    g.ce = Math.round(((g.low + g.high) / 2) * 10) / 10;
    const later = c.slice(i + 1);
    g.mitigated = later.some((k) => (g.kind === "BULL" ? k.l <= g.ce! : k.h >= g.ce!));
    g.inverted = later.some((k) => (g.kind === "BULL" ? k.c < g.low : k.c > g.high));
    out.push(g);
  }
  return out.slice(-8);
}

/** Multi-timeframe FVG hierarchy: 15m execution gaps + 1h institutional gaps. */
export function findFVGsTF(c5: Candle[]): { f15: FVG[]; f60: FVG[]; all: FVG[] } {
  const f15 = findFVGs(to15m(c5), "15m");
  const f60 = findFVGs(to60m(c5), "1h");
  return { f15, f60, all: [...f15, ...f60] };
}

export function findSwings(c: Candle[], k = 2): Swing[] {
  const out: Swing[] = [];
  for (let i = k; i < c.length - k; i++) {
    const w = c.slice(i - k, i + k + 1);
    if (w.every((x, j) => j === k || x.h < c[i]!.h)) out.push({ i, t: c[i]!.t, price: c[i]!.h, kind: "H" });
    if (w.every((x, j) => j === k || x.l > c[i]!.l)) out.push({ i, t: c[i]!.t, price: c[i]!.l, kind: "L" });
  }
  return out;
}

export function marketStructure(c: Candle[], k = 2) {
  const swings = findSwings(c, k);
  const events: StructEvent[] = [];
  let trend: "BULL" | "BEAR" | null = null;
  let hi: Swing | null = null;
  let lo: Swing | null = null;
  let hiBroken = false;
  let loBroken = false;
  for (let i = 0; i < c.length; i++) {
    for (const s of swings)
      if (s.i + k === i) {
        if (s.kind === "H") [hi, hiBroken] = [s, false];
        else [lo, loBroken] = [s, false];
      }
    const cl = c[i]!.c;
    if (hi && !hiBroken && cl > hi.price) {
      events.push({ i, t: c[i]!.t, dir: "BULL", type: trend === "BEAR" ? "CHoCH" : "BOS", level: hi.price });
      trend = "BULL";
      hiBroken = true;
    }
    if (lo && !loBroken && cl < lo.price) {
      events.push({ i, t: c[i]!.t, dir: "BEAR", type: trend === "BULL" ? "CHoCH" : "BOS", level: lo.price });
      trend = "BEAR";
      loBroken = true;
    }
  }
  return { swings, events, trend };
}

export function cvdSeries(c: Candle[]) {
  let s = 0;
  return c.map((k) => (s += k.d));
}

export function slope(v: number[], n = 6) {
  const y = v.slice(-n);
  const m = y.length;
  if (m < 2) return 0;
  const mx = (m - 1) / 2;
  const my = y.reduce((a, b) => a + b, 0) / m;
  let num = 0;
  let den = 0;
  y.forEach((val, i) => {
    num += (i - mx) * (val - my);
    den += (i - mx) ** 2;
  });
  return num / den;
}

/** IST calendar day (YYYY-MM-DD) for a timestamp. */
export function istDay(t: number): string {
  return new Date(t + 330 * 60000).toISOString().slice(0, 10);
}

export type Anchors = {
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

/** Prior-day levels (PDH/PDL/PDC), session open, initial balance (first 60m), session VWAP — pure from candles. */
export function computeAnchors(closed: Candle[], sessionStartMin: number, now = Date.now()): Anchors {
  const empty: Anchors = { pdh: null, pdl: null, pdc: null, priorDay: null, sessionOpen: null, ibHigh: null, ibLow: null, vwap: null, dayHigh: null, dayLow: null, pdRange: null };
  if (!closed.length) return empty;
  const byDay = new Map<string, Candle[]>();
  for (const c of closed) {
    const d = istDay(c.t);
    const arr = byDay.get(d);
    if (arr) arr.push(c);
    else byDay.set(d, [c]);
  }
  const today = istDay(now);
  const out = { ...empty };
  const prior = [...byDay.keys()].filter((d) => d < today).sort().at(-1);
  if (prior) {
    const pc = byDay.get(prior)!;
    out.priorDay = prior;
    out.pdh = Math.max(...pc.map((c) => c.h));
    out.pdl = Math.min(...pc.map((c) => c.l));
    out.pdc = pc.at(-1)!.c;
    out.pdRange = Math.round((out.pdh - out.pdl) * 10) / 10;
  }
  const tc = byDay.get(today);
  if (tc?.length) {
    out.sessionOpen = tc[0]!.o;
    out.dayHigh = Math.max(...tc.map((c) => c.h));
    out.dayLow = Math.min(...tc.map((c) => c.l));
    const ib = tc.filter((c) => {
      const m = istMinutes(c.t);
      return m >= sessionStartMin && m <= sessionStartMin + 60;
    });
    if (ib.length) {
      out.ibHigh = Math.max(...ib.map((c) => c.h));
      out.ibLow = Math.min(...ib.map((c) => c.l));
    }
    const pv = tc.reduce((a, c) => a + c.v, 0);
    if (pv > 0) out.vwap = Math.round((tc.reduce((a, c) => a + ((c.h + c.l + c.c) / 3) * c.v, 0) / pv) * 10) / 10;
  }
  return out;
}

/** HTF context recorded with every trade for the end-of-day autopsy. */
export type TradeContext = {
  pdh: number | null;
  pdl: number | null;
  pdc: number | null;
  sessionOpen: number | null;
  ibHigh: number | null;
  ibLow: number | null;
  vwap: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  netGex: number;
  callWall: number;
  putWall: number;
  maxPain: number;
  rvol: number;
  futuresParticipation: string;
  futuresBasis?: number | null;
  htfTrend15: "BULL" | "BEAR" | null;
  htfTrend60: "BULL" | "BEAR" | null;
  fvg15?: string | null;
  fvg1h?: string | null;
  bias: Dir;
  regime: string;
  intraday: true;
};

/** Anchor narrative appended to signal evidence: VWAP position + the relevant prior-day level. */
export function anchorEvidence(dir: "BUY" | "SELL", an: Anchors, price: number): string[] {
  const out: string[] = [];
  const bull = dir === "BUY";
  if (an.vwap != null) out.push(`Price ${price > an.vwap ? "above" : "below"} session VWAP ${an.vwap}`);
  if (bull && an.pdl != null) out.push(`PDL ${an.pdl} anchors demand below`);
  if (bull && an.pdh != null && an.pdh > price) out.push(`PDH ${an.pdh} overhead`);
  if (!bull && an.pdh != null) out.push(`PDH ${an.pdh} caps supply above`);
  if (!bull && an.pdl != null && an.pdl < price) out.push(`PDL ${an.pdl} below`);
  return out;
}

export function locationFilter(price: number, a: Pick<ChainAnalysis, "callWall" | "putWall">, fvgs: FVG[], zone = WALL_ZONE, anchors?: Anchors) {
  const walls = [
    { name: "Call Wall", level: a.callWall },
    { name: "Put Wall", level: a.putWall },
  ];
  if (anchors) {
    if (anchors.pdh != null) walls.push({ name: "PDH", level: anchors.pdh });
    if (anchors.pdl != null) walls.push({ name: "PDL", level: anchors.pdl });
  }
  const near = walls.filter((w) => Math.abs(price - w.level) <= zone);
  const inside = fvgs.filter((f) => !f.inverted && price >= f.low && price <= f.high);
  const label = near[0] ? `${near[0].name} ${near[0].level}` : inside[0] ? `${inside[0].tf ?? "15m"} ${inside[0].kind} FVG` : "";
  return { ok: near.length > 0 || inside.length > 0, near, inside, label };
}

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
  metadata: Partial<Pick<Signal, "setupType" | "confidence" | "grade" | "evidence" | "instrument">> = {},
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
    slBuffer: limits.slBuffer,
  };
}

export function evaluate(closed: Candle[], chain: Strike[], profile: InstrumentProfile = DEFAULT_PROFILE, now = Date.now()) {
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

  // Multi-timeframe confluence: HTF structure + 1h FVG hierarchy shift every candidate's score.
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
    const adjusted = Math.max(0, Math.min(100, score + htf.adj));
    const required = setupType === "CALL_WALL_BREAKOUT" || setupType === "PUT_WALL_BREAKDOWN" ? 70 : 72;
    
    // Baseline A+ qualification: rule score >= 70 and aligned 5m swing break
    const qualifies = adjusted >= required && hasRecentStructure(dir);
    
    // Grade-up criteria: institutional proofs promote A+ into AAA+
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
      qualifies, // TRUE for both A+ and AAA+
      evidence: [
        ...evidence,
        ...htf.ev,
        ...(grade === "AAA+" ? ["AAA+ institutional confluence: Volume + Futures OI aligned"] : []),
      ],
      blockers: [
        ...blockers,
        ...htf.bl,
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
    signal = buildSignal(bestCandidate.dir, price, ms.swings, fvgs, analysis,
      `${P.label} · ${bestCandidate.setupType.replaceAll("_", " ")} · ${bestCandidate.grade} confluence`,
      { setupType: bestCandidate.setupType, confidence: bestCandidate.score, grade, evidence: [...bestCandidate.evidence, ...anchorEvidence(bestCandidate.dir, anchors, price)], instrument: P.id },
      { slBuffer: P.slBuffer, minRisk: P.minRisk, maxRisk: P.maxRisk });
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
    points: Math.round(points * 10) / 10,
    rr: Math.round(rr * 100) / 100,
    outcome,
    autopsy,
    log: [...tr.log, { t, text: `${reason} — exit ${exit} (${points >= 0 ? "+" : ""}${points.toFixed(1)} pts)`, kind: outcome === "LOSS" ? "danger" : "success" }],
  };
}

export function stepTrade(tr: Trade, c: Candle, ctx: { fvgs: FVG[]; cvdSlope: number; swings: Swing[] }): Trade {
  if (tr.status !== "OPEN") return tr;
  const bull = tr.dir === "BUY";
  const sign = bull ? 1 : -1;
  const hitSL = bull ? c.l <= tr.sl : c.h >= tr.sl;
  const hitT1 = !tr.t1Hit && (bull ? c.h >= tr.t1 : c.l <= tr.t1);

  // 1. Structural or Trailing SL hit -> close trade
  if (hitSL) {
    const isTrailing = tr.t1Hit || tr.sl !== tr.initialSl;
    return closeTrade(tr, tr.sl, c.t, isTrailing ? "Trailing profit-protection stop hit" : "Structural stop loss hit");
  }

  let next: Trade = { ...tr, lastPrice: c.c, log: [...tr.log] };
  const push = (text: string, kind: LogKind) => next.log.push({ t: c.t, text, kind });

  // 2. Target 1 reached -> Book 50% & lock stop to +0.4R minimum
  if (hitT1) {
    next.t1Hit = true;
    const profitLock = tr.entry + sign * Math.max(tr.slBuffer ?? 5, 0.4 * tr.risk);
    const targetSl = Math.round(profitLock * 10) / 10;
    if (bull ? targetSl > next.sl : targetSl < next.sl) {
      next.sl = targetSl;
    } else {
      next.sl = tr.entry;
    }
    push(`Target 1 ${tr.t1} hit — 50% booked! Trailing stop locked at ${next.sl}`, "success");
  }

  // 3. Target 2 reached -> Full exit
  if (next.t1Hit && (bull ? c.h >= tr.t2 : c.l <= tr.t2)) {
    return closeTrade(next, tr.t2, c.t, "Target 2 reached");
  }

  // 4. PRE-T1 DYNAMIC RATCHET (Protects +100 pt moves from giving back profits)
  const peakFavorable = bull ? c.h - tr.entry : tr.entry - c.l;
  const distToT1 = Math.abs(tr.t1 - tr.entry);
  const progressRatio = distToT1 > 0 ? peakFavorable / distToT1 : 0;

  if (!next.t1Hit) {
    // Stage 2: Excursion >= 1.0R or >= 75% progress to T1 -> Lock in +0.5R profit!
    if (progressRatio >= 0.75 || peakFavorable >= 1.0 * tr.risk) {
      const lock05R = tr.entry + sign * (0.5 * tr.risk);
      const targetSl = Math.round(lock05R * 10) / 10;
      if (bull ? targetSl > next.sl : targetSl < next.sl) {
        next.sl = targetSl;
        push(`Move reached +${peakFavorable.toFixed(0)} pts (${(peakFavorable / tr.risk).toFixed(1)}R) — SL trailed to profit lock ${next.sl} (+0.5R)`, "success");
      }
    }
    // Stage 1: Excursion >= 0.75R or >= 55% progress to T1 -> Ratchet to Breakeven+
    else if (progressRatio >= 0.55 || peakFavorable >= 0.75 * tr.risk) {
      const beBuffer = tr.entry + sign * Math.min(5, tr.slBuffer ?? 2);
      const targetSl = Math.round(beBuffer * 10) / 10;
      if (bull ? targetSl > next.sl : targetSl < next.sl) {
        next.sl = targetSl;
        push(`Move reached +${peakFavorable.toFixed(0)} pts — SL ratcheted to Breakeven+ (${next.sl})`, "info");
      }
    }
  }

  // 5. POST-T1 SWING TRAILING (Trail runner behind newly formed 5m swings)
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

  // 6. Candle commentary & progress notes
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
    equity,
    closed,
  };
}
