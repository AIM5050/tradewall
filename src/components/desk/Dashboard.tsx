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

  // Active trade resolution
  const activeTrade = useMemo(() => {
    if (runnerState?.openTrades && runnerState.openTrades[settings.instrument]) {
      return runnerState.openTrades[settings.instrument];
    }
    return trades.find(
      (t) => t.status === "OPEN" && (t.instrument ? t.instrument === settings.instrument : t.id.startsWith(tradeKey)),
    );
  }, [trades, tradeKey, settings.instrument, runnerState]);

  const allRunnerOpenTrades = Object.entries(runnerState?.openTrades ?? {});
  const currentPrice = m.ltp ?? closed.at(-1)?.c ?? 0;
  const p = ev ? deskPulse(ev) : null;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground font-mono">
      {/* Top Header */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border px-3 text-xs bg-card/60 backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-base tracking-wider text-primary">TRADEWALL</span>
            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">DESK</span>
          </div>

          <span className="text-muted-foreground">·</span>

          {/* Instrument Dropdown */}
          <div className="relative inline-block">
            <select
              aria-label="Select trading instrument"
              className="appearance-none bg-secondary/80 hover:bg-secondary text-foreground text-xs font-semibold rounded px-2.5 py-1.5 pr-7 cursor-pointer border border-border focus:outline-none focus:ring-1 focus:ring-primary"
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
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          </div>

          {/* Bold LTP of the Selected Commodity */}
          {currentPrice > 0 && (
            <div className="flex items-baseline gap-1.5 px-2.5 py-1 rounded bg-secondary/40 border border-border">
              <span className="text-muted-foreground text-[10px] font-semibold uppercase">LTP</span>
              <span className="text-sm font-bold text-foreground">
                ₹{currentPrice.toLocaleString("en-IN")}
              </span>
              {m.futSymbol && (
                <span className="text-[10px] text-muted-foreground hidden sm:inline">
                  ({m.futSymbol})
                </span>
              )}
            </div>
          )}

          {/* Active Trades Chip Ribbon */}
          {allRunnerOpenTrades.length > 0 && (
            <div className="hidden lg:flex items-center gap-2 pl-2 border-l border-border">
              <span className="text-[10px] text-muted-foreground uppercase font-bold">Active:</span>
              {allRunnerOpenTrades.map(([instId, tr]) => (
                <button
                  key={instId}
                  onClick={() => saveSettings({ ...settings, instrument: instId as any })}
                  className={cn(
                    "flex items-center gap-1.5 rounded px-2 py-0.5 text-[10px] font-bold transition border",
                    tr.dir === "BUY"
                      ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40"
                      : "bg-rose-500/20 text-rose-400 border-rose-500/40",
                    settings.instrument === instId && "ring-1 ring-primary",
                  )}
                >
                  <span>{instId}</span>
                  <span>{tr.dir}</span>
                  <span className="text-muted-foreground">@{tr.entry}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* GitHub Sync Status */}
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1 text-xs"
            onClick={syncWithGitHub}
            disabled={isSyncing}
            title="Pull latest scan from GitHub market-state branch"
          >
            <RefreshCw className={cn("h-3 w-3", isSyncing && "animate-spin text-primary")} />
            <span className="hidden sm:inline">Sync Runner</span>
          </Button>

          <Link to="/journal">
            <Button size="sm" variant="outline" className="h-8 gap-1 text-xs">
              <BookOpen className="h-3 w-3" />
              <span className="hidden sm:inline">Journal</span>
            </Button>
          </Link>

          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setSettingsOpen(true)}
            aria-label="Settings"
          >
            <Sliders className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Settings</span>
          </Button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="grid flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-12">
        {/* Left Column (9 cols on XL, 8 cols on LG): Pulse, Chart, 3-Tier Grid */}
        <div className="space-y-3 lg:col-span-8 xl:col-span-9">
          {/* 1. Left Top: Desk Pulse */}
          {p && (
            <div className="rounded-lg border border-border bg-card p-3 shadow-sm">
              <div className="flex items-center justify-between pb-1.5 border-b border-border/50 mb-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-muted-foreground uppercase">DESK PULSE</span>
                  <span className="text-[10px] text-muted-foreground">· 5M AUCTION STATE</span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded text-[10px] font-bold uppercase",
                      p.tone === "BULL"
                        ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                        : p.tone === "BEAR"
                        ? "bg-rose-500/20 text-rose-400 border border-rose-500/40"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {p.tone} · {p.state}
                  </span>
                </div>
              </div>
              <p className="text-xs text-foreground/90 leading-relaxed font-sans font-medium">
                {p.tactics}
              </p>
            </div>
          )}

          {/* 2. Left Middle: Price Chart */}
          <div className="rounded-lg border border-border bg-card p-3 shadow-sm min-h-[380px]">
            <PriceChart
              candles={m.candles}
              ev={ev}
              trade={activeTrade ?? null}
            />
          </div>

          {/* 3. Left Bottom: 3-Tier Confluence Grid (Spacious full-width view) */}
          {ev && (
            <div className="rounded-lg border border-border bg-card/60 p-3 shadow-sm">
              <TierPanel ev={ev} />
            </div>
          )}
        </div>

        {/* Right Column (3 cols on XL, 4 cols on LG): Monitor & Sidebar Tabs */}
        <div className="space-y-3 lg:col-span-4 xl:col-span-3">
          {/* Active Trade Monitor */}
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
              Walls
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
              5m Tape {snapshots.length > 0 && `(${snapshots.length})`}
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
              Radar
            </button>
          </div>

          {/* Side Panel Content */}
          {sideTab === "walls" && ev && (
            <Panel title="OPTION WALL MAP">
              <WallMap ev={ev} />
            </Panel>
          )}

          {sideTab === "profile" && (
            <div className="space-y-3">
              {auction ? (
                <>
                  <Panel title="AUCTION GAUGE">
                    <AuctionGauge a={auction} price={currentPrice} />
                  </Panel>
                  <Panel title="VOLUME PROFILE LADDER">
                    <VolumeProfileLadder a={auction} price={currentPrice} />
                  </Panel>
                </>
              ) : (
                <Panel title="AUCTION PROFILE">
                  <p className="text-xs text-muted-foreground p-3">Building session profile from closed candles...</p>
                </Panel>
              )}
            </div>
          )}

          {sideTab === "tape" && (
            <Panel
              title="5-MINUTE MARKET TAPE"
              right={
                snapshots.length > 0 ? (
                  <button
                    onClick={handleClearSnapshots}
                    className="text-[10px] text-muted-foreground hover:text-destructive transition-colors"
                  >
                    Clear
                  </button>
                ) : undefined
              }
            >
              <MarketTapeTable snapshots={snapshots} onClear={handleClearSnapshots} />
            </Panel>
          )}

          {sideTab === "reversals" && ev && (
            <Panel title="REVERSAL RADAR">
              <ReversalRadar ev={ev} />
            </Panel>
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
