import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { BookOpen, Radio, Shield, ChevronDown, Sliders } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { M5 } from "@/lib/sim";
import { evaluate, openTrade, stepTrade, deskPulse, type Trade } from "@/lib/engine";
import { useJournal, useMarket, useSettings } from "@/hooks/use-desk";
import { INSTRUMENTS, type InstrumentProfile } from "@/lib/instruments";
import { getDeskInstruments, getOpenPositions, type OpenPosition } from "@/lib/desk.functions";
import { type InstrumentRow, profileFromRow, builtinProfile } from "@/lib/instrument-row";
import { PriceChart } from "./PriceChart";
import { Panel, TierPanel, TradeMonitor, WallMap } from "./Widgets";
import { AuctionGauge, VolumeProfileLadder, useSessionAuction } from "./Auction";
import { SettingsDialog } from "./SettingsDialog";
import { MarketTapeTable } from "./MarketTapeTable";
import {
  extractMarketSnapshot,
  getLocalSnapshots,
  saveLocalSnapshot,
  type MarketTapeSnapshot,
} from "@/lib/snapshots";

export function Dashboard() {
  const [settings, saveSettings] = useSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const fnGetInsts = useServerFn(getDeskInstruments);
  const fnOpenPos = useServerFn(getOpenPositions);
  const [availableInsts, setAvailableInsts] = useState<InstrumentRow[]>([]);
  const [openPos, setOpenPos] = useState<OpenPosition[]>([]);

  useEffect(() => {
    fnGetInsts().then(setAvailableInsts).catch(() => {});
  }, [fnGetInsts]);
  useEffect(() => {
    const load = () => fnOpenPos().then(setOpenPos).catch(() => {});
    load();
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, [fnOpenPos, settings.mode]);

  const activeRow = availableInsts.find((r) => r.id === settings.instrument);
  const profile: InstrumentProfile = useMemo(() => {
    if (activeRow) return profileFromRow(activeRow);
    return builtinProfile(settings.instrument);
  }, [activeRow, settings.instrument]);

  const m = useMarket(settings, profile);

  const tradeKey = `${settings.mode}-${profile.id}-`;
  const { trades, upsert } = useJournal();
  const [alerts, setAlerts] = useState<{ t: number; text: string; kind: string }[]>([]);
  const closed = useMemo(() => m.candles.slice(0, -1), [m.candles]);
  const lastClosedT = closed.at(-1)?.t;
  const auction = useSessionAuction(closed);
  const [sideTab, setSideTab] = useState<"walls" | "profile" | "tape">("walls");
  const [snapshots, setSnapshots] = useState<MarketTapeSnapshot[]>([]);

  // Load local snapshots on instrument change
  useEffect(() => {
    setSnapshots(getLocalSnapshots(settings.instrument));
  }, [settings.instrument]);

  const ev = useMemo(
    () => (closed.length > 20 ? evaluate(closed, m.chain, profile) : null),
    [lastClosedT, m.chain.length > 0, closed.length > 20, profile.id, closed.at(-1)?.c], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Capture snapshot on each closed 5m candle
  useEffect(() => {
    if (!ev || lastClosedT == null || m.chain.length === 0) return;
    const snap = extractMarketSnapshot(settings.instrument, lastClosedT, ev);
    const updated = saveLocalSnapshot(snap);
    setSnapshots(updated);
  }, [lastClosedT, settings.instrument, ev, m.chain.length]);

  const handleClearSnapshots = () => {
    try {
      localStorage.removeItem(`mcx-desk-snapshots-${settings.instrument}`);
    } catch {}
    setSnapshots([]);
  };

  const live = settings.mode === "live";
  const active = live
    ? m.serverTrades.find((t) => t.status === "OPEN") ?? null
    : trades.find((t) => t.status === "OPEN" && !t.demo && t.id.startsWith(tradeKey)) ?? null;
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
    if (live) {
      const last = active?.log.at(-1);
      if (last && last.t >= lastClosedT)
        setAlerts((a) => [{ t: Date.now(), text: last.text, kind: last.kind }, ...a].slice(0, 30));
      return;
    }
    const c = closed.at(-1)!;
    const cur = activeRef.current;
    const alert = (text: string, kind: string) => {
      setAlerts((a) => [{ t: Date.now(), text, kind }, ...a].slice(0, 30));
      (kind === "danger" ? toast.error : kind === "success" ? toast.success : toast)(text);
    };
    if (cur) {
      const next = stepTrade(cur, c, { fvgs: ev.fvgs, cvdSlope: ev.cvdSlope, swings: ev.ms.swings });
      upsert(next);
      const last = next.log.at(-1);
      if (last && next.log.length > cur.log.length && (last.kind !== "info" || next.status === "CLOSED"))
        alert(last.text, last.kind);
    } else if (ev.signal) {
      const tr = openTrade(ev.signal, c.t);
      tr.id = `${tradeKey}${tr.id}`;
      upsert(tr);
      alert(`NEW ${ev.signal.dir} signal @ ${ev.signal.entry} · ${ev.signal.setup}`, "success");
    }
  }, [lastClosedT, ev]); // eslint-disable-line react-hooks/exhaustive-deps

  const price = m.ltp ?? ev?.price ?? 0;
  const prevClose = closed.at(-1)?.c ?? price;
  const forming = m.candles.at(-1);
  const toClose = settings.mode === "demo" ? null : forming ? Math.max(0, forming.t + M5 - Date.now()) : null;
  const tokenAge =
    settings.mode === "browser" && settings.tokenSavedAt
      ? (Date.now() - settings.tokenSavedAt) / 3600000
      : m.tokenSavedAt
      ? (Date.now() - m.tokenSavedAt) / 3600000
      : null;
  const connected = m.status === "ok";

  const instrumentOptions =
    availableInsts.length > 0
      ? availableInsts
      : Object.keys(INSTRUMENTS).map((id) => ({
          id,
          label: INSTRUMENTS[id as keyof typeof INSTRUMENTS].label,
          exchange: INSTRUMENTS[id as keyof typeof INSTRUMENTS].exchange,
        }));

  const instLabel = (id: string) =>
    availableInsts.find((r) => r.id === id)?.label ?? INSTRUMENTS[id as keyof typeof INSTRUMENTS]?.label ?? id;
  const jumpTo = (id: string) => {
    setAlerts([]);
    saveSettings({ ...settings, instrument: id as never });
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-4 border-b border-border bg-background/95 px-4 py-2 backdrop-blur">
        <div className="font-mono text-sm font-bold tracking-tight">
          {profile.label}
          <span className="text-primary">/5</span>{" "}
          <span className="font-normal text-muted-foreground">{profile.exchange} DESK</span>
        </div>

        {/* Dynamic Instrument Dropdown Selector */}
        <div className="relative flex items-center">
          <select
            value={settings.instrument}
            onChange={(e) => {
              setAlerts([]);
              saveSettings({ ...settings, instrument: e.target.value as any });
            }}
            className="h-8 cursor-pointer appearance-none rounded-md border border-border bg-card px-3 pr-8 font-mono text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          >
            {instrumentOptions.map((inst) => (
              <option key={inst.id} value={inst.id}>
                {inst.label} ({inst.exchange})
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-muted-foreground" />
        </div>

        {/* 3-Way Mode Segmented Control */}
        <div className="flex items-center rounded-md border border-border bg-card p-0.5 font-mono text-[10px]">
          {(
            [
              { id: "demo", label: "DEMO" },
              { id: "browser", label: "BROWSER" },
              { id: "live", label: "CLOUD" },
            ] as const
          ).map((modeOption) => (
            <button
              key={modeOption.id}
              type="button"
              onClick={() => {
                setAlerts([]);
                saveSettings({ ...settings, mode: modeOption.id });
              }}
              className={cn(
                "rounded px-2 py-1 font-semibold uppercase transition-colors",
                settings.mode === modeOption.id
                  ? modeOption.id === "demo"
                    ? "bg-warn/20 text-warn"
                    : modeOption.id === "browser"
                    ? "bg-bull/20 text-bull"
                    : "bg-primary/20 text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {modeOption.label}
            </button>
          ))}
        </div>

        <Button
          size="sm"
          variant="ghost"
          className="h-8 px-2 font-mono text-xs"
          onClick={() => setSettingsOpen(true)}
          title="Dhan Connection Settings"
        >
          <Sliders className="h-3.5 w-3.5" />
        </Button>

        <div className="flex items-baseline gap-2 font-mono">
          <span className="text-2xl font-bold">{price || "—"}</span>
          <span className={cn("text-xs", price - prevClose >= 0 ? "text-bull" : "text-bear")}>
            {price - prevClose >= 0 ? "+" : ""}
            {price - prevClose}
          </span>
        </div>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-2 font-mono text-[11px] text-muted-foreground">
          {openPos.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {openPos.map((p) => (
                <button
                  key={p.instrument}
                  onClick={() => jumpTo(p.instrument)}
                  title={`${p.grade} ${p.dir} · entry ${p.entry} · SL ${p.sl} · T1 ${p.t1} · T2 ${p.t2}${
                    p.lastLog ? ` — ${p.lastLog}` : ""
                  }`}
                  className={cn(
                    "flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase transition-colors",
                    p.dir === "BUY"
                      ? "border-bull/40 text-bull hover:bg-bull/10"
                      : "border-bear/40 text-bear hover:bg-bear/10",
                    p.instrument === settings.instrument && "ring-1 ring-primary/60",
                  )}
                >
                  {instLabel(p.instrument)} <span className="font-bold">{p.dir === "BUY" ? "▲" : "▼"}</span>{" "}
                  {p.ltp ?? p.entry}
                </button>
              ))}
            </div>
          )}
          <span className="flex items-center gap-1.5">
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                connected ? "animate-pulse bg-bull" : m.status === "error" ? "bg-bear" : "bg-warn",
              )}
            />
            {connected ? "CONNECTED" : m.status.toUpperCase()}
          </span>
          <span>refresh {(m.nextRefreshIn / 1000).toFixed(1)}s</span>
          {toClose != null && (
            <span>
              candle {Math.floor(toClose / 60000)}:
              {String(Math.floor((toClose % 60000) / 1000)).padStart(2, "0")}
            </span>
          )}
          {settings.mode !== "demo" && tokenAge != null && (
            <span className={tokenAge > 24 ? "text-bear" : ""}>
              token {Math.max(0, 24 - tokenAge).toFixed(1)}h left
            </span>
          )}
          <Button asChild size="sm" variant="ghost">
            <Link to="/journal">
              <BookOpen className="mr-1 h-4 w-4" />
              Journal
            </Link>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link to="/admin">
              <Shield className="mr-1 h-4 w-4" />
              Admin
            </Link>
          </Button>
        </div>
      </header>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} settings={settings} onSave={saveSettings} />

      <div
        className={cn(
          "flex items-center gap-2 border-b border-border px-4 py-2 font-mono text-xs",
          active
            ? active.dir === "BUY"
              ? "bg-bull/10 text-bull"
              : "bg-bear/10 text-bear"
            : "bg-card text-muted-foreground",
        )}
      >
        <Radio className="h-3.5 w-3.5" />
        {m.error ? (
          <span className="text-bear">{m.error}</span>
        ) : active ? (
          <>
            ACTIVE {active.dir} · entry {active.entry} · SL {active.sl} · T1 {active.t1}
            {active.t1Hit ? " ✓" : ""} · T2 {active.t2} — {active.log.at(-1)?.text}
          </>
        ) : ev ? (
          <>
            SCANNING · Bias {ev.bias.dir} · {ev.loc.ok ? `in zone (${ev.loc.label})` : "outside trade zones"} ·
            waiting for aligned 5m CHoCH/BOS + CVD
          </>
        ) : (
          "Loading market data…"
        )}
      </div>

      <main className="grid gap-3 p-3 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          {ev && <DeskPulseCard ev={ev} label={profile.label} at={lastClosedT ?? null} />}
          {auction && <AuctionGauge a={auction} price={price} />}
          <Panel
            title={`${profile.label} FUT · 5m${m.expiry ? ` · chain ${m.expiry}` : ""}`}
            right={<span className="font-mono text-[10px] text-muted-foreground">walls · 15m FVG · swings · CHoCH/BOS · CVD</span>}
          >
            <PriceChart candles={m.candles} ev={ev} trade={active} />
          </Panel>
          {ev && <TierPanel ev={ev} />}
          {ev?.signal && !active && (
            <Panel title="Fresh signal">
              <SignalCard s={ev.signal} />
            </Panel>
          )}
        </div>

        <div className="space-y-3 lg:col-span-4">
          <Panel title="Active trade monitor">
            <TradeMonitor trade={active} price={price} />
          </Panel>
          <Panel
            title={
              sideTab === "walls"
                ? "Wall map · GEX profile"
                : sideTab === "profile"
                ? "Session volume profile"
                : "5m Market Tape · Spot ±5"
            }
            right={
              <div className="flex gap-1 font-mono text-[10px]">
                {(
                  [
                    { id: "walls", label: "OI walls" },
                    { id: "profile", label: "Volume" },
                    { id: "tape", label: "5m Tape" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setSideTab(t.id)}
                    className={cn(
                      "rounded px-1.5 py-0.5",
                      sideTab === t.id
                        ? "bg-primary/20 text-primary font-bold"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            }
          >
            {sideTab === "walls" ? (
              ev ? <WallMap ev={ev} /> : <p className="text-sm text-muted-foreground">Waiting for option chain…</p>
            ) : sideTab === "profile" ? (
              auction ? <VolumeProfileLadder a={auction} price={price} /> : <p className="text-sm text-muted-foreground">Waiting for today's candles…</p>
            ) : (
              <MarketTapeTable snapshots={snapshots} onClear={handleClearSnapshots} />
            )}
          </Panel>
          <Panel title="Alerts">
            <div className="max-h-48 space-y-1 overflow-y-auto">
              {alerts.length ? (
                alerts.map((a, i) => (
                  <div
                    key={i}
                    className={cn(
                      "text-xs",
                      a.kind === "danger" && "text-bear",
                      a.kind === "success" && "text-bull",
                      a.kind === "warn" && "text-warn",
                    )}
                  >
                    <span className="mr-2 font-mono text-[10px] text-muted-foreground">
                      {new Date(a.t).toLocaleTimeString()}
                    </span>
                    {a.text}
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted-foreground">Alerts appear here as candles close.</p>
              )}
            </div>
          </Panel>
        </div>
      </main>
    </div>
  );
}

function SignalCard({ s }: { s: NonNullable<ReturnType<typeof evaluate>["signal"]> }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-sm">
        <div className="flex items-center gap-2">
          <span className={cn("text-base font-bold", s.dir === "BUY" ? "text-bull" : "text-bear")}>{s.dir}</span>
          <span
            className={cn(
              "rounded px-1.5 py-0.5 text-xs font-bold",
              s.grade?.startsWith("AAA") ? "bg-bull/20 text-bull" : "bg-primary/20 text-primary",
            )}
          >
            {s.grade}
          </span>
          <span className="text-xs text-muted-foreground">{s.confidence}% conf</span>
        </div>
        <div className="flex gap-4">
          <div>
            Entry <span className="font-bold">{s.entry}</span>
          </div>
          <div className="text-bear">SL {s.sl}</div>
          <div className="text-bull">T1 {s.t1}</div>
          <div className="text-bull">T2 {s.t2}</div>
        </div>
      </div>
      <div className="text-xs text-muted-foreground">{s.setup}</div>
      {s.evidence && s.evidence.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {s.evidence.map((ev, i) => (
            <span key={i} className="rounded bg-accent/70 px-1.5 py-0.5 font-mono text-[10px] text-accent-foreground">
              ✓ {ev}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function DeskPulseCard({
  ev,
  label,
  at,
}: {
  ev: NonNullable<ReturnType<typeof evaluate>>;
  label: string;
  at: number | null;
}) {
  const p = deskPulse(ev);
  const tone =
    p.tone === "BULL"
      ? "border-bull/40 text-bull"
      : p.tone === "BEAR"
      ? "border-bear/40 text-bear"
      : "border-border text-muted-foreground";
  return (
    <section className={cn("rounded-md border-l-4 border bg-card px-3 py-2", tone)}>
      <div className="mb-1 font-mono text-[10px] uppercase tracking-widest">
        Desk pulse · {label} 5m
        {at
          ? ` · as of ${new Date(at + M5).toLocaleTimeString("en-IN", {
              hour: "2-digit",
              minute: "2-digit",
              timeZone: "Asia/Kolkata",
            })} IST`
          : ""}
      </div>
      <p className="text-sm text-foreground">
        <span className="font-mono text-[11px] text-muted-foreground">State · </span>
        {p.state}
      </p>
      <p className="text-sm text-foreground">
        <span className="font-mono text-[11px] text-muted-foreground">Tactics · </span>
        {p.tactics}
      </p>
    </section>
  );
}
