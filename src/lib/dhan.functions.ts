import { createServerFn } from "@tanstack/react-start";
import { dhanRequest, type DhanInput } from "./dhan-core";
import type { Candle, Strike } from "./sim";
import type { InstrumentProfile } from "./instruments";

export const dhanCall = createServerFn({ method: "POST" })
  .inputValidator((i: DhanInput) => {
    if (!i || typeof i.action !== "string") throw new Error("Bad request");
    if (i.action !== "scrip" && (!i.clientId || !i.token)) throw new Error("Missing Dhan Client ID or Access Token");
    return i;
  })
  .handler(async ({ data }) => dhanRequest(data));

export type DhanDirectFeedResult = {
  candles: Candle[];
  chain: Strike[];
  ltp: number | null;
  expiry: string | null;
};

/**
 * Browser-Direct live feed: stateless Edge proxy that fetches Dhan candles, LTP & option chain.
 * If browser credentials are blank, it automatically falls back to your saved Admin credentials.
 */
export const dhanDirectFeed = createServerFn({ method: "POST" })
  .inputValidator(
    (i: {
      clientId?: string;
      token?: string;
      securityId?: string;
      instrument: string;
      profile?: InstrumentProfile;
    }) => {
      if (!i.instrument) throw new Error("Missing instrument");
      return i;
    }
  )
  .handler(async ({ data }): Promise<DhanDirectFeedResult> => {
    let clientId = data.clientId?.trim();
    let token = data.token?.trim();
    let securityId = data.securityId?.trim();

    // Auto-fallback: if browser settings are empty, read from existing Admin config
    if (!clientId || !token || !securityId) {
      try {
        const db = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
        const [{ data: c }, { data: row }] = await Promise.all([
          db.from("desk_config").select("client_id, token, crude_fut_id, nifty_fut_id").eq("id", 1).maybeSingle(),
          db.from("desk_instruments").select("fut_id").eq("id", data.instrument).maybeSingle(),
        ]);
        if (!clientId) clientId = c?.client_id ?? "";
        if (!token) token = c?.token ?? "";
        if (!securityId) {
          securityId = row?.fut_id || (data.instrument === "NIFTY" ? c?.nifty_fut_id : data.instrument === "CRUDEOIL" ? c?.crude_fut_id : "") || "";
        }
      } catch (e) {
        console.warn("Could not read admin fallback credentials (database may be paused):", e);
      }
    }

    if (!clientId || !token) {
      throw new Error("Missing Dhan Client ID or Access Token. Save in Admin or click the gear icon.");
    }
    if (!securityId) {
      throw new Error(`Missing futures Security ID for ${data.instrument}. Configure in Admin or Settings.`);
    }

    const creds = { clientId, token };
    const payload = { securityId, instrument: data.instrument };

    const [intra, ltpRes] = await Promise.all([
      dhanRequest({ ...creds, profile: data.profile, action: "intraday", payload }) as Promise<{ candles: Candle[] }>,
      dhanRequest({ ...creds, profile: data.profile, action: "ltp", payload }) as Promise<{ ltp: number | null }>,
    ]);

    let chainRes: { chain: Strike[]; expiry: string | null } | null = null;
    try {
      chainRes = (await dhanRequest({
        ...creds,
        profile: data.profile,
        action: "optionchain",
        payload,
      })) as unknown as { chain: Strike[]; expiry: string | null };
    } catch (e) {
      console.error("browser direct chain error", e);
    }

    return {
      candles: intra.candles.slice(-400),
      chain: chainRes?.chain ?? [],
      ltp: ltpRes.ltp,
      expiry: chainRes?.expiry ?? null,
    };
  });
