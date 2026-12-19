import { useState } from "react";
import type { Candle } from "@/lib/sim";
import type { Evaluation, Trade } from "@/lib/engine";
import { cn } from "@/lib/utils";

const FILL: Record<string, string> = {
  "stroke-bear": "fill-bear",
  "stroke-bull": "fill-bull",
  "stroke-warn": "fill-warn",
  "stroke-primary": "fill-primary",
  "stroke-purple-400": "fill-purple-400",
  "stroke-cyan-400": "fill-cyan-400",
  "stroke-indigo-400": "fill-indigo-400",
  "stroke-amber-400": "fill-amber-400",
  "stroke-sky-400": "fill-sky-400",
  "stroke-rose-400": "fill-rose-400",
  "stroke-emerald-400": "fill-emerald-400",
};

interface LevelItem {
  id: string;
  price: number;
  label: string;
  cls: string;
  dash?: string;
  priority: number;
}

interface LevelGroup {
  id: string;
  price: number;
  items: LevelItem[];
  targetY: number;
  adjustedY: number;
  primaryCls: string;
  dash?: string;
}

/**
 * Vertical relaxation algorithm:
 * Ensures all label badges maintain a minimum vertical gap without overlapping.
 */
function relaxLabels(groups: LevelGroup[], minY: number, maxY: number, minGap = 16): LevelGroup[] {
  if (groups.length === 0) return groups;
  const sorted = [...groups].sort((a, b) => a.targetY - b.targetY);

  // Forward pass: nudge downward if colliding
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    if (curr.adjustedY - prev.adjustedY < minGap) {
      curr.adjustedY = prev.adjustedY + minGap;
    }
  }

  // Backward pass: clamp within boundaries and push upward if needed
  if (sorted[sorted.length - 1]!.adjustedY > maxY) {
    sorted[sorted.length - 1]!.adjustedY = maxY;
    for (let i = sorted.length - 2; i >= 0; i--) {
      const next = sorted[i + 1]!;
      const curr = sorted[i]!;
      if (next.adjustedY - curr.adjustedY < minGap) {
        curr.adjustedY = next.adjustedY - minGap;
      }
    }
  }

  // Ensure top boundary
  if (sorted[0]!.adjustedY < minY) {
    sorted[0]!.adjustedY = minY;
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]!;
      const curr = sorted[i]!;
      if (curr.adjustedY - prev.adjustedY < minGap) {
        curr.adjustedY = prev.adjustedY + minGap;
      }
    }
  }

  return sorted;
}

export function PriceChart({
  candles,
  ev,
  trade,
}: {
  candles: Candle[];
  ev: Evaluation | null;
  trade: Trade | null;
}) {
  const [showSessions, setShowSessions] = useState(true);
  const [showCrudeBoxes, setShowCrudeBoxes] = useState(true);

  if (!candles || candles.length === 0 || !ev) {
    return (
      <div className="flex h-96 items-center justify-center font-mono text-sm text-muted-foreground">
        Loading 5m candle chart...
      </div>
    );
  }

  const view = candles.slice(-48);
  const W = 900;
  const H = 400;
  const CH = 70;
  const PH = H - CH;
  const PAD = 135;

  const levels = [
    ev.analysis.callWall,
    ev.analysis.putWall,
    ev.analysis.maxPain,
    ...(trade ? [trade.entry, trade.sl, trade.t1, trade.t2] : []),
  ];

  if (showSessions && ev.sessions) {
    if (ev.sessions.asian.high != null) levels.push(ev.sessions.asian.high);
    if (ev.sessions.asian.low != null) levels.push(ev.sessions.asian.low);
    if (ev.sessions.london.high != null) levels.push(ev.sessions.london.high);
    if (ev.sessions.london.low != null) levels.push(ev.sessions.london.low);
    for (const h of ev.sessions.chartLevels?.nearestHighs ?? []) levels.push(h.price);
    for (const l of ev.sessions.chartLevels?.nearestLows ?? []) levels.push(l.price);
  }

  // Include Crude Time reference box levels
  if (showCrudeBoxes && ev.crudeTime?.activeReference) {
    levels.push(ev.crudeTime.activeReference.high, ev.crudeTime.activeReference.low);
  }

  // Include Rotation boundaries
  if (ev.rotation?.isRotating) {
    levels.push(ev.rotation.rangeHigh, ev.rotation.rangeLow);
  }

  let lo = Math.min(...view.map((c) => c.l));
  let hi = Math.max(...view.map((c) => c.h));
  for (const l of levels) {
    if (Math.abs(l - (lo + hi) / 2) < (hi - lo) * 1.2 + 60) {
      [lo, hi] = [Math.min(lo, l), Math.max(hi, l)];
    }
  }
  lo -= 6;
  hi += 6;

  const bw = (W - PAD) / view.length;
  const x = (i: number) => i * bw + bw / 2;
  const y = (p: number) => 10 + ((hi - p) / (hi - lo)) * (PH - 20);
  const cvd = ev.cvd.slice(-view.length);
  const cl = Math.min(...cvd);
  const ch = Math.max(...cvd);
  const cy = (v: number) => PH + 10 + ((ch - v) / Math.max(1, ch - cl)) * (CH - 20);
  const t0 = view[0]!.t;
  const xt = (t: number) => Math.max(0, ((t - t0) / (view[view.length - 1]!.t - t0)) * (W - PAD));

  // Collect all potential price levels
  const rawLevels: LevelItem[] = [
    { id: "cw", price: ev.analysis.callWall, label: "CALL WALL", cls: "stroke-bear", dash: "2 2", priority: 10 },
    { id: "pw", price: ev.analysis.putWall, label: "PUT WALL", cls: "stroke-bull", dash: "2 2", priority: 10 },
    { id: "mp", price: ev.analysis.maxPain, label: "MAX PAIN", cls: "stroke-warn", dash: "4 4", priority: 8 },
  ];

  if (trade) {
    rawLevels.push(
      { id: "entry", price: trade.entry, label: "ENTRY", cls: "stroke-primary", priority: 20 },
      { id: "sl", price: trade.sl, label: "STOP", cls: "stroke-bear", priority: 20 },
      { id: "t1", price: trade.t1, label: "TARGET 1", cls: "stroke-bull", priority: 20 },
      { id: "t2", price: trade.t2, label: "TARGET 2", cls: "stroke-bull", priority: 20 }
    );
  }

  // Section 14: Crude Oil Reference Box Levels
  if (showCrudeBoxes && ev.crudeTime?.activeReference) {
    const box = ev.crudeTime.activeReference;
    const boxCls =
      ev.crudeTime.bias === "BULL"
        ? "stroke-emerald-400"
        : ev.crudeTime.bias === "BEAR"
        ? "stroke-rose-400"
        : "stroke-amber-400";
    rawLevels.push(
      { id: `crude-h-${box.high}`, price: box.high, label: `${box.timeStr} H`, cls: boxCls, dash: "4 2", priority: 12 },
      { id: `crude-l-${box.low}`, price: box.low, label: `${box.timeStr} L`, cls: boxCls, dash: "4 2", priority: 12 }
    );
  }

  // Section 7: Rotation consolidation boundaries
  if (ev.rotation?.isRotating) {
    rawLevels.push(
      { id: "rot-h", price: ev.rotation.rangeHigh, label: "ROT HIGH", cls: "stroke-purple-400", dash: "3 3", priority: 7 },
      { id: "rot-l", price: ev.rotation.rangeLow, label: "ROT LOW", cls: "stroke-purple-400", dash: "3 3", priority: 7 }
    );
  }

  if (showSessions && ev.sessions) {
    if (ev.sessions.asian.high != null) {
      rawLevels.push({ id: "asian-h", price: ev.sessions.asian.high, label: "ASIAN H", cls: "stroke-purple-400", dash: "3 3", priority: 6 });
    }
    if (ev.sessions.asian.low != null) {
      rawLevels.push({ id: "asian-l", price: ev.sessions.asian.low, label: "ASIAN L", cls: "stroke-cyan-400", dash: "3 3", priority: 6 });
    }
    if (ev.sessions.london.high != null) {
      rawLevels.push({ id: "ldn-h", price: ev.sessions.london.high, label: "LDN H", cls: "stroke-indigo-400", dash: "3 3", priority: 6 });
    }
    if (ev.sessions.london.low != null) {
      rawLevels.push({ id: "ldn-l", price: ev.sessions.london.low, label: "LDN L", cls: "stroke-amber-400", dash: "3 3", priority: 6 });
    }
    for (const h of ev.sessions.chartLevels?.nearestHighs ?? []) {
      rawLevels.push({ id: "h-" + h.label + h.price, price: h.price, label: h.label, cls: "stroke-rose-400", dash: "4 2", priority: 5 });
    }
    for (const l of ev.sessions.chartLevels?.nearestLows ?? []) {
      rawLevels.push({ id: "l-" + l.label + l.price, price: l.price, label: l.label, cls: "stroke-emerald-400", dash: "4 2", priority: 5 });
    }
  }

  // Filter levels strictly inside the visible chart range
  const visible = rawLevels.filter((lvl) => lvl.price >= lo && lvl.price <= hi);

  // Group levels that coincide at the exact same price (within 0.5 points)
  const initialGroups: LevelGroup[] = [];
  for (const lvl of visible) {
    const existing = initialGroups.find((g) => Math.abs(g.price - lvl.price) < 0.5);
    if (existing) {
      existing.items.push(lvl);
      if (lvl.priority > (existing.items[0]?.priority ?? 0)) {
        existing.primaryCls = lvl.cls;
        if (lvl.dash !== undefined) existing.dash = lvl.dash;
      }
    } else {
      const targetY = y(lvl.price);
      const grp: LevelGroup = {
        id: lvl.id,
        price: lvl.price,
        items: [lvl],
        targetY,
        adjustedY: targetY,
        primaryCls: lvl.cls,
      };
      if (lvl.dash !== undefined) grp.dash = lvl.dash;
      initialGroups.push(grp);
    }
  }

  // Relax vertical positions to eliminate overlapping labels
  const levelGroups = relaxLabels(initialGroups, 16, PH - 14, 16);
  const ticks = Array.from({ length: 6 }, (_, i) => lo + ((hi - lo) * i) / 5);

  return (
    <div className="space-y-2">
      {/* Chart Toolbar */}
      <div className="flex flex-wrap items-center justify-between pb-2 border-b border-border/50 font-mono text-xs gap-2">
        <div className="flex items-center gap-2">
          <span className="font-bold text-foreground">5M CANDLESTICK & CVD</span>
          {ev.sessions && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground uppercase">
              Active: <b className="text-foreground">{ev.sessions.activeSession}</b>
            </span>
          )}
          {ev.crudeTime?.activeReference && (
            <span
              className={cn(
                "rounded px-1.5 py-0.5 text-[10px] font-bold uppercase",
                ev.crudeTime.bias === "BULL"
                  ? "bg-bull/20 text-bull"
                  : ev.crudeTime.bias === "BEAR"
                  ? "bg-bear/20 text-bear"
                  : "bg-warn/20 text-warn"
              )}
            >
              Crude: {ev.crudeTime.activeReference.timeStr} ({ev.crudeTime.bias})
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {ev.crudeTime?.activeReference && (
            <button
              onClick={() => setShowCrudeBoxes((v) => !v)}
              className={cn(
                "rounded px-2 py-0.5 text-[11px] font-semibold transition border",
                showCrudeBoxes
                  ? "bg-primary/20 text-primary border-primary/40"
                  : "text-muted-foreground border-border hover:text-foreground"
              )}
            >
              Time Boxes: {showCrudeBoxes ? "ON" : "OFF"}
            </button>
          )}

          {ev.sessions && (
            <button
              onClick={() => setShowSessions((v) => !v)}
              className={cn(
                "rounded px-2 py-0.5 text-[11px] font-semibold transition border",
                showSessions
                  ? "bg-primary/20 text-primary border-primary/40"
                  : "text-muted-foreground border-border hover:text-foreground"
              )}
            >
              Session H/L: {showSessions ? "ON" : "OFF"}
            </button>
          )}
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto font-mono text-[10px] select-none">
        {/* Background Grid */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={0} y1={y(t)} x2={W - PAD} y2={y(t)} stroke="currentColor" strokeOpacity={0.06} />
            <text x={W - PAD + 8} y={y(t) + 3} fill="currentColor" fillOpacity={0.4} textAnchor="start">
              {Math.round(t)}
            </text>
          </g>
        ))}

        {/* Section 14: Crude Oil Reference Box Shading */}
        {showCrudeBoxes && ev.crudeTime?.activeReference && (
          <g opacity={0.12}>
            <rect
              x={0}
              y={y(ev.crudeTime.activeReference.high)}
              width={W - PAD}
              height={Math.max(2, y(ev.crudeTime.activeReference.low) - y(ev.crudeTime.activeReference.high))}
              className={
                ev.crudeTime.bias === "BULL"
                  ? "fill-bull"
                  : ev.crudeTime.bias === "BEAR"
                  ? "fill-bear"
                  : "fill-warn"
              }
            />
          </g>
        )}

        {/* Section 7: Rotation Middle 40% Chop Zone Shading */}
        {ev.rotation?.isRotating && (
          <g opacity={0.06}>
            <rect
              x={0}
              y={y(ev.rotation.rangeHigh - ev.rotation.rangeWidth * 0.3)}
              width={W - PAD}
              height={Math.max(2, y(ev.rotation.rangeLow + ev.rotation.rangeWidth * 0.3) - y(ev.rotation.rangeHigh - ev.rotation.rangeWidth * 0.3))}
              className="fill-warn"
            />
          </g>
        )}

        {/* 15m FVGs */}
        {ev.fvgs.map((f, i) => {
          const x1 = xt(f.t);
          const x2 = W - PAD;
          return (
            <rect
              key={i}
              x={x1}
              y={y(f.high)}
              width={Math.max(4, x2 - x1)}
              height={Math.max(2, y(f.low) - y(f.high))}
              className={f.kind === "BULL" ? "fill-bull/10" : "fill-bear/10"}
            />
          );
        })}

        {/* Horizontal Level Lines & Connecting Leaders */}
        {levelGroups.map((grp) => (
          <g key={grp.id}>
            {/* Horizontal level line across the candle body */}
            <line
              x1={0}
              y1={grp.targetY}
              x2={W - PAD}
              y2={grp.targetY}
              className={grp.primaryCls}
              strokeWidth={1.5}
              strokeDasharray={grp.dash}
              strokeOpacity={0.85}
            />

            {/* Dashed diagonal leader line connecting level line to relaxed pill badge */}
            {Math.abs(grp.adjustedY - grp.targetY) > 1 && (
              <line
                x1={W - PAD}
                y1={grp.targetY}
                x2={W - PAD + 8}
                y2={grp.adjustedY}
                className={grp.primaryCls}
                strokeWidth={1}
                strokeDasharray="2 2"
                strokeOpacity={0.6}
              />
            )}

            {/* Label Pill Badge on Right Rail */}
            <g transform={`translate(${W - PAD + 10}, ${grp.adjustedY})`}>
              <rect
                x={0}
                y={-8}
                width={PAD - 15}
                height={16}
                rx={3}
                fill="#0b0f17"
                stroke="currentColor"
                strokeOpacity={0.25}
                strokeWidth={1}
              />
              <circle
                cx={7}
                cy={0}
                r={2.5}
                className={FILL[grp.primaryCls] ?? "fill-primary"}
              />
              <text x={14} y={3.5} fill="#ffffff" fontWeight="bold" fontSize="9.5">
                {grp.items.map((i) => i.label).join("/")}
              </text>
              <text x={PAD - 20} y={3.5} fill="#ffffff" fillOpacity={0.8} textAnchor="end" fontSize="9">
                {Math.round(grp.price)}
              </text>
            </g>
          </g>
        ))}

        {/* Candlesticks */}
        {view.map((c, i) => {
          const bull = c.c >= c.o;
          const cx = x(i);
          const cy1 = y(c.h);
          const cy2 = y(c.l);
          const top = y(Math.max(c.o, c.c));
          const bot = y(Math.min(c.o, c.c));
          return (
            <g key={c.t}>
              <line
                x1={cx}
                y1={cy1}
                x2={cx}
                y2={cy2}
                className={bull ? "stroke-bull" : "stroke-bear"}
                strokeWidth={1}
              />
              <rect
                x={cx - bw * 0.35}
                y={top}
                width={bw * 0.7}
                height={Math.max(1.5, bot - top)}
                className={bull ? "fill-bull" : "fill-bear"}
              />
            </g>
          );
        })}

        {/* CVD Panel Divider */}
        <line x1={0} y1={PH} x2={W} y2={PH} stroke="currentColor" strokeOpacity={0.2} />
        <text x={10} y={PH + 14} fill="currentColor" fillOpacity={0.6} fontWeight="bold">
          CVD DELTA (SLOPE {ev.cvdSlope >= 0 ? "+" : ""}{Math.round(ev.cvdSlope)})
        </text>

        {/* CVD Stepped Area Curve */}
        {cvd.map((v, i) => {
          if (i === 0) return null;
          const x1 = x(i - 1);
          const x2 = x(i);
          const y1 = cy(cvd[i - 1]!);
          const y2 = cy(v);
          const up = v >= cvd[i - 1]!;
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              className={up ? "stroke-bull" : "stroke-bear"}
              strokeWidth={1.5}
            />
          );
        })}
      </svg>
    </div>
  );
}
