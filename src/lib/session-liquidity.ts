import type { Candle } from "./sim";

export type HistoricalLevel = {
  id: string;
  label: string;
  price: number;
  type: "HIGH" | "LOW";
  day: string; // "D-1", "D-2", "D-3", "PriorWeek"
  swept: boolean;
  sweptTime?: number;
  sweepDepthPts?: number;
  distToPrice: number;
};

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
    session: "Asian" | "London" | "NewYork" | "Prior";
    levelType: "HIGH" | "LOW";
    levelPrice: number;
    sweepPrice: number;
    sweepDepthPts: number;
    t: number;
  }[];
  prior: {
    pLondonHigh: number | null;
    pLondonLow: number | null;
    pNyHigh: number | null;
    pNyLow: number | null;
    pdh: number | null;
    pdl: number | null;
    pwh: number | null;
    pwl: number | null;
  };
  historicalLevels: HistoricalLevel[];
  chartLevels: {
    nearestHighs: HistoricalLevel[];
    nearestLows: HistoricalLevel[];
  };
};

function istMin(t: number): number {
  const d = new Date(t + 330 * 60000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function istDay(t: number): string {
  const d = new Date(t + 330 * 60000);
  return d.toISOString().slice(0, 10);
}

/** Detects global session liquidity pools and multi-day historical levels */
export function detectGlobalSessions(closed: Candle[]): GlobalSessions {
  const lastT = closed.at(-1)?.t ?? Date.now();
  const todayStr = istDay(lastT);
  const currentMin = istMin(lastT);
  const currentPrice = closed.at(-1)?.c ?? 0;

  // Group candles by calendar day in IST
  const byDay = new Map<string, Candle[]>();
  for (const c of closed) {
    const k = istDay(c.t);
    const arr = byDay.get(k) ?? [];
    arr.push(c);
    byDay.set(k, arr);
  }

  const allDays = Array.from(byDay.keys()).sort();
  const priorDays = allDays.filter((d) => d < todayStr);
  const todayCandles = byDay.get(todayStr) ?? [];

  const computeSession = (
    dayCandles: Candle[],
    name: SessionRange["name"],
    label: string,
    startMin: number,
    endMin: number,
    isCurrentDay: boolean,
  ): SessionRange => {
    const candles = dayCandles.filter((c) => {
      const m = istMin(c.t);
      return m >= startMin && m < endMin;
    });

    const open = candles.length > 0 ? candles[0]!.o : null;
    const high = candles.length > 0 ? Math.max(...candles.map((c) => c.h)) : null;
    const low = candles.length > 0 ? Math.min(...candles.map((c) => c.l)) : null;
    const isActive = isCurrentDay && currentMin >= startMin && currentMin < endMin;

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

  // Today's sessions
  const asian = computeSession(todayCandles, "Asian", "Asian / Tokyo", 330, 690, true);
  const london = computeSession(todayCandles, "London", "London Session", 780, 1110, true);
  const ny = computeSession(todayCandles, "NewYork", "New York Session", 1140, 1410, true);

  const activeSweeps: GlobalSessions["activeSweeps"] = [];

  if (asian.high != null && asian.low != null && currentMin >= asian.endMin) {
    const postAsian = todayCandles.filter((c) => istMin(c.t) >= asian.endMin);
    for (const c of postAsian) {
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

  // Prior Day (D-1 = Yesterday)
  const d1Key = priorDays.at(-1);
  const d1Candles = d1Key ? byDay.get(d1Key) ?? [] : [];
  const pdh = d1Candles.length ? Math.max(...d1Candles.map((c) => c.h)) : null;
  const pdl = d1Candles.length ? Math.min(...d1Candles.map((c) => c.l)) : null;

  const d1London = computeSession(d1Candles, "London", "P-LDN", 780, 1110, false);
  const d1Ny = computeSession(d1Candles, "NewYork", "P-NY", 1140, 1410, false);

  // Day -2
  const d2Key = priorDays.at(-2);
  const d2Candles = d2Key ? byDay.get(d2Key) ?? [] : [];
  const d2h = d2Candles.length ? Math.max(...d2Candles.map((c) => c.h)) : null;
  const d2l = d2Candles.length ? Math.min(...d2Candles.map((c) => c.l)) : null;

  // Day -3
  const d3Key = priorDays.at(-3);
  const d3Candles = d3Key ? byDay.get(d3Key) ?? [] : [];
  const d3h = d3Candles.length ? Math.max(...d3Candles.map((c) => c.h)) : null;
  const d3l = d3Candles.length ? Math.min(...d3Candles.map((c) => c.l)) : null;

  // Prior Week
  const allPriorCandles = priorDays.flatMap((d) => byDay.get(d) ?? []);
  const pwh = allPriorCandles.length >= 10 ? Math.max(...allPriorCandles.map((c) => c.h)) : null;
  const pwl = allPriorCandles.length >= 10 ? Math.min(...allPriorCandles.map((c) => c.l)) : null;

  // Raw historical candidates with their creation time boundary
  const rawLevels: {
    id: string;
    label: string;
    price: number | null;
    type: "HIGH" | "LOW";
    day: string;
    createdT: number;
  }[] = [
    { id: "p-ny-h", label: "P-NY H", price: d1Ny.high, type: "HIGH", day: "D-1", createdT: d1Candles.at(-1)?.t ?? 0 },
    { id: "p-ny-l", label: "P-NY L", price: d1Ny.low, type: "LOW", day: "D-1", createdT: d1Candles.at(-1)?.t ?? 0 },
    { id: "p-ldn-h", label: "P-LDN H", price: d1London.high, type: "HIGH", day: "D-1", createdT: d1Candles.at(-1)?.t ?? 0 },
    { id: "p-ldn-l", label: "P-LDN L", price: d1London.low, type: "LOW", day: "D-1", createdT: d1Candles.at(-1)?.t ?? 0 },
    { id: "pdh", label: "PDH", price: pdh, type: "HIGH", day: "D-1", createdT: d1Candles.at(-1)?.t ?? 0 },
    { id: "pdl", label: "PDL", price: pdl, type: "LOW", day: "D-1", createdT: d1Candles.at(-1)?.t ?? 0 },
    { id: "d2-h", label: "D-2 H", price: d2h, type: "HIGH", day: "D-2", createdT: d2Candles.at(-1)?.t ?? 0 },
    { id: "d2-l", label: "D-2 L", price: d2l, type: "LOW", day: "D-2", createdT: d2Candles.at(-1)?.t ?? 0 },
    { id: "d3-h", label: "D-3 H", price: d3h, type: "HIGH", day: "D-3", createdT: d3Candles.at(-1)?.t ?? 0 },
    { id: "d3-l", label: "D-3 L", price: d3l, type: "LOW", day: "D-3", createdT: d3Candles.at(-1)?.t ?? 0 },
    { id: "pwh", label: "PWH", price: pwh, type: "HIGH", day: "PriorWeek", createdT: allPriorCandles.at(-1)?.t ?? 0 },
    { id: "pwl", label: "PWL", price: pwl, type: "LOW", day: "PriorWeek", createdT: allPriorCandles.at(-1)?.t ?? 0 },
  ];

  // Evaluate mitigation status (swept = broken) by looking at subsequent candles
  const historicalLevels: HistoricalLevel[] = [];

  for (const r of rawLevels) {
    if (r.price == null) continue;
    const testCandles = closed.filter((c) => c.t > r.createdT);
    let swept = false;
    let sweptTime: number | undefined;
    let sweepDepthPts = 0;

    for (const c of testCandles) {
      if (r.type === "HIGH" && c.h > r.price) {
        swept = true;
        sweptTime = c.t;
        sweepDepthPts = Math.max(sweepDepthPts, Math.round((c.h - r.price) * 10) / 10);
      } else if (r.type === "LOW" && c.l < r.price) {
        swept = true;
        sweptTime = c.t;
        sweepDepthPts = Math.max(sweepDepthPts, Math.round((r.price - c.l) * 10) / 10);
      }
    }

    historicalLevels.push({
      id: r.id,
      label: r.label,
      price: r.price,
      type: r.type,
      day: r.day,
      swept,
      sweptTime,
      sweepDepthPts: swept ? sweepDepthPts : undefined,
      distToPrice: Math.round(Math.abs(r.price - currentPrice) * 10) / 10,
    });
  }

  // Clamped actionable levels for chart rendering (strictly nearest 2 unmitigated above, 2 below)
  const unmitigated = historicalLevels.filter((l) => !l.swept);

  const nearestHighs = unmitigated
    .filter((l) => l.type === "HIGH" && l.price > currentPrice)
    .sort((a, b) => a.price - b.price)
    .slice(0, 2);

  const nearestLows = unmitigated
    .filter((l) => l.type === "LOW" && l.price < currentPrice)
    .sort((a, b) => b.price - a.price)
    .slice(0, 2);

  let activeSession: GlobalSessions["activeSession"] = "PreMarket";
  if (ny.isActive) activeSession = "NewYork";
  else if (london.isActive) activeSession = "London";
  else if (asian.isActive) activeSession = "Asian";

  return {
    asian,
    london,
    ny,
    activeSession,
    activeSweeps,
    prior: {
      pLondonHigh: d1London.high,
      pLondonLow: d1London.low,
      pNyHigh: d1Ny.high,
      pNyLow: d1Ny.low,
      pdh,
      pdl,
      pwh,
      pwl,
    },
    historicalLevels,
    chartLevels: {
      nearestHighs,
      nearestLows,
    },
  };
}
