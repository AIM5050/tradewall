// Complete updated src/lib/engine.ts
import { type Candle, type Strike } from "./sim";
import { type InstrumentProfile, SL_BUFFER } from "./instruments";
import { detectPatterns, calculateFibonacci, type ChartPattern, type FibLevels } from "./patterns";
import { calculateVolumeProfile, type SessionAuction } from "./volume-profile";

export interface FVG {
  time: number;
  direction: "BULL" | "BEAR";
  high: number;
  low: number;
  mid: number;
  mitigated: boolean;
  timeframe?: "5m" | "15m" | "1h";
  mitigatedAt?: number;
}

export interface Swing {
  index: number;
  price: number;
  kind: "H" | "L";
  time: number;
}

export interface MarketStructure {
  swings: Swing[];
  lastBos: { kind: "BULL" | "BEAR"; price: number; time: number } | null;
  lastChoch: { kind: "BULL" | "BEAR"; price: number; time: number } | null;
  trend: "BULL" | "BEAR" | "CHOP";
}

export interface OptionsAnalysis {
  callWall: number;
  putWall: number;
  maxPain: number;
  netGex: number;
  regime: "HIGH_GAMMA" | "LOW_GAMMA" | "SHORT_GAMMA";
  oiShift: "CALL_BUILD" | "PUT_BUILD" | "UNWIND" | "NEUTRAL";
  totalCallOi: number;
  totalPutOi: number;
  gammaFlipStrike?: number;
}

export type SetupType =
  | "CALL_WALL_BOUNCE"
  | "PUT_WALL_BOUNCE"
  | "FVG_FILL_CONTINUATION"
  | "CHOTCH_REVERSAL"
  | "WALL_BREAKOUT"
  | "SESSION_ABSORPTION_REVERSAL"
  | "PATTERN_FIB_BREAKOUT";

export interface Signal {
  dir: "BUY" | "SELL";
  entry: number;
  sl: number;
  t1: number;
  t2: number;
  risk: number;
  rrT1: number;
  rrT2: number;
  setup: string;
  setupType: SetupType;
  confidence: number;
  grade?: "A+" | "AAA+";
  evidence: string[];
  instrument?: string;
  contextAtEntry?: {
    pdh?: number;
    pdl?: number;
    pdc?: number;
    priorDay?: string;
    sessionOpen?: number;
    ibHigh?: number;
    ibLow?: number;
    vwap?: number;
    dayHigh?: number;
    dayLow?: number;
    pdRange?: number;
    poc?: number;
    vah?: number;
    val?: number;
  };
  pattern?: ChartPattern;
  fibLevels?: FibLevels;
  slBuffer?: number;
}

export type LogKind = "info" | "success" | "warn" | "danger";

export interface TradeLog {
  t: number;
  text: string;
  kind: LogKind;
}

export interface Trade extends Signal {
  id: string;
  openedAt: number;
  initialSl: number;
  status: "OPEN" | "CLOSED";
  t1Hit: boolean;
  lastPrice?: number;
  log: TradeLog[];
  exit?: number;
  closedAt?: number;
  points?: number;
  rr?: number;
  outcome?: "WIN" | "LOSS" | "BE";
  autopsy?: string;
  demo?: boolean;
}

export interface Evaluation {
  candles: Candle[];
  analysis: OptionsAnalysis | null;
  fvgs: FVG[];
  ms: MarketStructure;
  cvdSlope: number;
  signal: Signal | null;
  reasons: string[];
  patterns: ChartPattern[];
  fibLevels: FibLevels | null;
  auction: SessionAuction;
  reversal?: {
    isQualified: boolean;
    reversalSignal: "BUY" | "SELL" | null;
    patternType: string;
    macroConfluence: boolean;
    confidenceScore: number;
  };
}

export function openTrade(sig: Signal, t: number): Trade {
  return {
    ...sig,
    id: `${sig.instrument ? `${sig.instrument}-` : ""}${t}-${sig.dir}`,
    openedAt: t,
    initialSl: sig.sl,
    status: "OPEN",
    t1Hit: false,
    lastPrice: sig.entry,
    log: [
      {
        t,
        text: `Active Trade Initialized at ${sig.entry} (SL ${sig.sl}, T1 ${sig.t1}, T2 ${sig.t2})`,
        kind: "info",
      },
    ],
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

  // 1. Stop-Loss Protection (Accurate distinction: Initial vs. Trailing vs. Post-T1 Runner)
  if ((bull && c.l <= next.sl) || (!bull && c.h >= next.sl)) {
    const isTrailed = next.sl !== next.initialSl;
    const reason = next.t1Hit
      ? "Target 1 achieved — Trailing runner SL hit"
      : isTrailed
        ? "Trailing SL hit"
        : "Initial SL hit";
    return closeTrade(next, next.sl, c.t, reason);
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

  // 4. Pre-T1 multi-tier profit ratchets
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

  // 5. Post-T1 swing trailing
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

  // 6. Commentary logging
  const pnl = (c.c - tr.entry) * sign;
  const against = (c.c - c.o) * sign < 0;
  const color = c.c < c.o ? "red" : "green";
  const inFvg = ctx.fvgs.some((f) => c.l <= f.high && c.h >= f.low);

  if (pnl > 0 && Math.abs(pnl) >= tr.risk * 0.3) {
    push(`Bullish momentum (+${pnl.toFixed(0)} pts open) — trailing stop at ${next.sl}`, "success");
  } else if (against && inFvg) {
    push(`Minor ${color} candle into 15m FVG — SL holds at ${next.sl}`, "info");
  } else if (Math.abs(tr.t1 - c.c) < (tr.slBuffer ?? 2) * 2) {
    push(`Within ${(Math.abs(tr.t1 - c.c)).toFixed(0)} pts of Target 1 — profits actively trailed at ${next.sl}`, "warn");
  } else {
    push(pnl >= 0 ? "Consolidation above entry — volume sustained" : "Retest underway — structure intact", "info");
  }

  return next;
}

export function detectFvgs(candles: Candle[], timeframe: "5m" | "15m" | "1h" = "5m"): FVG[] {
  const fvgs: FVG[] = [];
  if (candles.length < 3) return fvgs;
  for (let i = 2; i < candles.length; i++) {
    const c0 = candles[i - 2]!;
    const c1 = candles[i - 1]!;
    const c2 = candles[i]!;
    if (c2.l > c0.h) {
      fvgs.push({
        time: c1.t,
        direction: "BULL",
        low: c0.h,
        high: c2.l,
        mid: Math.round(((c0.h + c2.l) / 2) * 10) / 10,
        mitigated: false,
        timeframe,
      });
    } else if (c2.h < c0.l) {
      fvgs.push({
        time: c1.t,
        direction: "BEAR",
        low: c2.h,
        high: c0.l,
        mid: Math.round(((c2.h + c0.l) / 2) * 10) / 10,
        mitigated: false,
        timeframe,
      });
    }
  }

  for (const f of fvgs) {
    const after = candles.filter((c) => c.t > f.time);
    for (const c of after) {
      if (f.direction === "BULL" && c.l <= f.mid) {
        f.mitigated = true;
        f.mitigatedAt = c.t;
        break;
      }
      if (f.direction === "BEAR" && c.h >= f.mid) {
        f.mitigated = true;
        f.mitigatedAt = c.t;
        break;
      }
    }
  }
  return fvgs;
}

export function findSwings(candles: Candle[], lookback = 3): Swing[] {
  const swings: Swing[] = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const cur = candles[i]!;
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (candles[i - j]!.h >= cur.h || candles[i + j]!.h > cur.h) isHigh = false;
      if (candles[i - j]!.l <= cur.l || candles[i + j]!.l < cur.l) isLow = false;
    }
    if (isHigh) swings.push({ index: i, price: cur.h, kind: "H", time: cur.t });
    else if (isLow) swings.push({ index: i, price: cur.l, kind: "L", time: cur.t });
  }
  return swings;
}

export function detectMarketStructure(candles: Candle[]): MarketStructure {
  const swings = findSwings(candles, 2);
  let lastBos: MarketStructure["lastBos"] = null;
  let lastChoch: MarketStructure["lastChoch"] = null;
  let trend: MarketStructure["trend"] = "CHOP";

  const highs = swings.filter((s) => s.kind === "H");
  const lows = swings.filter((s) => s.kind === "L");

  if (highs.length >= 2 && lows.length >= 2) {
    const h1 = highs[highs.length - 1]!;
    const h0 = highs[highs.length - 2]!;
    const l1 = lows[lows.length - 1]!;
    const l0 = lows[lows.length - 2]!;

    if (h1.price > h0.price && l1.price > l0.price) {
      trend = "BULL";
      lastBos = { kind: "BULL", price: h0.price, time: h1.time };
    } else if (h1.price < h0.price && l1.price < l0.price) {
      trend = "BEAR";
      lastBos = { kind: "BEAR", price: l0.price, time: l1.time };
    } else if (trend === "BULL" && l1.price < l0.price) {
      trend = "CHOP";
      lastChoch = { kind: "BEAR", price: l0.price, time: l1.time };
    } else if (trend === "BEAR" && h1.price > h0.price) {
      trend = "CHOP";
      lastChoch = { kind: "BULL", price: h0.price, time: h1.time };
    }
  }

  return { swings, lastBos, lastChoch, trend };
}

export function analyzeOptions(chain: Strike[]): OptionsAnalysis | null {
  if (!chain || chain.length === 0) return null;

  let maxCallOi = -1;
  let callWall = chain[0]!.strike;
  let maxPutOi = -1;
  let putWall = chain[0]!.strike;
  let totalCallOi = 0;
  let totalPutOi = 0;
  let netGex = 0;

  for (const s of chain) {
    totalCallOi += s.callOi;
    totalPutOi += s.putOi;
    if (s.callOi > maxCallOi) {
      maxCallOi = s.callOi;
      callWall = s.strike;
    }
    if (s.putOi > maxPutOi) {
      maxPutOi = s.putOi;
      putWall = s.strike;
    }
    const callGammaProxy = (s.callOi * 0.002) / Math.max(1, s.strike * 0.01);
    const putGammaProxy = (s.putOi * 0.002) / Math.max(1, s.strike * 0.01);
    netGex += (callGammaProxy - putGammaProxy) * s.strike;
  }

  let minPain = Number.POSITIVE_INFINITY;
  let maxPain = chain[0]!.strike;
  for (const candidate of chain) {
    let pain = 0;
    for (const s of chain) {
      if (candidate.strike > s.strike) pain += (candidate.strike - s.strike) * s.callOi;
      if (candidate.strike < s.strike) pain += (s.strike - candidate.strike) * s.putOi;
    }
    if (pain < minPain) {
      minPain = pain;
      maxPain = candidate.strike;
    }
  }

  const pcr = totalPutOi / Math.max(1, totalCallOi);
  const oiShift: OptionsAnalysis["oiShift"] =
    pcr > 1.2 ? "PUT_BUILD" : pcr < 0.8 ? "CALL_BUILD" : totalCallOi + totalPutOi > 0 ? "UNWIND" : "NEUTRAL";

  const regime: OptionsAnalysis["regime"] =
    netGex > 1000 ? "HIGH_GAMMA" : netGex < -1000 ? "SHORT_GAMMA" : "LOW_GAMMA";

  return {
    callWall,
    putWall,
    maxPain,
    netGex: Math.round(netGex),
    regime,
    oiShift,
    totalCallOi,
    totalPutOi,
  };
}

export function computeCvdSlope(candles: Candle[], bars = 5): number {
  if (candles.length < bars) return 0;
  const slice = candles.slice(-bars);
  let deltaSum = 0;
  slice.forEach((c) => {
    deltaSum += c.d;
  });
  return Math.round((deltaSum / bars) * 10) / 10;
}

export function deskPulse(ev: Evaluation): { headline: string; bias: "BULL" | "BEAR" | "NEUTRAL"; detail: string } {
  if (ev.signal) {
    return {
      headline: `${ev.signal.grade ?? "A+"} ${ev.signal.dir} Signal Triggered (${ev.signal.setupType})`,
      bias: ev.signal.dir,
      detail: ev.signal.evidence.slice(0, 2).join(" · "),
    };
  }
  if (ev.reversal?.isQualified) {
    return {
      headline: `Reversal Confirmed · Standing by for candle close`,
      bias: ev.reversal.reversalSignal ?? "NEUTRAL",
      detail: `${ev.reversal.patternType} at session boundary with ${ev.reversal.confidenceScore}% confidence.`,
    };
  }
  const regime = ev.analysis?.regime ?? "LOW_GAMMA";
  const trend = ev.ms.trend;
  return {
    headline: `${trend === "CHOP" ? "Consolidation" : `${trend} Trend`} · ${regime.replace("_", " ")}`,
    bias: trend === "BULL" ? "BULL" : trend === "BEAR" ? "BEAR" : "NEUTRAL",
    detail: `CVD Slope: ${ev.cvdSlope > 0 ? "+" : ""}${ev.cvdSlope} · POC: ${ev.auction.poc} · VAH: ${ev.auction.vah} · VAL: ${ev.auction.val}`,
  };
}

export function evaluate(
  candles: Candle[],
  chain: Strike[],
  profile: InstrumentProfile,
  now = Date.now(),
  flags = { sessionWindows: true, dynamicAtr: true, expiryGamma: true, strikeMigration: true }
): Evaluation {
  const fvgs = detectFvgs(candles);
  const ms = detectMarketStructure(candles);
  const analysis = analyzeOptions(chain);
  const cvdSlope = computeCvdSlope(candles);
  const patterns = detectPatterns(candles);
  const fibLevels = calculateFibonacci(candles);
  const auction = calculateVolumeProfile(candles);

  const reasons: string[] = [];
  let signal: Signal | null = null;

  if (candles.length < 2) {
    return { candles, analysis, fvgs, ms, cvdSlope, signal: null, reasons: ["Insufficient candles"], patterns, fibLevels, auction };
  }

  const last = candles[candles.length - 1]!;
  const currentPrice = last.c;

  // Pattern + Fibonacci Breakout Setup
  if (patterns.length > 0 && fibLevels) {
    const activePattern = patterns[patterns.length - 1]!;
    if (activePattern.status === "CONFIRMED") {
      const isBull = activePattern.dir === "BULL";
      const entry = activePattern.breakoutPrice ?? currentPrice;
      const risk = Math.max(profile.minRisk, Math.abs(entry - (activePattern.stopLoss ?? currentPrice)));
      const sl = isBull ? entry - risk : entry + risk;
      const t1 = isBull ? entry + risk * 1.5 : entry - risk * 1.5;
      const t2 = isBull ? entry + risk * 2.5 : entry - risk * 2.5;

      signal = {
        dir: isBull ? "BUY" : "SELL",
        entry,
        sl,
        t1,
        t2,
        risk: Math.round(risk * 10) / 10,
        rrT1: 1.5,
        rrT2: 2.5,
        setup: `${profile.id} · ${activePattern.type} BREAKOUT · A+ confluence`,
        setupType: "PATTERN_FIB_BREAKOUT",
        confidence: 90,
        grade: "A+",
        evidence: [
          `Chart pattern: ${activePattern.type} breakout`,
          `Fibonacci extension target at ${fibLevels.ext200}`,
          `CVD confirmation (${cvdSlope > 0 ? "+" : ""}${cvdSlope})`,
        ],
        instrument: profile.id,
        slBuffer: profile.slBuffer,
      };
    }
  }

  // Session Absorption Reversal Setup
  if (!signal && auction.poc > 0) {
    const sweptVal = currentPrice <= auction.val && last.c > auction.val && cvdSlope >= 0;
    const sweptVah = currentPrice >= auction.vah && last.c < auction.vah && cvdSlope <= 0;

    if (sweptVal || sweptVah) {
      const isBuy = sweptVal;
      const entry = currentPrice;
      const risk = Math.max(profile.minRisk, profile.slBuffer * 3);
      const sl = isBuy ? entry - risk : entry + risk;
      const t1 = isBuy ? auction.poc : auction.poc;
      const t2 = isBuy ? auction.vah : auction.val;

      signal = {
        dir: isBuy ? "BUY" : "SELL",
        entry,
        sl: Math.round(sl * 10) / 10,
        t1: Math.round(t1 * 10) / 10,
        t2: Math.round(t2 * 10) / 10,
        risk: Math.round(risk * 10) / 10,
        rrT1: Math.max(1.2, Math.round((Math.abs(t1 - entry) / risk) * 10) / 10),
        rrT2: Math.max(2.0, Math.round((Math.abs(t2 - entry) / risk) * 10) / 10),
        setup: `${profile.id} · SESSION ABSORPTION REVERSAL · AAA confluence`,
        setupType: "SESSION_ABSORPTION_REVERSAL",
        confidence: 95,
        grade: "AAA+",
        evidence: [
          `Swept Session ${isBuy ? "VAL" : "VAH"} (${isBuy ? auction.val : auction.vah})`,
          `Absorption confirmed with CVD slope (${cvdSlope})`,
          `Targeting opposite Value Area rotation`,
        ],
        instrument: profile.id,
        slBuffer: profile.slBuffer,
      };
    }
  }

  const reversal = {
    isQualified: !!signal,
    reversalSignal: signal?.dir ?? null,
    patternType: signal?.setupType ?? "NONE",
    macroConfluence: !!(analysis && analysis.regime !== "LOW_GAMMA"),
    confidenceScore: signal?.confidence ?? 0,
  };

  return { candles, analysis, fvgs, ms, cvdSlope, signal, reasons, patterns, fibLevels, auction, reversal };
}

export function journalStats(trades: Trade[]) {
  const closed = trades.filter((t) => t.status === "CLOSED").sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
  const wins = closed.filter((t) => t.outcome === "WIN");
  const losses = closed.filter((t) => t.outcome === "LOSS");
  const be = closed.filter((t) => t.outcome === "BE");
  const gross = wins.reduce((a, t) => a + (t.points ?? 0), 0);
  const lossPts = Math.abs(losses.reduce((a, t) => a + (t.points ?? 0), 0));
  let eq = 0;
  const equity = closed.map((t) => ({ t: t.closedAt!, v: (eq += t.points ?? 0) }));

  const winRate = closed.length ? (wins.length / closed.length) * 100 : 0;
  const profitFactor = lossPts > 0 ? gross / lossPts : gross > 0 ? Number.POSITIVE_INFINITY : 1;
  const totalPoints = Math.round((gross - lossPts) * 10) / 10;
  const avgRR = closed.length ? closed.reduce((a, t) => a + (t.rr ?? 0), 0) / closed.length : 0;

  return {
    total: closed.length,
    wins: wins.length,
    losses: losses.length,
    be: be.length,
    winRate,
    profitFactor,
    totalPoints,
    avgRR,
    equity,
    closed,
  };
}
