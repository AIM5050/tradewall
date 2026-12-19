import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { BookOpen, ChevronDown, Sliders, RefreshCw } from "lucide-react";
import { INSTRUMENTS, type InstrumentId, type InstrumentProfile } from "@/lib/instruments";
import { builtinProfile, DEFAULT_FLAGS } from "@/lib/instrument-row";
import { evaluate, deskPulse, type Trade } from "@/lib/engine";
import { useJournal, useMarket, useSettings, type RunnerSyncData } from "@/hooks/use-desk";
import { cn } from "@/lib/utils";
import { PriceChart } from "./PriceChart";
import { TradeDecisionCard } from "./TradeDecisionCard";
import { Panel, TierPanel, TradeMonitor, WallMap } from "./Widgets";
import { AuctionGauge, VolumeProfileLadder, useSessionAuction } from "./Auction";
import { SettingsDialog } from "./SettingsDialog";
import { ReversalRadar } from "./ReversalRadar";
import { MarketTapeTable } from "./MarketTapeTable";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { clearLocalSnapshots, type MarketTapeSnapshot } from "@/lib/snapshots";

type RunnerSyncState = RunnerSyncData & {
  snapshots?: Record<string, MarketTapeSnapshot[]>;
};

export function Dashboard() {
  const [settings, saveSettings] = useSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [runnerState, setRunnerState] = useState<RunnerSyncState | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<number | null>(null);
  const [tab, setTab] = useState<"walls" | "auction" | "radar" | "tape">("walls");

  const profile: InstrumentProfile = useMemo(() => {
    return builtinProfile(settings.instrument);
  }, [settings.instrument]);

  const m = useMarket(settings, profile, runnerState);
  const { trades, mergeTrades } = useJournal();
  const closed = useMemo(() => m.candles.slice(0, -1), [m.candles]);
  const currentPrice = m.ltp;
  const auction = useSessionAuction(closed);
  const [snapshots, setSnapshots] = useState<MarketTapeSnapshot[]>([]);

  // Fetch state.json using simple GET with timestamp cache-busting (avoids browser CORS preflight)
  const syncWithGitHub = async () => {
    const repo = settings.githubRepo || "AIM5050/tradewall";
    setIsSyncing(true);
    try {
      const cleanRepo = repo.replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
      const timestamp = Date.now();
      const rawUrl = `https://raw.githubusercontent.com/${cleanRepo}/market-state/state.json?_cb=${timestamp}`;

      const res = await fetch(rawUrl);
      if (!res.ok) {
        throw new Error(`GitHub sync failed: ${res.status}`);
      }
      const data: RunnerSyncState = await res.json();
      setRunnerState(data);
      setLastSyncTime(timestamp);

      if (data.closedTrades && data.closedTrades.length > 0) {
        mergeTrades(data.closedTrades);
      }

      if (data.snapshots && data.snapshots[settings.instrument]) {
        const clean = (data.snapshots[settings.instrument] || []).filter(
          (s) => !s.instrument || s.instrument === settings.instrument,
        );
        setSnapshots(clean);
      }
    } catch (err) {
      console.warn("Could not sync state from GitHub:", err);
    } finally {
      setIsSyncing(false);
    }
  };

  // Periodic polling for sync updates (every 45s)
  useEffect(() => {
    syncWithGitHub();
    const timer = setInterval(() => {
      syncWithGitHub();
    }, 45000);
    return () => clearInterval(timer);
  }, [settings.instrument, settings.githubRepo]);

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

  // Evaluate current instrument state
  const ev = useMemo(() => {
    if (closed.length < 20) return null;
    return evaluate(closed, m.chain, profile, undefined, settings.flags ?? DEFAULT_FLAGS);
  }, [closed, m.chain, profile, settings.flags]);

  // Compute natural language pulse
  const p = useMemo(() => {
    if (!ev || closed.length < 20) return null;
    return deskPulse(ev);
  }, [ev, closed.length]);

  // Active trade from runner state or local journal
  const tradeKey = `${profile.id}-${m.lastClosedT ?? "0"}`;
  const activeTrade = useMemo(() => {
    if (m.serverTrades && m.serverTrades.length > 0) {
      const match = m.serverTrades.find(
        (t: Trade) => t.status === "OPEN" && (t.instrument === profile.id || !t.instrument)
      );
      if (match) return match;
    }
    return trades.find((t: Trade) => t.id === tradeKey) ?? null;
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
                {Object.values(INSTRUMENTS).map((inst) => (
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
              {tab === "walls" && (
                ev ? (
                  <WallMap ev={ev} />
                ) : (
                  <div className="rounded border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    Waiting for options chain to compute walls and GEX...
                  </div>
                )
              )}

              {tab === "auction" && (
                auction ? (
                  <div className="space-y-3">
                    <Panel title="Auction Profile Ladder">
                      <VolumeProfileLadder a={auction} price={currentPrice} />
                    </Panel>
                    <Panel title="Session Auction Context">
                      <AuctionGauge a={auction} price={currentPrice} />
                    </Panel>
                  </div>
                ) : (
                  <div className="rounded border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    Waiting for session candles to compute volume profile...
                  </div>
                )
              )}

              {tab === "radar" && (
                ev ? (
                  <ReversalRadar ev={ev} />
                ) : (
                  <div className="rounded border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    Waiting for market data to evaluate reversal radar...
                  </div>
                )
              )}

              {tab === "tape" && (
                <MarketTapeTable
                  snapshots={snapshots}
                  onClear={clearLocalSnapshots}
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
