import type { Candle } from "./sim";

export type SessionRange = {
  name: "Asian" | "London" | "NewYork";
  label: string;
  startMin: number;
  endMin: number;
  open: number | null;
  high: number | null;
  low: number | null;
  sweptHigh: boolean;
  sweptLow: boolean;
  sweptHighTime?: number;
  sweptLowTime?: number;
  isActive: boolean;
  distToHigh?: number;
  distToLow?: number;
};

export type GlobalSessions = {
  asian: SessionRange;
  london: SessionRange;
  ny: SessionRange;
  activeSession: "Asian" | "London" | "NewYork" | "PreMarket";
  activeSweeps: {
    session: "Asian" | "London";
    levelType: "HIGH" | "LOW";
    levelPrice: number;
    sweepPrice: number;
    sweepDepthPts: number;
    t: number;
  }[];
};

function istMin(t: number): number {
  const d = new Date(t + 330 * 60000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function istDay(t: number): string {
  const d = new Date(t + 330 * 60000);
  return d.toISOString().slice(0, 10);
}

/** Detects global session liquidity pools from closed 5m candles */
export function detectGlobalSessions(closed: Candle[]): GlobalSessions {
  const lastT = closed.at(-1)?.t ?? Date.now();
  const todayStr = istDay(lastT);
  const currentMin = istMin(lastT);
  const currentPrice = closed.at(-1)?.c ?? 0;

  // Filter candles belonging to today's session
  const todayCandles = closed.filter((c) => istDay(c.t) === todayStr);

  const initRange = (name: SessionRange["name"], label: string, startMin: number, endMin: number): SessionRange => {
    const candles = todayCandles.filter((c) => {
      const m = istMin(c.t);
      return m >= startMin && m < endMin;
    });

    const open = candles.length > 0 ? candles[0]!.o : null;
    const high = candles.length > 0 ? Math.max(...candles.map((c) => c.h)) : null;
    const low = candles.length > 0 ? Math.min(...candles.map((c) => c.l)) : null;
    const isActive = currentMin >= startMin && currentMin < endMin;

    return {
      name,
      label,
      startMin,
      endMin,
      open,
      high,
      low,
      sweptHigh: false,
      sweptLow: false,
      isActive,
      distToHigh: high != null ? Math.round((high - currentPrice) * 10) / 10 : undefined,
      distToLow: low != null ? Math.round((currentPrice - low) * 10) / 10 : undefined,
    };
  };

  // Asian/Tokyo (05:30 – 11:30 IST = 330 to 690 min)
  const asian = initRange("Asian", "Asian / Tokyo", 330, 690);
  // London Session (13:00 – 18:30 IST = 780 to 1110 min)
  const london = initRange("London", "London Session", 780, 1110);
  // New York Session (19:00 – 23:30 IST = 1140 to 1410 min)
  const ny = initRange("NewYork", "New York Session", 1140, 1410);

  const activeSweeps: GlobalSessions["activeSweeps"] = [];

  // Check if current post-Asian price swept Asian High or Low
  if (asian.high != null && asian.low != null && currentMin >= asian.endMin) {
    const postAsianCandles = todayCandles.filter((c) => istMin(c.t) >= asian.endMin);
    for (const c of postAsianCandles) {
      if (c.h > asian.high && !asian.sweptHigh) {
        asian.sweptHigh = true;
        asian.sweptHighTime = c.t;
        activeSweeps.push({
          session: "Asian",
          levelType: "HIGH",
          levelPrice: asian.high,
          sweepPrice: c.h,
          sweepDepthPts: Math.round((c.h - asian.high) * 10) / 10,
          t: c.t,
        });
      }
      if (c.l < asian.low && !asian.sweptLow) {
        asian.sweptLow = true;
        asian.sweptLowTime = c.t;
        activeSweeps.push({
          session: "Asian",
          levelType: "LOW",
          levelPrice: asian.low,
          sweepPrice: c.l,
          sweepDepthPts: Math.round((asian.low - c.l) * 10) / 10,
          t: c.t,
        });
      }
    }
  }

  // Check if current post-London price swept London High or Low
  if (london.high != null && london.low != null && currentMin >= london.endMin) {
    const postLondonCandles = todayCandles.filter((c) => istMin(c.t) >= london.endMin);
    for (const c of postLondonCandles) {
      if (c.h > london.high && !london.sweptHigh) {
        london.sweptHigh = true;
        london.sweptHighTime = c.t;
        activeSweeps.push({
          session: "London",
          levelType: "HIGH",
          levelPrice: london.high,
          sweepPrice: c.h,
          sweepDepthPts: Math.round((c.h - london.high) * 10) / 10,
          t: c.t,
        });
      }
      if (c.l < london.low && !london.sweptLow) {
        london.sweptLow = true;
        london.sweptLowTime = c.t;
        activeSweeps.push({
          session: "London",
          levelType: "LOW",
          levelPrice: london.low,
          sweepPrice: c.l,
          sweepDepthPts: Math.round((london.low - c.l) * 10) / 10,
          t: c.t,
        });
      }
    }
  }

  const activeSession = asian.isActive
    ? "Asian"
    : london.isActive
    ? "London"
    : ny.isActive
    ? "NewYork"
    : "PreMarket";

  return { asian, london, ny, activeSession, activeSweeps };
}
