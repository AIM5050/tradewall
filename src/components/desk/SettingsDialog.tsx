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
      toast.success("Dhan credentials valid & ready for GitHub Secrets");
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
      toast.success(`Found ${r.symbol} · Security ID: ${r.securityId}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Lookup failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md font-mono">
        <DialogHeader>
          <DialogTitle>Desk Utilities & Rollover</DialogTitle>
          <DialogDescription>
            All visitors read live scans from GitHub Actions. Use these tools for contract rollovers and token tests.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 text-xs">
          {/* Near-month Futures Auto Lookup */}
          <div className="grid gap-1.5 p-2.5 rounded border border-border bg-card/60">
            <Label className="text-xs font-semibold">{inst.label} Near-Month Contract ID</Label>
            <div className="flex gap-2">
              <Input
                value={fut.futId}
                onChange={(e) => setFut(e.target.value, "")}
                placeholder="e.g. 436558"
                className="font-mono text-xs"
              />
              <Button size="sm" variant="outline" onClick={lookup} disabled={!!busy || !f.token}>
                {busy === "scrip" ? "Searching…" : "Auto lookup"}
              </Button>
            </div>
            {fut.futSymbol && <span className="text-[11px] text-muted-foreground">{fut.futSymbol}</span>}
            <span className="text-[10px] text-muted-foreground">
              Run Auto-lookup at month-end expiry to get the contract ID.
            </span>
          </div>

          {/* Test 24h Dhan Token */}
          <div className="grid gap-1.5 p-2.5 rounded border border-border bg-card/60">
            <Label className="text-xs font-semibold">Test DhanHQ Token</Label>
            <Input
              value={f.clientId}
              onChange={(e) => setF({ ...f, clientId: e.target.value })}
              placeholder="Client ID (e.g. 1000000001)"
              className="font-mono text-xs mb-1.5"
            />
            <Input
              type="password"
              value={f.token}
              onChange={(e) => setF({ ...f, token: e.target.value })}
              placeholder="Paste 24h token to verify"
              className="font-mono text-xs"
            />
            <div className="flex justify-end pt-1">
              <Button size="sm" variant="outline" onClick={test} disabled={!!busy || !f.token}>
                {busy === "test" ? "Verifying…" : "Test connection"}
              </Button>
            </div>
          </div>

          {/* Offline Demo Toggle */}
          <div className="flex items-center justify-between p-2 rounded border border-border">
            <div>
              <div className="font-semibold text-xs">Offline Demo Simulator</div>
              <div className="text-[10px] text-muted-foreground">Simulate synthetic ticks when market is closed</div>
            </div>
            <Button
              size="sm"
              variant={f.mode === "demo" ? "default" : "outline"}
              onClick={() => setF({ ...f, mode: f.mode === "demo" ? "browser" : "demo" })}
            >
              {f.mode === "demo" ? "Active" : "Enable"}
            </Button>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              size="sm"
              onClick={() => {
                onSave(f);
                onOpenChange(false);
              }}
            >
              Done
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
