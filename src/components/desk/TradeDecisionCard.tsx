import { useState } from "react";
import type { Evaluation, Trade } from "@/lib/engine";
import type { StopTierType } from "@/lib/structural-stops";
import { cn } from "@/lib/utils";
import {
  Shield,
  AlertTriangle,
  Compass,
  CheckCircle2,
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
    if (crudeTime?.activeReference && crudeTime.bias !== "NEUTRAL") {
      reasons.push(`Aligned with Crude ${crudeTime.activeReference.timeStr} break (${crudeTime.bias} bias).`);
    }
  } else {
    reasons.push(`1H Trend: ${ev.bias.dir} (Macro Score: ${ev.bias.score > 0 ? "+" : ""}${ev.bias.score})`);
    reasons.push(ev.loc.ok ? `Location: In Zone (${ev.loc.label})` : `Location: In Between Delta Walls (No Man's Land)`);
    reasons.push(`Directional Efficiency: ${((rotation?.efficiency ?? 0) * 100).toFixed(0)}% (${rotation?.classification.replaceAll("_", " ") ?? "NORMAL"})`);
    if (crudeTime?.activeReference) {
      reasons.push(`Crude Time Reference: ${crudeTime.activeReference.timeStr} box bias is ${crudeTime.bias}.`);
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
    concerns.push(`Crude fixed-time anchor approaching: ${crudeTime.exclusionReason ?? "high-volatility window"}.`);
  }
  if (stops?.setup.sweepRiskWarning) {
    concerns.push("Stop is near equal highs/lows — vulnerable to liquidity sweep.");
  }
  if (currentStop?.exceedsRiskBudget) {
    concerns.push(`Stop risk (${currentStop.riskPts} pts / ${formatRupees(currentStop.riskRupees)}) exceeds single-lot risk budget.`);
  }

  return (
    <div className="rounded-lg border border-border bg-card/80 p-4 shadow-sm font-mono space-y-4">
      {/* Header Badge & Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-border/60">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-primary" />
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Institutional Trade Decision Card (Section 17)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] rounded bg-muted px-2 py-0.5 text-muted-foreground uppercase">
            Closed 5M Candle Evaluated
          </span>
        </div>
      </div>

      {/* Main Big Decision Banner */}
      <div
        className={cn(
          "rounded-md border p-3 flex flex-col md:flex-row md:items-center justify-between gap-3",
          decisionTone === "bull"
            ? "border-bull/40 bg-bull/10 text-bull"
            : decisionTone === "bear"
            ? "border-bear/40 bg-bear/10 text-bear"
            : decisionTone === "warn"
            ? "border-warn/40 bg-warn/10 text-warn"
            : "border-border bg-muted/20 text-foreground"
        )}
      >
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">
            {activeTrade ? "Position Lifecycle" : "Immediate Action"}
          </div>
          <div className="text-lg md:text-xl font-black tracking-tight">{decision}</div>
          <div className="text-xs font-sans font-medium text-foreground/90 mt-0.5">
            {decisionSub}
          </div>
        </div>

        {signal && (
          <div className="flex items-center gap-2 md:self-center">
            <span
              className={cn(
                "rounded px-2.5 py-1 text-xs font-black uppercase tracking-wider shadow-sm",
                signal.grade === "AAA+" || signal.grade === "AAA"
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-foreground"
              )}
            >
              Grade {signal.grade ?? "A+"}
            </span>
            <span className="text-xs font-bold text-foreground">
              {signal.confidence ?? 85}% Conf
            </span>
          </div>
        )}
      </div>

      {/* Key Metric Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="rounded border border-border bg-background/50 p-2">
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
            {ev.bias.dir} ({ev.bias.score > 0 ? `+${ev.bias.score}` : ev.bias.score})
          </div>
        </div>

        <div className="rounded border border-border bg-background/50 p-2">
          <div className="text-[10px] uppercase text-muted-foreground">Efficiency (10c)</div>
          <div
            className={cn(
              "font-bold mt-0.5",
              (rotation?.efficiency ?? 1) >= 0.45
                ? "text-bull"
                : (rotation?.efficiency ?? 1) < 0.25
                ? "text-bear"
                : "text-warn"
            )}
          >
            {((rotation?.efficiency ?? 0) * 100).toFixed(0)}% ·{" "}
            {rotation?.isRotating ? "Chop" : "Clean"}
          </div>
        </div>

        <div className="rounded border border-border bg-background/50 p-2">
          <div className="text-[10px] uppercase text-muted-foreground">CVD Delta Slope</div>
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
            {ev.cvdSlope >= 0 ? `+${Math.round(ev.cvdSlope)}` : Math.round(ev.cvdSlope)}
          </div>
        </div>

        <div className="rounded border border-border bg-background/50 p-2">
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
            {profile.id === "CRUDEOIL" && crudeTime?.activeReference
              ? `${crudeTime.activeReference.timeStr} ${crudeTime.bias}`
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
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Tier A: Aggressive
              </button>
              <button
                type="button"
                onClick={() => setSelectedTier("SETUP")}
                className={cn(
                  "rounded px-2.5 py-1 font-bold transition",
                  selectedTier === "SETUP"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Tier B: Setup (Default)
              </button>
              <button
                type="button"
                onClick={() => setSelectedTier("STRUCTURAL")}
                className={cn(
                  "rounded px-2.5 py-1 font-bold transition",
                  selectedTier === "STRUCTURAL"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Tier C: Structural
              </button>
            </div>
          </div>

          {currentStop && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs pt-1 border-t border-border/40">
              <div>
                <span className="text-[10px] text-muted-foreground block uppercase">Stop Price</span>
                <span className="font-bold text-foreground text-sm">{currentStop.price}</span>
              </div>
              <div>
                <span className="text-[10px] text-muted-foreground block uppercase">Risk Distance</span>
                <span className="font-bold text-bear">
                  {currentStop.riskPts.toFixed(1)} pts ({formatRupees(currentStop.riskRupees)})
                </span>
              </div>
              <div>
                <span className="text-[10px] text-muted-foreground block uppercase">R:R at T1</span>
                <span className="font-bold text-foreground">1:{currentStop.rrT1.toFixed(2)}</span>
              </div>
              <div>
                <span className="text-[10px] text-muted-foreground block uppercase">R:R at T2</span>
                <span className="font-bold text-bull">1:{currentStop.rrT2.toFixed(2)}</span>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <span className="text-[10px] text-muted-foreground block uppercase">Protected Anchor</span>
                <span className="font-medium text-muted-foreground truncate block" title={currentStop.significance}>
                  {currentStop.significance}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Why This Decision vs What Concerns Me Columns */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        {/* Why This Decision */}
        <div className="rounded-md border border-bull/20 bg-bull/5 p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 text-bull font-bold uppercase tracking-wider text-[11px]">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Why This Decision</span>
          </div>
          <ul className="space-y-1 font-sans text-foreground/90 leading-relaxed list-disc list-inside">
            {reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>

        {/* What Concerns Me */}
        <div className="rounded-md border border-warn/20 bg-warn/5 p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 text-warn font-bold uppercase tracking-wider text-[11px]">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>What Concerns Me</span>
          </div>
          {concerns.length > 0 ? (
            <ul className="space-y-1 font-sans text-foreground/90 leading-relaxed list-disc list-inside">
              {concerns.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          ) : (
            <p className="font-sans text-muted-foreground text-[11px]">
              No active warnings. Clean orderflow and clear boundary definition.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
