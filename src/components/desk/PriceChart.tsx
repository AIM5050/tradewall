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
    if (curr.adjustedY < prev.adjustedY + minGap) {
      curr.adjustedY = prev.adjustedY + minGap;
    }
  }

  // Backward pass: clamp to bottom boundary and nudge upward if needed
  if (sorted[sorted.length - 1]!.adjustedY > maxY) {
    sorted[sorted.length - 1]!.adjustedY = maxY;
    for (let i = sorted.length - 2; i >= 0; i--) {
      const next = sorted[i + 1]!;
      const curr = sorted[i]!;
      if (curr.adjustedY > next.adjustedY - minGap) {
        curr.adjustedY = next.adjustedY - minGap;
      }
    }
  }

  // Clamp to top boundary
  if (sorted[0]!.adjustedY < minY) {
    sorted[0]!.adjustedY = minY;
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]!;
      const curr = sorted[i]!;
      if (curr.adjustedY < prev.adjustedY + minGap) {
        curr.adjustedY = prev.adjustedY + minGap;
      }
    }
  }

  return sorted;
}

const W = 1000, PH = 330, CH = 90, PAD = 125;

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

  const view = candles.slice(-72);
  if (!view.length || !ev) {
    return (
      <div className="h-[440px] grid place-items-center text-muted-foreground text-sm font-mono">
        Waiting for candles…
      </div>
    );
  }

  const offset = candles.length - view.length;
  const levels = [ev.analysis.callWall, ev.analysis.putWall, ev.analysis.maxPain];
  if (trade) levels.push(trade.sl, trade.t1, trade.t2);

  // Proximity-clamped session levels (only the closest unmitigated levels)
  if (showSessions && ev.sessions) {
    if (ev.sessions.asian.high) levels.push(ev.sessions.asian.high);
    if (ev.sessions.asian.low) levels.push(ev.sessions.asian.low);
    if (ev.sessions.london.high) levels.push(ev.sessions.london.high);
    if (ev.sessions.london.low) levels.push(ev.sessions.london.low);
    for (const h of ev.sessions.chartLevels?.nearestHighs ?? []) levels.push(h.price);
    for (const l of ev.sessions.chartLevels?.nearestLows ?? []) levels.push(l.price);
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
  const cl = Math.min(...cvd),
    ch = Math.max(...cvd);
  const cy = (v: number) => PH + 10 + ((ch - v) / Math.max(1, ch - cl)) * (CH - 20);
  const t0 = view[0]!.t;
  const xt = (t: number) => Math.max(0, ((t - t0) / 300000) * bw);

  // Collect all indicator and session price levels
  const rawLevels: LevelItem[] = [
    { id: "cw", price: ev.analysis.callWall, label: "CW", cls: "stroke-bear", priority: 10 },
    { id: "pw", price: ev.analysis.putWall, label: "PW", cls: "stroke-bull", priority: 10 },
    { id: "mp", price: ev.analysis.maxPain, label: "MP", cls: "stroke-warn", dash: "4 4", priority: 8 },
  ];

  if (trade) {
    rawLevels.push(
      { id: "en", price: trade.entry, label: "EN", cls: "stroke-primary", dash: "2 2", priority: 20 },
      { id: "sl", price: trade.sl, label: "SL", cls: "stroke-bear", dash: "6 3", priority: 20 },
      { id: "t1", price: trade.t1, label: "T1", cls: "stroke-bull", dash: "6 3", priority: 20 },
      { id: "t2", price: trade.t2, label: "T2", cls: "stroke-bull", dash: "2 4", priority: 20 }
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
        existing.dash = lvl.dash;
      }
    } else {
      const targetY = y(lvl.price);
      initialGroups.push({
        id: lvl.id,
        price: lvl.price,
        items: [lvl],
        targetY,
        adjustedY: targetY,
        primaryCls: lvl.cls,
        dash: lvl.dash,
      });
    }
  }

  // Relax vertical positions to eliminate overlapping labels
  const levelGroups = relaxLabels(initialGroups, 16, PH - 14, 16);

  const ticks = Array.from({ length: 6 }, (_, i) => lo + ((hi - lo) * i) / 5);

  return (
    <div className="space-y-2">
      {/* Chart Toolbar with Session Toggle */}
      <div className="flex items-center justify-between pb-2 border-b border-border/50 font-mono text-xs">
        <div className="flex items-center gap-2">
          <span className="font-bold text-foreground">5M CANDLESTICK & CVD</span>
          {ev.sessions && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground uppercase">
              Active: <b className="text-foreground">{ev.sessions.activeSession}</b>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSessions(!showSessions)}
            className={cn(
              "flex items-center gap-1.5 rounded px-2 py-0.5 text-[10px] font-bold transition border",
              showSessions
                ? "bg-primary/20 text-primary border-primary/40 shadow-sm"
                : "bg-muted text-muted-foreground border-border hover:text-foreground"
            )}
          >
            <span>Sessions H/L</span>
            <span
              className={cn(
                "inline-block w-1.5 h-1.5 rounded-full",
                showSessions ? "bg-primary" : "bg-muted-foreground"
              )}
            />
          </button>
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${PH + CH}`} className="w-full h-auto select-none">
        {ticks.map((t) => (
          <line
            key={t}
            x1={0}
            x2={W - PAD}
            y1={y(t)}
            y2={y(t)}
            className="stroke-border"
            strokeWidth={0.5}
          />
        ))}

        {ev.fvgs.map((f) => (
          <rect
            key={f.t + f.kind}
            x={xt(f.t)}
            width={W - PAD - xt(f.t)}
            y={y(f.high)}
            height={Math.max(1, y(f.low) - y(f.high))}
            className={f.kind === "BULL" ? "fill-bull/15" : "fill-bear/15"}
          />
        ))}

        {[ev.analysis.callWall, ev.analysis.putWall].map((w) => (
          <rect
            key={"z" + w}
            x={0}
            width={W - PAD}
            y={y(w + 20)}
            height={y(w - 20) - y(w + 20)}
            className="fill-warn/5"
          />
        ))}

        {/* Separator between chart area and label rail */}
        <line
          x1={W - PAD}
          x2={W - PAD}
          y1={0}
          y2={PH}
          className="stroke-border/60"
          strokeWidth={0.8}
        />

        {/* Uncluttered Price Level Lines, Leader Elbows, and Badges */}
        {levelGroups.map((group) => {
          const textContent =
            group.items.map((it) => it.label).join(" · ") + " " + Math.round(group.price);
          const badgeWidth = Math.min(PAD - 12, Math.max(52, textContent.length * 5.8 + 10));
          const badgeX = W - PAD + 8;
          const isShifted = Math.abs(group.adjustedY - group.targetY) > 2;

          return (
            <g key={group.id + group.price}>
              {/* Horizontal price level line across candles */}
              <line
                x1={0}
                x2={W - PAD}
                y1={group.targetY}
                y2={group.targetY}
                className={group.primaryCls}
                strokeWidth={1.2}
                strokeDasharray={group.dash}
              />

              {/* Leader connector if label was adjusted to prevent collision */}
              {isShifted ? (
                <path
                  d={`M ${W - PAD} ${group.targetY} L ${W - PAD + 5} ${group.adjustedY} L ${badgeX} ${group.adjustedY}`}
                  fill="none"
                  className={cn(group.primaryCls, "opacity-50")}
                  strokeWidth={0.9}
                  strokeDasharray="2 2"
                />
              ) : (
                <line
                  x1={W - PAD}
                  x2={badgeX}
                  y1={group.targetY}
                  y2={group.targetY}
                  className={cn(group.primaryCls, "opacity-40")}
                  strokeWidth={0.9}
                />
              )}

              {/* Label Pill Badge */}
              <rect
                x={badgeX}
                y={group.adjustedY - 7}
                width={badgeWidth}
                height={14}
                rx={3}
                className="fill-background/95 stroke-border"
                strokeWidth={0.8}
              />

              {/* Grouped / Multi-colored Level Label */}
              <text
                x={badgeX + 5}
                y={group.adjustedY + 3.5}
                className="font-mono font-bold select-none"
                style={{ fontSize: 9 }}
              >
                {group.items.map((it, idx) => (
                  <tspan
                    key={it.id}
                    className={cn(FILL[it.cls] ?? "fill-foreground")}
                  >
                    {idx > 0 && <tspan className="fill-muted-foreground/60 font-normal"> · </tspan>}
                    {it.label}
                  </tspan>
                ))}
                <tspan className="fill-muted-foreground font-normal">
                  {" "}{Math.round(group.price)}
                </tspan>
              </text>
            </g>
          );
        })}

        {/* Candlesticks */}
        {view.map((c, i) => {
          const up = c.c >= c.o;
          return (
            <g key={c.t}>
              <line
                x1={x(i)}
                x2={x(i)}
                y1={y(c.h)}
                y2={y(c.l)}
                className={up ? "stroke-bull" : "stroke-bear"}
                strokeWidth={1}
              />
              <rect
                x={x(i) - bw * 0.35}
                width={bw * 0.7}
                y={y(Math.max(c.o, c.c))}
                height={Math.max(1, Math.abs(y(c.o) - y(c.c)))}
                className={up ? "fill-bull" : "fill-bear"}
                opacity={i === view.length - 1 ? 0.6 : 1}
              />
            </g>
          );
        })}

        {/* Market Structure Swings */}
        {ev.ms.swings
          .filter((s) => s.i >= offset)
          .map((s) => (
            <text
              key={s.i + s.kind}
              x={x(s.i - offset)}
              y={s.kind === "H" ? y(s.price) - 5 : y(s.price) + 12}
              textAnchor="middle"
              className={s.kind === "H" ? "fill-bear" : "fill-bull"}
              style={{ fontSize: 9 }}
            >
              {s.kind === "H" ? "▼" : "▲"}
            </text>
          ))}

        {/* Market Structure Events (CHoCH / BOS) */}
        {ev.ms.events
          .filter((e) => e.i >= offset)
          .map((e) => (
            <g key={"e" + e.i + e.dir}>
              <line
                x1={x(e.i - offset) - bw * 4}
                x2={x(e.i - offset)}
                y1={y(e.level)}
                y2={y(e.level)}
                className="stroke-muted-foreground"
                strokeDasharray="2 2"
              />
              <text
                x={x(e.i - offset) - bw * 2}
                y={y(e.level) - 3}
                textAnchor="middle"
                className="fill-muted-foreground font-mono"
                style={{ fontSize: 9 }}
              >
                {e.type}
              </text>
            </g>
          ))}

        {/* Subtle grid price ticks */}
        {ticks.map((t) => (
          <text
            key={"l" + t}
            x={W - 2}
            y={y(t) + 3}
            textAnchor="end"
            className="fill-muted-foreground/50 font-mono"
            style={{ fontSize: 8 }}
          >
            {Math.round(t)}
          </text>
        ))}

        {/* CVD Sub-pane */}
        <line x1={0} x2={W} y1={PH} y2={PH} className="stroke-border" />
        <text
          x={4}
          y={PH + 14}
          className="fill-muted-foreground font-mono"
          style={{ fontSize: 10 }}
        >
          CVD (slope {ev.cvdSlope >= 0 ? "+" : ""}
          {Math.round(ev.cvdSlope)})
        </text>
        <polyline
          fill="none"
          strokeWidth={1.5}
          className={ev.cvdSlope >= 0 ? "stroke-bull" : "stroke-bear"}
          points={cvd.map((v, i) => `${x(i)},${cy(v)}`).join(" ")}
        />
      </svg>
    </div>
  );
}
