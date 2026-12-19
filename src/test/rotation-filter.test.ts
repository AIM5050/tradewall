import { describe, expect, it } from "vitest";
import { computeDirectionalEfficiency, evaluateRotationFilter } from "@/lib/rotation-filter";
import { DEFAULT_PROFILE } from "@/lib/instruments";
import type { Candle } from "@/lib/sim";

function makeCandle(c: number, h?: number, l?: number, d = 100, t = Date.now()): Candle {
  return {
    t,
    o: c,
    h: h ?? c + 2,
    l: l ?? c - 2,
    c,
    v: 1000,
    d,
  };
}

describe("Section 7: Consolidation & Directional Efficiency Filter", () => {
  it("calculates 100% directional efficiency for pure trend candles", () => {
    // Pure upward staircase: +2 points per candle for 10 bars
    const trendCandles = Array.from({ length: 10 }, (_, i) => makeCandle(100 + i * 2));
    const { efficiency, netDisplacement, totalMovement } = computeDirectionalEfficiency(trendCandles, 10);

    expect(netDisplacement).toBe(18);
    expect(totalMovement).toBe(18);
    expect(efficiency).toBe(1.0);
  });

  it("calculates low directional efficiency (< 0.25) for ping-pong chop candles", () => {
    // Sideways chop: 100 -> 101 -> 100 -> 101.5 -> 100.5 ...
    const chopPrices = [100, 101, 100, 101.5, 100.5, 101, 100, 101.2, 100.2, 100.8];
    const chopCandles = chopPrices.map((p) => makeCandle(p));
    const { efficiency } = computeDirectionalEfficiency(chopCandles, 10);

    expect(efficiency).toBeLessThan(0.25);
  });

  it("detects sideways rotation and flags price in middle of range", () => {
    const chopPrices = [100, 102, 100.5, 101.8, 101.0, 101.2, 100.8, 101.5, 100.9, 101.1];
    const chopCandles = chopPrices.map((p) => makeCandle(p, p + 1, p - 1));

    const res = evaluateRotationFilter(chopCandles, { vwap: 101.0, poc: 101.1 }, DEFAULT_PROFILE);

    expect(res.isRotating).toBe(true);
    expect(res.inMiddleOfRange).toBe(true);
    expect(res.rangeHigh).toBeGreaterThanOrEqual(102);
    expect(res.rangeLow).toBeLessThanOrEqual(100);
  });

  it("identifies symmetrical compression when highs fall and lows rise", () => {
    // First half wider range: Low 100, High 110. Second half tighter range: Low 103, High 107
    const c1 = [makeCandle(105, 110, 100), makeCandle(106, 109, 101), makeCandle(104, 108, 102)];
    const c2 = [makeCandle(105, 107, 103), makeCandle(105, 106, 104)];

    const res = evaluateRotationFilter([...c1, ...c2], { vwap: 105 }, DEFAULT_PROFILE);

    expect(res.classification).toBe("SYMMETRICAL_COMPRESSION");
    expect(res.isRotating).toBe(true);
  });
});
