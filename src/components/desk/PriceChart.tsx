import type { Candle } from "@/lib/sim";
import type { Evaluation, Trade } from "@/lib/engine";

const FILL: Record<string, string> = { "stroke-bear": "fill-bear", "stroke-bull": "fill-bull", "stroke-warn": "fill-warn", "stroke-primary": "fill-primary" };
const W = 1000, PH = 330, CH = 90, PAD = 56;

export function PriceChart({ candles, ev, trade }: { candles: Candle[]; ev: Evaluation | null; trade: Trade | null }) {
  const view = candles.slice(-72);
  if (!view.length || !ev) return <div className="h-[440px] grid place-items-center text-muted-foreground text-sm">Waiting for candles…</div>;
  const offset = candles.length - view.length;
  const levels = [ev.analysis.callWall, ev.analysis.putWall, ev.analysis.maxPain];
  if (trade) levels.push(trade.sl, trade.t1, trade.t2);
  let lo = Math.min(...view.map((c) => c.l));
  let hi = Math.max(...view.map((c) => c.h));
  for (const l of levels) if (Math.abs(l - (lo + hi) / 2) < (hi - lo) * 1.2 + 60) [lo, hi] = [Math.min(lo, l), Math.max(hi, l)];
  lo -= 6; hi += 6;
  const bw = (W - PAD) / view.length;
  const x = (i: number) => i * bw + bw / 2;
  const y = (p: number) => 10 + ((hi - p) / (hi - lo)) * (PH - 20);
  const cvd = ev.cvd.slice(-view.length);
  const cl = Math.min(...cvd), ch = Math.max(...cvd);
  const cy = (v: number) => PH + 10 + ((ch - v) / Math.max(1, ch - cl)) * (CH - 20);
  const t0 = view[0]!.t;
  const xt = (t: number) => Math.max(0, ((t - t0) / 300000) * bw);
  const line = (p: number, cls: string, label: string, dash?: string) =>
    p >= lo && p <= hi ? (
      <g key={label + p}>
        <line x1={0} x2={W - PAD} y1={y(p)} y2={y(p)} className={cls} strokeWidth={1.2} strokeDasharray={dash} />
        <text x={W - PAD + 4} y={y(p) + 4} className={FILL[cls] + " font-mono"} style={{ fontSize: 10 }}>
          {label} {p}
        </text>
      </g>
    ) : null;
  const ticks = Array.from({ length: 6 }, (_, i) => lo + ((hi - lo) * i) / 5);

  return (
    <svg viewBox={`0 0 ${W} ${PH + CH}`} className="w-full h-auto select-none">
      {ticks.map((t) => (
        <line key={t} x1={0} x2={W - PAD} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth={0.5} />
      ))}
      {ev.fvgs.map((f) => (
        <rect key={f.t + f.kind} x={xt(f.t)} width={W - PAD - xt(f.t)} y={y(f.high)} height={Math.max(1, y(f.low) - y(f.high))}
          className={f.kind === "BULL" ? "fill-bull/15" : "fill-bear/15"} />
      ))}
      {[ev.analysis.callWall, ev.analysis.putWall].map((w) => (
        <rect key={"z" + w} x={0} width={W - PAD} y={y(w + 20)} height={y(w - 20) - y(w + 20)} className="fill-warn/5" />
      ))}
      {line(ev.analysis.callWall, "stroke-bear", "CW")}
      {line(ev.analysis.putWall, "stroke-bull", "PW")}
      {line(ev.analysis.maxPain, "stroke-warn", "MP", "4 4")}
      {trade && line(trade.entry, "stroke-primary", "EN", "2 2")}
      {trade && line(trade.sl, "stroke-bear", "SL", "6 3")}
      {trade && line(trade.t1, "stroke-bull", "T1", "6 3")}
      {trade && line(trade.t2, "stroke-bull", "T2", "2 4")}
      {view.map((c, i) => {
        const up = c.c >= c.o;
                return (
          <g key={c.t}>
            <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} className={up ? "stroke-bull" : "stroke-bear"} strokeWidth={1} />
            <rect x={x(i) - bw * 0.35} width={bw * 0.7} y={y(Math.max(c.o, c.c))} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))}
              className={up ? "fill-bull" : "fill-bear"} opacity={i === view.length - 1 ? 0.6 : 1} />
          </g>
        );
      })}
      {ev.ms.swings.filter((s) => s.i >= offset).map((s) => (
        <text key={s.i + s.kind} x={x(s.i - offset)} y={s.kind === "H" ? y(s.price) - 5 : y(s.price) + 12} textAnchor="middle"
          className={s.kind === "H" ? "fill-bear" : "fill-bull"} style={{ fontSize: 9 }}>
          {s.kind === "H" ? "▼" : "▲"}
        </text>
      ))}
      {ev.ms.events.filter((e) => e.i >= offset).map((e) => (
        <g key={"e" + e.i + e.dir}>
          <line x1={x(e.i - offset) - bw * 4} x2={x(e.i - offset)} y1={y(e.level)} y2={y(e.level)} className="stroke-muted-foreground" strokeDasharray="2 2" />
          <text x={x(e.i - offset) - bw * 2} y={y(e.level) - 3} textAnchor="middle" className="fill-muted-foreground font-mono" style={{ fontSize: 9 }}>
            {e.type}
          </text>
        </g>
      ))}
      {ticks.map((t) => (
        <text key={"l" + t} x={W - 2} y={y(t) + 3} textAnchor="end" className="fill-muted-foreground font-mono" style={{ fontSize: 9 }}>
          {Math.round(t)}
        </text>
      ))}
      <line x1={0} x2={W} y1={PH} y2={PH} className="stroke-border" />
      <text x={4} y={PH + 14} className="fill-muted-foreground font-mono" style={{ fontSize: 10 }}>CVD (slope {ev.cvdSlope >= 0 ? "+" : ""}{Math.round(ev.cvdSlope)})</text>
      <polyline fill="none" strokeWidth={1.5} className={ev.cvdSlope >= 0 ? "stroke-bull" : "stroke-bear"}
        points={cvd.map((v, i) => `${x(i)},${cy(v)}`).join(" ")} />
    </svg>
  );
}
