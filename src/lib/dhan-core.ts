import type { Candle, Strike } from "./sim";
import { INSTRUMENTS, type InstrumentId, type InstrumentProfile } from "./instruments";

const BASE = "https://api.dhan.co/v2";
const SCRIP_URL = "https://images.dhan.co/api-data/api-scrip-master.csv";

/** `profile` carries admin-onboarded instruments (GOLD, NATURALGAS…); without it only built-ins resolve. */
type Input = { clientId: string; token: string; action: string; payload?: Record<string, unknown>; profile?: InstrumentProfile };

function istString(d: Date) {
  const ist = new Date(d.getTime() + 330 * 60000);
  return ist.toISOString().slice(0, 19).replace("T", " ");
}

export type DhanInput = Input;

/** Shared Dhan v2 request logic used by the browser proxy and the background sync job. */
export async function dhanRequest(data: Input) {
    const headers = {
      "access-token": data.token,
      "client-id": data.clientId,
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    const post = async (path: string, body: unknown) => {
      const r = await fetch(`${BASE}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
      const txt = await r.text();
      if (!r.ok) throw new Error(`Dhan ${path} ${r.status}: ${txt.slice(0, 200)}`);
      return JSON.parse(txt);
    };
    const p = data.payload ?? {};
    const reqId = String(p["instrument"] ?? "");
    const resolved = data.profile ?? (reqId in INSTRUMENTS ? INSTRUMENTS[reqId as InstrumentId] : null);
    if (!resolved && data.action !== "profile") throw new Error(`Unknown instrument "${reqId}" — onboard it in Admin first`);
    const inst = resolved as InstrumentProfile;

    switch (data.action) {
      case "profile": {
        const r = await fetch(`${BASE}/profile`, { headers });
        const txt = await r.text();
        if (!r.ok) throw new Error(`Auth failed (${r.status}): ${txt.slice(0, 160)}`);
        const j = JSON.parse(txt);
        return { ok: true, tokenValidity: j.tokenValidity ?? null };
      }
      case "intraday": {
        const now = new Date();
        const j = await post("/charts/intraday", {
          securityId: String(p["securityId"]),
          exchangeSegment: inst.futSegment,
          instrument: inst.futInstrument,
          interval: "5",
          oi: true,
          fromDate: istString(new Date(now.getTime() - 4 * 86400000)),
          toDate: istString(now),
        });
        const candles: Candle[] = (j.timestamp ?? []).map((ts: number, i: number) => {
          const o = j.open[i], h = j.high[i], l = j.low[i], c = j.close[i], v = j.volume[i] ?? 0;
          // Approximate per-candle delta (Dhan has no tick-level CVD in REST)
          const d = Math.round((v * (c - o)) / Math.max(1, h - l));
          const openInterest = j.open_interest?.[i] ?? j.oi?.[i] ?? j.openInterest?.[i];
          return { t: ts * 1000, o, h, l, c, v, d, ...(Number.isFinite(openInterest) ? { oi: Number(openInterest) } : {}) };
        });
        return { candles };
      }
      case "ltp": {
        const id = String(p["securityId"]);
        const j = await post("/marketfeed/ltp", { [inst.futSegment]: [Number(id)] });
        return { ltp: j?.data?.[inst.futSegment]?.[id]?.last_price ?? null };
      }
      case "spot": {
        // Generic LTP for any scrip (e.g. NIFTY spot index) used for the futures basis.
        const seg = String(p["seg"]);
        const id = String(p["id"]);
        const j = await post("/marketfeed/ltp", { [seg]: [Number(id)] });
        return { ltp: j?.data?.[seg]?.[id]?.last_price ?? null };
      }
      case "optionchain": {
        const cu = inst.chainUnderlying;
        const underlying = { UnderlyingScrip: cu.scrip === "FUT" ? Number(p["securityId"]) : cu.scrip, UnderlyingSeg: cu.seg };
        let expiry = p["expiry"] as string | undefined;
        if (!expiry) {
          const ex = await post("/optionchain/expirylist", underlying);
          expiry = ex?.data?.[0];
        }
        const j = await post("/optionchain", { ...underlying, Expiry: expiry });
        const oc = j?.data?.oc ?? {};
        const chain: Strike[] = Object.entries(oc).map(([k, v]) => {
          const x = v as { ce?: any; pe?: any };
          const ceOI = x.ce?.oi ?? 0, peOI = x.pe?.oi ?? 0;
          const ceGreeks = x.ce?.greeks ?? {};
          const peGreeks = x.pe?.greeks ?? {};
          return {
            strike: Math.round(Number(k)),
            ceOI,
            peOI,
            ceChg: ceOI - (x.ce?.previous_oi ?? ceOI),
            peChg: peOI - (x.pe?.previous_oi ?? peOI),
            ceGamma: ceGreeks.gamma ?? 0,
            peGamma: peGreeks.gamma ?? 0,
            ceDelta: ceGreeks.delta,
            peDelta: peGreeks.delta,
            ceTheta: ceGreeks.theta,
            peTheta: peGreeks.theta,
            ceVega: ceGreeks.vega,
            peVega: peGreeks.vega,
            ceIv: x.ce?.implied_volatility ?? x.ce?.iv ?? ceGreeks.iv,
            peIv: x.pe?.implied_volatility ?? x.pe?.iv ?? peGreeks.iv,
          };
        });
        chain.sort((a, b) => a.strike - b.strike);
        return { chain, expiry: expiry ?? null, spot: j?.data?.last_price ?? null };
      }
      case "scrip": {
        // Stream the compact scrip master and pick the near-month CRUDEOIL future.
        const r = await fetch(SCRIP_URL);
        if (!r.ok || !r.body) throw new Error(`Scrip master unavailable (${r.status})`);
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        let header: string[] | null = null;
        const today = Date.now();
        let best: { securityId: string; symbol: string; expiry: string; lot: number; ts: number } | null = null;
        const handle = (line: string) => {
          if (!header) {
            header = line.split(",").map((s) => s.trim());
            return;
          }
          if (!line.includes(inst.symbolPrefix)) return;
          const cols = line.split(",");
          const g = (n: string) => cols[header!.indexOf(n)]?.trim() ?? "";
          if (g("SEM_EXM_EXCH_ID") !== inst.scripExch || g("SEM_INSTRUMENT_NAME") !== inst.futInstrument) return;
          const sym = g("SEM_TRADING_SYMBOL");
          if (!sym.startsWith(inst.symbolPrefix)) return;
          const exp = g("SEM_EXPIRY_DATE");
          const ts = Date.parse(exp.replace(" ", "T") + "+05:30");
          if (!(ts >= today)) return;
          if (!best || ts < best.ts)
            best = { securityId: g("SEM_SMST_SECURITY_ID"), symbol: sym, expiry: exp, lot: Number(g("SEM_LOT_UNITS")) || inst.lot, ts };
        };
        for (;;) {
          const { done, value } = await reader.read();
          if (value) buf += dec.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf("\n")) >= 0) {
            handle(buf.slice(0, idx));
            buf = buf.slice(idx + 1);
          }
          if (done) break;
        }
        if (buf) handle(buf);
        if (!best) throw new Error(`${inst.label} near-month future not found in scrip master`);
        return best as { securityId: string; symbol: string; expiry: string; lot: number; ts: number };
      }
      default:
        throw new Error("Unknown action");
    }
  }
