import { describe, it, expect } from "bun:test";
import { evaluateTradeQuality, type ScoringInput } from "../lib/trade-scoring";
import { calculateInstitutionalFibGrid } from "../lib/institutional-fib";
import { evaluateBreakoutMachine, type CandleSlice } from "../lib/breakout-machine";

describe("Section 12: 7-Pillar 100-Point Trade Quality Scoring Engine", () => {
  const baseIdealInput: ScoringInput = {
    dir: "BUY",
    entry: 7100,
    sl: 7060,
    t1: 7180,
    t2: 7250,
    htf1hTrend: "BULL",
    htf15mStructure: "BULL",
    bosOrChochConfirmed: true,
    cleanPivotOrigin: true,
    distToWallPts: 10,
    wallZoneThreshold: 20,
    insideActiveFvg: true,
    alignedWithVwapPoc: true,
    retestOrRejectionConfirmed: true,
    setupType: "CALL_WALL_BREAKOUT",
    isFreshTrigger: true,
    cvdSlopeAligned: true,
    cvdExhaustionOrDecel: true,
    cvdDeltaFlip: false,
    volumeExpansionRatio: 1.65,
    candleDisplacementRatio: 1.4,
    rrT1: 2.0,
    rrT2: 3.75,
  };

  it("awards 90-100 points and AAA+ classification for pristine confluent setup", () => {
    const result = evaluateTradeQuality(baseIdealInput);
    expect(result.totalScore).toBeGreaterThanOrEqual(90);
    expect(result.grade).toBe("AAA+");
    expect(result.isQualified).toBe(true);
    expect(result.hardRejections.length).toBe(0);
  });

  it("triggers mandatory hard rejection when price is rotating in the middle 40%", () => {
    const input: ScoringInput = {
      ...baseIdealInput,
      isRotatingInMiddle: true,
    };
    const result = evaluateTradeQuality(input);
    expect(result.isQualified).toBe(false);
    expect(result.grade).toBe("NO_TRADE");
    expect(result.hardRejections).toContain("Active range rotation in middle 40% (chop guard)");
  });

  it("generates 'What Concerns Me' list when CVD or HTF is divergent", () => {
    const input: ScoringInput = {
      ...baseIdealInput,
      cvdSlopeAligned: false,
      htf1hTrend: "NEUTRAL",
    };
    const result = evaluateTradeQuality(input);
    expect(result.concerns).toContain("CVD slope is divergent or opposing");
    expect(result.totalScore).toBeLessThan(baseIdealInput.entry);
  });
});

describe("Section 2: 14-Ratio Institutional Fibonacci Grid & Confluence Matrix", () => {
  it("calculates all 14 institutional levels with accurate Golden Pocket boundaries", () => {
    const grid = calculateInstitutionalFibGrid(7000, 7100, "BULL", { tickSize: 0.05 });
    expect(grid.levels.length).toBe(14);
    expect(grid.anchorA).toBe(7000);
    expect(grid.anchorB).toBe(7100);

    const f618 = grid.levels.find((l) => Math.abs(l.ratio - 0.618) < 0.001);
    expect(f618).toBeDefined();
    expect(f618!.price).toBe(7061.8);
    expect(f618!.isGoldenPocket).toBe(true);

    const ext1618 = grid.levels.find((l) => Math.abs(l.ratio - 1.618) < 0.001);
    expect(ext1618).toBeDefined();
    expect(ext1618!.price).toBe(7161.8);
    expect(ext1618!.type).toBe("EXTENSION");
  });

  it("detects multi-factor confluence with key market levels (POC, Wall, VWAP)", () => {
    const keyLevels = [
      { name: "Volume Profile POC", price: 7062.0 },
      { name: "Call Wall", price: 7162.0 },
      { name: "15m Bullish FVG", price: 7050.0 },
    ];

    const grid = calculateInstitutionalFibGrid(7000, 7100, "BULL", {
      tickSize: 0.05,
      keyLevels,
      atr14: 15,
    });

    const f618 = grid.levels.find((l) => Math.abs(l.ratio - 0.618) < 0.001);
    expect(f618!.confluences.length).toBeGreaterThanOrEqual(1);
    expect(f618!.confluences[0]?.source).toBe("Volume Profile POC");

    const ext1618 = grid.levels.find((l) => Math.abs(l.ratio - 1.618) < 0.001);
    expect(ext1618!.confluences.length).toBeGreaterThanOrEqual(1);
    expect(ext1618!.confluences[0]?.source).toBe("Call Wall");
  });
});

describe("Section 5: Breakout, Retest & Acceptance State Machine", () => {
  it("transitions cleanly from APPROACHING -> BREAKOUT_CONFIRMED -> RETEST_IN_PROGRESS -> RETEST_SUCCESSFUL", () => {
    const candles: CandleSlice[] = [
      { t: 1000, o: 7080, h: 7095, l: 7075, c: 7090 }, // Approaching
      { t: 2000, o: 7090, h: 7108, l: 7088, c: 7106 }, // Breakout Confirmed above 7100
      { t: 3000, o: 7106, h: 7115, l: 7102, c: 7112 }, // Awaiting Retest
      { t: 4000, o: 7112, h: 7114, l: 7099, c: 7101 }, // Retest in progress (dips to 7099)
      { t: 5000, o: 7101, h: 7110, l: 7100, c: 7108 }, // Retest successful: closes bullish @ 7108 above 7100
    ];

    const result = evaluateBreakoutMachine(candles, {
      levelPrice: 7100,
      type: "RESISTANCE",
      tickSize: 0.05,
      atr14: 10,
    });

    expect(result.state).toBe("RETEST_SUCCESSFUL");
    expect(result.isActionableRetest).toBe(true);
    expect(result.breakoutCandleIndex).toBe(1);
    expect(result.retestCandleIndex).toBe(3);
  });

  it("identifies liquidity sweeps where wick spikes through but closes back inside", () => {
    const candles: CandleSlice[] = [
      { t: 1000, o: 7080, h: 7095, l: 7075, c: 7090 },
      { t: 2000, o: 7090, h: 7110, l: 7085, c: 7088 }, // Swept 7110 above 7100 but closed @ 7088
    ];

    const result = evaluateBreakoutMachine(candles, {
      levelPrice: 7100,
      type: "RESISTANCE",
      tickSize: 0.05,
      atr14: 10,
    });

    expect(result.state).toBe("LIQUIDITY_SWEEP");
    expect(result.isActionableRetest).toBe(false);
  });
});
