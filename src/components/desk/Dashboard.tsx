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
  type MarketTapeSnapshot,
} from "@/lib/snapshots";

export type RunnerSyncState = RunnerSyncData & {
  openTrades: Record<string, Trade>;
  closedTrades: Trade[];
  snapshots: Record<string, MarketTapeSnapshot[]>;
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

  // Fetch state.json from GitHub market-state branch
  const syncWithGitHub = async () => {
    const repo = settings.githubRepo || "AIM5050/tradewall";
    setIsSyncing(true);
    try {
      const cleanRepo = repo.replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
      const rawUrl = `https://raw.githubusercontent.com/${cleanRepo}/market-state/state.json?t=${Date.now()}`;
      const headers: Record<string, string> = {};
      if (settings.githubToken) {
        headers["Authorization"] = `token ${settings.githubToken}`;
      }

      const res = await fetch(rawUrl, { headers });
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
    const id = setInterval(syncWithGitHub, 60000);
    return () => clearInterval(id);
  }, [settings.githubRepo, settings.githubToken, settings.instrument]);

  useEffect(() => {
    const raw = runnerState?.snapshots?.[settings.instrument]?.length
      ? runnerState.snapshots[settings.instrument]
      : getLocalSnapshots(settings.instrument);
    const clean = (raw || []).filter((s) => !s.instrument || s.instrument === settings.instrument);
    setSnapshots(clean);
  }, [settings.instrument, runnerState]);

  const ev = useMemo(
    () => (closed.length > 20 ? evaluate(closed, m.chain, profile) : null),
    [lastClosedT, m.chain.length > 0, closed.length > 20, profile.id, closed.at(-1)?.c],
  );

  // Capture local snapshot in Browser Direct mode
  useEffect(() => {
    if (!ev || lastClosedT == null || m.chain.length === 0 || ev.profile.id !== settings.instrument) {
      return;
    }
    const snap = extractMarketSnapshot(settings.instrument, lastClosedT, ev);
    const updated = saveLocalSnapshot(snap);
    if (!runnerState?.snapshots?.[settings.instrument]?.length) {
      setSnapshots(updated || []);
    }
  }, [lastClosedT, settings.instrument, ev, m.chain.length, runnerState]);

  const handleClearSnapshots = () => {
    try {
      localStorage.removeItem(`mcx-desk-snapshots-${settings.instrument}`);
      setSnapshots([]);
      toast.info(`Cleared 5m tape history for ${settings.instrument}`);
    } catch {}
  };

  // Live active trade resolution
  const activeTrade = useMemo(() => {
    if (runnerState?.openTrades && runnerState.openTrades[settings.instrument]) {
      return runnerState.openTrades[settings.instrument];
    }
    return trades.find(
      (t) => t.status === "OPEN" && (t.instrument ? t.instrument === settings.instrument : t.id.startsWith(tradeKey)),
    );
  }, [trades, tradeKey, settings.instrument, runnerState]);

  const activeAllPositions = useMemo(() => {
    if (runnerState?.openTrades) {
      return Object.values(runnerState.openTrades);
    }
    return trades.filter((t) => t.status === "OPEN");
  }, [runnerState, trades]);

  const currentPrice = m.ltp ?? closed.at(-1)?.c ?? 0;
  const pulse = ev ? deskPulse(ev) : null;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground font-mono">
      {/* Top Header */}
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3 text-xs bg-card/60 backdrop-blur">
        <div className="flex items-center gap-3">
          <span className="font-bold tracking-wider text-primary">TRADEWALL</span>
          <span className="text-muted-foreground">·</span>

          {/* Instrument Dropdown */}
          <div className="relative inline-block">
            <select
              aria-label="Select trading instrument"
              className="appearance-none bg-secondary/60 hover:bg-secondary text-foreground text-xs font-semibold rounded px-2.5 py-1 pr-6 cursor-pointer border border-border focus:outline-none focus:ring-1 focus:ring-primary"
              value={settings.instrument}
              onChange={(e) => {
                const id = e.target.value as any;
                saveSettings({ ...settings, instrument: id });
              }}
            >
              {Object.values(INSTRUMENTS).map((inst) => (
                <option key={inst.id} value={inst.id} className="bg-popover text-popover-foreground">
                  {inst.label} ({inst.exchange})
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          </div>

          <span className="text-[11px] text-muted-foreground hidden sm:inline">
            {m.futSymbol || `${profile.label} Near-Month`}
          </span>
        </div>

        {/* Active Trades Chip Ribbon */}
        {activeAllPositions.length > 0 && (
          <div className="hidden lg:flex items-center gap-2 overflow-x-auto py-0.5">
            {activeAllPositions.map((pos) => {
              const isSelected = (pos.instrument || "") === settings.instrument;
              const isBuy = pos.dir === "BUY";
              return (
                <button
                  key={pos.id}
                  onClick={() => {
                    if (pos.instrument && pos.instrument !== settings.instrument) {
                      saveSettings({ ...settings, instrument: pos.instrument as any });
                    }
                  }}
                  className={cn(
                    "flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold transition-all border",
                    isSelected
                      ? "bg-primary/20 border-primary text-primary"
                      : "bg-secondary/40 border-border hover:bg-secondary/70 text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "px-1 py-0.2 rounded text-[9px] font-bold uppercase",
                      isBuy ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400",
                    )}
                  >
                    {pos.dir}
                  </span>
                  <span>{pos.instrument}</span>
                  <span className="text-muted-foreground">@{pos.entry}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex items-center gap-2">
          {/* GitHub Sync Status */}
          <button
            onClick={syncWithGitHub}
            disabled={isSyncing}
            className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground px-2 py-1 rounded bg-secondary/30 hover:bg-secondary border border-border/50"
            title="Pull latest scan from GitHub market-state branch"
          >
            <RefreshCw className={cn("h-3 w-3", isSyncing && "animate-spin text-primary")} />
            <span className="hidden md:inline">GitHub Runner</span>
          </button>

          <Link
            to="/journal"
            className="flex items-center gap-1 px-2 py-1 rounded bg-secondary/50 hover:bg-secondary text-foreground text-xs"
          >
            <BookOpen className="h-3 w-3" />
            <span className="hidden sm:inline">Journal</span>
          </Link>

          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            onClick={() => setSettingsOpen(true)}
            aria-label="Settings"
          >
            <Sliders className="h-3.5 w-3.5" />
          </Button>
        </div>
      </header>

      {/* Main Grid */}
      <div className="grid flex-1 grid-cols-1 md:grid-cols-12 gap-2 overflow-hidden p-2">
        {/* Left: Chart & Tape / Walls */}
        <div className="md:col-span-8 flex flex-col gap-2 overflow-hidden h-full">
          {/* Price Chart */}
          <div className="flex-[6] min-h-[300px] rounded-lg border border-border bg-card/40 overflow-hidden relative">
            <PriceChart
              candles={m.candles}
              ev={ev}
              trade={activeTrade ?? null}
            />
          </div>

          {/* Bottom Tabs: 5M Tape / Walls / Reversals / Volume Profile */}
          <div className="flex-[4] min-h-[220px] rounded-lg border border-border bg-card/40 overflow-hidden flex flex-col">
            <div className="flex items-center justify-between border-b border-border px-3 py-1 bg-secondary/20">
              <div className="flex items-center gap-2 text-xs">
                <button
                  onClick={() => setSideTab("walls")}
                  className={cn(
                    "px-2.5 py-0.5 rounded font-semibold text-[11px] transition-colors",
                    sideTab === "walls"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Walls & GEX
                </button>
                <button
                  onClick={() => setSideTab("tape")}
                  className={cn(
                    "px-2.5 py-0.5 rounded font-semibold text-[11px] transition-colors",
                    sideTab === "tape"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  5M Tape ({snapshots.length})
                </button>
                <button
                  onClick={() => setSideTab("reversals")}
                  className={cn(
                    "px-2.5 py-0.5 rounded font-semibold text-[11px] transition-colors",
                    sideTab === "reversals"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Reversal Radar
                </button>
                <button
                  onClick={() => setSideTab("profile")}
                  className={cn(
                    "px-2.5 py-0.5 rounded font-semibold text-[11px] transition-colors",
                    sideTab === "profile"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Volume Profile
                </button>
              </div>

              {sideTab === "tape" && snapshots.length > 0 && (
                <button
                  onClick={handleClearSnapshots}
                  className="text-[10px] text-muted-foreground hover:text-destructive transition-colors"
                >
                  Clear Tape
                </button>
              )}
            </div>

            <div className="flex-1 overflow-auto p-2">
              {sideTab === "walls" && (
                ev ? <WallMap ev={ev} /> : <div className="p-4 text-xs text-muted-foreground">Awaiting option chain and price data...</div>
              )}
              {sideTab === "tape" && (
                <MarketTapeTable
                  snapshots={snapshots}
                  onClear={handleClearSnapshots}
                />
              )}
              {sideTab === "reversals" && (
                ev ? <ReversalRadar ev={ev} /> : <div className="p-4 text-xs text-muted-foreground">Awaiting pattern detection...</div>
              )}
              {sideTab === "profile" && (
                auction ? (
                  <div className="flex h-full gap-4 items-center justify-around">
                    <AuctionGauge a={auction} price={currentPrice} />
                    <div className="w-1/2 max-w-sm h-full overflow-hidden">
                      <VolumeProfileLadder a={auction} price={currentPrice} />
                    </div>
                  </div>
                ) : (
                  <div className="p-4 text-xs text-muted-foreground">Awaiting session candle volume...</div>
                )
              )}
            </div>
          </div>
        </div>

        {/* Right: Desk Pulse, Tier Confluence & Trade Monitor */}
        <div className="md:col-span-4 flex flex-col gap-2 overflow-y-auto h-full">
          {/* Desk Pulse natural-language guidance */}
          {pulse && (
            <div className="rounded-lg border border-border bg-card/60 p-2.5 text-xs">
              <div className="flex items-center justify-between pb-1 border-b border-border/50 mb-1.5">
                <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">
                  Desk Pulse
                </span>
                <span
                  className={cn(
                    "px-1.5 py-0.5 rounded text-[10px] font-bold uppercase",
                    pulse.tone === "BULL"
                      ? "bg-emerald-500/20 text-emerald-400"
                      : pulse.tone === "BEAR"
                      ? "bg-rose-500/20 text-rose-400"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {pulse.tone}
                </span>
              </div>
              <p className="leading-relaxed text-foreground font-semibold text-[12px]">
                {pulse.state}
              </p>
              <p className="mt-1 leading-relaxed text-muted-foreground text-[11px]">
                {pulse.tactics}
              </p>
            </div>
          )}

          {/* Active Trade Monitor */}
          <div className="rounded-lg border border-border bg-card/40 p-2">
            <TradeMonitor trade={activeTrade ?? null} price={currentPrice} />
          </div>

          {/* 3-Tier Confluence Engine Evaluation */}
          {ev && (
            <div className="rounded-lg border border-border bg-card/40 p-2 flex-1">
              <TierPanel ev={ev} />
            </div>
          )}
        </div>
      </div>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onSave={saveSettings}
      />
    </div>
  );
}
