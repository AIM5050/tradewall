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
  githubRepo?: string; // e.g. "username/repository"
  githubToken?: string; // optional personal access token if repo is private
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
  githubRepo: "",
  githubToken: "",
};

export function useSettings() {
  const [s, setS] = useState<Settings>(DEFAULT);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SKEY);
      if (raw) setS({ ...DEFAULT, ...JSON.parse(raw) });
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
      if (raw) {
        setTrades(JSON.parse(raw));
      } else {
        const seed = seedJournal();
        localStorage.setItem(JKEY, JSON.stringify(seed));
        setTrades(seed);
      }
    } catch {
      setTrades([]);
    }
  }, []);

  const upsert = useCallback((trade: Trade) => {
    setTrades((prev) => {
      const idx = prev.findIndex((t) => t.id === trade.id);
      const next = idx >= 0 ? prev.map((t, i) => (i === idx ? trade : t)) : [trade, ...prev];
      localStorage.setItem(JKEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const mergeTrades = useCallback((incoming: Trade[]) => {
    if (!incoming || !incoming.length) return;
    setTrades((prev) => {
      const map = new Map<string, Trade>();
      for (const t of prev) map.set(t.id, t);
      for (const t of incoming) map.set(t.id, t);
      const merged = Array.from(map.values()).sort((a, b) => (b.exitTime ?? b.entryTime) - (a.exitTime ?? a.entryTime));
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
  volume: number | null;
  serverTrades: Trade[];
  source: "sim" | "dhan-server" | "dhan-direct";
  lastFetchAt: number | null;
  error?: string;
};

export function useMarket(settings: Settings, profile: InstrumentProfile): MarketState {
  const [state, setState] = useState<MarketState>({
    candles: [],
    chain: [],
    ltp: null,
    volume: null,
    serverTrades: [],
    source: settings.mode === "demo" ? "sim" : settings.mode === "browser" ? "dhan-direct" : "dhan-server",
    lastFetchAt: null,
  });

  const simRef = useRef<ReturnType<typeof createSim> | null>(null);
  const fnFeed = useServerFn(getDeskFeed);
  const fnDirect = useServerFn(dhanDirectFeed);

  useEffect(() => {
    if (settings.mode !== "demo") {
      simRef.current = null;
      return;
    }
    const s = createSim(profile.initialPrice, profile);
    simRef.current = s;
    const snap = s.snapshot();
    setState({
      candles: snap.candles,
      chain: snap.chain,
      ltp: snap.ltp,
      volume: snap.volume,
      serverTrades: [],
      source: "sim",
      lastFetchAt: Date.now(),
    });
    const id = setInterval(() => {
      s.tick();
      const n = s.snapshot();
      setState((prev) => ({
        ...prev,
        candles: n.candles,
        chain: n.chain,
        ltp: n.ltp,
        volume: n.volume,
        lastFetchAt: Date.now(),
      }));
    }, 2000);
    return () => clearInterval(id);
  }, [settings.mode, profile.id]);

  useEffect(() => {
    if (settings.mode !== "live") return;
    let cancelled = false;
    const fetchLive = async () => {
      try {
        const res = await fnFeed({ data: { instrument: profile.id } });
        if (cancelled) return;
        setState({
          candles: (res.candles as Candle[]) ?? [],
          chain: (res.chain as Strike[]) ?? [],
          ltp: res.ltp ?? null,
          volume: res.volume ?? null,
          serverTrades: (res.trades as Trade[]) ?? [],
          source: "dhan-server",
          lastFetchAt: Date.now(),
          error: undefined,
        });
      } catch (e) {
        if (cancelled) return;
        setState((p) => ({ ...p, error: (e as Error).message }));
      }
    };
    fetchLive();
    const id = setInterval(fetchLive, 60000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [settings.mode, profile.id, fnFeed]);

  useEffect(() => {
    if (settings.mode !== "browser") return;
    let cancelled = false;
    const fut = activeFut(settings, profile.id);
    const fetchDirect = async () => {
      if (!settings.clientId || !settings.token) {
        setState((p) => ({ ...p, error: "Missing Client ID or Access Token in Settings" }));
        return;
      }
      try {
        const res = await fnDirect({
          data: {
            clientId: settings.clientId,
            token: settings.token,
            profile,
            securityId: fut.futId || undefined,
          },
        });
        if (cancelled) return;
        setState({
          candles: (res.candles as Candle[]) ?? [],
          chain: (res.chain as Strike[]) ?? [],
          ltp: res.ltp ?? null,
          volume: res.volume ?? null,
          serverTrades: [],
          source: "dhan-direct",
          lastFetchAt: Date.now(),
          error: undefined,
        });
      } catch (e) {
        if (cancelled) return;
        setState((p) => ({ ...p, error: (e as Error).message }));
      }
    };
    fetchDirect();
    const id = setInterval(fetchDirect, 60000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [settings.mode, settings.clientId, settings.token, profile.id, settings.instrumentFuts, fnDirect]);

  return state;
}
