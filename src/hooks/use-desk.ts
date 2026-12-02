import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { createSim, type Candle, type Strike } from "@/lib/sim";
import { getDeskFeed } from "@/lib/desk.functions";
import { dhanDirectFeed } from "@/lib/dhan.functions";
import { INSTRUMENTS, type InstrumentId, type InstrumentProfile } from "@/lib/instruments";
import { closeTrade, openTrade, type Signal, type Trade } from "@/lib/engine";

export type Settings = {
  mode: "demo" | "browser" | "live";
  clientId: string;
  token: string;
  tokenSavedAt: number | null;
  futId: string;
  futSymbol: string;
  instrument: InstrumentId;
  niftyFutId: string;
  niftyFutSymbol: string;
  instrumentFuts?: Record<string, { futId: string; futSymbol: string }>;
  githubRepo?: string;
  githubToken?: string;
};

/** Futures contract configured for the active instrument. */
export function activeFut(s: Settings, instrumentId?: string) {
  const inst = instrumentId ?? s.instrument;
  if (s.instrumentFuts?.[inst]?.futId) return s.instrumentFuts[inst];
  if (inst === "NIFTY") return { futId: s.niftyFutId, futSymbol: s.niftyFutSymbol };
  return { futId: s.futId, futSymbol: s.futSymbol };
}

const SKEY = "mcx-desk-settings";
const JKEY = "mcx-desk-journal";
const DEFAULT: Settings = {
  mode: "browser",
  clientId: "",
  token: "",
  tokenSavedAt: null,
  futId: "",
  futSymbol: "",
  instrument: "CRUDEOIL",
  niftyFutId: "",
  niftyFutSymbol: "",
  instrumentFuts: {},
  githubRepo: "AIM5050/tradewall",
  githubToken: "",
};

export function useSettings() {
  const [s, setS] = useState<Settings>(DEFAULT);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SKEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        setS({
          ...DEFAULT,
          ...parsed,
          githubRepo: parsed.githubRepo || DEFAULT.githubRepo,
        });
      }
    } catch {}
  }, []);
  const save = useCallback((n: Settings) => {
    setS(n);
    localStorage.setItem(SKEY, JSON.stringify(n));
  }, []);
  return [s, save] as const;
}

function seedJournal(): Trade[] {
  return [];
}

export function useJournal() {
  const [trades, setTrades] = useState<Trade[]>([]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(JKEY);
      setTrades(raw ? JSON.parse(raw) : seedJournal());
    } catch {
      setTrades(seedJournal());
    }
  }, []);
  useEffect(() => {
    if (trades.length) localStorage.setItem(JKEY, JSON.stringify(trades));
  }, [trades]);

  const upsert = useCallback((t: Trade) => {
    setTrades((prev) => {
      const i = prev.findIndex((x) => x.id === t.id);
      if (i < 0) return [...prev, t];
      const n = [...prev];
      n[i] = t;
      return n;
    });
  }, []);

  const mergeTrades = useCallback((incoming: Trade[]) => {
    if (!incoming || !incoming.length) return;
    setTrades((prev) => {
      const map = new Map<string, Trade>();
      for (const t of prev) map.set(t.id, t);
      for (const t of incoming) map.set(t.id, t);
      const merged = Array.from(map.values()).sort(
        (a, b) => (b.closedAt ?? b.openedAt) - (a.closedAt ?? a.openedAt),
      );
      localStorage.setItem(JKEY, JSON.stringify(merged));
      return merged;
    });
  }, []);

  const clear = useCallback(() => {
    localStorage.removeItem(JKEY);
    setTrades([]);
  }, []);

  return { trades, upsert, mergeTrades, clear };
}

export type MarketState = {
  candles: Candle[];
  chain: Strike[];
  ltp: number | null;
  status: "idle" | "ok" | "error" | "loading";
  error: string | null;
  lastUpdate: number | null;
  nextRefreshIn: number;
  expiry: string | null;
  serverTrades: Trade[];
  tokenSavedAt: number | null;
  futSymbol: string;
};

export type RunnerSyncData = {
  openTrades?: Record<string, Trade>;
  closedTrades?: Trade[];
  market?: Record<string, {
    candles: Candle[];
    chain: Strike[];
    ltp: number | null;
    expiry: string | null;
    futSymbol: string;
    updatedAt: number;
  }>;
};

const POLL_MS = 60000;
const SIM_MS = 1500;

export function useMarket(
  settings: Settings,
  activeProfile?: InstrumentProfile,
  runnerState?: RunnerSyncData | null,
) {
  const callCloud = useServerFn(getDeskFeed);
  const callDirect = useServerFn(dhanDirectFeed);
  const [m, setM] = useState<MarketState>({
    candles: [],
    chain: [],
    ltp: null,
    status: "loading",
    error: null,
    lastUpdate: null,
    nextRefreshIn: 0,
    expiry: null,
    serverTrades: [],
    tokenSavedAt: null,
    futSymbol: "",
  });
  const nextAt = useRef(0);

  useEffect(() => {
    let alive = true;
    const profile = activeProfile ?? INSTRUMENTS[settings.instrument as InstrumentId] ?? INSTRUMENTS.CRUDEOIL;
    const instrumentId = activeProfile?.id ?? settings.instrument;

    // 1. DEMO SIMULATION
    if (settings.mode === "demo") {
      const sim = createSim(profile.id === "NIFTY" ? 11 : 7, Date.now(), {
        base: profile.simBase,
        scale: profile.simScale,
      });
      const push = () =>
        setM({
          candles: [...sim.candles.map((c) => ({ ...c }))],
          chain: sim.chain(),
          ltp: sim.candles.at(-1)!.c,
          status: "ok",
          error: null,
          lastUpdate: Date.now(),
          nextRefreshIn: SIM_MS,
          expiry: "SIM",
          serverTrades: [],
          tokenSavedAt: null,
          futSymbol: "",
        });
      push();
      nextAt.current = Date.now() + SIM_MS;
      const id = setInterval(() => {
        sim.step();
        nextAt.current = Date.now() + SIM_MS;
        push();
      }, SIM_MS);
      return () => clearInterval(id);
    }

    // 2. BROWSER DIRECT or ZERO-CREDIT RUNNER SYNC
    if (settings.mode === "browser") {
      const fut = activeFut(settings, instrumentId);
      const hasLocalCreds = Boolean(settings.clientId && settings.token && fut.futId);

      // If this browser does not have local Dhan credentials, use GitHub Actions state.json
      if (!hasLocalCreds) {
        const rMarket = runnerState?.market?.[instrumentId];
        if (rMarket && rMarket.candles && rMarket.candles.length > 0) {
          setM({
            candles: rMarket.candles,
            chain: rMarket.chain ?? [],
            ltp: rMarket.ltp ?? rMarket.candles.at(-1)?.c ?? null,
            expiry: rMarket.expiry ?? null,
            status: "ok",
            error: null,
            lastUpdate: rMarket.updatedAt,
            nextRefreshIn: 60000,
            serverTrades: Object.values(runnerState?.openTrades ?? {}),
            tokenSavedAt: null,
            futSymbol: rMarket.futSymbol || fut.futSymbol,
          });
          return;
        }

        // Still waiting for state.json to load
        setM((p) => ({
          ...p,
          status: p.candles.length ? "ok" : "loading",
          error: p.candles.length ? null : "Syncing with GitHub Actions market scanner...",
          futSymbol: fut.futSymbol,
        }));
        return;
      }

      // Direct Dhan polling if this browser has local credentials configured
      const pollDirect = async () => {
        try {
          const f = await callDirect({
            data: {
              clientId: settings.clientId,
              token: settings.token,
              securityId: fut.futId,
              instrument: instrumentId,
              profile,
            },
          });
          if (!alive) return;
          setM((p) => ({
            ...p,
            candles: f.candles,
            chain: f.chain,
            ltp: f.ltp ?? f.candles.at(-1)?.c ?? null,
            expiry: f.expiry,
            status: "ok",
            error: null,
            lastUpdate: Date.now(),
            serverTrades: [],
            tokenSavedAt: settings.tokenSavedAt,
            futSymbol: fut.futSymbol,
          }));
        } catch (e) {
          if (alive) {
            setM((p) => ({
              ...p,
              status: "error",
              error: e instanceof Error ? e.message : String(e),
            }));
          }
        }
      };

      setM((p) => ({ ...p, status: "loading", candles: [], chain: [], expiry: null }));
      pollDirect();
      nextAt.current = Date.now() + POLL_MS;
      const id = setInterval(() => {
        nextAt.current = Date.now() + POLL_MS;
        pollDirect();
      }, POLL_MS);
      return () => {
        alive = false;
        clearInterval(id);
      };
    }

    // 3. CLOUD SYNC (If DB ever re-enabled)
    const poll = async () => {
      try {
        const f = await callCloud({ data: { instrument: instrumentId } });
        if (!alive) return;
        const err = f.paused ?? (!f.configured ? `Live feed not configured — set Dhan details for ${profile.label} on the Admin page` : f.status === "error" ? f.error : null);
        setM((p) => ({
          ...p,
          candles: f.candles,
          chain: f.chain,
          ltp: f.ltp ?? f.candles.at(-1)?.c ?? null,
          expiry: f.expiry,
          status: err && !f.candles.length ? "error" : "ok",
          error: err,
          lastUpdate: f.updatedAt ? Date.parse(f.updatedAt) : null,
          serverTrades: f.trades,
          tokenSavedAt: f.tokenSavedAt ? Date.parse(f.tokenSavedAt) : null,
          futSymbol: f.futSymbol,
        }));
      } catch (e) {
        if (alive) setM((p) => ({ ...p, status: "error", error: e instanceof Error ? e.message : String(e) }));
      }
    };
    setM((p) => ({ ...p, status: "loading", candles: [], chain: [], expiry: null }));
    poll();
    nextAt.current = Date.now() + POLL_MS;
    const id = setInterval(() => {
      nextAt.current = Date.now() + POLL_MS;
      poll();
    }, POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [
    settings.mode,
    settings.instrument,
    settings.clientId,
    settings.token,
    settings.futId,
    settings.niftyFutId,
    JSON.stringify(settings.instrumentFuts),
    activeProfile?.id,
    runnerState?.market?.[settings.instrument],
    callCloud,
    callDirect,
  ]);

  useEffect(() => {
    const id = setInterval(() => {
      const rem = Math.max(0, nextAt.current - Date.now());
      setM((p) => (p.nextRefreshIn === rem ? p : { ...p, nextRefreshIn: rem }));
    }, 250);
    return () => clearInterval(id);
  }, []);

  return m;
}
