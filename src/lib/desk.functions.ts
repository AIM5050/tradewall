import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Candle, Strike } from "./sim";
import type { Trade } from "./engine";
import { type InstrumentRow, type EngineFlags, DEFAULT_FLAGS, BUILTIN_ROWS } from "./instrument-row";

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

/** Public read of available instruments for the dashboard selector. */
export const getDeskInstruments = createServerFn({ method: "GET" }).handler(async () => {
  const db = await admin();
  const { data } = await db.from("desk_instruments").select("*").eq("enabled", true).order("sort_order");
  return ((data && data.length > 0) ? data : BUILTIN_ROWS) as InstrumentRow[];
});

export type OpenPosition = {
  instrument: string; dir: "BUY" | "SELL"; entry: number; sl: number; t1: number; t2: number;
  grade: string; confidence: number; openedAt: string | null; ltp: number | null; lastLog: string | null;
};

/** Public read: every OPEN trade across all instruments, for the dashboard header ribbon. */
export const getOpenPositions = createServerFn({ method: "GET" }).handler(async (): Promise<OpenPosition[]> => {
  const db = await admin();
  const [{ data: rows }, { data: states }] = await Promise.all([
    db.from("desk_trades").select("data, instrument, opened_at").eq("status", "OPEN").order("opened_at", { ascending: false }).limit(50),
    db.from("desk_state").select("instrument, ltp"),
  ]);
  const ltpOf = new Map<string, number | null>((states ?? []).map((s) => [s.instrument as string, (s.ltp as number | null) ?? null]));
  return (rows ?? [])
    .map((r) => {
      const t = r.data as unknown as Trade;
      return {
        instrument: (r.instrument as string) ?? t.instrument ?? "",
        dir: t.dir, entry: t.entry, sl: t.sl, t1: t.t1, t2: t.t2, grade: t.grade ?? "", confidence: t.confidence ?? 0,
        openedAt: (r.opened_at as string | null) ?? null, ltp: ltpOf.get((r.instrument as string) ?? "") ?? null,
        lastLog: t.log?.at(-1)?.text ?? null,
      };
    })
    .filter((p) => p.instrument);
});

/** Public read of the shared server-side feed for any instrument. */
export const getDeskFeed = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ instrument: z.string().min(1).max(50) }).parse(d))
  .handler(async ({ data }): Promise<DeskFeed> => {
    const db = await admin();
    const [{ data: st }, { data: cfg }, { data: tr }, { data: instRow }] = await Promise.all([
      db.from("desk_state").select("*").eq("instrument", data.instrument).maybeSingle(),
      db.from("desk_config").select("client_id, token, token_saved_at, paused_reason, crude_fut_symbol, nifty_fut_symbol, crude_fut_id, nifty_fut_id").eq("id", 1).maybeSingle(),
      db.from("desk_trades").select("data").eq("instrument", data.instrument).order("opened_at", { ascending: false }).limit(200),
      db.from("desk_instruments").select("fut_id, fut_symbol").eq("id", data.instrument).maybeSingle(),
    ]);

    const futId = instRow?.fut_id || (data.instrument === "NIFTY" ? cfg?.nifty_fut_id : data.instrument === "CRUDEOIL" ? cfg?.crude_fut_id : "");
    const futSymbol = instRow?.fut_symbol || (data.instrument === "NIFTY" ? cfg?.nifty_fut_symbol : data.instrument === "CRUDEOIL" ? cfg?.crude_fut_symbol : "") || "";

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
      futSymbol,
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
    const [{ data: c }, { data: insts }] = await Promise.all([
      db.from("desk_config").select("*").eq("id", 1).single(),
      db.from("desk_instruments").select("*").order("sort_order"),
    ]);
    return {
      clientId: c?.client_id ?? "",
      hasToken: !!c?.token,
      tokenSavedAt: c?.token_saved_at ?? null,
      crudeFutId: c?.crude_fut_id ?? "",
      crudeFutSymbol: c?.crude_fut_symbol ?? "",
      niftyFutId: c?.nifty_fut_id ?? "",
      niftyFutSymbol: c?.nifty_fut_symbol ?? "",
      telegramChatId: c?.telegram_chat_id ?? "",
      alertsEnabled: c?.alerts_enabled ?? true,
      paused: c?.paused_reason ?? null,
      engineFlags: (c?.engine_flags as EngineFlags | undefined) ?? DEFAULT_FLAGS,
      instruments: ((insts && insts.length > 0) ? insts : BUILTIN_ROWS) as InstrumentRow[],
    };
  });

const saveSchema = pinOnly.extend({
  clientId: z.string().max(50),
  token: z.string().max(4000).optional(),
  crudeFutId: z.string().max(30),
  crudeFutSymbol: z.string().max(100),
  niftyFutId: z.string().max(30),
  niftyFutSymbol: z.string().max(100),
  telegramChatId: z.string().max(300),
  alertsEnabled: z.boolean(),
  engineFlags: z.object({
    sessionWindows: z.boolean(),
    dynamicAtr: z.boolean(),
    expiryGamma: z.boolean(),
    strikeMigration: z.boolean(),
  }).optional(),
});

export const adminSave = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => saveSchema.parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const db = await admin();
    const upd: Record<string, unknown> = {
      client_id: data.clientId.trim(),
      crude_fut_id: data.crudeFutId.trim(),
      crude_fut_symbol: data.crudeFutSymbol,
      nifty_fut_id: data.niftyFutId.trim(),
      nifty_fut_symbol: data.niftyFutSymbol,
      telegram_chat_id: data.telegramChatId.trim(),
      alerts_enabled: data.alertsEnabled,
      paused_reason: null,
      updated_at: new Date().toISOString(),
    };
    if (data.token?.trim()) {
      upd["token"] = data.token.trim();
      upd["token_saved_at"] = new Date().toISOString();
    }
    if (data.engineFlags) {
      upd["engine_flags"] = data.engineFlags;
    }
    const { error } = await db.from("desk_config").update(upd as never).eq("id", 1);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const adminSaveInstrument = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => pinOnly.extend({ row: z.record(z.unknown()) }).parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const db = await admin();
    const { error } = await db.from("desk_instruments").upsert(data.row as never);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const adminDeleteInstrument = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => pinOnly.extend({ id: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const db = await admin();
    const { error } = await db.from("desk_instruments").delete().eq("id", data.id);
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
  .inputValidator((d: unknown) => pinOnly.extend({ instrument: z.string().min(1) }).parse(d))
  .handler(async ({ data }) => {
    await checkPin(data.pin);
    const db = await admin();
    const { data: row } = await db.from("desk_instruments").select("*").eq("id", data.instrument).maybeSingle();
    const { profileFromRow } = await import("./instrument-row");
    const { dhanRequest } = await import("./dhan-core");
    return dhanRequest({ clientId: "", token: "", action: "scrip", payload: { instrument: data.instrument }, ...(row ? { profile: profileFromRow(row as never) } : {}) }) as Promise<{ securityId: string; symbol: string; expiry: string }>;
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
