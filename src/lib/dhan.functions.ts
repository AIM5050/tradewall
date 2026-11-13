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
 * Touches ZERO database tables and consumes ZERO database run credits.
 */
export const dhanDirectFeed = createServerFn({ method: "POST" })
  .inputValidator(
    (i: {
      clientId: string;
      token: string;
      securityId: string;
      instrument: string;
      profile?: InstrumentProfile;
    }) => {
      if (!i.clientId || !i.token) throw new Error("Missing Dhan Client ID or Access Token in Settings");
      if (!i.securityId) throw new Error("Missing Futures Security ID in Settings");
      return i;
    }
  )
  .handler(async ({ data }): Promise<DhanDirectFeedResult> => {
    const creds = { clientId: data.clientId, token: data.token };
    const payload = { securityId: data.securityId, instrument: data.instrument };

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
