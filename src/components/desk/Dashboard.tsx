import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { BookOpen, Radio, Settings as Gear, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { M5 } from "@/lib/sim";
import { evaluate, openTrade, stepTrade, type Trade } from "@/lib/engine";
import { useJournal, useMarket, useSettings } from "@/hooks/use-desk";
import { INSTRUMENTS, type InstrumentId } from "@/lib/instruments";
import { PriceChart } from "./PriceChart";
import { Panel, TierPanel, TradeMonitor, WallMap } from "./Widgets";
import { SettingsDialog } from "./SettingsDialog";

export function Dashboard() {
  const [settings, saveSettings] = useSettings();
  const m = useMarket(settings);
  const profile = INSTRUMENTS[settings.instrument] ?? INSTRUMENTS.CRUDEOIL;
  const tradeKey = `${settings.mode}-${profile.id}-`;
  const { trades, upsert } = useJournal();
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState<{ t: number; text: string; kind: string }[]>([]);
  const closed = useMemo(() => m.candles.slice(0, -1), [m.candles]);
  const lastClosedT = closed.at(-1)?.t;
  const ev = useMemo(() => (closed.length > 20 ? evaluate(closed, m.chain, profile) : null), [lastClosedT, m.chain.length > 0, closed.length > 20, profile.id, closed.at(-1)?.c]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = settings.mode === "live";
  const active = live
    ? m.serverTrades.find((t) => t.status === "OPEN") ?? null
    : trades.find((t) => t.status === "OPEN" && !!t.demo === false && t.id.startsWith(tradeKey)) ?? null;
  const processed = useRef<number | null>(null);
  const activeRef = useRef<Trade | null>(active);
  activeRef.current = active;

  useEffect(() => { processed.current = null; }, [profile.id, settings.mode]);
  useEffect(() => {
    if (!ev || lastClosedT == null) return;
    if (processed.current == null) { processed.current = lastClosedT; return; } // don't trade on history load
    if (processed.current === lastClosedT) return;
    processed.current = lastClosedT;
    if (live) {
      // Server job owns live trades; just surface what it recorded.
      const last = active?.log.at(-1);
      if (last && last.t >= lastClosedT) setAlerts((a) => [{ t: Date.now(), text: last.text, kind: last.kind }, ...a].slice(0, 30));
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
      if (last && next.log.length > cur.log.length && (last.kind !== "info" || next.status === "CLOSED")) alert(last.text, last.kind);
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
  const tokenAge = m.tokenSavedAt ? (Date.now() - m.tokenSavedAt) / 3600000 : null;
  const connected = m.status === "ok";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-4 border-b border-border bg-background/95 px-4 py-2 backdrop-blur">
        <div className="font-mono text-sm font-bold tracking-tight">{profile.id === "NIFTY" ? "NIFTY" : "CRUDE"}<span className="text-primary">/5</span> <span className="text-muted-foreground font-normal">{profile.exchange} DESK</span></div>
        <div role="tablist" aria-label="Instrument" className="flex rounded-md border border-border p-0.5 font-mono text-[11px]">
          {(Object.keys(INSTRUMENTS) as InstrumentId[]).map((id) => (
            <button key={id} role="tab" aria-selected={profile.id === id}
              onClick={() => { if (id !== profile.id) { setAlerts([]); saveSettings({ ...settings, instrument: id }); } }}
              className={cn("rounded px-2.5 py-1 transition-colors", profile.id === id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              {INSTRUMENTS[id].label} <span className="opacity-60">{INSTRUMENTS[id].exchange}</span>
            </button>
          ))}
        </div>
        <span className={cn("rounded px-2 py-0.5 font-mono text-[10px] uppercase", settings.mode === "demo" ? "bg-warn/15 text-warn" : "bg-primary/15 text-primary")}>{settings.mode === "demo" ? "Simulation" : "Live · Dhan"}</span>
        <div className="flex items-baseline gap-2 font-mono">
          <span className="text-2xl font-bold">{price || "—"}</span>
          <span className={cn("text-xs", price - prevClose >= 0 ? "text-bull" : "text-bear")}>{price - prevClose >= 0 ? "+" : ""}{price - prevClose}</span>
        </div>
        <div className="ml-auto flex items-center gap-4 font-mono text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5"><span className={cn("h-2 w-2 rounded-full", connected ? "bg-bull animate-pulse" : m.status === "error" ? "bg-bear" : "bg-warn")} />{connected ? "CONNECTED" : m.status.toUpperCase()}</span>
          <span>refresh {(m.nextRefreshIn / 1000).toFixed(1)}s</span>
          {toClose != null && <span>candle {Math.floor(toClose / 60000)}:{String(Math.floor((toClose % 60000) / 1000)).padStart(2, "0")}</span>}
          {settings.mode === "live" && tokenAge != null && <span className={tokenAge > 24 ? "text-bear" : ""}>token {Math.max(0, 24 - tokenAge).toFixed(1)}h left</span>}
          <Button asChild size="sm" variant="ghost"><Link to="/journal"><BookOpen className="h-4 w-4" />Journal</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link to="/admin"><Shield className="h-4 w-4" />Admin</Link></Button>
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Gear className="h-4 w-4" />Settings</Button>

        </div>
      </header>

      <div className={cn("flex items-center gap-2 border-b border-border px-4 py-2 font-mono text-xs",
        active ? (active.dir === "BUY" ? "bg-bull/10 text-bull" : "bg-bear/10 text-bear") : "bg-card text-muted-foreground")}>
        <Radio className="h-3.5 w-3.5" />
        {m.error ? <span className="text-bear">{m.error}</span>
          : active ? <>ACTIVE {active.dir} · entry {active.entry} · SL {active.sl} · T1 {active.t1}{active.t1Hit ? " ✓" : ""} · T2 {active.t2} — {active.log.at(-1)?.text}</>
          : ev ? <>SCANNING · Bias {ev.bias.dir} · {ev.loc.ok ? `in zone (${ev.loc.label})` : "outside trade zones"} · waiting for aligned 5m CHoCH/BOS + CVD</>
          : "Loading market data…"}
      </div>

      <main className="grid gap-3 p-3 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          <Panel title={`${profile.label} FUT · 5m${m.expiry ? ` · chain ${m.expiry}` : ""}`} right={<span className="font-mono text-[10px] text-muted-foreground">walls · 15m FVG · swings · CHoCH/BOS · CVD</span>}>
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
          <Panel title="Active trade monitor"><TradeMonitor trade={active} price={price} /></Panel>
          <Panel title="Wall map · GEX profile">{ev ? <WallMap ev={ev} /> : <p className="text-sm text-muted-foreground">Waiting for option chain…</p>}</Panel>
          <Panel title="Alerts">
            <div className="max-h-48 space-y-1 overflow-y-auto">
              {alerts.length ? alerts.map((a, i) => (
                <div key={i} className={cn("text-xs", a.kind === "danger" && "text-bear", a.kind === "success" && "text-bull", a.kind === "warn" && "text-warn")}>
                  <span className="mr-2 font-mono text-[10px] text-muted-foreground">{new Date(a.t).toLocaleTimeString()}</span>{a.text}
                </div>
              )) : <p className="text-xs text-muted-foreground">Alerts appear here as candles close.</p>}
            </div>
          </Panel>
        </div>
      </main>
      <SettingsDialog open={open} onOpenChange={setOpen} settings={settings} onSave={saveSettings} />
    </div>
  );
}

function SignalCard({ s }: { s: NonNullable<ReturnType<typeof evaluate>["signal"]> }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-sm">
        <div className="flex items-center gap-2">
          <span className={cn("text-base font-bold", s.dir === "BUY" ? "text-bull" : "text-bear")}>{s.dir}</span>
          <span className={cn("rounded px-1.5 py-0.5 text-xs font-bold", s.grade === "AAA" ? "bg-bull/20 text-bull" : "bg-primary/20 text-primary")}>
            {s.grade}
          </span>
          <span className="text-xs text-muted-foreground">{s.confidence}% conf</span>
        </div>
        <div className="flex gap-4">
          <div>Entry <span className="font-bold">{s.entry}</span></div>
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

