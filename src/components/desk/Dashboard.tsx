import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { BookOpen, ChevronDown, Sliders, RefreshCw } from "lucide-react";
import { INSTRUMENTS, type InstrumentId } from "@/lib/instruments";
import { evaluate, deskPulse, type Trade } from "@/lib/engine";
import { useDesk } from "@/hooks/use-desk";
import { useJournal } from "@/routes/journal";
import { cn } from "@/lib/utils";
import { PriceChart } from "./PriceChart";
import { TradeDecisionCard } from "./TradeDecisionCard";
import { Panel, TierPanel, TradeMonitor, WallMap } from "./Widgets";
import { SettingsDialog } from "./SettingsDialog";
import { Auction } from "./Auction";
import { ReversalRadar } from "./ReversalRadar";
import { MarketTapeTable } from "./MarketTapeTable";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function Dashboard() {
  const {
    settings,
    saveSettings,
    profile,
    market,
    runnerState,
    syncWithGitHub,
    isSyncing,
    lastSyncTime,
  } = useDesk();

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tab, setTab] = useState<"walls" | "auction" | "radar" | "tape">("walls");
  const { trades, mergeTrades } = useJournal();

  // Periodic polling for sync updates
  useEffect(() => {
    const timer = setInterval(() => {
      syncWithGitHub();
    }, 45000);
    return () => clearInterval(timer);
  }, [syncWithGitHub]);

  // Sync historical trades from runner state into journal
  useEffect(() => {
    if (!runnerState) return;
    const fetchJournal = async () => {
      try {
        const repo = settings.githubRepo || "AIM5050/tradewall";
        const url = `https://raw.githubusercontent.com/${repo}/market-state/journal.json?_cb=${Date.now()}`;
        const res = await fetch(url);
        if (!res.ok) return;
        const data = await res.json();
        if (data.closedTrades && data.closedTrades.length > 0) {
          mergeTrades(data.closedTrades);
        }
      } catch {
        // Fallback gracefully
      }
    };
    fetchJournal();
  }, [runnerState, settings.githubRepo, mergeTrades]);

  // Active instrument data
  const m = market[profile.id];
  const currentPrice = m.ltp;

  // Evaluate current instrument state
  const ev = useMemo(() => {
    if (!m.candles || m.candles.length === 0) return null;
    return evaluate({
      candles: m.candles,
      strikes: m.chain,
      profile,
      ltp: m.ltp,
      flags: settings.flags,
    });
  }, [m.candles, m.chain, profile, m.ltp, settings.flags]);

  // Compute natural language pulse
  const p = useMemo(() => {
    if (!ev || m.candles.length < 2) return null;
    return deskPulse(m.candles, ev);
  }, [ev, m.candles]);

  // Selected trade key for journal matching
  const tradeKey = `${profile.id}-${m.lastClosedT ?? "0"}`;

  // Active Trade
  const activeTrade = useMemo(() => {
    if (m.serverTrades && m.serverTrades.length > 0) {
      const match = m.serverTrades.find(
        (t) => t.status === "OPEN" && (t.instrument === profile.id || !t.instrument)
      );
      if (match) return match;
    }
    return trades.find((t) => t.id === tradeKey) ?? null;
  }, [trades, tradeKey, m.serverTrades, profile.id]);

  const allRunnerOpenTrades = useMemo(() => {
    if (!runnerState?.openTrades) return [];
    return Object.entries(runnerState.openTrades).filter(
      ([, tr]) => (tr as Trade).status === "OPEN"
    ) as [string, Trade][];
  }, [runnerState]);

  return (
    <div className="flex min-h-screen flex-col bg-background font-sans text-foreground selection:bg-primary/20">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-border bg-card/80 px-4 py-2.5 backdrop-blur-md">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h1 className="font-mono text-base font-black tracking-wider text-primary">
              TRADEWALL
            </h1>

            {/* Instrument Dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1 font-mono text-xs font-bold transition hover:bg-muted">
                  <span>{profile.label}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-48 font-mono text-xs">
                {INSTRUMENTS.map((inst) => (
                  <DropdownMenuItem
                    key={inst.id}
                    onClick={() => saveSettings({ ...settings, instrument: inst.id })}
                    className={cn(
                      "cursor-pointer font-bold",
                      profile.id === inst.id && "bg-primary/15 text-primary"
                    )}
                  >
                    {inst.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Price Badge */}
            <div className="hidden items-baseline gap-2 font-mono sm:flex">
              <span className="text-sm font-bold text-foreground">
                {currentPrice ? currentPrice.toFixed(1) : "—"}
              </span>
              <span className="text-[10px] uppercase text-muted-foreground">LTP</span>
            </div>

            {/* Runner Health Indicator */}
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-muted-foreground">
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  isSyncing
                    ? "bg-warn animate-ping"
                    : lastSyncTime
                    ? "bg-bull"
                    : "bg-muted-foreground"
                )}
              />
              <span className="hidden md:inline">
                {isSyncing
                  ? "Syncing runner..."
                  : lastSyncTime
                  ? `Synced ${new Date(lastSyncTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                  : "Connecting..."}
              </span>
            </div>
          </div>

          {/* Active Trades Bar */}
          {allRunnerOpenTrades.length > 0 && (
            <div className="hidden lg:flex items-center gap-2 overflow-x-auto">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Active:
              </span>
              <div className="flex items-center gap-1.5">
                {allRunnerOpenTrades.map(([instId, tr]) => {
                  const isCurrent = instId === profile.id;
                  const isBuy = tr.dir === "BUY";
                  return (
                    <button
                      key={instId}
                      onClick={() =>
                        saveSettings({ ...settings, instrument: instId as InstrumentId })
                      }
                      className={cn(
                        "flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold transition",
                        isCurrent
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : isBuy
                          ? "bg-bull/15 text-bull border border-bull/30 hover:bg-bull/25"
                          : "bg-bear/15 text-bear border border-bear/30 hover:bg-bear/25"
                      )}
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" />
                      {instId} {tr.dir} @ {tr.entry}
                      <span className="text-[9px] opacity-80">{tr.grade}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Right Action Icons */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => syncWithGitHub()}
              disabled={isSyncing}
              title="Sync with GitHub runner"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", isSyncing && "animate-spin text-primary")} />
            </button>

            <Link
              to="/journal"
              className="flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Journal</span>
            </Link>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setSettingsOpen(true)}
              className="h-8 gap-1.5 text-xs font-semibold"
            >
              <Sliders className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Settings</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Main Grid Workspace */}
      <main className="flex-1 p-3 md:p-6">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Column: Decision Card + Chart + Tiers */}
          <div className="space-y-4 lg:col-span-8 xl:col-span-9">
            {/* Top-Left: Desk Pulse Natural Language Card */}
            {p ? (
              <div
                className={cn(
                  "rounded-lg border p-4 shadow-sm",
                  p.tone === "BULL"
                    ? "border-bull/30 bg-bull/5"
                    : p.tone === "BEAR"
                    ? "border-bear/30 bg-bear/5"
                    : "border-border bg-card/60"
                )}
              >
                <div className="flex items-center justify-between pb-1.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "h-2 w-2 rounded-full",
                        p.tone === "BULL"
                          ? "bg-bull"
                          : p.tone === "BEAR"
                          ? "bg-bear"
                          : "bg-muted-foreground"
                      )}
                    />
                    <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Desk Pulse · {profile.label}
                    </h3>
                  </div>
                  <span
                    className={cn(
                      "rounded px-2 py-0.5 font-mono text-xs font-bold uppercase",
                      p.tone === "BULL"
                        ? "bg-bull/20 text-bull"
                        : p.tone === "BEAR"
                        ? "bg-bear/20 text-bear"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    {p.state}
                  </span>
                </div>
                <p className="mt-1 text-sm font-medium leading-relaxed text-foreground">
                  {p.tactics}
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-card/40 p-3 text-xs text-muted-foreground">
                Waiting for closed 5-minute candles to compute Desk Pulse...
              </div>
            )}

            {/* Institutional Trade Decision Card (Section 17) */}
            {ev && <TradeDecisionCard ev={ev} activeTrade={activeTrade ?? null} />}

            {/* Center-Left: Main Price Chart with Overlays */}
            <div className="rounded-lg border border-border bg-card/60 p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold">
                    {profile.label} · 5M Structure & Volume
                  </h2>
                  <p className="font-mono text-xs text-muted-foreground">
                    CVD Delta · 15M/1H Fair Value Gaps · Orderflow Anchors · Reference Boxes
                  </p>
                </div>
                {m.futSymbol && (
                  <span className="rounded border border-border bg-background px-2 py-0.5 font-mono text-xs text-muted-foreground">
                    {m.futSymbol}
                  </span>
                )}
              </div>

              {m.candles.length === 0 ? (
                <div className="flex h-[420px] flex-col items-center justify-center rounded border border-dashed border-border bg-muted/20 text-center">
                  <p className="font-medium text-foreground">
                    No scan data recorded yet for {profile.label}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Data will display automatically once the background scanner evaluates this session.
                  </p>
                </div>
              ) : (
                <PriceChart candles={m.candles} ev={ev} trade={activeTrade ?? null} />
              )}
            </div>

            {/* Bottom-Left: Spacious Tier 1 / Tier 2 / Tier 3 Breakdown */}
            {ev && (
              <div className="rounded-lg border border-border bg-card/60 p-3 shadow-sm">
                <TierPanel ev={ev} />
              </div>
            )}
          </div>

          {/* Right Column: Trade Monitor & Sidebar Tabs */}
          <div className="space-y-3 lg:col-span-4 xl:col-span-3">
            {/* Active Trade Monitor with live 5m commentary logs */}
            <TradeMonitor trade={activeTrade ?? null} price={currentPrice} />

            {/* Side Tab Selector */}
            <div className="flex rounded-md border border-border bg-muted/40 p-0.5 text-xs font-bold">
              <button
                onClick={() => setTab("walls")}
                className={cn(
                  "flex-1 rounded py-1 transition",
                  tab === "walls"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Walls & GEX
              </button>
              <button
                onClick={() => setTab("auction")}
                className={cn(
                  "flex-1 rounded py-1 transition",
                  tab === "auction"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Auction Profile
              </button>
              <button
                onClick={() => setTab("radar")}
                className={cn(
                  "flex-1 rounded py-1 transition",
                  tab === "radar"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Reversal Radar
              </button>
              <button
                onClick={() => setTab("tape")}
                className={cn(
                  "flex-1 rounded py-1 transition",
                  tab === "tape"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Market Tape
              </button>
            </div>

            {/* Tab Contents */}
            <div className="rounded-lg border border-border bg-card/60 p-3 shadow-sm">
              {tab === "walls" && ev && <WallMap ev={ev} />}
              {tab === "auction" && ev && <Auction ev={ev} />}
              {tab === "radar" && (
                <ReversalRadar
                  candles={m.candles}
                  ev={ev}
                  activeTrade={activeTrade ?? null}
                  instrument={profile.id}
                />
              )}
              {tab === "tape" && (
                <MarketTapeTable
                  instrument={profile.id}
                  snapshots={runnerState?.snapshots?.[profile.id] ?? []}
                />
              )}
            </div>
          </div>
        </div>
      </main>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onSave={saveSettings}
      />
    </div>
  );
}
