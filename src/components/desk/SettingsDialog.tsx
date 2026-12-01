import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dhanCall } from "@/lib/dhan.functions";
import { activeFut, type Settings } from "@/hooks/use-desk";
import { INSTRUMENTS } from "@/lib/instruments";

export function SettingsDialog({
  open,
  onOpenChange,
  settings,
  onSave,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  settings: Settings;
  onSave: (s: Settings) => void;
}) {
  const call = useServerFn(dhanCall);
  const [f, setF] = useState(settings);
  const [busy, setBusy] = useState<string | null>(null);
  const inst = INSTRUMENTS[f.instrument] ?? INSTRUMENTS.CRUDEOIL;
  const fut = activeFut(f);

  const setFut = (futId: string, futSymbol: string) =>
    setF((p) => {
      const instrument = p.instrument;
      const instrumentFuts = { ...(p.instrumentFuts ?? {}), [instrument]: { futId, futSymbol } };
      if (instrument === "NIFTY") return { ...p, niftyFutId: futId, niftyFutSymbol: futSymbol, instrumentFuts };
      if (instrument === "CRUDEOIL") return { ...p, futId, futSymbol, instrumentFuts };
      return { ...p, instrumentFuts };
    });

  useEffect(() => {
    if (open) setF(settings);
  }, [open, settings]);

  const test = async () => {
    setBusy("test");
    try {
      await call({ data: { clientId: f.clientId, token: f.token, action: "profile" } });
      toast.success("Dhan connection OK");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Connection failed");
    } finally {
      setBusy(null);
    }
  };

  const lookup = async () => {
    setBusy("scrip");
    try {
      const r = (await call({
        data: { clientId: f.clientId, token: f.token, action: "scrip", payload: { instrument: f.instrument } },
      })) as { securityId: string; symbol: string; expiry: string };
      setFut(r.securityId, `${r.symbol} (exp ${r.expiry.slice(0, 10)})`);
      toast.success(`Found ${r.symbol} · ID ${r.securityId}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Lookup failed");
    } finally {
      setBusy(null);
    }
  };

  const age = settings.tokenSavedAt ? (Date.now() - settings.tokenSavedAt) / 3600000 : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono">Desk Settings & GitHub Sync</DialogTitle>
          <DialogDescription>DhanHQ v2 credentials and GitHub runner sync configuration.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid grid-cols-3 gap-1.5">
            {([
              { id: "demo", label: "Demo Sim" },
              { id: "browser", label: "Browser Direct" },
              { id: "live", label: "Cloud Sync" },
            ] as const).map((m) => (
              <Button
                key={m.id}
                size="sm"
                variant={f.mode === m.id ? "default" : "outline"}
                onClick={() => setF({ ...f, mode: m.id })}
              >
                {m.label}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {f.mode === "browser"
              ? "⚡ Browser Direct: Pulls live Dhan candles & option chain on demand while the tab is open. Works with 0 database credits."
              : f.mode === "live"
              ? "☁ Cloud Sync: Reads shared server database synced by background cron."
              : "🎮 Demo Sim: Pure offline market simulator for strategy review."}
          </p>

          <div className="grid gap-1.5">
            <Label>Client ID</Label>
            <Input
              value={f.clientId}
              onChange={(e) => setF({ ...f, clientId: e.target.value })}
              placeholder="1000000001"
              className="font-mono"
            />
          </div>

          <div className="grid gap-1.5">
            <Label>Access Token (24h)</Label>
            <Input
              type="password"
              value={f.token}
              onChange={(e) => setF({ ...f, token: e.target.value })}
              placeholder="eyJ0eXAiOiJKV1Qi…"
              className="font-mono"
            />
            {age != null && (
              <span className={`text-xs ${age > 24 ? "text-bear" : "text-muted-foreground"}`}>
                Saved {age.toFixed(1)}h ago{age > 24 ? " — likely expired" : ""}
              </span>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label>{inst.label} near-month futures Security ID</Label>
            <div className="flex gap-2">
              <Input
                value={fut.futId}
                onChange={(e) => setFut(e.target.value, "")}
                placeholder="e.g. 436558"
                className="font-mono"
              />
              <Button variant="outline" onClick={lookup} disabled={!!busy}>
                {busy === "scrip" ? "Searching…" : "Auto lookup"}
              </Button>
            </div>
            {fut.futSymbol && <span className="text-xs text-muted-foreground">{fut.futSymbol}</span>}
          </div>

          <div className="grid gap-1.5 pt-2 border-t border-border">
            <Label>GitHub Repository for Runner Sync</Label>
            <Input
              value={f.githubRepo ?? ""}
              onChange={(e) => setF({ ...f, githubRepo: e.target.value })}
              placeholder="username/tradewall"
              className="font-mono text-xs"
            />
            <span className="text-xs text-muted-foreground">
              Enter <code>owner/repo</code> to pull runner open trades, autopsies, and the 5M option tape from the <code>market-state</code> branch.
            </span>
          </div>

          <div className="flex justify-between gap-2 pt-2">
            <Button variant="outline" onClick={test} disabled={!!busy || !f.token}>
              {busy === "test" ? "Testing…" : "Test connection"}
            </Button>
            <Button
              onClick={() => {
                onSave({
                  ...f,
                  tokenSavedAt: f.token !== settings.token ? Date.now() : settings.tokenSavedAt,
                });
                onOpenChange(false);
              }}
            >
              Save
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
