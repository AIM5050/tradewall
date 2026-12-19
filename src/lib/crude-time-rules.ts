import type { Candle } from "./sim";
import { istMinutes } from "./session";

export type FixedTimeAnchor = "14:50" | "18:50" | "19:30";

export type ReferenceBox = {
  timeStr: FixedTimeAnchor;
  high: number;
  low: number;
  open: number;
  close: number;
  t: number;
  bias: "BULL" | "BEAR" | "NEUTRAL";
};

export type CrudeTimeState = {
  /** Active reference box (14:50 until replaced by 18:50) */
  activeReference: ReferenceBox | null;
  /** Today's 19:30 opening momentum candle box */
  current1930Box: ReferenceBox | null;
  /** Previous trading session's 19:30 box */
  priorDay1930Box: ReferenceBox | null;
  /** Directional bias established by confirmed break of active reference boundaries */
  bias: "BULL" | "BEAR" | "NEUTRAL";
  /** True if current time is within an exclusion window near an anchor time */
  inExclusionWindow: boolean;
  /** Reason for exclusion if active */
  exclusionReason?: string;
};

/** Convert timestamp to IST YYYY-MM-DD string */
function istDateString(tMs: number): string {
  const d = new Date(tMs + 330 * 60000);
  return d.toISOString().slice(0, 10);
}

/**
 * Section 14: MCX Crude Oil Fixed-Time Market Rules.
 * Pure, deterministic function evaluating 14:50, 18:50, and 19:30 anchor boxes.
 */
export function evaluateCrudeTimeRules(
  closed: Candle[],
  nowMs = Date.now(),
  options: { enabled?: boolean; exclusionBufferMin?: number } = {},
): CrudeTimeState | null {
  const { enabled = true, exclusionBufferMin = 10 } = options;
  if (!enabled || closed.length === 0) return null;

  const todayStr = istDateString(nowMs);
  const todayCandles = closed.filter((c) => istDateString(c.t) === todayStr);
  const priorCandles = closed.filter((c) => istDateString(c.t) < todayStr);

  // Anchor minute markers from midnight IST:
  // 14:50 IST = 890 min | 18:50 IST = 1130 min | 19:30 IST = 1170 min
  const c1450 = todayCandles.find((c) => istMinutes(c.t) === 890);
  const c1850 = todayCandles.find((c) => istMinutes(c.t) === 1130);
  const c1930 = todayCandles.find((c) => istMinutes(c.t) === 1170);

  // Locate the most recent previous day's 19:30 box
  let priorDay1930Box: ReferenceBox | null = null;
  if (priorCandles.length > 0) {
    const priorDays = Array.from(new Set(priorCandles.map((c) => istDateString(c.t)))).sort().reverse();
    const lastPriorDay = priorDays[0];
    if (lastPriorDay) {
      const p1930 = priorCandles.find((c) => istDateString(c.t) === lastPriorDay && istMinutes(c.t) === 1170);
      if (p1930) {
        priorDay1930Box = {
          timeStr: "19:30",
          high: p1930.h,
          low: p1930.l,
          open: p1930.o,
          close: p1930.c,
          t: p1930.t,
          bias: "NEUTRAL",
        };
      }
    }
  }

  // Active reference selection: 18:50 replaces 14:50 once 18:50 has closed
  let activeReference: ReferenceBox | null = null;
  let postRefCandles: Candle[] = [];

  if (c1850) {
    activeReference = {
      timeStr: "18:50",
      high: c1850.h,
      low: c1850.l,
      open: c1850.o,
      close: c1850.c,
      t: c1850.t,
      bias: "NEUTRAL",
    };
    postRefCandles = todayCandles.filter((c) => c.t > c1850.t);
  } else if (c1450) {
    activeReference = {
      timeStr: "14:50",
      high: c1450.h,
      low: c1450.l,
      open: c1450.o,
      close: c1450.c,
      t: c1450.t,
      bias: "NEUTRAL",
    };
    postRefCandles = todayCandles.filter((c) => c.t > c1450.t);
  }

  // Calculate persistent directional bias:
  // - Close above box high establishes BULL bias
  // - Close below box low establishes BEAR bias
  // - Maintained until opposite boundary is broken
  let bias: "BULL" | "BEAR" | "NEUTRAL" = "NEUTRAL";
  if (activeReference) {
    for (const c of postRefCandles) {
      if (bias === "BULL") {
        if (c.c < activeReference.low) bias = "BEAR";
      } else if (bias === "BEAR") {
        if (c.c > activeReference.high) bias = "BULL";
      } else {
        if (c.c > activeReference.high) bias = "BULL";
        else if (c.c < activeReference.low) bias = "BEAR";
      }
    }
    activeReference.bias = bias;
  }

  // Current day's 19:30 box
  const current1930Box: ReferenceBox | null = c1930
    ? {
        timeStr: "19:30",
        high: c1930.h,
        low: c1930.l,
        open: c1930.o,
        close: c1930.c,
        t: c1930.t,
        bias: "NEUTRAL",
      }
    : null;

  // Configurable exclusion windows near anchor times:
  // [Anchor - buffer, Anchor + 5m candle close]
  const nowMin = istMinutes(nowMs);
  let inExclusionWindow = false;
  let exclusionReason: string | undefined;

  const anchors: Array<{ min: number; label: FixedTimeAnchor; name: string }> = [
    { min: 890, label: "14:50", name: "14:50 IST Reference Anchor" },
    { min: 1130, label: "18:50", name: "18:50 IST Reference Anchor" },
    { min: 1170, label: "19:30", name: "19:30 IST Opening Momentum Box" },
  ];

  for (const a of anchors) {
    const start = a.min - exclusionBufferMin;
    const end = a.min + 5; // until the anchor candle closes
    if (nowMin >= start && nowMin < end) {
      inExclusionWindow = true;
      exclusionReason = `Within ${exclusionBufferMin}m exclusion window of ${a.name}`;
      break;
    }
  }

  return {
    activeReference,
    current1930Box,
    priorDay1930Box,
    bias,
    inExclusionWindow,
    ...(exclusionReason ? { exclusionReason } : {}),
  };
}
