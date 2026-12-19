import { useState, useEffect, useMemo } from "react";
import { createFileRoute, ClientOnly, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, RefreshCw, Filter, ShieldAlert, Award, BarChart3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { journalStats, type Trade } from "@/lib/engine";
import { INSTRUMENTS, type InstrumentId } from "@/lib/instruments";
import { useJournal, useSettings } from "@/hooks/use-desk";
import { Panel, Stat } from "@/components/desk/Widgets";
import { getDeskTrades } from "@/lib/desk.functions";

export const Route = createFileRoute("/journal")({
  head: () => ({
    meta: [
      { title: "Trade Journal & Analytics · MFE/MAE & Invalidation" },
      { name: "description", content: "Win rate, expectancy, MFE/MAE excursion analytics, drawdown, and post-trade invalidation autopsy." },
      { property: "og:title", content: "Trade Journal & Analytics · MFE/MAE & Invalidation" },
      { property: "og:description", content: "Performance analytics and stop loss diagnostics for live and demo trade recommendations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => (
    <ClientOnly fallback={<div className="min-h-screen bg-background" />}>
      <Journal />
    </ClientOnly>
  ),
});

function sanitizeTimestamp(val: unknown): number {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const matched = val.match(/\d{12,14}/);
    if (matched && matched[0]) {
      const num = Number(matched[0]);
      if (Number.isFinite(num)) return num;
    }
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return Date.now();
}

function getLotMultiplier(inst?: string): number {
  if (!inst) return 1;
  const upper = inst.toUpperCase() as InstrumentId;
  return INSTRUMENTS[upper]?.lot ?? 1;
}

function formatRupees(amount: number): string {
  const sign = amount > 0 ? "+" : amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  const formatted = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(abs);
  return `${sign}${formatted}`;
}

export interface TradeExcursion {
  mfePts: number;
  mfeR: number;
  maePts: number;
  maeR: number;
  captureEfficiency: number;
  invalidationType: "INITIAL_SL" | "TRAILING_SL" | "T1_RUNNER" | "T2_TARGET" | "SQUARE_OFF" | "OTHER";
  invalidationLabel: string;
}

export function computeTradeExcursion(t: Trade): TradeExcursion {
  const risk = Math.max(0.1, t.risk || 1);
  const points = t.points ?? 0;
  let mfe = Math.max(0, points);
  let mae = points < 0 ? Math.abs(points) : 0;

  if (Array.isArray(t.log)) {
    for (const entry of t.log) {
      const match = entry.text?.match(/Move reached \+([\d\.]+)\s*pts/i);
      if (match && match[1]) {
        const p = parseFloat(match[1]);
        if (!isNaN(p) && p > mfe) mfe = p;
      }
    }
  }

  if (t.t1Hit) {
    const distT1 = Math.abs(t.t1 - t.entry);
    if (distT1 > mfe) mfe = distT1;
  }

  if (t.autopsy?.toLowerCase().includes("target 2")) {
    const distT2 = Math.abs(t.t2 - t.entry);
    if (distT2 > mfe) mfe = distT2;
  }

  if (t.outcome === "LOSS") {
    mae = Math.max(mae, risk);
  }

  const mfeR = Math.round((mfe / risk) * 10) / 10;
  const maeR = Math.round((mae / risk) * 10) / 10;

  let captureEfficiency = 0;
  if (mfe > 0 && points > 0) {
    captureEfficiency = Math.min(100, Math.round((points / mfe) * 100));
  }

  let invalidationType: TradeExcursion["invalidationType"] = "OTHER";
  let invalidationLabel = "Manual / Custom Exit";
  const a = (t.autopsy ?? "").toLowerCase();

  if (a.includes("target 2")) {
    invalidationType = "T2_TARGET";
    invalidationLabel = "Target 2 Full Extension (+100% Target)";
  } else if (a.includes("target 1") && a.includes("runner")) {
    invalidationType = "T1_RUNNER";
    invalidationLabel = "T1 Secured — Trailing Runner Exit";
  } else if (a.includes("trailing sl")) {
    invalidationType = "TRAILING_SL";
    invalidationLabel = "Trailing Stop Loss (Profit Protection)";
  } else if (a.includes("initial sl")) {
    invalidationType = "INITIAL_SL";
    invalidationLabel = "Initial Stop Loss (Clean Thesis Invalidation)";
  } else if (a.includes("session") || a.includes("square-off")) {
    invalidationType = "SQUARE_OFF";
    invalidationLabel = "Session Intraday Square-off";
  }

  return {
    mfePts: Math.round(mfe * 10) / 10,
    mfeR,
    maePts: Math.round(mae * 10) / 10,
    maeR,
    captureEfficiency,
    invalidationType,
    invalidationLabel,
  };
}

function Journal() {
  const fetchServerTrades = useServerFn(getDeskTrades);
  const [settings] = useSettings();
  const { trades: demoTrades, clear: clearDemo } = useJournal();
  const [source, setSource] = useState<"live" | "demo">("live");
  const [serverTrades, setServerTrades] = useState<Trade[]>([]);
  const [selectedInst, setSelectedInst] = useState<string>("ALL");
  const [activeTab, setActiveTab] = useState<"overview" | "matrix" | "diagnostics">("overview");
  const [loading, setLoading] = useState(false);

  const loadServer = async () => {
    setLoading(true);
    try {
      const repo = settings.githubRepo || "AIM5050/tradewall";
      const journalUrl = `https://raw.githubusercontent.com/${repo}/market-state/journal.json?_cb=${Date.now()}`;
      const res = await fetch(journalUrl);

      if (res.ok) {
        const rawClosed = (await res.json()) as Trade[];
        if (Array.isArray(rawClosed) && rawClosed.length > 0) {
          const sanitized: Trade[] = rawClosed.map((t) => {
            const tr: Trade = {
              ...t,
              openedAt: sanitizeTimestamp(t.openedAt),
            };
            if (t.closedAt) {
              tr.closedAt = sanitizeTimestamp(t.closedAt);
            } else {
              delete (tr as any).closedAt;
            }
            return tr;
          });
          setServerTrades(sanitized);
          return;
        }
      }

      const stateUrl = `https://raw.githubusercontent.com/${repo}/market-state/state.json?_cb=${Date.now()}`;
      const resState = await fetch(stateUrl);
      if (resState.ok) {
        const stateData = await resState.json();
        const rawClosed = (stateData?.closedTrades ?? []) as Trade[];
        if (Array.isArray(rawClosed) && rawClosed.length > 0) {
          const sanitized: Trade[] = rawClosed.map((t) => {
            const tr: Trade = {
              ...t,
              openedAt: sanitizeTimestamp(t.openedAt),
            };
            if (t.closedAt) {
              tr.closedAt = sanitizeTimestamp(t.closedAt);
            } else {
              delete (tr as any).closedAt;
            }
            return tr;
          });
          setServerTrades(sanitized);
          return;
        }
      }

      const fallback = await fetchServerTrades();
      setServerTrades(fallback ?? []);
    } catch (e) {
      console.warn("Could not load from runner state, falling back:", e);
      try {
        const fallback = await fetchServerTrades();
        setServerTrades(fallback ?? []);
      } catch {}
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (source === "live") {
      loadServer();
    }
  }, [source, settings.githubRepo]);

  const rawTrades = source === "live" ? serverTrades : demoTrades;

  const availableInstruments = useMemo(() => {
    const set = new Set<string>();
    for (const t of rawTrades) {
      if (t.instrument) set.add(t.instrument);
    }
    return Array.from(set).sort();
  }, [rawTrades]);

  const trades = useMemo(() => {
    if (selectedInst === "ALL") return rawTrades;
    return rawTrades.filter((t) => t.instrument === selectedInst);
  }, [rawTrades, selectedInst]);

  const s = journalStats(trades);
  const open = trades.filter((t) => t.status === "OPEN");

  const excursions = useMemo(() => {
    const map = new Map<string, TradeExcursion>();
    for (const t of s.closed) {
      map.set(t.id, computeTradeExcursion(t));
    }
    return map;
  }, [s.closed]);

  const analytics = useMemo(() => {
    let running = 0;
    let peak = 0;
    let maxDdRupees = 0;

    let runningR = 0;
    let peakR = 0;
    let maxDdR = 0;

    const curve: { t: number; v: number }[] = [];
    const wins = s.closed.filter((t) => t.outcome === "WIN");
    const losses = s.closed.filter((t) => t.outcome === "LOSS");

    for (const t of s.closed) {
      const mult = getLotMultiplier(t.instrument);
      const rupeePnl = (t.points ?? 0) * mult;
      running += rupeePnl;
      if (running > peak) peak = running;
      const dd = peak - running;
      if (dd > maxDdRupees) maxDdRupees = dd;

      const rVal = t.rr ?? 0;
      runningR += rVal;
      if (runningR > peakR) peakR = runningR;
      const ddR = peakR - runningR;
      if (ddR > maxDdR) maxDdR = ddR;

      curve.push({ t: t.closedAt ?? t.openedAt, v: running });
    }

    const winRate = s.closed.length > 0 ? wins.length / s.closed.length : 0;
    const lossRate = s.closed.length > 0 ? losses.length / s.closed.length : 0;

    const avgWinRupees = wins.length > 0 ? wins.reduce((acc, t) => acc + (t.points ?? 0) * getLotMultiplier(t.instrument), 0) / wins.length : 0;
    const avgLossRupees = losses.length > 0 ? Math.abs(losses.reduce((acc, t) => acc + (t.points ?? 0) * getLotMultiplier(t.instrument), 0) / losses.length) : 0;

    const avgWinR = wins.length > 0 ? wins.reduce((acc, t) => acc + (t.rr ?? 0), 0) / wins.length : 0;
    const avgLossR = losses.length > 0 ? Math.abs(losses.reduce((acc, t) => acc + (t.rr ?? 0), 0) / losses.length) : 0;

    const expectancyRupees = winRate * avgWinRupees - lossRate * avgLossRupees;
    const expectancyR = winRate * avgWinR - lossRate * avgLossR;

    let totalMfeR = 0;
    let totalMaeR = 0;
    let totalEff = 0;
    let effCount = 0;

    for (const t of s.closed) {
      const exc = excursions.get(t.id);
      if (exc) {
        totalMfeR += exc.mfeR;
        totalMaeR += exc.maeR;
        if (exc.captureEfficiency > 0) {
          totalEff += exc.captureEfficiency;
          effCount++;
        }
      }
    }

    const avgMfeR = s.closed.length > 0 ? totalMfeR / s.closed.length : 0;
    const avgMaeR = s.closed.length > 0 ? totalMaeR / s.closed.length : 0;
    const avgCaptureEfficiency = effCount > 0 ? totalEff / effCount : 0;

    return {
      totalPnlRupees: running,
      equityRupees: curve,
      maxDdRupees,
      maxDdR,
      expectancyRupees,
      expectancyR,
      avgWinRupees,
      avgLossRupees,
      avgWinR,
      avgLossR,
      avgMfeR,
      avgMaeR,
      avgCaptureEfficiency,
    };
  }, [s.closed, excursions]);

  const gradeBreakdown = useMemo(() => {
    const grades = ["AAA+", "AAA", "AA", "A+"] as const;
    return grades.map((grade) => {
      const items = s.closed.filter((t) => (t.grade ?? "A+") === grade);
      const wins = items.filter((t) => t.outcome === "WIN");
      const losses = items.filter((t) => t.outcome === "LOSS");
      const pnlRupees = items.reduce((acc, t) => acc + (t.points ?? 0) * getLotMultiplier(t.instrument), 0);
      const totalR = items.reduce((acc, t) => acc + (t.rr ?? 0), 0);
      const winRate = items.length > 0 ? (wins.length / items.length) * 100 : 0;
      const grossWins = wins.reduce((acc, t) => acc + (t.points ?? 0) * getLotMultiplier(t.instrument), 0);
      const grossLoss = Math.abs(losses.reduce((acc, t) => acc + (t.points ?? 0) * getLotMultiplier(t.instrument), 0));
      const pf = grossLoss > 0 ? grossWins / grossLoss : grossWins > 0 ? Infinity : 0;

      return {
        grade,
        count: items.length,
        winRate,
        pnlRupees,
        totalR,
        pf,
      };
    });
  }, [s.closed]);

  const invalidationStats = useMemo(() => {
    const stats: Record<string, { label: string; count: number; pnlRupees: number; totalR: number }> = {
      T2_TARGET: { label: "Target 2 Full Extensions (+100% Target)", count: 0, pnlRupees: 0, totalR: 0 },
      T1_RUNNER: { label: "Target 1 Secured — Trailing Runner Hit", count: 0, pnlRupees: 0, totalR: 0 },
      TRAILING_SL: { label: "Trailing Stop Loss (Profit Protection)", count: 0, pnlRupees: 0, totalR: 0 },
      INITIAL_SL: { label: "Initial Stop Loss (Clean Thesis Invalidation)", count: 0, pnlRupees: 0, totalR: 0 },
      SQUARE_OFF: { label: "Session Square-Off (EOD Protection)", count: 0, pnlRupees: 0, totalR: 0 },
      OTHER: { label: "Discretionary / Custom Exits", count: 0, pnlRupees: 0, totalR: 0 },
    };

    for (const t of s.closed) {
      const exc = excursions.get(t.id);
      const kind = exc?.invalidationType ?? "OTHER";
      const mult = getLotMultiplier(t.instrument);
      const rupee = (t.points ?? 0) * mult;
      const rVal = t.rr ?? 0;

      if (stats[kind]) {
        stats[kind].count++;
        stats[kind].pnlRupees += rupee;
        stats[kind].totalR += rVal;
      }
    }

    return Object.values(stats);
  }, [s.closed, excursions]);

  const eq = [{ v: 0 }, ...analytics.equityRupees];
  const lo = Math.min(...eq.map((e) => e.v));
  const hi = Math.max(...eq.map((e) => e.v));
  const W = 1000, H = 200;
  const pts = eq.map((e, i) => `${(i / Math.max(1, eq.length - 1)) * W},${H - 10 - ((e.v - lo) / Math.max(1, hi - lo)) * (H - 20)}`).join(" ");
  const zeroY = H - 10 - ((0 - lo) / Math.max(1, hi - lo)) * (H - 20);

  return (
    <div className="min-h-screen bg-background p-4 text-foreground">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <Button asChild size="sm" variant="ghost">
          <Link to="/">
            <ArrowLeft className="h-4 w-4" /> Desk
          </Link>
        </Button>
        <h1 className="font-mono text-lg font-bold">Trade Journal & MFE/MAE Analytics</h1>

        <div className="flex rounded border border-border p-0.5 font-mono text-xs">
          <button
            onClick={() => setSource("live")}
            className={cn(
              "rounded px-2.5 py-1 transition-colors",
              source === "live"
                ? "bg-primary text-primary-foreground font-bold"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Live Server Sync
          </button>
          <button
            onClick={() => setSource("demo")}
            className={cn(
              "rounded px-2.5 py-1 transition-colors",
              source === "demo"
                ? "bg-primary text-primary-foreground font-bold"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Demo Simulator
          </button>
        </div>

        {availableInstruments.length > 0 && (
          <div className="flex items-center gap-1.5 rounded border border-border px-2 py-1 font-mono text-xs">
            <Filter className="h-3 w-3 text-muted-foreground" />
            <select
              value={selectedInst}
              onChange={(e) => setSelectedInst(e.target.value)}
              className="bg-transparent font-bold text-foreground outline-none cursor-pointer"
            >
              <option value="ALL" className="bg-background text-foreground">
                All Instruments ({rawTrades.length})
              </option>
              {availableInstruments.map((inst) => {
                const count = rawTrades.filter((t) => t.instrument === inst).length;
                return (
                  <option key={inst} value={inst} className="bg-background text-foreground">
                    {inst} ({count})
                  </option>
                );
              })}
            </select>
          </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          {source === "live" ? (
            <Button size="sm" variant="outline" onClick={loadServer} disabled={loading}>
              <RefreshCw className={`mr-1 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => confirm("Clear demo history?") && clearDemo()}>
              Clear Demo
            </Button>
          )}
        </div>
      </header>

      {/* Primary KPI Grid */}
      <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-6">
        <Stat k="Trades" v={String(s.total)} />
        <Stat k="Win rate" v={`${s.winRate.toFixed(1)}%`} tone={s.winRate >= 50 ? "bull" : "bear"} />
        <Stat k="Profit factor" v={Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : "∞"} tone={s.profitFactor >= 1 ? "bull" : "bear"} />
        <Stat k="Net P&L (₹)" v={formatRupees(analytics.totalPnlRupees)} tone={analytics.totalPnlRupees >= 0 ? "bull" : "bear"} />
        <Stat k="Net R" v={`${s.totalR >= 0 ? "+" : ""}${s.totalR.toFixed(1)}R`} tone={s.totalR >= 0 ? "bull" : "bear"} />
        <Stat k="W / L / BE" v={`${s.wins} / ${s.losses} / ${s.be}`} />
      </div>

      {/* Advanced Section 20 Metrics Banner */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat k="Expectancy (R)" v={`${analytics.expectancyR >= 0 ? "+" : ""}${analytics.expectancyR.toFixed(2)}R`} tone={analytics.expectancyR >= 0 ? "bull" : "bear"} />
        <Stat k="Expectancy (₹)" v={formatRupees(analytics.expectancyRupees)} tone={analytics.expectancyRupees >= 0 ? "bull" : "bear"} />
        <Stat k="Max Drawdown (₹)" v={`-${formatRupees(analytics.maxDdRupees).replace("+", "")}`} tone="bear" />
        <Stat k="Max Drawdown (R)" v={`-${analytics.maxDdR.toFixed(1)}R`} tone="bear" />
        <Stat k="Avg MFE Excursion" v={`+${analytics.avgMfeR.toFixed(1)}R`} tone="bull" />
        <Stat k="Capture Efficiency" v={`${analytics.avgCaptureEfficiency.toFixed(0)}%`} tone="primary" />
      </div>

      {/* Tab Navigation */}
      <div className="mb-3 flex items-center gap-2 border-b border-border pb-2 font-mono text-xs">
        <button
          onClick={() => setActiveTab("overview")}
          className={cn(
            "flex items-center gap-1.5 rounded px-3 py-1.5 transition-colors font-bold",
            activeTab === "overview" ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          <BarChart3 className="h-3.5 w-3.5" /> Equity Curve & Overview
        </button>
        <button
          onClick={() => setActiveTab("matrix")}
          className={cn(
            "flex items-center gap-1.5 rounded px-3 py-1.5 transition-colors font-bold",
            activeTab === "matrix" ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          <Award className="h-3.5 w-3.5" /> Grade & Instrument Matrix
        </button>
        <button
          onClick={() => setActiveTab("diagnostics")}
          className={cn(
            "flex items-center gap-1.5 rounded px-3 py-1.5 transition-colors font-bold",
            activeTab === "diagnostics" ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          <ShieldAlert className="h-3.5 w-3.5" /> Invalidation & Stop Diagnostics
        </button>
      </div>

      {/* Tab 1: Overview & Equity Curve */}
      {activeTab === "overview" && (
        <Panel
          title={`Equity curve · ₹ Net P&L (${source === "live" ? "Server Verified" : "Demo Simulation"}: ${formatRupees(analytics.totalPnlRupees)})`}
          className="mb-3"
        >
          <svg viewBox={`0 0 ${W} ${H}`} className="h-48 w-full" preserveAspectRatio="none">
            <line x1={0} x2={W} y1={zeroY} y2={zeroY} className="stroke-border" strokeDasharray="4 4" />
            <polyline
              points={pts}
              fill="none"
              strokeWidth={2}
              className={analytics.totalPnlRupees >= 0 ? "stroke-bull" : "stroke-bear"}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </Panel>
      )}

      {/* Tab 2: Grade & Instrument Matrix */}
      {activeTab === "matrix" && (
        <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          <Panel title="Performance by Setup Grade (Section 12 Validation)">
            <table className="w-full font-mono text-xs">
              <thead className="text-left text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="pb-1.5 font-normal">Grade</th>
                  <th className="pb-1.5 font-normal">Trades</th>
                  <th className="pb-1.5 font-normal">Win Rate</th>
                  <th className="pb-1.5 font-normal">Net ₹</th>
                  <th className="pb-1.5 font-normal">Net R</th>
                  <th className="pb-1.5 font-normal">PF</th>
                </tr>
              </thead>
              <tbody>
                {gradeBreakdown.map((row) => (
                  <tr key={row.grade} className="border-t border-border">
                    <td className="py-2 font-bold">
                      <span className={cn("rounded px-1.5 py-0.5 text-[10px]", row.grade === "AAA+" ? "bg-bull/20 text-bull" : "bg-primary/20 text-primary")}>
                        {row.grade}
                      </span>
                    </td>
                    <td className="py-2">{row.count}</td>
                    <td className={cn("py-2 font-bold", row.winRate >= 50 ? "text-bull" : "text-muted-foreground")}>
                      {row.winRate.toFixed(1)}%
                    </td>
                    <td className={cn("py-2 font-bold", row.pnlRupees >= 0 ? "text-bull" : "text-bear")}>
                      {formatRupees(row.pnlRupees)}
                    </td>
                    <td className={cn("py-2 font-bold", row.totalR >= 0 ? "text-bull" : "text-bear")}>
                      {row.totalR >= 0 ? "+" : ""}{row.totalR.toFixed(1)}R
                    </td>
                    <td className="py-2 text-muted-foreground">
                      {Number.isFinite(row.pf) ? row.pf.toFixed(2) : "∞"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          <Panel title="Performance by Instrument Multiplier">
            <div className="overflow-x-auto">
              <table className="w-full font-mono text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="pb-1.5 font-normal">Scrip</th>
                    <th className="pb-1.5 font-normal">Lot Multiplier</th>
                    <th className="pb-1.5 font-normal">Trades</th>
                    <th className="pb-1.5 font-normal">Net ₹ P&L</th>
                    <th className="pb-1.5 font-normal">Net R</th>
                  </tr>
                </thead>
                <tbody>
                  {availableInstruments.map((inst) => {
                    const instTrades = s.closed.filter((t) => t.instrument === inst);
                    const mult = getLotMultiplier(inst);
                    const pnlRupees = instTrades.reduce((acc, t) => acc + (t.points ?? 0) * mult, 0);
                    const totalR = instTrades.reduce((acc, t) => acc + (t.rr ?? 0), 0);
                    return (
                      <tr key={inst} className="border-t border-border">
                        <td className="py-2 font-bold">{inst}</td>
                        <td className="py-2 text-muted-foreground">1 lot = {mult} units</td>
                        <td className="py-2">{instTrades.length}</td>
                        <td className={cn("py-2 font-bold", pnlRupees >= 0 ? "text-bull" : "text-bear")}>
                          {formatRupees(pnlRupees)}
                        </td>
                        <td className={cn("py-2 font-bold", totalR >= 0 ? "text-bull" : "text-bear")}>
                          {totalR >= 0 ? "+" : ""}{totalR.toFixed(1)}R
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {/* Tab 3: Invalidation & Stop Diagnostics */}
      {activeTab === "diagnostics" && (
        <Panel title="Section 20: Invalidation & Stop Placement Diagnostics" className="mb-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {invalidationStats.map((item) => (
              <div key={item.label} className="rounded border border-border p-3 font-mono text-xs">
                <div className="mb-1 text-[11px] font-bold text-muted-foreground">{item.label}</div>
                <div className="flex items-baseline justify-between">
                  <span className="text-sm font-bold text-foreground">{item.count} Trades</span>
                  <span className={cn("font-bold", item.pnlRupees >= 0 ? "text-bull" : "text-bear")}>
                    {formatRupees(item.pnlRupees)}
                  </span>
                </div>
                <div className="mt-1 text-[10px] text-muted-foreground">
                  Cumulative Return: <span className={item.totalR >= 0 ? "text-bull" : "text-bear"}>{item.totalR >= 0 ? "+" : ""}{item.totalR.toFixed(1)}R</span>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {open.length > 0 && <p className="mb-2 font-mono text-xs text-warn">{open.length} trade(s) still open on the desk.</p>}

      {/* Comprehensive History Table with MFE/MAE */}
      <Panel title="Comprehensive Trade History, Excursion & Autopsy">
        <div className="overflow-x-auto">
          <table className="w-full font-mono text-xs">
            <thead className="text-left text-muted-foreground">
              <tr>
                {[
                  "Instrument",
                  "Opened",
                  "Grade",
                  "Conf",
                  "Setup",
                  "Dir",
                  "Entry",
                  "Initial SL",
                  "T1",
                  "T2",
                  "Exit",
                  "MFE (R)",
                  "MAE (R)",
                  "Capture %",
                  "Pts",
                  "P&L (₹)",
                  "Net R",
                  "Hold",
                  "Result",
                  "Invalidation & Autopsy",
                ].map((h) => (
                  <th key={h} className="px-2 py-1 font-normal whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...s.closed].reverse().map((t) => {
                const opMs = sanitizeTimestamp(t.openedAt);
                const clMs = t.closedAt ? sanitizeTimestamp(t.closedAt) : opMs;
                const holdMin = Math.max(0, Math.round((clMs - opMs) / 60000));
                const lot = getLotMultiplier(t.instrument);
                const pnlInRupees = (t.points ?? 0) * lot;
                const exc = excursions.get(t.id) ?? computeTradeExcursion(t);

                return (
                  <tr key={t.id} className="border-t border-border align-top">
                    <td className="px-2 py-1.5 font-bold whitespace-nowrap">{t.instrument ?? "CRUDEOIL"}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      {new Date(opMs).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      {t.demo && <span className="ml-1 text-warn">demo</span>}
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      <span className={cn("rounded px-1 py-0.5 text-[10px] font-bold", t.grade?.startsWith("AAA") ? "bg-bull/20 text-bull" : "bg-primary/20 text-primary")}>
                        {t.grade ?? "A+"}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-muted-foreground whitespace-nowrap">{t.confidence ?? 65}%</td>
                    <td className="px-2 py-1.5">{t.setup}</td>
                    <td className={cn("px-2 py-1.5 font-bold whitespace-nowrap", t.dir === "BUY" ? "text-bull" : "text-bear")}>{t.dir}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{t.entry}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{t.initialSl}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{t.t1}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{t.t2}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{t.exit}</td>
                    <td className="px-2 py-1.5 font-bold text-bull whitespace-nowrap">
                      +{exc.mfeR}R <span className="text-[10px] text-muted-foreground">({exc.mfePts})</span>
                    </td>
                    <td className="px-2 py-1.5 font-bold text-bear whitespace-nowrap">
                      -{exc.maeR}R <span className="text-[10px] text-muted-foreground">({exc.maePts})</span>
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      <span className={cn("rounded px-1 py-0.5 text-[10px] font-bold", exc.captureEfficiency >= 70 ? "bg-bull/20 text-bull" : exc.captureEfficiency > 0 ? "bg-primary/20 text-primary" : "text-muted-foreground")}>
                        {exc.captureEfficiency}%
                      </span>
                    </td>
                    <td className={cn("px-2 py-1.5 font-bold whitespace-nowrap", (t.points ?? 0) >= 0 ? "text-bull" : "text-bear")}>
                      {(t.points ?? 0) >= 0 ? "+" : ""}{t.points}
                    </td>
                    <td className={cn("px-2 py-1.5 font-bold whitespace-nowrap", pnlInRupees >= 0 ? "text-bull" : "text-bear")}>
                      {formatRupees(pnlInRupees)}
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{t.rr}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{holdMin}m</td>
                    <td className={cn("px-2 py-1.5 font-bold whitespace-nowrap", t.outcome === "WIN" ? "text-bull" : t.outcome === "LOSS" ? "text-bear" : "text-warn")}>
                      {t.outcome}
                    </td>
                    <td className="max-w-md px-2 py-1.5 font-sans text-muted-foreground">
                      <div className="font-bold text-foreground text-[11px] mb-0.5">{exc.invalidationLabel}</div>
                      <div>{t.autopsy}</div>
                    </td>
                  </tr>
                );
              })}
              {s.closed.length === 0 && (
                <tr>
                  <td colSpan={20} className="py-6 text-center text-muted-foreground">
                    {source === "live" ? "No server-tracked trades closed yet." : "No demo trades recorded."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
