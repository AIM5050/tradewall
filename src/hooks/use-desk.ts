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
  mode: "demo",
  clientId: "",
  token: "",
  tokenSavedAt: null,
  futId: "",
  futSymbol: "",
  instrument: "CRUDEOIL",
  niftyFutId: "",
  niftyFutSymbol: "",
  instrumentFuts: {},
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
  const now = Date.now();
  const rows: [string, number, number, number, number, number, boolean][] = [
    ["BUY", 5852, 5838, 5873, 5950, 5950, true],
    ["SELL", 6042, 6056, 6021, 5950, 6056, false],
    ["BUY", 5866, 5855, 5882, 5950, 5866, true],
    ["SELL", 6031, 6046, 6009, 5950, 5975, true],
    ["BUY", 5848, 5835, 5868, 5900, 5835, false],
    ["BUY", 5871, 5859, 5889, 5950, 5925, true],
    ["SELL", 6055, 6068, 6036, 6000, 6000, true],
    ["SELL", 6020, 6033, 6000, 5950, 6033, false],
    ["BUY", 5859, 5846, 5878, 5940, 5940, true],
    ["BUY", 5880, 5868, 5898, 5950, 5880, true],
    ["SELL", 6048, 6061, 6029, 5980, 6010, true],
    ["BUY", 5845, 5832, 5864, 5925, 5832, false],
  ];
  const setups = ["5m CHoCH ↑ @ Put Wall 5850", "5m BOS ↓ @ Call Wall 6050", "5m BOS ↑ @ 15m BULL FVG", "5m CHoCH ↓ @ 15m BEAR FVG"];
  return rows.map(([dir, entry, sl, t1, t2, exit, t1Hit], i) => {
    const sig: Parameters<typeof openTrade>[0] = {
      dir: dir as "BUY" | "SELL",
      entry,
      sl,
      t1,
      t2,
      risk: Math.abs(entry - sl),
      setup: setups[(dir === "BUY" ? 0 : 1) + (i % 2) * 2]!,
      setupType: "STRUCTURE_CONTINUATION",
      confidence: 72,
      grade: "A+",
      evidence: ["Demo journal example"],
    };
    const opened = now - (rows.length - i) * 86400000 * 0.8;
    const tr = { ...openTrade(sig, opened), t1Hit, demo: true, sl: t1Hit ? entry : sl };
    return closeTrade(tr, exit, opened + (25 + i * 9) * 60000, exit === sl ? "Structural stop loss hit" : t1Hit && exit === entry ? "Breakeven stop hit" : "Target reached");
  });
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
  const clear = useCallback(() => {
    localStorage.removeItem(JKEY);
    setTrades([]);
  }, []);
  return { trades, upsert, clear };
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

const POLL_MS = 60000;
const SIM_MS = 1500;

export function useMarket(settings: Settings, activeProfile?: InstrumentProfile) {
  const callCloud = useServerFn(getDeskFeed);
  const callDirect = useServerFn(dhanDirectFeed);
  const [m, setM] = useState<MarketState>({
    candles: [], chain: [], ltp: null, status: "loading", error: null, lastUpdate: null, nextRefreshIn: 0, expiry: null, serverTrades: [], tokenSavedAt: null, futSymbol: "",
  });
  const nextAt = useRef(0);

  useEffect(() => {
    let alive = true;
    const profile = activeProfile ?? INSTRUMENTS[settings.instrument as InstrumentId] ?? INSTRUMENTS.CRUDEOIL;
    const instrumentId = activeProfile?.id ?? settings.instrument;

    // 1. DEMO SIMULATION
    if (settings.mode === "demo") {
      const sim = createSim(profile.id === "NIFTY" ? 11 : 7, Date.now(), { base: profile.simBase, scale: profile.simScale });
      const push = () =>
        setM({ candles: [...sim.candles.map((c) => ({ ...c }))], chain: sim.chain(), ltp: sim.candles.at(-1)!.c, status: "ok", error: null, lastUpdate: Date.now(), nextRefreshIn: SIM_MS, expiry: "SIM", serverTrades: [], tokenSavedAt: null, futSymbol: "" });
      push();
      nextAt.current = Date.now() + SIM_MS;
      const id = setInterval(() => {
        sim.step();
        nextAt.current = Date.now() + SIM_MS;
        push();
      }, SIM_MS);
      return () => clearInterval(id);
    }

    // 2. BROWSER DIRECT (Stateless live Dhan call, 0 database run credits)
    if (settings.mode === "browser") {
      const fut = activeFut(settings, instrumentId);
      if (!settings.clientId || !settings.token || !fut.futId) {
        setM((p) => ({
          ...p,
          status: "error",
          error: "Browser Direct requires Client ID, Token & Futures ID — configure in Settings (gear icon)",
          futSymbol: fut.futSymbol,
        }));
        return;
      }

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

    // 3. CLOUD SYNC (Shared database feed)
    const poll = async () => {
      try {
        const f = await callCloud({ data: { instrument: instrumentId } });
        if (!alive) return;
        const err = f.paused ?? (!f.configured ? `Live feed not configured — set Dhan details for ${profile.label} on the Admin page` : f.status === "error" ? f.error : null);
        setM((p) => ({
          ...p,
          candles: f.candles, chain: f.chain, ltp: f.ltp ?? f.candles.at(-1)?.c ?? null, expiry: f.expiry,
          status: err && !f.candles.length ? "error" : "ok", error: err,
          lastUpdate: f.updatedAt ? Date.parse(f.updatedAt) : null,
          serverTrades: f.trades, tokenSavedAt: f.tokenSavedAt ? Date.parse(f.tokenSavedAt) : null, futSymbol: f.futSymbol,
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
  }, [settings.mode, settings.instrument, settings.clientId, settings.token, settings.futId, settings.niftyFutId, JSON.stringify(settings.instrumentFuts), activeProfile?.id, callCloud, callDirect]);

  useEffect(() => {
    const id = setInterval(() => {
      const rem = Math.max(0, nextAt.current - Date.now());
      setM((p) => (p.nextRefreshIn === rem ? p : { ...p, nextRefreshIn: rem }));
    }, 250);
    return () => clearInterval(id);
  }, []);

  return m;
}
