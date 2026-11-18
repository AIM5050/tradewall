import { cn } from "@/lib/utils";
import type { Evaluation, Trade } from "@/lib/engine";
import { Check, X } from "lucide-react";

export function Panel({ title, right, children, className }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-md border border-border bg-card", className)}>
      <header className="flex items-center justify-between border-b border-border px-3 py-2">
        <h2 className="text-[11px] font-mono uppercase tracking-widest text-muted-foreground">{title}</h2>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  );
}

function Tick({ ok }: { ok: boolean }) {
  return ok ? <Check className="h-4 w-4 text-bull" /> : <X className="h-4 w-4 text-bear" />;
}

export function TierPanel({ ev }: { ev: Evaluation }) {
  const b = ev.bias;
  const bestCandidate = ev.candidates?.[0];

  return (
    <div className="grid gap-3 md:grid-cols-3">
      {/* Tier 1: Macro & Greek Regime */}
      <Panel
        title="Tier 1 · Macro & Greeks"
        right={
          <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-mono font-bold", b.dir === "BULL" ? "bg-bull/20 text-bull" : b.dir === "BEAR" ? "bg-bear/20 text-bear" : "bg-muted text-muted-foreground")}>
            {ev.regime}
          </span>
        }
      >
        <div className={cn("font-mono text-2xl font-bold", b.dir === "BULL" ? "text-bull" : b.dir === "BEAR" ? "text-bear" : "text-muted-foreground")}>
          {b.dir} <span className="text-xs text-muted-foreground">score {b.score > 0 ? "+" : ""}{b.score}</span>
        </div>
        <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
          {b.reasons.map((r) => <li key={r}>• {r}</li>)}
          <li className="font-mono text-[11px] text-foreground/80">
            • Futures: {ev.futuresParticipation} {ev.volumeRatio ? `(vol ${ev.volumeRatio.toFixed(1)}x)` : ""}
          </li>
        </ul>
      </Panel>

      {/* Tier 2: Delta-Weighted Walls & Location */}
      <Panel title="Tier 2 · Delta Walls & FVGs" right={<Tick ok={ev.checks.location} />}>
        <div className="font-mono text-sm">
          {ev.loc.ok ? (
            <span className="font-semibold text-primary">
              IN ZONE · <span className="text-foreground">{ev.loc.label}</span>
            </span>
          ) : (
            <span className="text-muted-foreground">No man's land</span>
          )}
        </div>
        <ul className="mt-2 space-y-1 font-mono text-xs text-muted-foreground">
          <li>Call Wall {ev.analysis.callWall} {ev.analysis.deltaWeightedWalls && "· Δ-weighted"} (Δ {ev.price - ev.analysis.callWall})</li>
          <li>Put Wall {ev.analysis.putWall} {ev.analysis.deltaWeightedWalls && "· Δ-weighted"} (Δ {ev.price - ev.analysis.putWall})</li>
          <li>15m FVGs: {ev.fvgs.length ? ev.fvgs.map((f) => `${f.kind[0]} ${Math.round(f.low)}–${Math.round(f.high)}`).join(", ") : "none"}</li>
          {ev.wallsOverlap && <li className="text-warn font-bold">⚠️ Call & Put Walls overlap (Compression Pin)</li>}
        </ul>
      </Panel>

      {/* Tier 3: Trigger & Execution Candidate */}
      <Panel
        title="Tier 3 · Setup Quality"
        right={
          bestCandidate ? (
            <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-mono font-bold", bestCandidate.grade === "AAA" ? "bg-bull/20 text-bull" : "bg-primary/20 text-primary")}>
              {bestCandidate.grade} ({bestCandidate.score}%)
            </span>
          ) : <Tick ok={ev.checks.trigger && ev.checks.cvd} />
        }
      >
        <div className="font-mono text-sm">
          {ev.trigger ? (
            <span className={ev.trigger.dir === "BULL" ? "text-bull" : "text-bear"}>
              {ev.trigger.type} {ev.trigger.dir} through {ev.trigger.level}
            </span>
          ) : (
            <span className="text-muted-foreground">Scanning 5m close...</span>
          )}
        </div>
        <ul className="mt-2 space-y-1 font-mono text-xs text-muted-foreground">
          <li className="flex items-center gap-1">
            <Tick ok={ev.checks.trigger} /> Aligned 5m Structure
          </li>
          <li className="flex items-center gap-1">
            <Tick ok={ev.checks.cvd} /> CVD slope {ev.cvdSlope >= 0 ? "+" : ""}{Math.round(ev.cvdSlope)}
          </li>
          {bestCandidate?.evidence?.[0] && (
            <li className="text-[11px] text-foreground/80">⚡ {bestCandidate.evidence[0]}</li>
          )}
        </ul>
      </Panel>
    </div>
  );
}

export function WallMap({ ev }: { ev: Evaluation }) {
  const rows = ev.analysis.rows.filter((r) => Math.abs(r.strike - ev.price) <= ev.profile.wallMapRange);
  const maxOI = Math.max(1, ...rows.map((r) => Math.max(r.ceOI, r.peOI)));
  const maxG = Math.max(1e-9, ...rows.map((r) => Math.abs(r.gex)));

  return (
    <div>
      <div className="mb-2 grid grid-cols-3 gap-2 font-mono text-xs">
        <Stat k="Net GEX" v={`${ev.analysis.netGex >= 0 ? "+" : ""}${ev.analysis.netGex.toFixed(2)} Cr`} tone={ev.analysis.netGex >= 0 ? "bull" : "bear"} />
        <Stat k="Max Pain" v={String(ev.analysis.maxPain)} tone="warn" />
        <Stat k="PCR" v={ev.analysis.pcr.toFixed(2)} />
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr_60px] items-center gap-x-2 text-[10px] font-mono text-muted-foreground">
        <span className="text-right">PUT OI</span><span>STRIKE</span><span>CALL OI</span><span className="text-center">GEX</span>
      </div>
      <div className="mt-1 space-y-[2px]">
        {[...rows].reverse().map((r) => {
          const atm = Math.abs(r.strike - ev.price) < 25 * ev.profile.simScale;
          return (
            <div key={r.strike} className={cn("grid grid-cols-[1fr_auto_1fr_60px] items-center gap-x-2 font-mono text-[11px]", atm && "bg-accent")}>
              <div className="flex justify-end"><div className="h-2.5 rounded-sm bg-bull/70" style={{ width: `${(r.peOI / maxOI) * 100}%` }} /></div>
              <span className={cn("w-12 text-center", r.strike === ev.analysis.putWall && "text-bull font-bold", r.strike === ev.analysis.callWall && "text-bear font-bold", r.strike === ev.analysis.maxPain && "text-warn")}>{r.strike}</span>
              <div><div className="h-2.5 rounded-sm bg-bear/70" style={{ width: `${(r.ceOI / maxOI) * 100}%` }} /></div>
              <div className="relative h-2.5">
                <div className="absolute left-1/2 top-0 h-full w-px bg-border" />
                <div className={cn("absolute top-0 h-full", r.gex >= 0 ? "left-1/2 bg-primary" : "right-1/2 bg-warn")} style={{ width: `${(Math.abs(r.gex) / maxG) * 50}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Stat({ k, v, tone }: { k: string; v: string; tone?: "bull" | "bear" | "warn" }) {
  return (
    <div className="rounded border border-border bg-background/50 px-2 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{k}</div>
      <div className={cn("font-mono text-sm font-semibold", tone === "bull" && "text-bull", tone === "bear" && "text-bear", tone === "warn" && "text-warn")}>{v}</div>
    </div>
  );
}

export function TradeMonitor({ trade, price }: { trade: Trade | null; price: number }) {
  if (!trade) return <p className="text-sm text-muted-foreground">No active trade. Engine is scanning every closed 5m candle for high-probability setups.</p>;
  const bull = trade.dir === "BUY";
  const sign = bull ? 1 : -1;
  const pts = (price - trade.entry) * sign;
  const lo = Math.min(trade.sl, trade.initialSl, trade.t2, price);
  const hi = Math.max(trade.sl, trade.initialSl, trade.t2, price);
  const pos = (p: number) => `${((bull ? p - lo : hi - p) / Math.max(1, hi - lo)) * 100}%`;
  const marks = [
    { p: trade.initialSl, l: "SL₀", c: "bg-bear/50" },
    { p: trade.sl, l: "SL", c: "bg-bear" },
    { p: trade.entry, l: "EN", c: "bg-primary" },
    { p: trade.t1, l: "T1", c: "bg-bull/70" },
    { p: trade.t2, l: "T2", c: "bg-bull" },
  ];

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between font-mono">
        <div className="flex items-center gap-2">
          <span className={cn("text-lg font-bold", bull ? "text-bull" : "text-bear")}>{trade.dir} @ {trade.entry}</span>
          {trade.grade && (
            <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-bold", trade.grade?.startsWith("AAA") ? "bg-bull/20 text-bull" : "bg-primary/20 text-primary")}>
              {trade.grade}
            </span>
          )}
          {trade.confidence && <span className="text-xs text-muted-foreground font-normal">{trade.confidence}% conf</span>}
        </div>
        <span className={cn("text-lg font-bold", pts >= 0 ? "text-bull" : "text-bear")}>{pts >= 0 ? "+" : ""}{pts.toFixed(0)} pts · {(pts / trade.risk).toFixed(2)}R</span>
      </div>

      <div className="text-xs text-muted-foreground">{trade.setup}{trade.t1Hit && " · T1 booked, runner live"}</div>

      {trade.evidence && trade.evidence.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {trade.evidence.map((e, idx) => (
            <span key={idx} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {e}
            </span>
          ))}
        </div>
      )}

      <div className="relative mt-6 mb-6 h-2 rounded-full bg-muted">
        <div className="absolute top-0 h-full rounded-full bg-gradient-to-r from-bear/40 via-primary/40 to-bull/40" style={{ left: 0, right: 0 }} />
        {marks.map((m) => (
          <div key={m.l} className="absolute -top-1 h-4 w-0.5" style={{ left: pos(m.p) }}>
            <div className={cn("h-full w-full", m.c)} />
            <div className="absolute -top-4 -translate-x-1/2 font-mono text-[9px] text-muted-foreground">{m.l}</div>
            <div className="absolute top-4 -translate-x-1/2 font-mono text-[9px]">{m.p}</div>
          </div>
        ))}
        <div className="absolute -top-1.5 h-5 w-5 -translate-x-1/2 rounded-full border-2 border-background bg-foreground shadow" style={{ left: pos(price) }} />
      </div>

      <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
        {[...trade.log].reverse().map((l, i) => (
          <div key={i} className={cn("rounded border-l-2 bg-background/40 px-2 py-1 text-xs", l.kind === "success" && "border-bull", l.kind === "warn" && "border-warn", l.kind === "danger" && "border-bear", l.kind === "info" && "border-primary")}>
            <span className="mr-2 font-mono text-[10px] text-muted-foreground">{new Date(l.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            {l.text}
          </div>
        ))}
      </div>
    </div>
  );
}
