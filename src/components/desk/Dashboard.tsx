import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { BookOpen, ChevronDown, Sliders, RefreshCw, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { evaluate, openTrade, stepTrade, deskPulse, type Trade } from "@/lib/engine";
import { useJournal, useMarket, useSettings } from "@/hooks/use-desk";
import { INSTRUMENTS, type InstrumentProfile } from "@/lib/instruments";
import { builtinProfile } from "@/lib/instrument-row";
import { PriceChart } from "./PriceChart";
import { TierPanel, TradeMonitor, WallMap } from "./Widgets";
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

export type RunnerSyncState = {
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

  const m = useMarket(settings, profile);
  const tradeKey = `${settings.mode}-${profile.id}-`;
  const { trades, upsert, mergeTrades } = useJournal();
  const [alerts, setAlerts] = useState<{ t: number; text: string; kind: string }[]>([]);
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
        setSnapshots(data.snapshots[settings.instrument] || []);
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
    if (runnerState?.snapshots?.[settings.instrument]) {
      setSnapshots(runnerState.snapshots[settings.instrument] || []);
    } else {
      setSnapshots(getLocalSnapshots(settings.instrument) || []);
    }
  }, [settings.instrument, runnerState]);

  const ev = useMemo(
    () => (closed.length > 20 ? evaluate(closed, m.chain, profile) : null),
    [lastClosedT, m.chain.length > 0, closed.length > 20, profile.id, closed.at(-1)?.c],
  );

  // Capture local snapshot if browser is open
  useEffect(() => {
    if (!ev || lastClosedT == null || m.chain.length === 0) return;
    const snap = extractMarketSnapshot(settings.instrument, lastClosedT, ev);
    const updated = saveLocalSnapshot(snap);
    if (!runnerState?.snapshots?.[settings.instrument]?.length) {
      setSnapshots(updated || []);
    }
  }, [lastClosedT, settings.instrument, ev, m.chain.length, runnerState]);

  const handleClearSnapshots = () => {
    try {
      localStorage.removeItem(`mcx-desk-snapshots-${settings.instrument}`);
    } catch {}
    setSnapshots([]);
  };

  const activeRunnerTrade = runnerState?.openTrades?.[settings.instrument] ?? null;
  const activeLocalTrade =
    trades.find((t) => t.status === "OPEN" && !t.demo && t.id.startsWith(tradeKey)) ?? null;
  const active = activeRunnerTrade ?? activeLocalTrade;

  const processed = useRef<number | null>(null);
  const activeRef = useRef<Trade | null>(active);
  activeRef.current = active;

  useEffect(() => {
    processed.current = null;
  }, [profile.id, settings.mode]);

  useEffect(() => {
    if (!ev || lastClosedT == null) return;
    if (processed.current == null) {
      processed.current = lastClosedT;
      return;
    }
    if (processed.current === lastClosedT) return;
    processed.current = lastClosedT;

    const c = closed.at(-1)!;
    const cur = activeRef.current;
    const alert = (text: string, kind: string) => {
      setAlerts((a) => [{ t: Date.now(), text, kind }, ...a].slice(0, 30));
    };

    if (cur) {
      const next = stepTrade(cur, c, { fvgs: ev.fvgs, cvdSlope: ev.cvdSlope, swings: ev.ms.swings });
      if (next !== cur) {
        upsert(next);
        const last = next.log.at(-1);
        if (last && last.t >= lastClosedT) alert(last.text, last.kind);
        if (next.status === "CLOSED") {
          toast[next.outcome === "WIN" ? "success" : "error"](
            `Trade closed: ${next.outcome} (${next.points?.toFixed(1) ?? 0} pts)`,
          );
        }
      }
      return;
    }

    if (ev.signal && settings.mode !== "browser") {
      const tr = openTrade({ ...ev.signal, instrument: profile.id }, c.t);
      tr.id = `${tradeKey}${tr.id}`;
      upsert(tr);
      alert(`Entered ${tr.dir} (${tr.grade} ${tr.confidence}%)`, "fill");
      toast.info(`New signal: ${tr.dir} ${tr.instrument} (${tr.grade})`);
    }
  }, [lastClosedT, ev, closed, profile.id, tradeKey, upsert, settings.mode]);

  const p = ev ? deskPulse(ev) : null;
  const enabledIds = ["CRUDEOIL", "NIFTY", "BANKNIFTY", "GOLDM", "SILVERM", "NATURALGAS", "COPPER"];
  const allRunnerOpenTrades = Object.entries(runnerState?.openTrades ?? {});
  const currentPrice = m.ltp ?? closed.at(-1)?.c ?? 0;

  // Prices for all commodities (from current feed or runner's latest snapshot)
  const commodityPrices = useMemo(() => {
    const prices: Record<string, number | null> = {};
    for (const id of enabledIds) {
      if (id === settings.instrument && currentPrice > 0) {
        prices[id] = currentPrice;
      } else {
        const runnerSnap = runnerState?.snapshots?.[id]?.at(-1);
        if (runnerSnap?.price) {
          prices[id] = runnerSnap.price;
        } else {
          const localSnap = getLocalSnapshots(id)?.at(-1);
          prices[id] = localSnap?.price ?? null;
        }
      }
    }
    return prices;
  }, [settings.instrument, currentPrice, runnerState]);

  // Session day high & low for active commodity
  const sessionHigh = closed.length ? Math.max(...closed.map((c) => c.h)) : currentPrice;
  const sessionLow = closed.length ? Math.min(...closed.map((c) => c.l)) : currentPrice;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur px-4 py-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="font-mono text-base font-black tracking-tight text-foreground">TRADEWALL</span>
              <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">DESK</span>
            </div>

            {/* Instrument Dropdown with Live Price */}
            <div className="relative">
              <select
                value={settings.instrument}
                onChange={(e) => saveSettings({ ...settings, instrument: e.target.value as any })}
                className="appearance-none rounded border border-border bg-background px-3 py-1 pr-7 font-mono text-xs font-semibold text-foreground hover:bg-muted cursor-pointer"
              >
                {enabledIds.map((id) => {
                  const inst = INSTRUMENTS[id as keyof typeof INSTRUMENTS];
                  const price = commodityPrices[id];
                  return (
                    <option key={id} value={id}>
                      {inst?.label ?? id} {price ? `(₹${price.toLocaleString("en-IN")})` : ""}
                    </option>
                  );
                })}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            </div>

            {/* Prominent Active Commodity LTP Display */}
            {currentPrice > 0 && (
              <div className="flex items-center gap-2 rounded bg-muted/50 border border-border/80 px-2.5 py-0.5 font-mono">
                <span className="text-xs font-bold text-foreground">
                  ₹{currentPrice.toLocaleString("en-IN", { minimumFractionDigits: currentPrice < 1000 ? 2 : 1, maximumFractionDigits: 2 })}
                </span>
                <span className="text-[10px] text-muted-foreground hidden sm:inline">
                  H: {sessionHigh} · L: {sessionLow}
                </span>
              </div>
            )}

            {/* Mode Indicator */}
            <span
              className={cn(
                "rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider",
                settings.mode === "browser"
                  ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                  : settings.mode === "live"
                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {settings.mode === "browser" ? "Browser Direct" : settings.mode === "live" ? "Cloud Sync" : "Demo"}
            </span>

            {/* Runner Open Trades Ribbon */}
            {allRunnerOpenTrades.length > 0 && (
              <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-border">
                <span className="font-mono text-[10px] text-muted-foreground">RUNNER:</span>
                {allRunnerOpenTrades.map(([instId, tr]) => (
                  <button
                    key={instId}
                    onClick={() => saveSettings({ ...settings, instrument: instId as any })}
                    className={cn(
                      "flex items-center gap-1.5 rounded px-2 py-0.5 font-mono text-[10px] font-bold transition",
                      tr.dir === "BUY"
                        ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                        : "bg-rose-500/20 text-rose-400 border border-rose-500/40",
                      settings.instrument === instId && "ring-1 ring-primary"
                    )}
                  >
                    <span>{instId}</span>
                    <span>{tr.dir}</span>
                    <span>@{tr.entry}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1 font-mono text-xs"
              onClick={syncWithGitHub}
              disabled={isSyncing}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", isSyncing && "animate-spin")} />
              <span className="hidden sm:inline">Sync Runner</span>
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 font-mono text-xs border-border bg-background hover:bg-muted"
              onClick={() => setSettingsOpen(true)}
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>Settings</span>
            </Button>

            <Link to="/journal">
              <Button size="sm" variant="outline" className="h-8 gap-1.5 font-mono text-xs">
                <BookOpen className="h-3.5 w-3.5" />
                <span>Journal</span>
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* ALL COMMODITIES & INSTRUMENTS TICKER RIBBON (LTP BAR) */}
      <div className="border-b border-border bg-card/60 backdrop-blur px-4 py-1.5 overflow-x-auto scrollbar-none">
        <div className="flex items-center gap-2 min-w-max">
          <span className="flex items-center gap-1 text-[10px] font-mono text-muted-foreground uppercase font-bold mr-1">
            <TrendingUp className="h-3 w-3 text-primary" />
            LTP:
          </span>
          {enabledIds.map((id) => {
            const inst = INSTRUMENTS[id as keyof typeof INSTRUMENTS];
            const price = commodityPrices[id];
            const isSelected = settings.instrument === id;
            const hasTrade = runnerState?.openTrades?.[id];

            return (
              <button
                key={id}
                onClick={() => saveSettings({ ...settings, instrument: id as any })}
                className={cn(
                  "flex items-center gap-2 rounded px-2.5 py-1 font-mono text-xs transition border cursor-pointer",
                  isSelected
                    ? "bg-primary/15 text-primary border-primary/50 font-bold shadow-sm"
                    : "bg-background/80 text-foreground border-border hover:bg-muted/80"
                )}
              >
                <span className="text-[11px] font-semibold">{inst?.label ?? id}</span>
                <span className="font-bold">
                  {price != null
                    ? `₹${price.toLocaleString("en-IN", { minimumFractionDigits: price < 1000 ? 2 : 1, maximumFractionDigits: 2 })}`
                    : "—"}
                </span>
                {hasTrade && (
                  <span
                    className={cn(
                      "rounded px-1 text-[9px] font-bold uppercase",
                      hasTrade.dir === "BUY" ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400"
                    )}
                  >
                    {hasTrade.dir}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Workspace */}
      <div className="grid flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8 xl:col-span-9">
          {p && (
            <div className="rounded-lg border border-border bg-card p-3 shadow-sm">
              <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-border/50">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-muted-foreground uppercase">DESK PULSE</span>
                  <span className="font-mono text-[10px] text-muted-foreground">· 5M AUCTION STATE</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold">{p.state}</span>
                  <span className="rounded bg-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground">
                    {p.tactics}
                  </span>
                </div>
              </div>
              {p.context && <p className="font-sans text-xs text-foreground/90">{p.context}</p>}
            </div>
          )}

          <div className="rounded-lg border border-border bg-card p-3 shadow-sm">
            <PriceChart candles={m.candles} ev={ev} trade={active} />
          </div>

          {ev && (
            <div className="grid grid-cols-1 gap-3">
              <TierPanel ev={ev} />
            </div>
          )}
        </div>

        <div className="space-y-3 lg:col-span-4 xl:col-span-3">
          <TradeMonitor trade={active} price={currentPrice} />

          <div className="flex rounded-md border border-border bg-muted/40 p-0.5">
            <button
              onClick={() => setSideTab("walls")}
              className={cn(
                "flex-1 rounded py-1 font-mono text-xs font-bold transition",
                sideTab === "walls"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Walls
            </button>
            <button
              onClick={() => setSideTab("profile")}
              className={cn(
                "flex-1 rounded py-1 font-mono text-xs font-bold transition",
                sideTab === "profile"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Auction
            </button>
            <button
              onClick={() => setSideTab("tape")}
              className={cn(
                "flex-1 rounded py-1 font-mono text-xs font-bold transition",
                sideTab === "tape"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              5M Tape
            </button>
            <button
              onClick={() => setSideTab("reversals")}
              className={cn(
                "flex-1 rounded py-1 font-mono text-xs font-bold transition",
                sideTab === "reversals"
                  ? "bg-background text-primary shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Reversals ⚡
            </button>
          </div>

          {sideTab === "walls" && ev && <WallMap ev={ev} />}
          {sideTab === "profile" && (
            <div className="space-y-3">
              <AuctionGauge a={auction} price={currentPrice} />
              <VolumeProfileLadder a={auction} price={currentPrice} />
            </div>
          )}
          {sideTab === "tape" && (
            <MarketTapeTable
              snapshots={snapshots}
              instrument={settings.instrument}
              onClear={handleClearSnapshots}
            />
          )}
          {sideTab === "reversals" && ev && <ReversalRadar ev={ev} />}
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
