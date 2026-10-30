import { useState, useEffect } from "react";
import { createFileRoute, ClientOnly, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ArrowLeft,
  Shield,
  Lock,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Send,
  Search,
  Key,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Panel } from "@/components/desk/Widgets";
import {
  adminLoad,
  adminSave,
  adminTestDhan,
  adminLookup,
  adminTelegramChats,
  adminTelegramTest,
  adminRunSync,
} from "@/lib/desk.functions";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Desk Administration · TradeWall" },
      { name: "description", content: "DhanHQ credentials, Telegram trade alerts, and server sync control." },
      { property: "og:title", content: "Desk Administration · TradeWall" },
      { property: "og:description", content: "DhanHQ credentials, Telegram trade alerts, and server sync control." },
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
  const [discoveredChats, setDiscoveredChats] = useState<Array<{ id: number; title: string; type: string }>>([]);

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
    if (!pin.trim()) return toast.error("Enter your Admin PIN");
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
        },
      });
      toast.success("Settings saved to server database");
      setToken("");
      loadConfig(pin);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(null);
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

  const handleLookup = async (instrument: "CRUDEOIL" | "NIFTY") => {
    setBusy(`lookup-${instrument}`);
    try {
      const res = await fnLookup({ data: { pin, instrument } });
      if (instrument === "CRUDEOIL") {
        setCrudeFutId(res.securityId);
        setCrudeFutSymbol(`${res.symbol} (exp ${res.expiry?.slice(0, 10)})`);
      } else {
        setNiftyFutId(res.securityId);
        setNiftyFutSymbol(`${res.symbol} (exp ${res.expiry?.slice(0, 10)})`);
      }
      toast.success(`Found ${res.symbol} (ID: ${res.securityId})`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Scrip lookup failed");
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
    if (!telegramChatId.trim()) return toast.error("Enter a Telegram Chat ID first");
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
          <span>Server Feed & Telegram Sync</span>
        </div>
      </header>

      {!unlocked ? (
        <div className="mx-auto max-w-sm pt-12">
          <Panel title="Admin Authentication">
            <form onSubmit={handleUnlock} className="space-y-4 p-2">
              <p className="text-xs text-muted-foreground">
                Enter your <code className="text-foreground">ADMIN_PIN</code> to configure Dhan credentials and Telegram alerts.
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
              {hasToken ? (
                <CheckCircle2 className="h-4 w-4 text-bull" />
              ) : (
                <AlertCircle className="h-4 w-4 text-bear" />
              )}
              <span>Token: {hasToken ? "Stored on Server" : "Missing"}</span>
              {tokenAgeHours != null && (
                <span className={tokenAgeHours > 24 ? "text-bear font-bold" : "text-muted-foreground"}>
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

          {/* DhanHQ Credentials */}
          <Panel title="1. DhanHQ v2 Credentials (Shared for all visitors)">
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
                  Paste here once daily. Background worker uses this to fetch 5m candles and option chain every 5 minutes.
                </span>
              </div>
            </div>
          </Panel>

          {/* Active Futures Scrips */}
          <Panel title="2. Near-Month Futures Scrip IDs">
            <div className="grid gap-4 p-1 md:grid-cols-2">
              <div className="space-y-2 rounded border border-border p-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold">MCX CRUDEOIL</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleLookup("CRUDEOIL")}
                    disabled={busy === "lookup-CRUDEOIL"}
                  >
                    <Search className="mr-1 h-3 w-3" /> Auto Scrip
                  </Button>
                </div>
                <Input
                  value={crudeFutId}
                  onChange={(e) => setCrudeFutId(e.target.value)}
                  placeholder="e.g. 436558"
                  className="font-mono text-xs"
                />
                {crudeFutSymbol && <p className="font-mono text-[11px] text-muted-foreground">{crudeFutSymbol}</p>}
              </div>

              <div className="space-y-2 rounded border border-border p-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold">NSE NIFTY</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleLookup("NIFTY")}
                    disabled={busy === "lookup-NIFTY"}
                  >
                    <Search className="mr-1 h-3 w-3" /> Auto Scrip
                  </Button>
                </div>
                <Input
                  value={niftyFutId}
                  onChange={(e) => setNiftyFutId(e.target.value)}
                  placeholder="e.g. 35002"
                  className="font-mono text-xs"
                />
                {niftyFutSymbol && <p className="font-mono text-[11px] text-muted-foreground">{niftyFutSymbol}</p>}
              </div>
            </div>
          </Panel>

          {/* Telegram Trade Alerts */}
          <Panel title="3. Telegram Trade Alerts (A+ and AAA+ Signals & Stop Trails)">
            <div className="space-y-4 p-1">
              <div className="flex items-center justify-between">
                <div>
                  <Label>Send Real-Time Telegram Alerts</Label>
                  <p className="text-xs text-muted-foreground">Dispatches instant notifications on new closed-candle trade entries and trailing stops.</p>
                </div>
                <Switch checked={alertsEnabled} onCheckedChange={setAlertsEnabled} />
              </div>

              <div className="space-y-1.5">
                <Label>Telegram Chat ID</Label>
                <div className="flex gap-2">
                  <Input
                    value={telegramChatId}
                    onChange={(e) => setTelegramChatId(e.target.value)}
                    placeholder="e.g. 123456789 or -100123456789"
                    className="font-mono text-sm"
                  />
                  <Button variant="outline" onClick={handleFindChats} disabled={busy === "find-chats"}>
                    Detect Chats
                  </Button>
                  <Button variant="outline" onClick={handleTestTg} disabled={busy === "test-tg" || !telegramChatId}>
                    <Send className="mr-1 h-3.5 w-3.5" /> Test Alert
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Open your bot in Telegram, send it <code className="text-foreground">/start</code>, then click "Detect Chats" to auto-populate.
                </p>
              </div>

              {discoveredChats.length > 0 && (
                <div className="space-y-1.5 rounded border border-border bg-accent/20 p-2 font-mono text-xs">
                  <span className="text-muted-foreground">Recent messages detected:</span>
                  <div className="flex flex-wrap gap-2">
                    {discoveredChats.map((c) => (
                      <Button
                        key={c.id}
                        size="sm"
                        variant="secondary"
                        onClick={() => setTelegramChatId(String(c.id))}
                      >
                        {c.title} ({c.id})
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
