// 3-tier strategy engine + active trade monitor (pure functions).
import { M15, type Candle, type Strike } from "./sim";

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
};
export type FVG = { t: number; low: number; high: number; kind: "BULL" | "BEAR" };
export type Swing = { i: number; t: number; price: number; kind: "H" | "L" };
export type StructEvent = { i: number; t: number; dir: "BULL" | "BEAR"; type: "BOS" | "CHoCH"; level: number };

export function analyzeChain(chain: Strike[], spot: number, lot = 100): ChainAnalysis {
  if (!chain.length)
    return { rows: [], netGex: 0, callWall: spot, putWall: spot, maxPain: spot, oiShift: 0, pcr: 1 };
  const rows = chain.map((s) => ({
    ...s,
    gex: ((s.ceGamma * s.ceOI - s.peGamma * s.peOI) * spot * spot * 0.01 * lot) / 1e7,
  }));
  const netGex = rows.reduce((a, r) => a + r.gex, 0);
  const callWall = rows.reduce((b, r) => (r.ceOI > b.ceOI ? r : b), rows[0]!).strike;
  const putWall = rows.reduce((b, r) => (r.peOI > b.peOI ? r : b), rows[0]!).strike;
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
  return { rows, netGex, callWall, putWall, maxPain, oiShift, pcr };
}

export function macroBias(a: ChainAnalysis, spot: number) {
  const reasons: string[] = [];
  let score = 0;
  if (a.oiShift > 0) {
    score++;
    reasons.push(`Put addition outpaces calls (+${a.oiShift.toLocaleString()}) — support building`);
  } else if (a.oiShift < 0) {
    score--;
    reasons.push(`Call addition outpaces puts (${a.oiShift.toLocaleString()}) — supply building`);
  }
  if (spot < a.maxPain - 10) {
    score++;
    reasons.push(`Below Max Pain ${a.maxPain} — upward gravitational pull`);
  } else if (spot > a.maxPain + 10) {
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

export function to15m(c: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (const k of c) {
    const t = Math.floor(k.t / M15) * M15;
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

/** Unfilled 15m fair value gaps. */
export function findFVGs(c15: Candle[]): FVG[] {
  const out: FVG[] = [];
  for (let i = 2; i < c15.length; i++) {
    const a = c15[i - 2]!;
    const b = c15[i]!;
    let g: FVG | null = null;
    if (b.l > a.h) g = { t: c15[i - 1]!.t, low: a.h, high: b.l, kind: "BULL" };
    else if (b.h < a.l) g = { t: c15[i - 1]!.t, low: b.h, high: a.l, kind: "BEAR" };
    if (!g) continue;
    const later = c15.slice(i + 1);
    const filled = later.some((k) => (g!.kind === "BULL" ? k.l <= g!.low : k.h >= g!.high));
    if (!filled) out.push(g);
  }
  return out.slice(-6);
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

export function locationFilter(price: number, a: Pick<ChainAnalysis, "callWall" | "putWall">, fvgs: FVG[]) {
  const walls = [
    { name: "Call Wall", level: a.callWall },
    { name: "Put Wall", level: a.putWall },
  ];
  const near = walls.filter((w) => Math.abs(price - w.level) <= WALL_ZONE);
  const inside = fvgs.filter((f) => price >= f.low && price <= f.high);
  const label = near[0] ? `${near[0].name} ${near[0].level}` : inside[0] ? `15m ${inside[0].kind} FVG` : "";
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
};

export function buildSignal(
  dir: "BUY" | "SELL",
  entry: number,
  swings: Swing[],
  fvgs: FVG[],
  a: Pick<ChainAnalysis, "callWall" | "putWall" | "maxPain">,
  setup: string,
): Signal | null {
  const bull = dir === "BUY";
  const pivot = [...swings].reverse().find((s) => (bull ? s.kind === "L" && s.price < entry : s.kind === "H" && s.price > entry));
  if (!pivot) return null;
  const sl = bull ? pivot.price - SL_BUFFER : pivot.price + SL_BUFFER;
  const risk = Math.abs(entry - sl);
  if (risk < 4 || risk > 60) return null;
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
  return { dir, entry, sl, t1: Math.round(t1), t2: Math.round(t2), risk, setup };
}

export function evaluate(closed: Candle[], chain: Strike[]) {
  const last = closed[closed.length - 1]!;
  const price = last.c;
  const analysis = analyzeChain(chain, price);
  const bias = macroBias(analysis, price);
  const fvgs = findFVGs(to15m(closed));
  const loc = locationFilter(price, analysis, fvgs);
  const ms = marketStructure(closed);
  const trigger = ms.events.find((e) => e.i === closed.length - 1) ?? null;
  const cvd = cvdSeries(closed);
  const cvdSlope = slope(cvd);
  const checks = {
    bias: bias.dir !== "NEUTRAL",
    location: loc.ok,
    trigger: !!trigger && trigger.dir === bias.dir,
    cvd: bias.dir === "BULL" ? cvdSlope > 0 : bias.dir === "BEAR" ? cvdSlope < 0 : false,
  };
  let signal: Signal | null = null;
  if (checks.bias && checks.location && checks.trigger && checks.cvd && trigger) {
    signal = buildSignal(
      bias.dir === "BULL" ? "BUY" : "SELL",
      price,
      ms.swings,
      fvgs,
      analysis,
      `5m ${trigger.type} ${trigger.dir === "BULL" ? "↑" : "↓"} @ ${loc.label}`,
    );
  }
  return { price, analysis, bias, fvgs, loc, ms, trigger, cvd, cvdSlope, checks, signal };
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
  if (hitSL) return closeTrade(tr, tr.sl, c.t, tr.t1Hit ? "Breakeven/trailing stop hit" : "Structural stop loss hit");
  let next: Trade = { ...tr, lastPrice: c.c, log: [...tr.log] };
  const push = (text: string, kind: LogKind) => next.log.push({ t: c.t, text, kind });
  if (hitT1) {
    next.t1Hit = true;
    next.sl = tr.entry;
    push(`Target 1 ${tr.t1} hit — 50% booked, stop moved to breakeven ${tr.entry}`, "success");
  }
  if (next.t1Hit && (bull ? c.h >= tr.t2 : c.l <= tr.t2)) return closeTrade(next, tr.t2, c.t, "Target 2 reached");
  if (next.t1Hit) {
    const trail = [...ctx.swings]
      .reverse()
      .find((s) => (bull ? s.kind === "L" && s.price > next.sl && s.price < c.c : s.kind === "H" && s.price < next.sl && s.price > c.c));
    if (trail) {
      next.sl = trail.price - sign * SL_BUFFER;
      push(`Trailing SL to new 5m swing ${bull ? "low" : "high"} → ${next.sl}`, "info");
    }
  }
  if (hitT1) return next;
  const pnl = (c.c - tr.entry) * sign;
  const against = (c.c - c.o) * sign < 0;
  const color = c.c < c.o ? "red" : "green";
  const inFvg = ctx.fvgs.some((f) => c.l <= f.high && c.h >= f.low);
  const cvdOk = ctx.cvdSlope * sign > 0;
  const toT1 = Math.abs(tr.t1 - c.c);
  const range = Math.max(1, c.h - c.l);
  if (against && inFvg) push(`Minor ${color} candle into 15m FVG — structural SL holds at ${next.sl}, stay in trade`, "info");
  else if (against && pnl < 0)
    push(`Pullback ${pnl.toFixed(0)} pts vs entry — SL ${next.sl} intact, ${cvdOk ? "CVD still supportive" : "CVD weakening, watch closely"}`, cvdOk ? "warn" : "danger");
  else if (!next.t1Hit && pnl > 0 && toT1 <= Math.abs(tr.t1 - tr.entry) * 0.3)
    push(`Approaching Target 1 (${toT1} pts away) — protect profits`, "warn");
  else if (Math.abs(c.c - c.o) < range * 0.3 && pnl > 0)
    push(`Consolidation ${bull ? "above" : "below"} entry — ${cvdOk ? `${bull ? "bullish" : "bearish"} CVD sustained` : "CVD flattening"}`, "info");
  else if (!against) push(`${color === "green" ? "Bullish" : "Bearish"} momentum candle (${pnl >= 0 ? "+" : ""}${pnl.toFixed(0)} pts open) — let it work`, "success");
  else push(`Counter candle, still ${pnl >= 0 ? "+" : ""}${pnl.toFixed(0)} pts — no structural damage`, "info");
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
