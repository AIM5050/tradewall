import { Check, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Evaluation } from "@/lib/engine";

export function ReversalRadar({ ev }: { ev: Evaluation }) {
  const { sessions, reversal } = ev;
  const stages = [
    {
      id: "EXHAUSTION",
      label: "1. CVD Exhaustion",
      ok: ["EXHAUSTION", "SWEEP", "ABSORPTION", "RECLAIMED"].includes(reversal.stage),
    },
    {
      id: "SWEEP",
      label: "2. Liquidity Sweep",
      ok: ["SWEEP", "ABSORPTION", "RECLAIMED"].includes(reversal.stage),
    },
    {
      id: "ABSORPTION",
      label: "3. Limit Absorption",
      ok: ["ABSORPTION", "RECLAIMED"].includes(reversal.stage),
    },
    { id: "RECLAIMED", label: "4. Reclaim & Trigger", ok: reversal.stage === "RECLAIMED" },
  ];

  return (
    <div className="space-y-3 font-mono text-xs">
      {/* 1. Today's Active Global Session Matrix */}
      <div className="rounded-md border border-border bg-card p-3">
        <div className="flex items-center justify-between pb-2 mb-2 border-b border-border/50">
          <span className="font-bold text-foreground">TODAY'S SESSIONS</span>
          <span className="text-[10px] text-muted-foreground uppercase">
            {sessions.activeSession} ACTIVE
          </span>
        </div>

        <div className="space-y-2">
          {/* Asian */}
          <div className="flex items-center justify-between rounded bg-muted/30 p-2">
            <div>
              <div className="font-bold text-foreground flex items-center gap-1.5">
                <span>🌏 Asian / Tokyo</span>
                {sessions.asian.isActive && (
                  <span className="rounded bg-primary/20 text-primary text-[9px] px-1 font-bold">
                    NOW
                  </span>
                )}
              </div>
              <div className="text-[10px] text-muted-foreground mt-0.5">
                H: {sessions.asian.high ?? "—"} · L: {sessions.asian.low ?? "—"}
              </div>
            </div>
            <div>
              {sessions.asian.sweptLow ? (
                <span className="rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 px-1.5 py-0.5 text-[10px] font-bold">
                  Low Swept
                </span>
              ) : sessions.asian.sweptHigh ? (
                <span className="rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-bold">
                  High Swept
                </span>
              ) : (
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  Intact
                </span>
              )}
            </div>
          </div>

          {/* London */}
          <div className="flex items-center justify-between rounded bg-muted/30 p-2">
            <div>
              <div className="font-bold text-foreground flex items-center gap-1.5">
                <span>🇬🇧 London Session</span>
                {sessions.london.isActive && (
                  <span className="rounded bg-primary/20 text-primary text-[9px] px-1 font-bold">
                    NOW
                  </span>
                )}
              </div>
              <div className="text-[10px] text-muted-foreground mt-0.5">
                H: {sessions.london.high ?? "—"} · L: {sessions.london.low ?? "—"}
              </div>
            </div>
            <div>
              {sessions.london.sweptLow ? (
                <span className="rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 px-1.5 py-0.5 text-[10px] font-bold">
                  Low Swept
                </span>
              ) : sessions.london.sweptHigh ? (
                <span className="rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-bold">
                  High Swept
                </span>
              ) : (
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  Intact
                </span>
              )}
            </div>
          </div>

          {/* New York */}
          <div className="flex items-center justify-between rounded bg-muted/30 p-2">
            <div>
              <div className="font-bold text-foreground flex items-center gap-1.5">
                <span>🇺🇸 New York / US</span>
                {sessions.ny.isActive && (
                  <span className="rounded bg-primary/20 text-primary text-[9px] px-1 font-bold">
                    NOW
                  </span>
                )}
              </div>
              <div className="text-[10px] text-muted-foreground mt-0.5">
                NY Open: {sessions.ny.open ?? "—"}
              </div>
            </div>
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {sessions.ny.isActive ? "In Session" : "Opens 19:00"}
            </span>
          </div>
        </div>
      </div>

      {/* 2. Multi-Day Historical Liquidity Pools (D-1, D-2, D-3, Prior Week) */}
      <div className="rounded-md border border-border bg-card p-3">
        <div className="flex items-center justify-between pb-2 mb-2 border-b border-border/50">
          <span className="font-bold text-foreground">HISTORICAL LIQUIDITY POOLS</span>
          <span className="text-[10px] text-muted-foreground">D-1 to D-3 / Prior Week</span>
        </div>

        {sessions.historicalLevels?.length ? (
          <div className="space-y-1.5">
            {sessions.historicalLevels.map((lvl) => (
              <div
                key={lvl.id}
                className={cn(
                  "flex items-center justify-between rounded px-2 py-1.5 border text-[11px]",
                  lvl.swept
                    ? "bg-muted/20 border-border/40 opacity-60"
                    : "bg-muted/40 border-border/80"
                )}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      "font-bold text-[9px] px-1 py-0.2 rounded uppercase",
                      lvl.day === "D-1"
                        ? "bg-primary/20 text-primary"
                        : lvl.day === "PriorWeek"
                        ? "bg-purple-500/20 text-purple-400"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    {lvl.day}
                  </span>
                  <span className="font-semibold text-foreground">{lvl.label}</span>
                </div>

                <div className="flex items-center gap-2.5">
                  <span className="font-bold text-foreground">{lvl.price}</span>
                  {lvl.swept ? (
                    <span className="text-[9px] rounded bg-muted px-1 py-0.5 text-muted-foreground">
                      SWEPT ({lvl.sweepDepthPts}p)
                    </span>
                  ) : (
                    <span className="text-[9px] font-bold rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 px-1 py-0.5">
                      VIRGIN ({lvl.distToPrice}p)
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground py-1">
            Loading historical day levels…
          </p>
        )}
      </div>

      {/* 3. Reversal State Machine Tracker */}
      <div className="rounded-md border border-border bg-card p-3">
        <div className="flex items-center justify-between pb-2 mb-2 border-b border-border/50">
          <span className="font-bold text-foreground">REVERSAL RADAR · 4-STAGE</span>
          <span
            className={cn(
              "rounded px-1.5 py-0.5 text-[10px] font-bold",
              reversal.stage === "RECLAIMED"
                ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                : reversal.stage !== "IDLE"
                ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                : "bg-muted text-muted-foreground"
            )}
          >
            {reversal.stage}
          </span>
        </div>

        {reversal.stage === "IDLE" ? (
          <p className="text-muted-foreground text-xs py-2">
            Monitoring for session sweeps & CVD exhaustion at key structural boundaries…
          </p>
        ) : (
          <div className="space-y-2.5">
            <div className="text-[11px] text-muted-foreground">
              Target Level: <span className="font-bold text-foreground">{reversal.levelSource}</span>
            </div>

            <div className="space-y-1.5 pt-1">
              {stages.map((s) => (
                <div key={s.id} className="flex items-center justify-between text-[11px]">
                  <span className={cn(s.ok ? "text-foreground font-semibold" : "text-muted-foreground")}>
                    {s.label}
                  </span>
                  {s.ok ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                  )}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border/50 text-[10px]">
              <div className="rounded bg-muted/40 p-1.5">
                <span className="text-muted-foreground block">CVD Decel:</span>
                <span className="font-bold text-foreground">
                  {reversal.exhaustionCvdDropPercent ?? 0}% (≥40%)
                </span>
              </div>
              <div className="rounded bg-muted/40 p-1.5">
                <span className="text-muted-foreground block">GEX RoC:</span>
                <span className="font-bold text-foreground">
                  +{reversal.gexRoCPercent ?? 0}% (≥20%)
                </span>
              </div>
            </div>

            {reversal.isQualified && (
              <div className="rounded bg-emerald-500/10 border border-emerald-500/30 p-2 text-emerald-400 text-[11px]">
                🚨 <b>AAA+ REVERSAL CONFIRMED:</b> Stop: <code>{reversal.reversalSignal?.sl}</code> · Target: <code>{reversal.reversalSignal?.t2}</code>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
