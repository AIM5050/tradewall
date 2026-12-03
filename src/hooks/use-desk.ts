import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { createSim, type Candle, type Strike } from "@/lib/sim";
import { getDeskFeed } from "@/lib/desk.functions";
import { dhanDirectFeed } from "@/lib/dhan.functions";
import { INSTRUMENTS, type InstrumentId, type InstrumentProfile } from "@/lib/instruments";
import { evaluate, closeTrade, openTrade, type Signal, type Trade } from "@/lib/engine";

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
          mode: parsed.mode || DEFAULT.mode,
          githubRepo: parsed.githubRepo || DEFAULT.githubRepo,
        });
      }
    } catch {}
  }, []);

  // Safe immutable merge: never lose mode: 'browser' or githubRepo on partial updates
  const save = useCallback((n: Partial<Settings> | Settings) => {
    setS((prev) => {
      const merged: Settings = {
        ...prev,
        ...n,
        mode: n.mode ?? prev.mode ?? "browser",
        githubRepo: n.githubRepo ?? prev.githubRepo ?? DEFAULT.githubRepo,
      };
      try {
        localStorage.setItem(SKEY, JSON.stringify(merged));
      } catch {}
      return merged;
    });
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
    const fut = activeFut(settings, instrumentId);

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

    // 2. GITHUB RUNNER (PRIORITY) OR BROWSER DIRECT FALLBACK
    if (settings.mode === "browser") {
      const rMarket = runnerState?.market?.[instrumentId];

      // If GitHub runner has candles for THIS instrument, display them instantly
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

      // If GitHub runner doesn't have data, check for local credentials for THIS instrument
      const hasDirectCreds = Boolean(settings.clientId && settings.token && fut.futId);
      if (hasDirectCreds) {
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
            setM({
              candles: f.candles,
              chain: f.chain,
              ltp: f.ltp ?? f.candles.at(-1)?.c ?? null,
              expiry: f.expiry,
              status: "ok",
              error: null,
              lastUpdate: Date.now(),
              nextRefreshIn: POLL_MS,
              serverTrades: [],
              tokenSavedAt: settings.tokenSavedAt,
              futSymbol: fut.futSymbol,
            });
          } catch (err: unknown) {
            if (!alive) return;
            setM({
              candles: [],
              chain: [],
              ltp: null,
              status: "error",
              error: err instanceof Error ? err.message : String(err),
              lastUpdate: null,
              nextRefreshIn: POLL_MS,
              expiry: null,
              serverTrades: [],
              tokenSavedAt: null,
              futSymbol: fut.futSymbol,
            });
          }
        };

        setM({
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
          futSymbol: fut.futSymbol,
        });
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

      // Neither GitHub state nor local direct feed available for this instrument
      setM({
        candles: [],
        chain: [],
        ltp: null,
        status: "loading",
        error: `Waiting for GitHub Actions scan for ${profile.label}...`,
        lastUpdate: null,
        nextRefreshIn: 60000,
        expiry: null,
        serverTrades: [],
        tokenSavedAt: null,
        futSymbol: fut.futSymbol,
      });
      return;
    }

    // 3. CLOUD SYNC (FALLBACK)
    const pollCloud = async () => {
      try {
        const f = await callCloud({ data: { instrument: instrumentId } });
        if (!alive) return;
        const err = f.paused ?? (f.configured ? (f.status === "error" ? f.error : null) : `Live feed not configured`);
        setM({
          candles: f.candles,
          chain: f.chain,
          ltp: f.ltp ?? f.candles.at(-1)?.c ?? null,
          expiry: f.expiry,
          status: err && !f.candles.length ? "error" : "ok",
          error: err,
          lastUpdate: f.updatedAt ? Date.parse(f.updatedAt) : null,
          nextRefreshIn: POLL_MS,
          serverTrades: f.trades,
          tokenSavedAt: f.tokenSavedAt ? Date.parse(f.tokenSavedAt) : null,
          futSymbol: f.futSymbol,
        });
      } catch (err: unknown) {
        if (!alive) return;
        setM({
          candles: [],
          chain: [],
          ltp: null,
          status: "error",
          error: err instanceof Error ? err.message : String(err),
          lastUpdate: null,
          nextRefreshIn: POLL_MS,
          expiry: null,
          serverTrades: [],
          tokenSavedAt: null,
          futSymbol: fut.futSymbol,
        });
      }
    };

    setM({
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
      futSymbol: fut.futSymbol,
    });
    pollCloud();
    nextAt.current = Date.now() + POLL_MS;
    const id = setInterval(() => {
      nextAt.current = Date.now() + POLL_MS;
      pollCloud();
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
    runnerState,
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

export function useSignals(m: MarketState, profile: InstrumentProfile) {
  const [signal, setSignal] = useState<Signal | null>(null);
  const [lastCheck, setLastCheck] = useState<number>(0);
  const { upsert } = useJournal();
  const tradeKey = `${profile.id}-`;

  useEffect(() => {
    if (m.candles.length < 20 || m.chain.length === 0) return;
    const closed = m.candles.slice(0, -1);
    const lastClosed = closed.at(-1);
    if (!lastClosed) return;
    if (lastClosed.t === lastCheck) return;

    const ev = evaluate(closed, m.chain, profile);
    setLastCheck(lastClosed.t);
    setSignal(ev.signal);

    if (ev.signal) {
      const t = openTrade(ev.signal, Date.now());
      upsert(t);
    }
  }, [m.candles, m.chain, profile, lastCheck, upsert, tradeKey]);

  return signal;
}

export function useActiveTrade(currentPrice: number | null, profile: InstrumentProfile) {
  const { trades, upsert } = useJournal();
  const tradeKey = `${profile.id}-`;
  const active = trades.find((t) => t.status === "OPEN" && t.id.startsWith(tradeKey));

  const step = useCallback(
    (price: number) => {
      if (!active) return;
      const updated = closeTrade(active, price, Date.now(), "MANUAL");
      upsert(updated);
    },
    [active, upsert],
  );

  return { activeTrade: active, closeActive: step };
}
