import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { useState, useEffect } from "react";
import { createFileRoute, ClientOnly, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ArrowLeft,
  Shield,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Send,
  Search,
  Sliders,
  Layers,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Panel } from "@/components/desk/Widgets";
import {
  adminLoad,
  adminSave,
  adminSaveInstrument,
  adminDeleteInstrument,
  adminTestDhan,
  adminLookup,
  adminTelegramChats,
  adminTelegramTest,
  adminRunSync,
} from "@/lib/desk.functions";
import { type InstrumentRow, type EngineFlags, DEFAULT_FLAGS } from "@/lib/instrument-row";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Desk Administration · TradeWall" },
      { name: "description", content: "DhanHQ credentials, Telegram trade alerts, dynamic instruments, and engine calibration." },
      { property: "og:title", content: "Desk Administration · TradeWall" },
      { property: "og:description", content: "DhanHQ credentials, Telegram trade alerts, dynamic instruments, and engine calibration." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => (
    <ClientOnly fallback={<div className="min-h-screen bg-background" />}>
      <AdminPage />
    </ClientOnly>
  ),
});

function AdminPage() {
  const fnLoad = useServerFn(adminLoad);
  const fnSave = useServerFn(adminSave);
  const fnSaveInst = useServerFn(adminSaveInstrument);
  const fnDeleteInst = useServerFn(adminDeleteInstrument);
  const fnTestDhan = useServerFn(adminTestDhan);
  const fnLookup = useServerFn(adminLookup);
  const fnTgChats = useServerFn(adminTelegramChats);
  const fnTgTest = useServerFn(adminTelegramTest);
  const fnSync = useServerFn(adminRunSync);

  const [pin, setPin] = useState(() => (typeof window !== "undefined" ? sessionStorage.getItem("tradewall_admin_pin") ?? "" : ""));
  const [unlocked, setUnlocked] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // Form State
  const [clientId, setClientId] = useState("");
  const [token, setToken] = useState("");
  const [hasToken, setHasToken] = useState(false);
  const [tokenSavedAt, setTokenSavedAt] = useState<string | null>(null);
  const [crudeFutId, setCrudeFutId] = useState("");
  const [crudeFutSymbol, setCrudeFutSymbol] = useState("");
  const [niftyFutId, setNiftyFutId] = useState("");
  const [niftyFutSymbol, setNiftyFutSymbol] = useState("");
  const [telegramChatId, setTelegramChatId] = useState("");
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [paused, setPaused] = useState<string | null>(null);
  const [discoveredChats, setDiscoveredChats] = useState<Array<{ id: string; name: string }>>([]);

  // Engine Calibration Flags
  const [engineFlags, setEngineFlags] = useState<EngineFlags>(DEFAULT_FLAGS);

  // Dynamic Instruments
  const [instruments, setInstruments] = useState<InstrumentRow[]>([]);
  const [newInstId, setNewInstId] = useState("");
  const [newInstLabel, setNewInstLabel] = useState("");
  const [newInstExch, setNewInstExch] = useState<"MCX" | "NSE">("MCX");

  const loadConfig = async (currentPin: string) => {
    setBusy("load");
    try {
      const data = await fnLoad({ data: { pin: currentPin } });
      setClientId(data.clientId ?? "");
      setHasToken(data.hasToken);
      setTokenSavedAt(data.tokenSavedAt);
      setCrudeFutId(data.crudeFutId ?? "");
      setCrudeFutSymbol(data.crudeFutSymbol ?? "");
      setNiftyFutId(data.niftyFutId ?? "");
      setNiftyFutSymbol(data.niftyFutSymbol ?? "");
      setTelegramChatId(data.telegramChatId ?? "");
      setAlertsEnabled(data.alertsEnabled);
      setPaused(data.paused);
      if (data.engineFlags) setEngineFlags(data.engineFlags);
      if (data.instruments) setInstruments(data.instruments);
      setUnlocked(true);
      sessionStorage.setItem("tradewall_admin_pin", currentPin);
      toast.success("Admin unlocked");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Unlock failed");
      setUnlocked(false);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (pin && !unlocked) {
      loadConfig(pin);
    }
  }, []);

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) { toast.error("Enter your Admin PIN"); return; }
    loadConfig(pin.trim());
  };

  const handleSave = async () => {
    setBusy("save");
    try {
      await fnSave({
        data: {
          pin,
          clientId,
          token: token.trim() || undefined,
          crudeFutId,
          crudeFutSymbol,
          niftyFutId,
          niftyFutSymbol,
          telegramChatId,
          alertsEnabled,
          engineFlags,
        },
      });
      toast.success("Settings & engine flags saved to database");
      setToken("");
      loadConfig(pin);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(null);
    }
  };

  const handleToggleInst = async (inst: InstrumentRow) => {
    try {
      await fnSaveInst({
        data: {
          pin,
          row: { ...inst, enabled: !inst.enabled },
        },
      });
      toast.success(`${inst.label} ${!inst.enabled ? "enabled" : "disabled"}`);
      loadConfig(pin);
    } catch (e) {
      toast.error("Failed to update instrument");
    }
  };

  const handleDeleteInst = async (inst: InstrumentRow) => {
    if (!window.confirm(`Remove ${inst.label} from the desk? Background scanning for it stops immediately.`)) return;
    setBusy(`delete-${inst.id}`);
    try {
      await fnDeleteInst({ data: { pin, id: inst.id } });
      toast.success(`${inst.label} removed`);
      loadConfig(pin);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to remove instrument");
    } finally {
      setBusy(null);
    }
  };

  const handleLookupScrip = async (instId: string) => {
    setBusy(`lookup-${instId}`);
    try {
      const res = await fnLookup({ data: { pin, instrument: instId } });
      const inst = instruments.find((i) => i.id === instId);
      if (inst) {
        await fnSaveInst({
          data: {
            pin,
            row: {
              ...inst,
              fut_id: res.securityId,
              fut_symbol: `${res.symbol} (exp ${res.expiry?.slice(0, 10)})`,
            },
          },
        });
        toast.success(`Found and linked ${res.symbol} (${res.securityId})`);
        loadConfig(pin);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Scrip lookup failed");
    } finally {
      setBusy(null);
    }
  };

  const handleAddInstrument = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = newInstId.trim().toUpperCase();
    if (!id) { toast.error("Enter instrument ID"); return; }
    const isMcx = newInstExch === "MCX";

    // Commodity-aware presets based on underlying price scales
    const isGold = id.startsWith("GOLD");
    const isSilver = id.startsWith("SILVER");
    const isNg = id.includes("NATURAL") || id.includes("NG");
    const isCopper = id.includes("COPPER");

    const lot = !isMcx ? 75 : isNg ? 1250 : isCopper ? 2500 : isSilver ? 5 : isGold ? 10 : 100;
    const wallZone = !isMcx ? 40 : isNg ? 2.0 : isCopper ? 2.5 : isSilver ? 180 : isGold ? 120 : 20;
    const slBuffer = !isMcx ? 5 : isNg ? 0.2 : isCopper ? 0.3 : isSilver ? 15 : isGold ? 10 : 2;
    const minRisk = !isMcx ? 15 : isNg ? 0.8 : isCopper ? 1.0 : isSilver ? 40 : isGold ? 30 : 4;
    const maxRisk = !isMcx ? 120 : isNg ? 4.5 : isCopper ? 6.0 : isSilver ? 350 : isGold ? 250 : 60;
    const maxPainBand = !isMcx ? 25 : isNg ? 1.5 : isCopper ? 2.0 : isSilver ? 150 : isGold ? 100 : 10;
    const retestBand = !isMcx ? 12 : isNg ? 0.4 : isCopper ? 0.6 : isSilver ? 35 : isGold ? 25 : 5;
    const wallMapRange = !isMcx ? 600 : isNg ? 25 : isCopper ? 35 : isSilver ? 3000 : isGold ? 2500 : 350;

    const preset: Partial<InstrumentRow> = {
      id,
      label: newInstLabel.trim().toUpperCase() || id,
      exchange: newInstExch,
      enabled: true,
      sort_order: (instruments.length + 1) * 10,
      fut_segment: isMcx ? "MCX_COMM" : "NSE_FNO",
      fut_instrument: isMcx ? "FUTCOM" : "FUTIDX",
      scrip_exch: newInstExch,
      symbol_prefix: `${id}-`,
      chain_underlying_scrip: isMcx ? "FUT" : "13",
      chain_underlying_seg: isMcx ? "MCX_COMM" : "IDX_I",
      spot_seg: isMcx ? null : "IDX_I",
      spot_id: isMcx ? null : 13,
      wall_zone: wallZone,
      sl_buffer: slBuffer,
      min_risk: minRisk,
      max_risk: maxRisk,
      max_pain_band: maxPainBand,
      wall_oi_band: isMcx ? (isNg ? 5 : isCopper ? 5 : isSilver || isGold ? 250 : 50) : 100,
      overlap_band: isMcx ? (isNg ? 5 : isCopper ? 5 : isSilver || isGold ? 250 : 50) : 100,
      retest_band: retestBand,
      lot,
      wall_map_range: wallMapRange,
      session_open_min: isMcx ? 540 : 555,
      session_start: isMcx ? 540 : 555,
      session_end: isMcx ? 1415 : 935,
      sim_base: isMcx ? (isNg ? 220 : isCopper ? 850 : isSilver ? 92000 : isGold ? 138000 : 5920) : 24500,
      sim_scale: isMcx ? 1 : 3,
      hours: isMcx ? "9:00 AM – 11:30 PM IST" : "9:15 AM – 3:30 PM IST",
    };
    try {
      await fnSaveInst({ data: { pin, row: preset as any } });
      toast.success(`Added ${id} to active instruments`);
      setNewInstId("");
      setNewInstLabel("");
      loadConfig(pin);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to add instrument");
    }
  };


  const handleTestDhan = async () => {
    setBusy("test-dhan");
    try {
      await fnTestDhan({ data: { pin } });
      toast.success("Dhan connection confirmed OK");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Dhan test failed");
    } finally {
      setBusy(null);
    }
  };

  const handleFindChats = async () => {
    setBusy("find-chats");
    try {
      const chats = await fnTgChats({ data: { pin } });
      setDiscoveredChats(chats);
      if (chats.length === 0) {
        toast.info("No chats found. Open your Telegram bot and send /start first.");
      } else {
        toast.success(`Found ${chats.length} chat(s)`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Telegram chat lookup failed");
    } finally {
      setBusy(null);
    }
  };

  const handleTestTg = async () => {
    if (!telegramChatId.trim()) { toast.error("Enter a Telegram Chat ID first"); return; }
    setBusy("test-tg");
    try {
      await fnTgTest({ data: { pin, chatId: telegramChatId.trim() } });
      toast.success("Test alert sent to Telegram");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to send Telegram test alert");
    } finally {
      setBusy(null);
    }
  };

  const handleManualSync = async () => {
    setBusy("sync");
    try {
      const res = await fnSync({ data: { pin } });
      toast.success(`Background sync ran: ${JSON.stringify(res)}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setBusy(null);
    }
  };

  const tokenAgeHours = tokenSavedAt ? (Date.now() - new Date(tokenSavedAt).getTime()) / 3600000 : null;

  return (
    <div className="min-h-screen bg-background p-4 text-foreground">
      <header className="mb-6 flex items-center gap-3 border-b border-border pb-3">
        <Button asChild size="sm" variant="ghost">
          <Link to="/">
            <ArrowLeft className="h-4 w-4" /> Desk
          </Link>
        </Button>
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-primary" />
          <h1 className="font-mono text-lg font-bold">TradeWall Administration</h1>
        </div>
        <div className="ml-auto flex items-center gap-2 font-mono text-xs text-muted-foreground">
          <span>Server Feed & Background Sync</span>
        </div>
      </header>

      {!unlocked ? (
        <div className="mx-auto max-w-sm pt-12">
          <Panel title="Admin Authentication">
            <form onSubmit={handleUnlock} className="space-y-4 p-2">
              <p className="text-xs text-muted-foreground">
                Enter your <code className="text-foreground">ADMIN_PIN</code> to configure Dhan credentials, instruments, and engine calibration.
              </p>
              <div className="space-y-1.5">
                <Label>Admin PIN</Label>
                <Input
                  type="password"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="Enter PIN"
                  className="font-mono"
                  autoFocus
                />
              </div>
              <Button type="submit" className="w-full" disabled={busy === "load"}>
                {busy === "load" ? "Verifying…" : "Unlock Administration"}
              </Button>
            </form>
          </Panel>
        </div>
      ) : (
        <div className="mx-auto max-w-3xl space-y-6">
          {/* Status Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3 font-mono text-xs">
            <div className="flex items-center gap-2">
              {hasToken ? <CheckCircle2 className="h-4 w-4 text-bull" /> : <AlertCircle className="h-4 w-4 text-bear" />}
              <span>Token: {hasToken ? "Stored on Server" : "Missing"}</span>
              {tokenAgeHours != null && (
                <span className={tokenAgeHours > 24 ? "font-bold text-bear" : "text-muted-foreground"}>
                  ({tokenAgeHours.toFixed(1)}h old{tokenAgeHours > 24 ? " · EXPIRED" : ""})
                </span>
              )}
            </div>
            {paused && (
              <div className="flex items-center gap-1.5 text-warn">
                <AlertCircle className="h-3.5 w-3.5" />
                <span>Paused: {paused}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={handleTestDhan} disabled={!hasToken || busy === "test-dhan"}>
                {busy === "test-dhan" ? "Testing…" : "Test Dhan Feed"}
              </Button>
              <Button size="sm" variant="secondary" onClick={handleManualSync} disabled={busy === "sync"}>
                <RefreshCw className={`mr-1 h-3.5 w-3.5 ${busy === "sync" ? "animate-spin" : ""}`} />
                Run Sync Now
              </Button>
            </div>
          </div>

          {/* 1. DhanHQ Credentials */}
          <Panel title="1. DhanHQ v2 Credentials (Shared Server Feed)">
            <div className="space-y-3 p-1">
              <div className="space-y-1">
                <Label>Client ID</Label>
                <Input
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="1000000001"
                  className="font-mono text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label>24-Hour Access Token</Label>
                <Input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={hasToken ? "•••••••••••••••• (Leave blank to keep existing)" : "Paste fresh JWT token"}
                  className="font-mono text-sm"
                />
                <span className="text-[11px] text-muted-foreground">
                  Paste here once daily. Server worker uses this to fetch 5m candles and option chains every 5 minutes.
                </span>
              </div>
            </div>
          </Panel>

          {/* 2. Dynamic Instruments Manager */}
          <Panel title="2. Dynamic Instruments Manager (Active Commodities & Indices)">
            <div className="space-y-4 p-1">
              <div className="space-y-2">
                {instruments.map((inst) => (
                  <div key={inst.id} className="flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-card p-3 font-mono text-xs">
                    <div className="flex items-center gap-3">
                      <Switch checked={inst.enabled} onCheckedChange={() => handleToggleInst(inst)} />
                      <div>
                        <div className="flex items-center gap-1.5 font-bold">
                          <span>{inst.label}</span>
                          <span className="rounded bg-accent/60 px-1.5 py-0.2 text-[10px] text-muted-foreground">{inst.exchange}</span>
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Scrip: <span className="text-foreground">{inst.fut_id || "Not Linked"}</span> {inst.fut_symbol && `(${inst.fut_symbol})`}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleLookupScrip(inst.id)}
                        disabled={busy === `lookup-${inst.id}`}
                      >
                        <Search className="mr-1 h-3 w-3" /> Auto Scrip
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${inst.label}`}
                        onClick={() => handleDeleteInst(inst)}
                        disabled={busy === `delete-${inst.id}`}
                        className="text-bear hover:text-bear"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Add New Commodity / Index Form */}
              <form onSubmit={handleAddInstrument} className="rounded border border-dashed border-border p-3">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-bold">
                  <Plus className="h-3.5 w-3.5 text-primary" />
                  <span>Onboard New Commodity or Index</span>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Symbol / ID</Label>
                    <Input
                      value={newInstId}
                      onChange={(e) => setNewInstId(e.target.value)}
                      placeholder="e.g. GOLD or NATURALGAS"
                      className="h-8 w-44 font-mono text-xs uppercase"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Display Label</Label>
                    <Input
                      value={newInstLabel}
                      onChange={(e) => setNewInstLabel(e.target.value)}
                      placeholder="e.g. GOLD"
                      className="h-8 w-36 font-mono text-xs uppercase"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Exchange</Label>
                    <select
                      value={newInstExch}
                      onChange={(e) => setNewInstExch(e.target.value as "MCX" | "NSE")}
                      className="h-8 rounded-md border border-border bg-card px-2 font-mono text-xs"
                    >
                      <option value="MCX">MCX (Commodities)</option>
                      <option value="NSE">NSE (Indices/FNO)</option>
                    </select>
                  </div>
                  <Button type="submit" size="sm" variant="secondary">
                    Add Instrument
                  </Button>
                </div>
              </form>
            </div>
          </Panel>
          {/* 2B. Read-Only Instrument Calibration Matrix */}
          <Panel title="Active Instrument Calibration Matrix (Engine Parameters)">
            <div className="space-y-2 p-1">
              <p className="text-xs text-muted-foreground">
                Read-only baseline thresholds loaded from database for each active commodity and index. The engine references these parameters when calculating wall proximity, structural stop loss, and trade validation.
              </p>

              <div className="rounded-md border border-border overflow-x-auto bg-card">
                <Table className="font-mono text-xs">
                  <TableHeader>
                    <TableRow className="border-border hover:bg-transparent">
                      <TableHead className="w-[120px] font-bold text-foreground">Instrument</TableHead>
                      <TableHead className="font-bold text-foreground">Exch / Lot</TableHead>
                      <TableHead className="font-bold text-foreground" title="Proximity to call/put wall to qualify as 'At Wall'">Wall Zone</TableHead>
                      <TableHead className="font-bold text-foreground" title="Tolerance to confirm retest bounce/rejection">Retest Band</TableHead>
                      <TableHead className="font-bold text-foreground" title="Structural buffer added beyond the pivot for SL">SL Buffer</TableHead>
                      <TableHead className="font-bold text-foreground" title="Hard risk boundaries in points">Min / Max Risk</TableHead>
                      <TableHead className="font-bold text-foreground" title="Neutral dead-zone around Max Pain">Max Pain Band</TableHead>
                      <TableHead className="font-bold text-foreground" title="Threshold where Call Wall and Put Wall compress">Overlap Band</TableHead>
                      <TableHead className="font-bold text-foreground">Session Window</TableHead>
                      <TableHead className="font-bold text-foreground">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {instruments.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={10} className="text-center py-4 text-muted-foreground">
                          No instruments configured.
                        </TableCell>
                      </TableRow>
                    ) : (
                      instruments.map((inst) => (
                        <TableRow key={inst.id} className="border-border hover:bg-accent/40">
                          <TableCell className="font-bold">
                            <div>{inst.label}</div>
                            <div className="text-[10px] text-muted-foreground">{inst.id}</div>
                          </TableCell>
                          <TableCell>
                            <span className="rounded bg-accent/60 px-1 py-0.5 text-[10px]">{inst.exchange}</span>
                            <span className="ml-1 text-muted-foreground">×{inst.lot}</span>
                          </TableCell>
                          <TableCell className="text-bull font-semibold">
                            ±{inst.wall_zone ?? 20} pts
                          </TableCell>
                          <TableCell>
                            {inst.retest_band ?? 5} pts
                          </TableCell>
                          <TableCell>
                            {inst.sl_buffer ?? 2} pts
                          </TableCell>
                          <TableCell className="text-foreground">
                            <span className="text-muted-foreground">{inst.min_risk ?? 4}</span>
                            {" – "}
                            <span className="font-semibold text-bear">{inst.max_risk ?? 60} pts</span>
                          </TableCell>
                          <TableCell>
                            ±{inst.max_pain_band ?? 10} pts
                          </TableCell>
                          <TableCell>
                            {inst.overlap_band ?? 50} pts
                          </TableCell>
                          <TableCell className="text-[11px] text-muted-foreground whitespace-nowrap">
                            {inst.hours || `${Math.floor((inst.session_start ?? 540) / 60)}:${String((inst.session_start ?? 540) % 60).padStart(2, "0")} – ${Math.floor((inst.session_end ?? 1415) / 60)}:${String((inst.session_end ?? 1415) % 60).padStart(2, "0")}`}
                          </TableCell>
                          <TableCell>
                            <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              inst.enabled ? "bg-bull/15 text-bull border border-bull/30" : "bg-muted text-muted-foreground"
                            }`}>
                              {inst.enabled ? "ACTIVE" : "PAUSED"}
                            </span>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </Panel>

          {/* 3. Engine Calibration Switches */}
          <Panel title="3. Engine Calibration Controls (Rule Toggles)">
            <div className="grid gap-3 p-1 sm:grid-cols-2">
              <div className="flex items-center justify-between rounded border border-border p-3">
                <div className="space-y-0.5">
                  <Label className="text-xs font-bold">Prime Session Windows</Label>
                  <p className="text-[11px] text-muted-foreground">Penalizes low-liquidity and lunch chop hours (11:30–13:15 IST).</p>
                </div>
                <Switch
                  checked={engineFlags.sessionWindows}
                  onCheckedChange={(v) => setEngineFlags((prev) => ({ ...prev, sessionWindows: v }))}
                />
              </div>

              <div className="flex items-center justify-between rounded border border-border p-3">
                <div className="space-y-0.5">
                  <Label className="text-xs font-bold">Dynamic ATR Sizing</Label>
                  <p className="text-[11px] text-muted-foreground">Scales stop buffers dynamically to market volatility.</p>
                </div>
                <Switch
                  checked={engineFlags.dynamicAtr}
                  onCheckedChange={(v) => setEngineFlags((prev) => ({ ...prev, dynamicAtr: v }))}
                />
              </div>

              <div className="flex items-center justify-between rounded border border-border p-3">
                <div className="space-y-0.5">
                  <Label className="text-xs font-bold">Expiry Gamma Dynamics</Label>
                  <p className="text-[11px] text-muted-foreground">Activates gamma squeeze detection during weekly expiry afternoons.</p>
                </div>
                <Switch
                  checked={engineFlags.expiryGamma}
                  onCheckedChange={(v) => setEngineFlags((prev) => ({ ...prev, expiryGamma: v }))}
                />
              </div>

              <div className="flex items-center justify-between rounded border border-border p-3">
                <div className="space-y-0.5">
                  <Label className="text-xs font-bold">Strike Migration Tracking</Label>
                  <p className="text-[11px] text-muted-foreground">Rewards multi-strike writer rolling beyond delta walls.</p>
                </div>
                <Switch
                  checked={engineFlags.strikeMigration}
                  onCheckedChange={(v) => setEngineFlags((prev) => ({ ...prev, strikeMigration: v }))}
                />
              </div>
            </div>
          </Panel>

          {/* 4. Telegram Trade Alerts */}
          <Panel title="4. Telegram Trade Alerts (A+ & AAA+ Signals)">
            <div className="space-y-4 p-1">
              <div className="flex items-center justify-between">
                <div>
                  <Label>Send Real-Time Telegram Alerts</Label>
                  <p className="text-xs text-muted-foreground">Dispatches instant notifications on new entries and trailing stops.</p>
                </div>
                <Switch checked={alertsEnabled} onCheckedChange={setAlertsEnabled} />
              </div>

              <div className="space-y-1.5">
                <Label>Telegram Chat ID</Label>
                <div className="flex gap-2">
                  <Input
                    value={telegramChatId}
                    onChange={(e) => setTelegramChatId(e.target.value)}
                    placeholder="e.g. 123456789"
                    className="font-mono text-sm"
                  />
                  <Button variant="outline" onClick={handleFindChats} disabled={busy === "find-chats"}>
                    Detect Chats
                  </Button>
                  <Button variant="outline" onClick={handleTestTg} disabled={busy === "test-tg" || !telegramChatId}>
                    <Send className="mr-1 h-3.5 w-3.5" /> Test Alert
                  </Button>
                </div>
              </div>

              {discoveredChats.length > 0 && (
                <div className="space-y-1.5 rounded border border-border bg-accent/20 p-2 font-mono text-xs">
                  <span className="text-muted-foreground">Recent messages detected:</span>
                  <div className="flex flex-wrap gap-2">
                    {discoveredChats.map((c) => (
                      <Button key={c.id} size="sm" variant="secondary" onClick={() => setTelegramChatId(String(c.id))}>
                        {c.name} ({c.id})
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </Panel>

          {/* Action Footer */}
          <div className="flex items-center justify-between pt-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                sessionStorage.removeItem("tradewall_admin_pin");
                setUnlocked(false);
              }}
            >
              Lock Admin
            </Button>
            <Button onClick={handleSave} disabled={busy === "save"}>
              {busy === "save" ? "Saving…" : "Save All Configuration"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
