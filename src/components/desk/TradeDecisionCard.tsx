import { useState } from "react";
import type { Evaluation, Trade } from "@/lib/engine";
import type { StopTierType } from "@/lib/structural-stops";
import { cn } from "@/lib/utils";
import {
  Shield,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  Compass,
  Layers,
  Clock,
  Activity,
  CheckCircle2,
  XCircle,
} from "lucide-react";

export function formatRupees(val: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(val);
}

export function TradeDecisionCard({
  ev,
  activeTrade,
}: {
  ev: Evaluation;
  activeTrade: Trade | null;
}) {
  const [selectedTier, setSelectedTier] = useState<StopTierType>("SETUP");

  const signal = ev.signal;
  const stops = signal?.stops;
  const rotation = ev.rotation;
  const crudeTime = ev.crudeTime;
  const profile = ev.profile;

  // 1. Determine Current Decision
  let decision: string;
  let decisionTone: "bull" | "bear" | "warn" | "neutral" = "neutral";
  let decisionSub: string;

  if (activeTrade) {
    if (activeTrade.t1Hit) {
      decision = "TRAIL STOP · RUNNER LIVE";
      decisionTone = activeTrade.dir === "BUY" ? "bull" : "bear";
      decisionSub = `T1 reached. Stop trailed to ${activeTrade.sl}. Let runner seek T2 (${activeTrade.t2}).`;
    } else {
      decision = `HOLD ${activeTrade.dir} POSITION`;
      decisionTone = activeTrade.dir === "BUY" ? "bull" : "bear";
      decisionSub = `Active entry @ ${activeTrade.entry}. Risk strictly protected at ${activeTrade.sl}.`;
    }
  } else if (signal) {
    decision = `${signal.dir} @ ${signal.entry}`;
    decisionTone = signal.dir === "BUY" ? "bull" : "bear";
    decisionSub = `${signal.grade ?? "AAA"} Setup · Target 1: ${signal.t1} · Target 2: ${signal.t2}`;
  } else if (rotation?.isRotating && rotation.inMiddleOfRange) {
    decision = "NO TRADE · CHOP IN MID-RANGE";
    decisionTone = "warn";
    decisionSub = `Price trapped inside middle 40% of ${rotation.classification.replaceAll("_", " ").toLowerCase()}. Stand aside.`;
  } else if (crudeTime?.inExclusionWindow) {
    decision = "NO TRADE · ANCHOR EXCLUSION WINDOW";
    decisionTone = "warn";
    decisionSub = "Approaching Crude reference candle (14:50 / 18:50 / 19:30). High volatility window active.";
  } else if (ev.trigger) {
    decision = `WAIT FOR RETEST / CONFIRMATION`;
    decisionTone = ev.trigger.dir === "BULL" ? "bull" : "bear";
    decisionSub = `${ev.trigger.type} ${ev.trigger.dir} through ${ev.trigger.level}. Awaiting structural entry confirmation.`;
  } else {
    decision = "WAIT FOR SETUP · SCANNING 5M CLOSE";
    decisionTone = "neutral";
    decisionSub = "Monitoring market structure, CVD delta slope, and Delta Walls for qualified entry trigger.";
  }

  // Active stop tier data
  const currentStop =
    selectedTier === "AGGRESSIVE"
      ? stops?.aggressive
      : selectedTier === "STRUCTURAL"
      ? stops?.structural
      : stops?.setup;

  // 2. Build "Why This Decision"
  const reasons: string[] = [];
  if (activeTrade) {
    reasons.push(`Trade opened under ${activeTrade.setup} thesis.`);
    reasons.push(`Current P&L: ${(activeTrade.lastPrice - activeTrade.entry) * (activeTrade.dir === "BUY" ? 1 : -1) >= 0 ? "+" : ""}${((activeTrade.lastPrice - activeTrade.entry) * (activeTrade.dir === "BUY" ? 1 : -1)).toFixed(1)} points.`);
    reasons.push(`Current Trailing Stop: ${activeTrade.sl} (Initial SL: ${activeTrade.initialSl}).`);
  } else if (signal) {
    reasons.push(`1H Macro Bias is aligned (${ev.bias.dir} · Score ${ev.bias.score}).`);
    reasons.push(ev.loc.ok ? `Price is in high-value zone: ${ev.loc.label}.` : "Delta wall confluence verified.");
    reasons.push(`5M Trigger confirmed: ${signal.setup}`);
    if (signal.evidence?.[0]) reasons.push(signal.evidence[0]);
    if (crudeTime?.activeBox && crudeTime.bias !== "NEUTRAL") {
      reasons.push(`Aligned with Crude ${crudeTime.activeBox.timeLabel} break (${crudeTime.bias} bias).`);
    }
  } else {
    reasons.push(`1H Trend: ${ev.bias.dir} (Macro Score: ${ev.bias.score > 0 ? "+" : ""}${ev.bias.score})`);
    reasons.push(ev.loc.ok ? `Location: In Zone (${ev.loc.label})` : `Location: In Between Delta Walls (No Man's Land)`);
    reasons.push(`Directional Efficiency: ${((rotation?.efficiency ?? 0) * 100).toFixed(0)}% (${rotation?.classification.replaceAll("_", " ") ?? "NORMAL"})`);
    if (crudeTime?.activeBox) {
      reasons.push(`Crude Time Reference: ${crudeTime.activeBox.timeLabel} box bias is ${crudeTime.bias}.`);
    }
  }

  // 3. Build "What Concerns Me"
  const concerns: string[] = [];
  if (ev.wallsOverlap) {
    concerns.push("Call and Put Walls overlap at same strike — market pinned in compression.");
  }
  if (rotation?.isRotating) {
    concerns.push(`Market is in sideways rotation (${rotation.reasons.join(", ") || "choppy distribution"}).`);
  }
  if (Math.abs(ev.cvdSlope) < 15) {
    concerns.push("CVD delta slope is flat — orderflow lacks aggressive institutional participation.");
  }
  if (crudeTime?.inExclusionWindow) {
    concerns.push("Within 10-minute exclusion buffer of a major Crude Oil institutional anchor time.");
  }
  if (currentStop?.sweepRiskWarning) {
    concerns.push("Stop level coincides with equal highs/lows — heightened risk of liquidity sweep.");
  }
  if (concerns.length === 0) {
    concerns.push("No immediate opposing orderflow or structure conflicts detected.");
  }

  // 4. Invalidation condition
  const invalidationText =
    currentStop?.invalidationCondition ??
    (signal
      ? `A confirmed 5M candle close beyond ${signal.sl} invalidates this setup.`
      : activeTrade
      ? `A close beyond current stop ${activeTrade.sl} invalidates remaining position.`
      : `A break of ${ev.analysis.putWall} (Put Wall) or ${ev.analysis.callWall} (Call Wall) with volume flips bias.`);

  return (
    <div className="rounded-lg border border-border bg-card/70 p-4 shadow-sm space-y-4">
      {/* Top Banner: Current Decision */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/60 pb-3.5">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "flex h-2.5 w-2.5 rounded-full animate-pulse",
                decisionTone === "bull"
                  ? "bg-bull"
                  : decisionTone === "bear"
                  ? "bg-bear"
                  : decisionTone === "warn"
                  ? "bg-warn"
                  : "bg-muted-foreground"
              )}
            />
            <span className="font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Institutional Trade Decision · {profile.label}
            </span>
          </div>
          <div
            className={cn(
              "font-mono text-xl sm:text-2xl font-black tracking-tight",
              decisionTone === "bull"
                ? "text-bull"
                : decisionTone === "bear"
                ? "text-bear"
                : decisionTone === "warn"
                ? "text-warn"
                : "text-foreground"
            )}
          >
            {decision}
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">{decisionSub}</p>
        </div>

        {/* Quality Grade Badge */}
        <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-1.5 bg-background/50 border border-border/60 rounded-md px-3 py-2">
          <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground">
            Setup Grade
          </span>
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "rounded px-2 py-0.5 font-mono text-xs font-bold",
                signal?.grade?.startsWith("AAA")
                  ? "bg-bull/20 text-bull border border-bull/30"
                  : signal
                  ? "bg-primary/20 text-primary border border-primary/30"
                  : "bg-muted text-muted-foreground"
              )}
            >
              {signal?.grade ?? (activeTrade?.grade || "SCANNING")}
            </span>
            {signal?.confidence && (
              <span className="font-mono text-xs font-semibold text-foreground">
                {signal.confidence}%
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Multi-Timeframe Context Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
        <div className="rounded border border-border/60 bg-background/40 p-2">
          <div className="text-[10px] uppercase text-muted-foreground">1H Macro Bias</div>
          <div
            className={cn(
              "font-bold mt-0.5",
              ev.bias.dir === "BULL"
                ? "text-bull"
                : ev.bias.dir === "BEAR"
                ? "text-bear"
                : "text-muted-foreground"
            )}
          >
            {ev.bias.dir} <span className="text-[10px] font-normal">({ev.bias.score > 0 ? "+" : ""}{ev.bias.score})</span>
          </div>
        </div>

        <div className="rounded border border-border/60 bg-background/40 p-2">
          <div className="text-[10px] uppercase text-muted-foreground">5M CVD Delta Slope</div>
          <div
            className={cn(
              "font-bold mt-0.5",
              ev.cvdSlope > 15
                ? "text-bull"
                : ev.cvdSlope < -15
                ? "text-bear"
                : "text-muted-foreground"
            )}
          >
            {ev.cvdSlope >= 0 ? "+" : ""}{Math.round(ev.cvdSlope)}
          </div>
        </div>

        <div className="rounded border border-border/60 bg-background/40 p-2">
          <div className="text-[10px] uppercase text-muted-foreground">Directional Efficiency</div>
          <div className="font-bold mt-0.5 text-foreground">
            {((rotation?.efficiency ?? 1) * 100).toFixed(0)}%
            <span className="text-[10px] font-normal text-muted-foreground ml-1">
              ({rotation?.classification === "TRENDING" ? "Trend" : "Chop"})
            </span>
          </div>
        </div>

        <div className="rounded border border-border/60 bg-background/40 p-2">
          <div className="text-[10px] uppercase text-muted-foreground">
            {profile.id === "CRUDEOIL" ? "Crude Time Bias" : "Market Regime"}
          </div>
          <div
            className={cn(
              "font-bold mt-0.5",
              crudeTime?.bias === "BULL"
                ? "text-bull"
                : crudeTime?.bias === "BEAR"
                ? "text-bear"
                : "text-primary"
            )}
          >
            {profile.id === "CRUDEOIL" && crudeTime?.activeBox
              ? `${crudeTime.activeBox.timeLabel} ${crudeTime.bias}`
              : ev.regime}
          </div>
        </div>
      </div>

      {/* 3-Tier Structural Stop Loss Tabs (Section 9) */}
      {stops && (
        <div className="rounded-md border border-border/80 bg-background/60 p-3 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground">
              <Shield className="h-3.5 w-3.5 text-primary" />
              <span>3-Tier Structural Stop Loss Selector (Section 9)</span>
            </div>

            <div className="flex rounded border border-border bg-muted/40 p-0.5 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => setSelectedTier("AGGRESSIVE")}
                className={cn(
                  "rounded px-2.5 py-1 font-bold transition",
                  selectedTier === "AGGRESSIVE"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Tier A · Aggressive
              </button>
              <button
                type="button"
                onClick={() => setSelectedTier("SETUP")}
                className={cn(
                  "rounded px-2.5 py-1 font-bold transition",
                  selectedTier === "SETUP"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Tier B · Setup
              </button>
              <button
                type="button"
                onClick={() => setSelectedTier("STRUCTURAL")}
                className={cn(
                  "rounded px-2.5 py-1 font-bold transition",
                  selectedTier === "STRUCTURAL"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Tier C · Full Structural
              </button>
            </div>
          </div>

          {currentStop && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono text-xs pt-1">
              <div className="rounded border border-border bg-card p-2">
                <div className="text-[10px] text-muted-foreground uppercase">Stop Price</div>
                <div className="text-sm font-bold text-bear">{currentStop.price}</div>
              </div>
              <div className="rounded border border-border bg-card p-2">
                <div className="text-[10px] text-muted-foreground uppercase">Risk in Points</div>
                <div className="text-sm font-bold text-foreground">
                  {currentStop.riskPts.toFixed(1)} pts
                </div>
              </div>
              <div className="rounded border border-border bg-card p-2">
                <div className="text-[10px] text-muted-foreground uppercase">Risk Per Lot (₹)</div>
                <div className="text-sm font-bold text-warn">
                  {formatRupees(currentStop.riskRupees)}
                </div>
              </div>
              <div className="rounded border border-border bg-card p-2">
                <div className="text-[10px] text-muted-foreground uppercase">Target 1 R:R</div>
                <div className="text-sm font-bold text-bull">
                  1:{currentStop.rrT1.toFixed(1)}
                </div>
              </div>
              <div className="rounded border border-border bg-card p-2 col-span-2 sm:col-span-1">
                <div className="text-[10px] text-muted-foreground uppercase">Target 2 R:R</div>
                <div className="text-sm font-bold text-bull">
                  1:{currentStop.rrT2.toFixed(1)}
                </div>
              </div>
            </div>
          )}

          {currentStop && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground pt-1">
              <span className="font-mono text-[11px]">
                🛡️ <b>Protected Anchor:</b> {currentStop.significance} ({currentStop.protectedLevel})
              </span>
              {currentStop.sweepRiskWarning && (
                <span className="rounded bg-warn/15 text-warn border border-warn/30 px-1.5 py-0.5 text-[10px] font-bold">
                  ⚠️ Equal Highs/Lows Sweep Risk
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Two Column Grid: Why This Decision & What Concerns Me */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
        {/* Why This Decision */}
        <div className="rounded-md border border-border bg-background/40 p-3 space-y-2">
          <div className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-bull">
            <CheckCircle2 className="h-3.5 w-3.5 text-bull" />
            <span>Why This Decision</span>
          </div>
          <ul className="space-y-1.5 text-xs text-muted-foreground">
            {reasons.map((r, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="text-bull font-bold">•</span>
                <span className="text-foreground/90">{r}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* What Concerns Me */}
        <div className="rounded-md border border-border bg-background/40 p-3 space-y-2">
          <div className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-warn">
            <AlertTriangle className="h-3.5 w-3.5 text-warn" />
            <span>What Concerns Me</span>
          </div>
          <ul className="space-y-1.5 text-xs text-muted-foreground">
            {concerns.map((c, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="text-warn font-bold">•</span>
                <span className="text-foreground/90">{c}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* What Changes the Current View? */}
      <div className="rounded-md border border-border/80 bg-muted/20 px-3 py-2 flex items-start gap-2 text-xs">
        <Compass className="h-4 w-4 text-primary shrink-0 mt-0.5" />
        <div>
          <span className="font-mono font-bold uppercase tracking-wider text-foreground mr-1.5">
            What Changes the Current View?
          </span>
          <span className="text-muted-foreground">{invalidationText}</span>
        </div>
      </div>
    </div>
  );
}
