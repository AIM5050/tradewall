import { useMemo } from "react";
import { cn } from "@/lib/utils";
import type { Candle } from "@/lib/sim";
import { istDay } from "@/lib/engine";
import { computeVolumeProfile, profileBins, type VolumeProfile, type ProfileBin } from "@/lib/volume-profile";

export type SessionAuction = { vp: VolumeProfile; bins: ProfileBin[]; dayLow: number; dayHigh: number };

/** Builds today's auction profile from the latest session's closed candles (same tick rule as the engine). */
export function useSessionAuction(closed: Candle[]): SessionAuction | null {
  const lastT = closed.at(-1)?.t;
  return useMemo(() => {
    if (lastT == null) return null;
    const day = istDay(lastT);
    const today = closed.filter((c) => istDay(c.t) === day);
    if (today.length < 3) return null;
    const open = today[0]!.o;
    const tick = open > 5000 ? Math.max(1, Math.round(open / 2000)) : 0.1;
    const vp = computeVolumeProfile(today, tick);
    if (!vp) return null;
    return {
      vp,
      bins: profileBins(today, tick, vp),
      dayLow: Math.min(...today.map((c) => c.l)),
      dayHigh: Math.max(...today.map((c) => c.h)),
    };
  }, [lastT, closed.length]); // eslint-disable-line react-hooks/exhaustive-deps
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export function AuctionGauge({ a, price }: { a: SessionAuction; price: number }) {
  const { vp, dayLow, dayHigh } = a;
  const span = Math.max(1e-9, dayHigh - dayLow);
  const pos = (p: number) => `${Math.min(100, Math.max(0, ((p - dayLow) / span) * 100))}%`;
  const status = price < vp.val ? "BELOW VAL" : price > vp.vah ? "ABOVE VAH" : "IN VALUE";
  const tone = status === "BELOW VAL" ? "bg-bear/20 text-bear" : status === "ABOVE VAH" ? "bg-bull/20 text-bull" : "bg-primary/20 text-primary";
  const d = (l: number) => `${price - l >= 0 ? "+" : ""}${r1(price - l)}`;

  return (
    <section className="rounded-md border border-border bg-card px-3 py-2">
      <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        <span>Session auction · value area</span>
        <span className={cn("rounded px-1.5 py-0.5 font-bold", tone)}>{status}</span>
      </div>
      <div className="relative mx-2 mt-5 mb-5 h-2 rounded-full bg-muted">
        <div className="absolute top-0 h-full rounded-full bg-primary/30" style={{ left: pos(vp.val), width: `calc(${pos(vp.vah)} - ${pos(vp.val)})` }} />
        {[
          { p: vp.val, l: "VAL", c: "bg-primary" },
          { p: vp.poc, l: "POC", c: "bg-warn" },
          { p: vp.vah, l: "VAH", c: "bg-primary" },
        ].map((m) => (
          <div key={m.l} className="absolute -top-1 h-4 w-0.5" style={{ left: pos(m.p) }}>
            <div className={cn("h-full w-full", m.c)} />
            <div className={cn("absolute -top-4 -translate-x-1/2 font-mono text-[9px]", m.l === "POC" ? "text-warn" : "text-muted-foreground")}>{m.l}</div>
            <div className="absolute top-4 -translate-x-1/2 font-mono text-[9px]">{m.p}</div>
          </div>
        ))}
        <div className="absolute -top-1.5 h-5 w-5 -translate-x-1/2 rounded-full border-2 border-background bg-foreground shadow" style={{ left: pos(price) }} title={`Price ${price}`} />
      </div>
      <div className="flex flex-wrap justify-between gap-x-3 font-mono text-[10px] text-muted-foreground">
        <span>Low {dayLow}</span>
        <span>vs VAL {d(vp.val)} · POC {d(vp.poc)} · VAH {d(vp.vah)}</span>
        <span>High {dayHigh}</span>
      </div>
    </section>
  );
}

export function VolumeProfileLadder({ a, price }: { a: SessionAuction; price: number }) {
  const maxVol = Math.max(1, ...a.bins.map((b) => b.vol));
  const digits = a.vp.poc > 5000 ? 0 : 1;
  return (
    <div>
      <div className="mb-2 grid grid-cols-3 gap-2 font-mono text-xs">
        {[
          { k: "VAH", v: a.vp.vah, c: "text-primary" },
          { k: "POC", v: a.vp.poc, c: "text-warn" },
          { k: "VAL", v: a.vp.val, c: "text-primary" },
        ].map((s) => (
          <div key={s.k} className="rounded border border-border bg-background/50 px-2 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{s.k}</div>
            <div className={cn("font-mono text-sm font-semibold", s.c)}>{s.v}</div>
          </div>
        ))}
      </div>
      <div className="space-y-[2px]">
        {[...a.bins].reverse().map((b) => {
          const here = price >= b.low && price < b.high;
          return (
            <div key={b.low} className={cn("grid grid-cols-[56px_1fr_34px] items-center gap-x-2 font-mono text-[10px]", here && "bg-accent")}>
              <span className={cn("text-right", b.isPoc ? "text-warn font-bold" : "text-muted-foreground")}>{b.low.toFixed(digits)}</span>
              <div className="h-2.5">
                <div
                  className={cn("h-full rounded-sm", b.isPoc ? "bg-warn" : b.inValue ? "bg-primary/70" : "bg-muted-foreground/30")}
                  style={{ width: `${Math.max(2, (b.vol / maxVol) * 100)}%` }}
                />
              </div>
              <span className="text-muted-foreground">{b.isPoc ? "POC" : here ? "◀ px" : b.isLvn ? "LVN" : ""}</span>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[10px] text-muted-foreground">Shaded = 70% value area · amber = POC · LVN = thin volume where price tends to move fast.</p>
    </div>
  );
}
