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
  it("caps T1 at 2.0R (dynamic wall/FVG targeting)", () => expect(s.t1).toBe(5884));
  it("sets T2 at Max Pain", () => expect(s.t2).toBe(5950));
});

describe("Trade outcome", () => {
  it("books 50% at T1 and closes a breakeven runner flat", () => {
    const tr = { ...openTrade({ dir: "BUY", entry: 5860, sl: 5860, t1: 5878, t2: 5950, risk: 12, setup: "x", setupType: "STRUCTURE_CONTINUATION", confidence: 72, grade: "A+", evidence: [] }, 0), t1Hit: true };
    const c = closeTrade(tr, 5860, 60000, "BE");
    expect(c.points).toBe(0);
    expect(c.outcome).toBe("BE");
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

describe("Desk pulse", () => {
  it("calls out a large gap down below PDL with sellers in control", async () => {
    const { deskPulse } = await import("@/lib/engine");
    const ev = {
      price: 22700, profile: { wallZone: 40 },
      anchors: { pdc: 23085, sessionOpen: 22773, pdh: 23120, pdl: 22820, vwap: 22760, pdRange: 300 },
      cvdSlope: -50, ms: { trend: "BEAR" }, futuresParticipation: "SHORT_BUILDUP", volumeRatio: 1.45,
      analysis: { netGex: -24.8, callWall: 22800, putWall: 22500 }, signal: null, entriesOpen: true, loc: { ok: false, label: "" },
    } as never;
    const p = deskPulse(ev);
    expect(p.tone).toBe("BEAR");
    expect(p.state).toContain("Gap down 312 pts");
    expect(p.state).toContain("below PDL 22820");
    expect(p.tactics).toContain("Sellers adding fresh shorts");
  });
});
