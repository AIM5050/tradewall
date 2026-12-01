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

const W = 1000, PH = 330, CH = 90, PAD = 64;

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

  const line = (p: number, cls: string, label: string, dash?: string) =>
    p >= lo && p <= hi ? (
      <g key={label + p}>
        <line
          x1={0}
          x2={W - PAD}
          y1={y(p)}
          y2={y(p)}
          className={cls}
          strokeWidth={1.2}
          strokeDasharray={dash}
        />
        <text
          x={W - PAD + 4}
          y={y(p) + 4}
          className={cn(FILL[cls] ?? "fill-foreground", "font-mono font-bold")}
          style={{ fontSize: 9 }}
        >
          {label} {p}
        </text>
      </g>
    ) : null;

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

        {/* Walls & Targets */}
        {line(ev.analysis.callWall, "stroke-bear", "CW")}
        {line(ev.analysis.putWall, "stroke-bull", "PW")}
        {line(ev.analysis.maxPain, "stroke-warn", "MP", "4 4")}
        {trade && line(trade.entry, "stroke-primary", "EN", "2 2")}
        {trade && line(trade.sl, "stroke-bear", "SL", "6 3")}
        {trade && line(trade.t1, "stroke-bull", "T1", "6 3")}
        {trade && line(trade.t2, "stroke-bull", "T2", "2 4")}

        {/* Proximity Clamped Session Lines (Virgin Historical Magnet Levels) */}
        {showSessions && ev.sessions && (
          <>
            {/* Today's Asian & London */}
            {ev.sessions.asian.high != null &&
              line(ev.sessions.asian.high, "stroke-purple-400", "ASIAN H", "3 3")}
            {ev.sessions.asian.low != null &&
              line(ev.sessions.asian.low, "stroke-cyan-400", "ASIAN L", "3 3")}
            {ev.sessions.london.high != null &&
              line(ev.sessions.london.high, "stroke-indigo-400", "LDN H", "3 3")}
            {ev.sessions.london.low != null &&
              line(ev.sessions.london.low, "stroke-amber-400", "LDN L", "3 3")}

            {/* Nearest Unmitigated Historical Highs (max 2 above price) */}
            {ev.sessions.chartLevels?.nearestHighs.map((h) =>
              line(h.price, "stroke-rose-400", h.label, "4 2")
            )}

            {/* Nearest Unmitigated Historical Lows (max 2 below price) */}
            {ev.sessions.chartLevels?.nearestLows.map((l) =>
              line(l.price, "stroke-emerald-400", l.label, "4 2")
            )}
          </>
        )}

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

        {ticks.map((t) => (
          <text
            key={"l" + t}
            x={W - 2}
            y={y(t) + 3}
            textAnchor="end"
            className="fill-muted-foreground font-mono"
            style={{ fontSize: 9 }}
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
