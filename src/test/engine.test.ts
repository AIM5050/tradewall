import { describe, expect, it } from "vitest";
import { buildSignal, closeTrade, locationFilter, openTrade } from "@/lib/engine";

const walls = { callWall: 6050, putWall: 5850, maxPain: 5950 };

describe("Tier 2 location filter", () => {
  it("accepts price within 20 points of a wall", () => {
    expect(locationFilter(5870, walls, []).ok).toBe(true);
  });
  it("rejects price 21 points from every wall and outside FVGs", () => {
    expect(locationFilter(5871, walls, []).ok).toBe(false);
  });
  it("accepts price inside a 15m FVG", () => {
    expect(locationFilter(5950, walls, [{ t: 0, low: 5940, high: 5960, kind: "BULL" }]).ok).toBe(true);
  });
});

describe("Trade card levels", () => {
  const swings = [{ i: 1, t: 0, price: 5850, kind: "L" as const }];
  const s = buildSignal("BUY", 5860, swings, [], walls, "test")!;
  it("places structural SL 2 pts beyond pivot low", () => expect(s.sl).toBe(5848));
  it("sets T1 at 1:1.5 R:R", () => expect(s.t1).toBe(5878));
  it("sets T2 at Max Pain", () => expect(s.t2).toBe(5950));
});

describe("Trade outcome", () => {
  it("books 50% at T1 and scores a breakeven runner as a win", () => {
    const tr = { ...openTrade({ dir: "BUY", entry: 5860, sl: 5860, t1: 5878, t2: 5950, risk: 12, setup: "x", setupType: "STRUCTURE_CONTINUATION", confidence: 72, grade: "A+", evidence: [] }, 0), t1Hit: true };
    const c = closeTrade(tr, 5860, 60000, "BE");
    expect(c.points).toBe(9);
    expect(c.outcome).toBe("WIN");
  });
});

describe("Nifty profile", () => {
  it("uses a ±40 pt wall zone for Nifty", async () => {
    const { INSTRUMENTS } = await import("@/lib/instruments");
    const { locationFilter } = await import("@/lib/engine");
    const w = { callWall: 24600, putWall: 24300 };
    expect(locationFilter(24565, w, [], INSTRUMENTS.NIFTY.wallZone).ok).toBe(true);
    expect(locationFilter(24565, w, [], INSTRUMENTS.CRUDEOIL.wallZone).ok).toBe(false);
  });
  it("places Nifty stop 5 pts beyond the pivot", async () => {
    const { buildSignal } = await import("@/lib/engine");
    const swings = [{ i: 0, t: 0, price: 24480, kind: "L" as const }];
    const s = buildSignal("BUY", 24520, swings, [], { callWall: 24700, putWall: 24400, maxPain: 24600 }, "t", {}, { slBuffer: 5, minRisk: 15, maxRisk: 120 })!;
    expect(s.sl).toBe(24475);
  });
});
