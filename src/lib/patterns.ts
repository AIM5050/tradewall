import type { Candle } from "./sim";
import type { Swing } from "./engine";

/** Classical reversal patterns + Fibonacci confirmation. Pure functions. */
export type PatternKind = "DOUBLE_TOP" | "DOUBLE_BOTTOM" | "HEAD_SHOULDERS" | "INV_HEAD_SHOULDERS";
export type FibGrid = { apex: number; neckline: number; range: number; f382: number; f500: number; f618: number; ext200: number };
export type ChartPattern = {
  kind: PatternKind;
  tf: "5m" | "15m";
  dir: "BUY" | "SELL";
  /** FORMING = shape exists, 61.8% not broken yet. CONFIRMED = fresh close beyond 61.8%. SPENT = broken earlier. */
  status: "FORMING" | "CONFIRMED" | "SPENT";
  apex: number;
  neckline: number;
  fib: FibGrid;
  t: number;
};

export const DEFAULT_PATTERN_TOL = 0.0012; // fallback 0.12% peak equality tolerance

/** Fib grid measured from the pattern apex toward the neckline (100%). 200% = extension target. */
export function fibGrid(apex: number, neckline: number): FibGrid {
  const range = apex - neckline; // >0 for tops (SELL), <0 for bottoms (BUY)
  const lvl = (p: number) => Math.round((apex - range * p) * 10) / 10;
  return { apex, neckline, range: Math.abs(range), f382: lvl(0.382), f500: lvl(0.5), f618: lvl(0.618), ext200: lvl(2) };
}

function statusFor(dir: "BUY" | "SELL", f618: number, candles: Candle[], fromIdx: number): ChartPattern["status"] {
  const after = candles.slice(fromIdx + 1);
  const crossIdx = after.findIndex((c) => (dir === "SELL" ? c.c < f618 : c.c > f618));
  if (crossIdx < 0) return "FORMING";
  return crossIdx === after.length - 1 ? "CONFIRMED" : "SPENT";
}

export function findChartPatterns(
  candles: Candle[],
  swings: Swing[],
  tf: "5m" | "15m",
  tolerance: number = DEFAULT_PATTERN_TOL
): ChartPattern[] {
  const out: ChartPattern[] = [];
  const last = candles.at(-1);
  if (!last || swings.length < 3) return out;
  const eq = (a: number, b: number) => Math.abs(a - b) / Math.max(a, b) <= tolerance;
  const highs = swings.filter((s) => s.kind === "H");
  const lows = swings.filter((s) => s.kind === "L");
  const between = (arr: Swing[], a: Swing, b: Swing) => arr.filter((s) => s.i > a.i && s.i < b.i);

  // Double top / bottom: last two same-kind swings roughly equal, with an opposite swing between (neckline).
  const h2 = highs.at(-1), h1 = highs.at(-2);
  if (h1 && h2 && eq(h1.price, h2.price)) {
    const mid = between(lows, h1, h2);
    if (mid.length) {
      const neck = Math.min(...mid.map((s) => s.price));
      const apex = Math.max(h1.price, h2.price);
      const fib = fibGrid(apex, neck);
      out.push({ kind: "DOUBLE_TOP", tf, dir: "SELL", status: statusFor("SELL", fib.f618, candles, h2.i), apex, neckline: neck, fib, t: h2.t });
    }
  }
  const l2 = lows.at(-1), l1 = lows.at(-2);
  if (l1 && l2 && eq(l1.price, l2.price)) {
    const mid = between(highs, l1, l2);
    if (mid.length) {
      const neck = Math.max(...mid.map((s) => s.price));
      const apex = Math.min(l1.price, l2.price);
      const fib = fibGrid(apex, neck);
      out.push({ kind: "DOUBLE_BOTTOM", tf, dir: "BUY", status: statusFor("BUY", fib.f618, candles, l2.i), apex, neckline: neck, fib, t: l2.t });
    }
  }
  // Head & shoulders: three highs, middle highest, shoulders roughly equal (2x tolerance).
  const [ls, hd, rs] = highs.slice(-3);
  if (ls && hd && rs && hd.price > ls.price && hd.price > rs.price && Math.abs(ls.price - rs.price) / hd.price <= tolerance * 2) {
    const mid = between(lows, ls, rs);
    if (mid.length) {
      const neck = Math.min(...mid.map((s) => s.price));
      const fib = fibGrid(hd.price, neck);
      out.push({ kind: "HEAD_SHOULDERS", tf, dir: "SELL", status: statusFor("SELL", fib.f618, candles, rs.i), apex: hd.price, neckline: neck, fib, t: rs.t });
    }
  }
  const [ils, ihd, irs] = lows.slice(-3);
  if (ils && ihd && irs && ihd.price < ils.price && ihd.price < irs.price && Math.abs(ils.price - irs.price) / ils.price <= tolerance * 2) {
    const mid = between(highs, ils, irs);
    if (mid.length) {
      const neck = Math.max(...mid.map((s) => s.price));
      const fib = fibGrid(ihd.price, neck);
      out.push({ kind: "INV_HEAD_SHOULDERS", tf, dir: "BUY", status: statusFor("BUY", fib.f618, candles, irs.i), apex: ihd.price, neckline: neck, fib, t: irs.t });
    }
  }
  return out;
}
