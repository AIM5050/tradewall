import { useState, useEffect, useMemo } from "react";
import { createFileRoute, ClientOnly, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, RefreshCw, Filter } from "lucide-react";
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
      { title: "Trade Journal & Analytics · CRUDE/5 & NIFTY" },
      { name: "description", content: "Win rate, profit factor, equity curve and post-trade autopsy for every trade recommendation." },
      { property: "og:title", content: "Trade Journal & Analytics · CRUDE/5 & NIFTY" },
      { property: "og:description", content: "Performance analytics for live and demo trade recommendations." },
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

function Journal() {
  const fetchServerTrades = useServerFn(getDeskTrades);
  const [settings] = useSettings();
  const { trades: demoTrades, clear: clearDemo } = useJournal();
  const [source, setSource] = useState<"live" | "demo">("live");
  const [serverTrades, setServerTrades] = useState<Trade[]>([]);
  const [selectedInst, setSelectedInst] = useState<string>("ALL");
  const [loading, setLoading] = useState(false);

  const loadServer = async () => {
    setLoading(true);
    try {
      const repo = settings.githubRepo || "AIM5050/tradewall";
      
      // 1. First attempt to load full permanent history from journal.json
      const journalUrl = `https://raw.githubusercontent.com/${repo}/market-state/journal.json?_cb=${Date.now()}`;
      const res = await fetch(journalUrl);

      if (res.ok) {
        const rawClosed = (await res.json()) as Trade[];
        if (Array.isArray(rawClosed) && rawClosed.length > 0) {
          const sanitized: Trade[] = rawClosed.map((t) => ({
            ...t,
            openedAt: sanitizeTimestamp(t.openedAt),
            closedAt: t.closedAt ? sanitizeTimestamp(t.closedAt) : undefined,
          }));
          setServerTrades(sanitized);
          return;
        }
      }

      // 2. Fallback to state.json if journal.json is not yet created
      const stateUrl = `https://raw.githubusercontent.com/${repo}/market-state/state.json?_cb=${Date.now()}`;
      const resState = await fetch(stateUrl);
      if (resState.ok) {
        const stateData = await resState.json();
        const rawClosed = (stateData?.closedTrades ?? []) as Trade[];
        if (Array.isArray(rawClosed) && rawClosed.length > 0) {
          const sanitized: Trade[] = rawClosed.map((t) => ({
            ...t,
            openedAt: sanitizeTimestamp(t.openedAt),
            closedAt: t.closedAt ? sanitizeTimestamp(t.closedAt) : undefined,
          }));
          setServerTrades(sanitized);
          return;
        }
      }

      // 3. Fallback to server function if GitHub raw files are unavailable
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

  // Rupee P&L analytics across trades
  const { totalPnlRupees, equityRupees } = useMemo(() => {
    let running = 0;
    const curve: { t: number; v: number }[] = [];
    for (const t of s.closed) {
      const mult = getLotMultiplier(t.instrument);
      const rupeePnl = (t.points ?? 0) * mult;
      running += rupeePnl;
      curve.push({ t: t.closedAt ?? t.openedAt, v: running });
    }
    return {
      totalPnlRupees: running,
      equityRupees: curve,
    };
  }, [s.closed]);

  const eq = [{ v: 0 }, ...equityRupees];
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
        <h1 className="font-mono text-lg font-bold">Trade journal & analytics</h1>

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

      <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-6">
        <Stat k="Trades" v={String(s.total)} />
        <Stat k="Win rate" v={`${s.winRate.toFixed(1)}%`} tone={s.winRate >= 50 ? "bull" : "bear"} />
        <Stat k="Profit factor" v={Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : "∞"} tone={s.profitFactor >= 1 ? "bull" : "bear"} />
        <Stat 
          k="Net P&L (₹)" 
          v={formatRupees(totalPnlRupees)} 
          tone={totalPnlRupees >= 0 ? "bull" : "bear"} 
        />
        {selectedInst === "ALL" ? (
          <Stat k="Net R" v={`${s.totalR >= 0 ? "+" : ""}${s.totalR.toFixed(1)}R`} tone={s.totalR >= 0 ? "bull" : "bear"} />
        ) : (
          <Stat k="Total points" v={`${s.totalPoints >= 0 ? "+" : ""}${s.totalPoints.toFixed(1)}`} tone={s.totalPoints >= 0 ? "bull" : "bear"} />
        )}
        <Stat k="W / L / BE" v={`${s.wins} / ${s.losses} / ${s.be}`} />
      </div>

      <Panel 
        title={`Equity curve · ₹ Net P&L (${source === "live" ? "Server Verified" : "Demo Simulation"}: ${formatRupees(totalPnlRupees)})`} 
        className="mb-3"
      >
        <svg viewBox={`0 0 ${W} ${H}`} className="h-48 w-full" preserveAspectRatio="none">
          <line x1={0} x2={W} y1={zeroY} y2={zeroY} className="stroke-border" strokeDasharray="4 4" />
          <polyline points={pts} fill="none" strokeWidth={2} className={totalPnlRupees >= 0 ? "stroke-bull" : "stroke-bear"} vectorEffect="non-scaling-stroke" />
        </svg>
      </Panel>

      {open.length > 0 && <p className="mb-2 font-mono text-xs text-warn">{open.length} trade(s) still open on the desk.</p>}

      <Panel title="History & autopsy">
        <div className="overflow-x-auto">
          <table className="w-full font-mono text-xs">
            <thead className="text-left text-muted-foreground">
              <tr>
                {["Instrument", "Opened", "Grade", "Conf", "Setup", "Dir", "Entry", "SL", "T1", "T2", "Exit", "Pts", "P&L (₹)", "R", "Hold", "Result", "Autopsy"].map((h) => (
                  <th key={h} className="px-2 py-1 font-normal whitespace-nowrap">{h}</th>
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
                    <td className="max-w-md px-2 py-1.5 font-sans text-muted-foreground">{t.autopsy}</td>
                  </tr>
                );
              })}
              {s.closed.length === 0 && (
                <tr>
                  <td colSpan={17} className="py-6 text-center text-muted-foreground">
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
