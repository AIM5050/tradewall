import { describe, expect, it } from "vitest";
import { calculateStructuralStops, getInstrumentTickSize, roundDownToTick, roundUpToTick } from "../lib/structural-stops";
import { INSTRUMENTS } from "../lib/instruments";
import type { Candle } from "../lib/sim";
import type { Swing, StructEvent, FVG } from "../lib/engine";

describe("Section 9: Structural Stop Loss Engine", () => {
  const crudeProfile = INSTRUMENTS.CRUDEOIL;
  const niftyProfile = INSTRUMENTS.NIFTY;

  // Mock 14 candles with ~20 pt ATR for Crude
  const mockCrudeCandles: Candle[] = Array.from({ length: 15 }, (_, i) => ({
    t: 1700000000000 + i * 300000,
    o: 7400 + i * 5,
    h: 7420 + i * 5,
    l: 7395 + i * 5,
    c: 7415 + i * 5,
    v: 1000,
    d: 100,
  }));

  const mockSwings: Swing[] = [
    { i: 3, t: 1700000900000, price: 7390, kind: "L" },
    { i: 6, t: 1700001800000, price: 7440, kind: "H" },
    { i: 9, t: 1700002700000, price: 7410, kind: "L" }, // Internal higher low
  ];

  const mockEvents: StructEvent[] = [
    { i: 7, t: 1700002100000, type: "BOS", dir: "BULL", level: 7440, price: 7445 },
  ];

  const mockFvgs: FVG[] = [
    { t: 1700002400000, low: 7420, high: 7430, kind: "BULL", tf: "15m" },
  ];

  it("calculates all three tiers (Aggressive, Setup, Structural) for a BUY trade", () => {
    const entry = 7450;
    const t1 = 7485;
    const t2 = 7520;

    const stops = calculateStructuralStops("BUY", entry, mockCrudeCandles, mockSwings, mockEvents, mockFvgs, crudeProfile, t1, t2);

    expect(stops.aggressive).toBeDefined();
    expect(stops.setup).toBeDefined();
    expect(stops.structural).toBeDefined();

    // Aggressive stop is tightest (highest price for longs)
    expect(stops.aggressive.price).toBeGreaterThan(stops.structural.price);

    // Setup stop protects FVG boundary
    expect(stops.setup.protectedLevel).toBe(7420);

    // Structural stop protects swing origin
    expect(stops.structural.protectedLevel).toBe(7390);

    // Rupee risk = points * 100 for Crude Oil
    expect(stops.aggressive.riskRupees).toBe(Math.round(stops.aggressive.riskPts * 100 * 100) / 100);
    expect(stops.setup.riskRupees).toBe(Math.round(stops.setup.riskPts * 100 * 100) / 100);
  });

  it("correctly rounds prices outwards to the instrument tick size", () => {
    // For Nifty tick size 0.05
    const tick = getInstrumentTickSize(niftyProfile);
    expect(tick).toBe(0.05);

    // BUY stop rounds down
    expect(roundDownToTick(25000.12, 0.05)).toBe(25000.10);
    expect(roundDownToTick(25000.19, 0.05)).toBe(25000.15);

    // SELL stop rounds up
    expect(roundUpToTick(25000.12, 0.05)).toBe(25000.15);
    expect(roundUpToTick(25000.16, 0.05)).toBe(25000.20);
  });

  it("detects obvious equal lows and triggers sweepRiskWarning", () => {
    const equalLowsSwings: Swing[] = [
      { i: 2, t: 1700000600000, price: 7400, kind: "L" },
      { i: 5, t: 1700001500000, price: 7400.5, kind: "L" }, // Equal low cluster
      { i: 8, t: 1700002400000, price: 7430, kind: "H" },
    ];

    const stops = calculateStructuralStops("BUY", 7420, mockCrudeCandles, equalLowsSwings, [], [], crudeProfile, 7460, 7500);

    expect(stops.aggressive.sweepRiskWarning).toBe(true);
    // Buffer expands when sweep risk is detected
    expect(stops.aggressive.bufferApplied).toBeGreaterThan(crudeProfile.slBuffer);
  });

  it("calculates accurate risk in rupees using contract lot multipliers", () => {
    const stops = calculateStructuralStops("BUY", 26000, mockCrudeCandles, mockSwings, mockEvents, [], niftyProfile, 26150, 26250);

    // Nifty lot size is 75
    expect(stops.aggressive.riskRupees).toBe(Math.round(stops.aggressive.riskPts * 75 * 100) / 100);
  });
});
