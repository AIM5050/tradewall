// Mapping between the admin-managed `desk_instruments` rows and the engine's InstrumentProfile.
// Client-safe: imported by both the dashboard and server functions.
import { INSTRUMENTS, DEFAULT_PROFILE, type InstrumentId, type InstrumentProfile } from "./instruments";

export type EngineFlags = {
  sessionWindows: boolean;
  dynamicAtr: boolean;
  expiryGamma: boolean;
  strikeMigration: boolean;
};

export const DEFAULT_FLAGS: EngineFlags = {
  sessionWindows: true,
  dynamicAtr: true,
  expiryGamma: true,
  strikeMigration: true,
};

export type InstrumentRow = {
  id: string;
  label: string;
  exchange: string;
  enabled: boolean;
  sort_order: number;
  fut_id: string;
  fut_symbol: string;
  fut_segment: string;
  fut_instrument: string;
  scrip_exch: string;
  symbol_prefix: string;
  chain_underlying_scrip: string;
  chain_underlying_seg: string;
  spot_seg: string | null;
  spot_id: number | null;
  wall_zone: number;
  sl_buffer: number;
  min_risk: number;
  max_risk: number;
  max_pain_band: number;
  wall_oi_band: number;
  overlap_band: number;
  retest_band: number;
  lot: number;
  wall_map_range: number;
  session_open_min: number;
  atr_period: number;
  max_candle_atr_mult: number;
  overextend_pts: number;
  min_aaa_rr: number;
  htf_clearance_r: number;
  trap_band: number;
  min_aaa_rvol: number;
  session_start: number;
  session_end: number;
  sim_base: number;
  sim_scale: number;
  hours: string;
  pattern_tol?: number;
};

const n = (v: unknown, fb: number) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v !== "" ? Number(v) : fb);

/** Build an engine profile from an admin-managed row (or a plain object of the same shape). */
export function profileFromRow(r: InstrumentRow): InstrumentProfile {
  const scrip = r.chain_underlying_scrip === "FUT" ? ("FUT" as const) : Number(r.chain_underlying_scrip) || "FUT";
  return {
    id: (r.id as InstrumentId) ?? r.id,
    label: r.label || r.id,
    exchange: r.exchange,
    futSegment: (r.fut_segment as InstrumentProfile["futSegment"]) || "MCX_COMM",
    futInstrument: (r.fut_instrument as InstrumentProfile["futInstrument"]) || "FUTCOM",
    scripExch: (r.scrip_exch as InstrumentProfile["scripExch"]) || "MCX",
    symbolPrefix: r.symbol_prefix,
    chainUnderlying: { scrip, seg: r.chain_underlying_seg || r.fut_segment },
    wallZone: n(r.wall_zone, 20),
    slBuffer: n(r.sl_buffer, 2),
    minRisk: n(r.min_risk, 4),
    maxRisk: n(r.max_risk, 60),
    maxPainBand: n(r.max_pain_band, 10),
    wallOiBand: n(r.wall_oi_band, 50),
    overlapBand: n(r.overlap_band, 50),
    retestBand: n(r.retest_band, 5),
    lot: Math.round(n(r.lot, 100)),
    wallMapRange: Math.round(n(r.wall_map_range, 350)),
    sessionOpenMin: Math.round(n(r.session_open_min, 540)),
    atrPeriod: Math.round(n(r.atr_period, 14)),
    maxCandleAtrMult: n(r.max_candle_atr_mult, 2),
    overextendPts: n(r.overextend_pts, 20),
    minAaaRr: n(r.min_aaa_rr, 1.8),
    htfClearanceR: n(r.htf_clearance_r, 1.5),
    trapBand: n(r.trap_band, 10),
    minAaaRvol: n(r.min_aaa_rvol, 1.5),
    spotLtp: r.spot_seg && r.spot_id != null ? { seg: r.spot_seg, id: r.spot_id } : null,
    sessionStart: Math.round(n(r.session_start, 540)),
    sessionEnd: Math.round(n(r.session_end, 1415)),
    primeWindows: [[Math.round(n(r.session_start, 540)), Math.round(n(r.session_start, 540)) + 240], [Math.round(n(r.session_end, 1415)) - 245, Math.round(n(r.session_end, 1415))]],
    simBase: n(r.sim_base, 5920),
    simScale: n(r.sim_scale, 1),
    hours: r.hours || "",
    patternTol: n(r.pattern_tol, 0.0012),
  };
}

/** Admin rows for the two built-in instruments (used as fallback and admin seeding). */
export const BUILTIN_ROWS: InstrumentRow[] = (Object.keys(INSTRUMENTS) as InstrumentId[]).map((id, i) => {
  const P = INSTRUMENTS[id];
  return {
    id: P.id,
    label: P.label,
    exchange: P.exchange,
    enabled: true,
    sort_order: (i + 1) * 10,
    fut_id: "",
    fut_symbol: "",
    fut_segment: P.futSegment,
    fut_instrument: P.futInstrument,
    scrip_exch: P.scripExch,
    symbol_prefix: P.symbolPrefix,
    chain_underlying_scrip: P.chainUnderlying.scrip === "FUT" ? "FUT" : String(P.chainUnderlying.scrip),
    chain_underlying_seg: P.chainUnderlying.seg,
    spot_seg: P.spotLtp?.seg ?? null,
    spot_id: P.spotLtp?.id ?? null,
    wall_zone: P.wallZone,
    sl_buffer: P.slBuffer,
    min_risk: P.minRisk,
    max_risk: P.maxRisk,
    max_pain_band: P.maxPainBand,
    wall_oi_band: P.wallOiBand,
    overlap_band: P.overlapBand,
    retest_band: P.retestBand,
    lot: P.lot,
    wall_map_range: P.wallMapRange,
    session_open_min: P.sessionOpenMin,
    atr_period: P.atrPeriod,
    max_candle_atr_mult: P.maxCandleAtrMult,
    overextend_pts: P.overextendPts,
    min_aaa_rr: P.minAaaRr,
    htf_clearance_r: P.htfClearanceR,
    trap_band: P.trapBand,
    min_aaa_rvol: P.minAaaRvol,
    session_start: P.sessionStart,
    session_end: P.sessionEnd,
    sim_base: P.simBase,
    sim_scale: P.simScale,
    hours: P.hours,
    pattern_tol: P.patternTol ?? 0.0010,
  };
});

/** Built-in profile for any known id, else the crude default (used by the demo simulator). */
export function builtinProfile(id: string): InstrumentProfile {
  return INSTRUMENTS[id as InstrumentId] ?? DEFAULT_PROFILE;
}
