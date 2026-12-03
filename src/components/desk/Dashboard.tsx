import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { BookOpen, ChevronDown, Sliders, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { evaluate, deskPulse, type Trade } from "@/lib/engine";
import { useJournal, useMarket, useSettings, type RunnerSyncData } from "@/hooks/use-desk";
import { INSTRUMENTS, type InstrumentProfile } from "@/lib/instruments";
import { builtinProfile } from "@/lib/instrument-row";
import { PriceChart } from "./PriceChart";
import { Panel, TierPanel, TradeMonitor, WallMap } from "./Widgets";
import { AuctionGauge, VolumeProfileLadder, useSessionAuction } from "./Auction";
import { SettingsDialog } from "./SettingsDialog";
import { MarketTapeTable } from "./MarketTapeTable";
import { ReversalRadar } from "./ReversalRadar";
import {
  extractMarketSnapshot,
  getLocalSnapshots,
  saveLocalSnapshot,
  clearLocalSnapshots,
  type MarketTapeSnapshot,
} from "@/lib/snapshots";
import { DEFAULT_FLAGS } from "@/lib/instrument-row";

type RunnerSyncState = RunnerSyncData & {
  snapshots?: Record<string, MarketTapeSnapshot[]>;
};

export function Dashboard() {
  const [settings, saveSettings] = useSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [runnerState, setRunnerState] = useState<RunnerSyncState | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const profile: InstrumentProfile = useMemo(() => {
    return builtinProfile(settings.instrument);
  }, [settings.instrument]);

  const m = useMarket(settings, profile, runnerState);
  const tradeKey = `${settings.mode}-${profile.id}-`;
  const { trades, mergeTrades } = useJournal();
  const closed = useMemo(() => m.candles.slice(0, -1), [m.candles]);
  const lastClosedT = closed.at(-1)?.t;
  const auction = useSessionAuction(closed);
  const [sideTab, setSideTab] = useState<"walls" | "profile" | "tape" | "reversals">("walls");
  const [snapshots, setSnapshots] = useState<MarketTapeSnapshot[]>([]);

  // Fetch state.json with strict cache-busting so fresh 5m candles load automatically
  const syncWithGitHub = async () => {
    const repo = settings.githubRepo || "AIM5050/tradewall";
    setIsSyncing(true);
    try {
      const cleanRepo = repo.replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
      const timestamp = Date.now();
      const rawUrl = `https://raw.githubusercontent.com/${cleanRepo}/market-state/state.json?_cb=${timestamp}`;
      const headers: Record<string, string> = {
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "Pragma": "no-cache",
      };
      if (settings.githubToken) {
        headers["Authorization"] = `token ${settings.githubToken}`;
      }

      const res = await fetch(rawUrl, {
        headers,
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`GitHub sync failed: ${res.status}`);
      }
      const data: RunnerSyncState = await res.json();
      setRunnerState(data);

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

  useEffect(() => {
    syncWithGitHub();
    const id = setInterval(syncWithGitHub, 30000); // Polls every 30s to catch new 5m candle closes automatically
    return () => clearInterval(id);
  }, [settings.githubRepo, settings.githubToken, settings.instrument]);

  useEffect(() => {
    const raw = runnerState?.snapshots?.[settings.instrument]?.length
      ? runnerState.snapshots[settings.instrument]
      : getLocalSnapshots(settings.instrument);
    const clean = (raw || []).filter((s) => !s.instrument || s.instrument === settings.instrument);
    setSnapshots(clean);
  }, [settings.instrument, runnerState]);

  // Strategy Evaluation
  const ev = useMemo(() => {
    if (closed.length < 20) return null;
    return evaluate(closed, m.chain, profile, undefined, DEFAULT_FLAGS);
  }, [closed, m.chain, profile]);

  // Desk Pulse
  const p = useMemo(() => {
    if (!ev || closed.length < 20) return null;
    return deskPulse(ev);
  }, [closed, ev]);

  // Record 5m tape snapshot locally in browser mode
  useEffect(() => {
    if (!lastClosedT || !ev) return;
    const snap = extractMarketSnapshot(profile.id, lastClosedT, ev);
    saveLocalSnapshot(snap);
    setSnapshots((prev) => {
      if (prev.some((s) => s.t === snap.t && s.instrument === snap.instrument)) return prev;
      return [snap, ...prev].slice(0, 150);
    });
  }, [lastClosedT, ev, profile.id]);

  const handleClearSnapshots = () => {
    clearLocalSnapshots(profile.id);
    setSnapshots([]);
    toast.success("Option tape snapshots cleared");
  };

  const currentPrice = m.ltp ?? closed.at(-1)?.c ?? 0;

  // Active Trade
  const activeTrade = useMemo(() => {
    if (m.serverTrades && m.serverTrades.length > 0) {
      const match = m.serverTrades.find(
        (t) => t.status === "OPEN" && (t.instrument === profile.id || t.id.includes(profile.id)),
      );
      if (match) return match;
    }
    return trades.find((t) => t.status === "OPEN" && t.id.startsWith(tradeKey)) ?? null;
  }, [trades, tradeKey, m.serverTrades, profile.id]);

  const allRunnerOpenTrades = useMemo(() => {
    if (!runnerState?.openTrades) return [];
    return Object.entries(runnerState.openTrades).filter(
      ([_, tr]) => tr && tr.status === "OPEN",
    );
  }, [runnerState]);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-card/90 backdrop-blur">
        <div className="flex h-14 items-center justify-between px-3 md:px-6">
          <div className="flex items-center gap-3">
            <span className="text-base font-black tracking-wider text-primary">TRADEWALL</span>
            <span className="hidden rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary sm:inline-block">
              DESK
            </span>

            {/* Instrument Dropdown */}
            <div className="relative">
              <select
                value={settings.instrument}
                onChange={(e) => saveSettings({ instrument: e.target.value })}
                className="appearance-none rounded-md border border-border bg-background py-1.5 pl-3 pr-8 font-mono text-sm font-bold text-foreground hover:bg-muted/50 focus:outline-none focus:ring-1 focus:ring-primary"
              >
                {Object.values(INSTRUMENTS).map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            </div>

            {/* Selected Commodity LTP */}
            {currentPrice > 0 && (
              <div className="hidden items-center gap-1.5 rounded border border-border bg-muted/40 px-2 py-1 font-mono text-xs sm:flex">
                <span className="text-muted-foreground">{profile.id}:</span>
                <span className="font-bold text-foreground">
                  ₹{currentPrice.toLocaleString("en-IN", { minimumFractionDigits: profile.tick < 1 ? 2 : 0 })}
                </span>
              </div>
            )}
          </div>

          {/* Active Trades Bar */}
          {allRunnerOpenTrades.length > 0 && (
            <div className="hidden items-center gap-2 lg:flex">
              <span className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground">Active:</span>
              <div className="flex items-center gap-1.5">
                {allRunnerOpenTrades.map(([instId, tr]) => {
                  const isCurrent = instId === settings.instrument;
                  const isBuy = tr.dir === "BUY";
                  return (
                    <button
                      key={instId}
                      onClick={() => saveSettings({ instrument: instId })}
                      className={cn(
                        "flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold transition",
                        isCurrent
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : isBuy
                          ? "bg-bull/15 text-bull border border-bull/30 hover:bg-bull/25"
                          : "bg-bear/15 text-bear border border-bear/30 hover:bg-bear/25",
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
          {/* Left Column: Desk Pulse + Chart + Tiers */}
          <div className="space-y-4 lg:col-span-8 xl:col-span-9">
            {/* Top-Left: Desk Pulse Natural Language Card */}
            {p ? (
              <div
                className={cn(
                  "rounded-lg border p-4 shadow-sm",
                  p.tone === "bull"
                    ? "border-bull/30 bg-bull/5"
                    : p.tone === "bear"
                    ? "border-bear/30 bg-bear/5"
                    : "border-border bg-card/60",
                )}
              >
                <div className="flex items-center justify-between pb-1.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "h-2 w-2 rounded-full",
                        p.tone === "bull" ? "bg-bull" : p.tone === "bear" ? "bg-bear" : "bg-muted-foreground",
                      )}
                    />
                    <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Desk Pulse · {profile.label}
                    </h3>
                  </div>
                  <span
                    className={cn(
                      "rounded px-2 py-0.5 font-mono text-xs font-bold uppercase",
                      p.tone === "bull"
                        ? "bg-bull/20 text-bull"
                        : p.tone === "bear"
                        ? "bg-bear/20 text-bear"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {p.state}
                  </span>
                </div>
                <p className="mt-1 text-sm font-medium leading-relaxed text-foreground">{p.tactics}</p>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-card/40 p-3 text-xs text-muted-foreground">
                Waiting for closed 5-minute candles to compute Desk Pulse...
              </div>
            )}

            {/* Center-Left: Main Price Chart */}
            <div className="rounded-lg border border-border bg-card/60 p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold">{profile.label} · 5M Structure & Volume</h2>
                  <p className="font-mono text-xs text-muted-foreground">
                    CVD Delta · 15M/1H Fair Value Gaps · Orderflow Anchors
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
                  <p className="font-medium text-foreground">No scan data recorded yet for {profile.label}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Data will display automatically once the background scanner evaluates this session.
                  </p>
                </div>
              ) : (
                <PriceChart
                  candles={m.candles}
                  profile={profile}
                  anchors={ev?.anchors}
                  fvgs={ev?.fvgs}
                  swings={ev?.ms?.swings}
                />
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
                onClick={() => setSideTab("walls")}
                className={cn(
                  "flex-1 rounded py-1 transition",
                  sideTab === "walls"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Walls & GEX
              </button>
              <button
                onClick={() => setSideTab("profile")}
                className={cn(
                  "flex-1 rounded py-1 transition",
                  sideTab === "profile"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Auction
              </button>
              <button
                onClick={() => setSideTab("tape")}
                className={cn(
                  "flex-1 rounded py-1 transition",
                  sideTab === "tape"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                5M Tape
              </button>
              <button
                onClick={() => setSideTab("reversals")}
                className={cn(
                  "flex-1 rounded py-1 transition",
                  sideTab === "reversals"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Reversal
              </button>
            </div>

            {/* Tab 1: Delta-Weighted Walls & GEX */}
            {sideTab === "walls" && (
              <div className="space-y-3">
                <WallMap walls={ev?.walls} price={currentPrice} />
                <Panel title="Options Positioning (GEX)">
                  <div className="space-y-1.5 font-mono text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Net GEX:</span>
                      <span className={cn("font-bold", (ev?.gex.netGex ?? 0) >= 0 ? "text-bull" : "text-bear")}>
                        {ev ? `${ev.gex.netGex > 0 ? "+" : ""}${ev.gex.netGex.toFixed(2)}` : "—"}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Max Pain:</span>
                      <span className="font-bold text-foreground">{ev?.gex.maxPain ?? "—"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Call Wall (Delta):</span>
                      <span className="text-bear">{ev?.walls.deltaCallWall ?? ev?.walls.callWall ?? "—"}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Put Wall (Delta):</span>
                      <span className="text-bull">{ev?.walls.deltaPutWall ?? ev?.walls.putWall ?? "—"}</span>
                    </div>
                  </div>
                </Panel>
              </div>
            )}

            {/* Tab 2: Auction Volume Profile Ladder & Gauge */}
            {sideTab === "profile" && (
              <div className="space-y-3">
                <Panel title="Auction Profile Ladder">
                  <VolumeProfileLadder
                    vp={auction.vp}
                    currentPrice={currentPrice}
                    vah={auction.vah}
                    val={auction.val}
                    poc={auction.poc}
                    tickSize={profile.tick}
                  />
                </Panel>
                <Panel title="Session Auction Context">
                  <AuctionGauge
                    currentPrice={currentPrice}
                    vah={auction.vah}
                    val={auction.val}
                    poc={auction.poc}
                    rotationBias={auction.rotationBias}
                    profileShape={auction.profileShape}
                    valueMigration={auction.valueMigration}
                  />
                </Panel>
              </div>
            )}

            {/* Tab 3: 5M Option Tape Table */}
            {sideTab === "tape" && (
              <Panel title="5-Minute Option Tape">
                <MarketTapeTable
                  snapshots={snapshots}
                  instrument={profile.id}
                  onClear={handleClearSnapshots}
                />
              </Panel>
            )}

            {/* Tab 4: Reversal Radar */}
            {sideTab === "reversals" && (
              <Panel title="Reversal Radar">
                <ReversalRadar reversal={ev?.reversal} currentPrice={currentPrice} />
              </Panel>
            )}
          </div>
        </div>
      </main>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}
