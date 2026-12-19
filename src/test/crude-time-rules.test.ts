import { describe, expect, it } from "vitest";
import { evaluateCrudeTimeRules } from "@/lib/crude-time-rules";
import type { Candle } from "@/lib/sim";

function makeCandle(istHour: number, istMin: number, o: number, h: number, l: number, c: number, day = "2026-12-11"): Candle {
  // Construct UTC timestamp matching target IST time (IST is UTC+5:30)
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const utcMs = Date.UTC(y, m - 1, d, istHour - 5, istMin - 30, 0, 0);
  return { t: utcMs, o, h, l, c, v: 1000, d: 200 };
}

describe("Section 14: Crude Oil Fixed-Time Market Rules", () => {
  it("marks 14:50 reference box when closed with initial NEUTRAL bias", () => {
    const c1450 = makeCandle(14, 50, 7450, 7480, 7440, 7470);
    const now = c1450.t + 6 * 60000; // 14:56 IST
    const res = evaluateCrudeTimeRules([c1450], now);

    expect(res).not.toBeNull();
    expect(res?.activeReference?.timeStr).toBe("14:50");
    expect(res?.activeReference?.high).toBe(7480);
    expect(res?.activeReference?.low).toBe(7440);
    expect(res?.bias).toBe("NEUTRAL");
  });

  it("establishes BULL bias on confirmed close above 14:50 high", () => {
    const c1450 = makeCandle(14, 50, 7450, 7480, 7440, 7470);
    const c1500 = makeCandle(15, 0, 7470, 7495, 7465, 7490); // Close 7490 > 7480
    const now = c1500.t + 6 * 60000;
    const res = evaluateCrudeTimeRules([c1450, c1500], now);

    expect(res?.bias).toBe("BULL");
  });

  it("maintains BULL bias when price retraces inside the box", () => {
    const c1450 = makeCandle(14, 50, 7450, 7480, 7440, 7470);
    const c1500 = makeCandle(15, 0, 7470, 7495, 7465, 7490); // Break above -> BULL
    const c1505 = makeCandle(15, 5, 7485, 7485, 7455, 7460); // Retrace inside [7440, 7480]
    const now = c1505.t + 6 * 60000;
    const res = evaluateCrudeTimeRules([c1450, c1500, c1505], now);

    expect(res?.bias).toBe("BULL");
  });

  it("flips bias to BEAR only when the opposite boundary (low) is broken", () => {
    const c1450 = makeCandle(14, 50, 7450, 7480, 7440, 7470);
    const c1500 = makeCandle(15, 0, 7470, 7495, 7465, 7490); // BULL
    const c1510 = makeCandle(15, 10, 7450, 7455, 7430, 7435); // Close 7435 < 7440
    const now = c1510.t + 6 * 60000;
    const res = evaluateCrudeTimeRules([c1450, c1500, c1510], now);

    expect(res?.bias).toBe("BEAR");
  });

  it("replaces 14:50 with 18:50 reference box once 18:50 candle closes", () => {
    const c1450 = makeCandle(14, 50, 7450, 7480, 7440, 7470);
    const c1850 = makeCandle(18, 50, 7500, 7530, 7490, 7520);
    const now = c1850.t + 6 * 60000; // 18:56 IST
    const res = evaluateCrudeTimeRules([c1450, c1850], now);

    expect(res?.activeReference?.timeStr).toBe("18:50");
    expect(res?.activeReference?.high).toBe(7530);
    expect(res?.activeReference?.low).toBe(7490);
  });

  it("flags exclusion window 10 minutes prior to anchor times", () => {
    const c = makeCandle(14, 30, 7450, 7460, 7440, 7455);
    const nowAt1442 = makeCandle(14, 42, 7450, 7455, 7445, 7450).t;
    const res = evaluateCrudeTimeRules([c], nowAt1442);

    expect(res?.inExclusionWindow).toBe(true);
    expect(res?.exclusionReason).toContain("14:50 IST Reference Anchor");
  });
});
