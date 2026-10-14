import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dhanCall } from "@/lib/dhan.functions";
import type { Settings } from "@/hooks/use-desk";

export function SettingsDialog({ open, onOpenChange, settings, onSave }: { open: boolean; onOpenChange: (o: boolean) => void; settings: Settings; onSave: (s: Settings) => void }) {
  const call = useServerFn(dhanCall);
  const [f, setF] = useState(settings);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { if (open) setF(settings); }, [open, settings]);

  const test = async () => {
    setBusy("test");
    try {
      await call({ data: { clientId: f.clientId, token: f.token, action: "profile" } });
      toast.success("Dhan connection OK");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Connection failed");
    } finally { setBusy(null); }
  };
  const lookup = async () => {
    setBusy("scrip");
    try {
      const r = (await call({ data: { clientId: f.clientId, token: f.token, action: "scrip" } })) as { securityId: string; symbol: string; expiry: string };
      setF((p) => ({ ...p, futId: r.securityId, futSymbol: `${r.symbol} (exp ${r.expiry.slice(0, 10)})` }));
      toast.success(`Found ${r.symbol} · ID ${r.securityId}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Lookup failed");
    } finally { setBusy(null); }
  };
  const age = settings.tokenSavedAt ? (Date.now() - settings.tokenSavedAt) / 3600000 : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono">Dhan connection</DialogTitle>
          <DialogDescription>DhanHQ v2 · MCX_COMM CRUDEOIL. Access tokens expire every 24h — paste a fresh one each morning.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-2">
            {(["demo", "live"] as const).map((m) => (
              <Button key={m} variant={f.mode === m ? "default" : "outline"} onClick={() => setF({ ...f, mode: m })}>
                {m === "demo" ? "Demo simulation" : "Live Dhan feed"}
              </Button>
            ))}
          </div>
          <div className="grid gap-1.5"><Label>Client ID</Label><Input value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })} placeholder="1000000001" className="font-mono" /></div>
          <div className="grid gap-1.5">
            <Label>Access Token (24h)</Label>
            <Input type="password" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} placeholder="eyJ0eXAiOiJKV1Qi…" className="font-mono" />
            {age != null && <span className={`text-xs ${age > 24 ? "text-bear" : "text-muted-foreground"}`}>Saved {age.toFixed(1)}h ago{age > 24 ? " — likely expired" : ""}</span>}
          </div>
          <div className="grid gap-1.5">
            <Label>CRUDEOIL near-month futures Security ID</Label>
            <div className="flex gap-2">
              <Input value={f.futId} onChange={(e) => setF({ ...f, futId: e.target.value, futSymbol: "" })} placeholder="e.g. 436558" className="font-mono" />
              <Button variant="outline" onClick={lookup} disabled={!!busy}>{busy === "scrip" ? "Searching…" : "Auto lookup"}</Button>
            </div>
            {f.futSymbol && <span className="text-xs text-muted-foreground">{f.futSymbol}</span>}
            <span className="text-xs text-muted-foreground">Auto lookup scans Dhan's scrip master; the option chain uses this future as underlying.</span>
          </div>
          <div className="flex justify-between gap-2 pt-2">
            <Button variant="outline" onClick={test} disabled={!!busy || !f.token}>{busy === "test" ? "Testing…" : "Test connection"}</Button>
            <Button onClick={() => { onSave({ ...f, tokenSavedAt: f.token !== settings.token ? Date.now() : settings.tokenSavedAt }); onOpenChange(false); }}>Save</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
