import { describe, expect, it } from "vitest";
import { fibGrid, findChartPatterns } from "@/lib/patterns";
import { buildSignal, marketStructure, STRUCTURE_RECENCY_BARS } from "@/lib/engine";
import type { Candle } from "@/lib/sim";

const bar = (i: number, h: number, l: number, c: number): Candle => ({ t: i * 300000, o: (h + l) / 2, h, l, c, v: 100 } as Candle);

describe("Fibonacci grid", () => {
  it("double top 100 apex / 90 neckline: 61.8% = 93.8, 38.2% = 96.2, 200% = 80", () => {
    const g = fibGrid(100, 90);
    expect(g.f618).toBe(93.8);
    expect(g.f382).toBe(96.2);
    expect(g.ext200).toBe(80);
  });
  it("double bottom 90 apex / 100 neckline: 61.8% = 96.2, 200% = 110", () => {
    const g = fibGrid(90, 100);
    expect(g.f618).toBe(96.2);
    expect(g.ext200).toBe(110);
  });
});

describe("Pattern detection", () => {
  // Two equal highs at 100 with a 90 trough, then a close below 61.8% (93.8) on the last bar.
  const series = [
    bar(0, 92, 90, 91), bar(1, 95, 92, 94), bar(2, 100, 96, 98), bar(3, 97, 94, 95), bar(4, 95, 92, 93),
    bar(5, 92, 90, 91), bar(6, 94, 91, 93), bar(7, 97, 94, 96), bar(8, 100.1, 97, 99), bar(9, 98, 96, 97),
    bar(10, 97, 95, 96), bar(11, 96, 93, 93.5),
  ];
  it("confirms a double top only on the fresh 61.8% break", () => {
    const ms = marketStructure(series);
    const p = findChartPatterns(series, ms.swings, "5m").find((x) => x.kind === "DOUBLE_TOP");
    expect(p?.status).toBe("CONFIRMED");
    expect(p?.dir).toBe("SELL");
  });
  it("is still FORMING before the 61.8% break", () => {
    const early = series.slice(0, 11);
    const ms = marketStructure(early);
    const p = findChartPatterns(early, ms.swings, "5m").find((x) => x.kind === "DOUBLE_TOP");
    expect(p?.status).toBe("FORMING");
  });
});

describe("Gold/Crude refinements", () => {
  it("structure events stay valid for 6 bars", () => {
    expect(STRUCTURE_RECENCY_BARS).toBe(6);
  });
  it("dynamic stop anchor replaces a far swing pivot", () => {
    const s = buildSignal("SELL", 8700, [{ i: 0, t: 0, price: 8900, kind: "H" }], [], { callWall: 9000, putWall: 8400, maxPain: 8500 }, "t", {}, { slBuffer: 3, minRisk: 4, maxRisk: 60 }, { stopAnchor: 8740 });
    expect(s?.sl).toBe(8743);
  });
  it("Fib 200% target overrides T2", () => {
    const s = buildSignal("SELL", 93.5, [], [], { callWall: 120, putWall: 70, maxPain: 95 }, "t", {}, { slBuffer: 0.5, minRisk: 1, maxRisk: 10 }, { stopAnchor: 96.2, t2: 80 });
    expect(s?.t2).toBe(80);
  });
});
