import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Candle, Strike } from "./sim";
import type { Trade } from "./engine";

const instrument = z.enum(["CRUDEOIL", "NIFTY"]);

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

async function checkPin(pin: string) {
  const expected = process.env["ADMIN_PIN"];
  if (!expected) throw new Error("Admin PIN is not configured");
  const { createHash, timingSafeEqual } = await import("node:crypto");
  const d = (v: string) => createHash("sha256").update(v).digest();
  if (!timingSafeEqual(d(pin), d(expected))) throw new Error("Wrong admin PIN");
}

export type DeskFeed = {
  candles: Candle[]; chain: Strike[]; ltp: number | null; expiry: string | null;
  status: string; error: string | null; updatedAt: string | null;
  tokenSavedAt: string | null; paused: string | null; configured: boolean; futSymbol: string;
  trades: Trade[];
};

/** Public read of the shared server-side feed. Never returns credentials. */
export const getDeskFeed = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ instrument }).parse(d))
  .handler(async ({ data }): Promise<DeskFeed> => {
    const db = await admin();
    const [{ data: st }, { data: cfg }, { data: tr }] = await Promise.all([
      db.from("desk_state").select("*").eq("instrument", data.instrument).maybeSingle(),
      db.from("desk_config").select("client_id, token, token_saved_at, paused_reason, crude_fut_symbol, nifty_fut_symbol, crude_fut_id, nifty_fut_id").eq("id", 1).maybeSingle(),
      db.from("desk_trades").select("data").eq("instrument", data.instrument).order("opened_at", { ascending: false }).limit(200),
    ]);
    const futId = data.instrument === "NIFTY" ? cfg?.nifty_fut_id : cfg?.crude_fut_id;
    return {
      candles: (st?.candles as Candle[] | undefined) ?? [],
      chain: (st?.chain as Strike[] | undefined) ?? [],
      ltp: st?.ltp ?? null,
      expiry: st?.expiry ?? null,
      status: st?.status ?? "idle",
      error: st?.error ?? null,
      updatedAt: st?.updated_at ?? null,
      tokenSavedAt: cfg?.token_saved_at ?? null,
      paused: cfg?.paused_reason ?? null,
      configured: !!(cfg?.client_id && cfg?.token && futId),
      futSymbol: (data.instrument === "NIFTY" ? cfg?.nifty_fut_symbol : cfg?.crude_fut_symbol) ?? "",
      trades: ((tr ?? []).map((r) => r.data) as unknown as Trade[]).reverse(),
    };
  });

/** All server-tracked trades for the journal. */
export const getDeskTrades = createServerFn({ method: "GET" }).handler(async () => {
  const db = await admin();
  const { data } = await db.from("desk_trades").select("data").order("opened_at", { ascending: true }).limit(1000);
  return ((data ?? []).map((r) => r.data) as unknown as Trade[]);
});

const pinOnly = z.object({ pin: z.string().min(1).max(100) });

export const adminLoad = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => pinOnly.parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const db = await admin();
    const { data: c } = await db.from("desk_config").select("*").eq("id", 1).single();
    return {
      clientId: c?.client_id ?? "", hasToken: !!c?.token, tokenSavedAt: c?.token_saved_at ?? null,
      crudeFutId: c?.crude_fut_id ?? "", crudeFutSymbol: c?.crude_fut_symbol ?? "",
      niftyFutId: c?.nifty_fut_id ?? "", niftyFutSymbol: c?.nifty_fut_symbol ?? "",
      telegramChatId: c?.telegram_chat_id ?? "", alertsEnabled: c?.alerts_enabled ?? true, paused: c?.paused_reason ?? null,
    };
  });

const saveSchema = pinOnly.extend({
  clientId: z.string().max(50),
  token: z.string().max(4000).optional(),
  crudeFutId: z.string().max(30), crudeFutSymbol: z.string().max(100),
  niftyFutId: z.string().max(30), niftyFutSymbol: z.string().max(100),
  telegramChatId: z.string().max(40),
  alertsEnabled: z.boolean(),
});

export const adminSave = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => saveSchema.parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const db = await admin();
    const upd: { [k: string]: string | boolean | null } = {
      client_id: data.clientId.trim(), crude_fut_id: data.crudeFutId.trim(), crude_fut_symbol: data.crudeFutSymbol,
      nifty_fut_id: data.niftyFutId.trim(), nifty_fut_symbol: data.niftyFutSymbol,
      telegram_chat_id: data.telegramChatId.trim(), alerts_enabled: data.alertsEnabled,
      paused_reason: null, updated_at: new Date().toISOString(),
    };
    if (data.token?.trim()) { upd["token"] = data.token.trim(); upd["token_saved_at"] = new Date().toISOString(); }
    const { error } = await db.from("desk_config").update(upd as never).eq("id", 1);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const adminTestDhan = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => pinOnly.parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const db = await admin();
    const { data: c } = await db.from("desk_config").select("client_id, token").eq("id", 1).single();
    const { dhanRequest } = await import("./dhan-core");
    return dhanRequest({ clientId: c?.client_id ?? "", token: c?.token ?? "", action: "profile" }) as Promise<{ ok: boolean }>;
  });

export const adminLookup = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => pinOnly.extend({ instrument }).parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const { dhanRequest } = await import("./dhan-core");
    return dhanRequest({ clientId: "", token: "", action: "scrip", payload: { instrument: data.instrument } }) as Promise<{ securityId: string; symbol: string; expiry: string }>;
  });

export const adminTelegramChats = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => pinOnly.parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const { recentChats } = await import("./telegram.server");
    return recentChats();
  });

export const adminTelegramTest = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => pinOnly.extend({ chatId: z.string().min(1).max(40) }).parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const { sendTelegram } = await import("./telegram.server");
    await sendTelegram(data.chatId, "✅ <b>TradeWall connected</b>\nYou will get A+ / AAA+ trade alerts here.");
    return { ok: true };
  });

export const adminRunSync = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => pinOnly.parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const { runDeskSync } = await import("./desk-sync.server");
    return runDeskSync(await admin());
  });
