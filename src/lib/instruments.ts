// Per-instrument profiles: exchange routing + strategy thresholds scaled to each market.
export type InstrumentId =
  | "CRUDEOIL"
  | "NIFTY"
  | "BANKNIFTY"
  | "GOLDM"
  | "SILVERM"
  | "NATURALGAS"
  | "COPPER";

export type InstrumentProfile = {
  id: InstrumentId;
  label: string;
  exchange: string;
  /** Dhan exchange segment + instrument type for the futures contract */
  futSegment: "MCX_COMM" | "NSE_FNO";
  futInstrument: "FUTCOM" | "FUTIDX";
  /** Scrip master filters */
  scripExch: "MCX" | "NSE";
  symbolPrefix: string;
  /** Option chain underlying: Commodity chains hang off the future, Nifty/BankNifty off index scrip */
  chainUnderlying: { scrip: number | "FUT"; seg: string };
  wallZone: number;
  slBuffer: number;
  minRisk: number;
  maxRisk: number;
  maxPainBand: number;
  wallOiBand: number;
  overlapBand: number;
  retestBand: number;
  lot: number;
  wallMapRange: number;
  /** AAA+ gate calibration */
  sessionOpenMin: number;
  atrPeriod: number;
  maxCandleAtrMult: number;
  overextendPts: number;
  minAaaRr: number;
  htfClearanceR: number;
  trapBand: number;
  minAaaRvol: number;
  /** Spot index LTP source for futures-basis tracking (null = no spot feed) */
  spotLtp: { seg: string; id: number } | null;
  /** Session window in IST minutes-from-midnight */
  sessionStart: number;
  sessionEnd: number;
  /** Prime windows (IST minutes) with the cleanest institutional flow */
  primeWindows: [number, number][];
  /** Simulator */
  simBase: number;
  simScale: number;
  hours: string;
  /** Peak equality tolerance percentage for Double Top/Bottom and H&S patterns */
  patternTol?: number;
};

export const INSTRUMENTS: Record<InstrumentId, InstrumentProfile> = {
  CRUDEOIL: {
    id: "CRUDEOIL",
    label: "CRUDEOIL",
    exchange: "MCX",
    futSegment: "MCX_COMM",
    futInstrument: "FUTCOM",
    scripExch: "MCX",
    symbolPrefix: "CRUDEOIL-",
    chainUnderlying: { scrip: "FUT", seg: "MCX_COMM" },
    wallZone: 20,
    slBuffer: 2,
    minRisk: 4,
    maxRisk: 60,
    maxPainBand: 10,
    wallOiBand: 50,
    overlapBand: 25, // Strike gap 50: only same-strike walls trigger compression
    retestBand: 5,
    lot: 100,
    wallMapRange: 350,
    sessionOpenMin: 660,
    sessionStart: 660, // 11:00 AM IST
    sessionEnd: 1350,  // 10:30 PM IST
    primeWindows: [[660, 780], [1170, 1350]],
    hours: "11:00 AM – 10:30 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 20,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 10,
    minAaaRvol: 1.5,
    spotLtp: null,
    simBase: 5920,
    simScale: 1,
    patternTol: 0.0010, // 0.10% (~8.5 pts on 8,500)
  },
  NIFTY: {
    id: "NIFTY",
    label: "NIFTY",
    exchange: "NSE",
    futSegment: "NSE_FNO",
    futInstrument: "FUTIDX",
    scripExch: "NSE",
    symbolPrefix: "NIFTY-",
    chainUnderlying: { scrip: 13, seg: "IDX_I" },
    wallZone: 40,
    slBuffer: 5,
    minRisk: 15,
    maxRisk: 120,
    maxPainBand: 25,
    wallOiBand: 100,
    overlapBand: 30, // Strike gap 50: only same-strike walls trigger compression
    retestBand: 12,
    lot: 75,
    wallMapRange: 600,
    sessionOpenMin: 600,
    sessionStart: 600, // 10:00 AM IST
    sessionEnd: 915,   // 03:15 PM IST
    primeWindows: [[600, 690], [795, 915]],
    hours: "10:00 AM – 3:15 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 30,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 15,
    minAaaRvol: 1.5,
    spotLtp: { seg: "IDX_I", id: 13 },
    simBase: 24500,
    simScale: 3,
    patternTol: 0.0010, // 0.10% (~25 pts on 24,700)
  },
  BANKNIFTY: {
    id: "BANKNIFTY",
    label: "BANKNIFTY",
    exchange: "NSE",
    futSegment: "NSE_FNO",
    futInstrument: "FUTIDX",
    scripExch: "NSE",
    symbolPrefix: "BANKNIFTY-",
    chainUnderlying: { scrip: 25, seg: "IDX_I" }, // Nifty Bank Index scrip ID 25 in Dhan
    wallZone: 80,
    slBuffer: 10,
    minRisk: 30,
    maxRisk: 250,
    maxPainBand: 50,
    wallOiBand: 200,
    overlapBand: 50, // Strike gap 100: only same-strike walls trigger compression
    retestBand: 25,
    lot: 30,
    wallMapRange: 1500,
    sessionOpenMin: 600,
    sessionStart: 600, // 10:00 AM IST
    sessionEnd: 915,   // 03:15 PM IST
    primeWindows: [[600, 690], [795, 915]],
    hours: "10:00 AM – 3:15 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 70,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 30,
    minAaaRvol: 1.5,
    spotLtp: { seg: "IDX_I", id: 25 },
    simBase: 52000,
    simScale: 5,
    patternTol: 0.0010, // 0.10% (~50 pts on 52,000)
  },
  GOLDM: {
    id: "GOLDM",
    label: "GOLDM",
    exchange: "MCX",
    futSegment: "MCX_COMM",
    futInstrument: "FUTCOM",
    scripExch: "MCX",
    symbolPrefix: "GOLDM-",
    chainUnderlying: { scrip: "FUT", seg: "MCX_COMM" },
    wallZone: 120,
    slBuffer: 10,
    minRisk: 30,
    maxRisk: 250,
    maxPainBand: 100,
    wallOiBand: 250,
    overlapBand: 120,
    retestBand: 25,
    lot: 10,
    wallMapRange: 2500,
    sessionOpenMin: 540,
    sessionStart: 540, // 9:00 AM IST
    sessionEnd: 1415,  // 11:35 PM IST
    primeWindows: [[540, 780], [1170, 1415]],
    hours: "9:00 AM – 11:35 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 100,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 50,
    minAaaRvol: 1.5,
    spotLtp: null,
    simBase: 138000,
    simScale: 10,
    patternTol: 0.0008, // 0.08% (~110 pts on 138,000)
  },
  SILVERM: {
    id: "SILVERM",
    label: "SILVERM",
    exchange: "MCX",
    futSegment: "MCX_COMM",
    futInstrument: "FUTCOM",
    scripExch: "MCX",
    symbolPrefix: "SILVERM-",
    chainUnderlying: { scrip: "FUT", seg: "MCX_COMM" },
    wallZone: 180,
    slBuffer: 15,
    minRisk: 40,
    maxRisk: 350,
    maxPainBand: 150,
    wallOiBand: 250,
    overlapBand: 180,
    retestBand: 35,
    lot: 5,
    wallMapRange: 3000,
    sessionOpenMin: 540,
    sessionStart: 540, // 9:00 AM IST
    sessionEnd: 1415,  // 11:35 PM IST
    primeWindows: [[540, 780], [1170, 1415]],
    hours: "9:00 AM – 11:35 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 150,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 75,
    minAaaRvol: 1.5,
    spotLtp: null,
    simBase: 92000,
    simScale: 10,
    patternTol: 0.0008, // 0.08% (~75 pts on 92,000)
  },
  NATURALGAS: {
    id: "NATURALGAS",
    label: "NATURALGAS",
    exchange: "MCX",
    futSegment: "MCX_COMM",
    futInstrument: "FUTCOM",
    scripExch: "MCX",
    symbolPrefix: "NATURALGAS-",
    chainUnderlying: { scrip: "FUT", seg: "MCX_COMM" },
    wallZone: 2.0,
    slBuffer: 0.2,
    minRisk: 0.8,
    maxRisk: 4.5,
    maxPainBand: 1.5,
    wallOiBand: 5,
    overlapBand: 1.5,
    retestBand: 0.4,
    lot: 1250,
    wallMapRange: 25,
    sessionOpenMin: 540,
    sessionStart: 540, // 9:00 AM IST
    sessionEnd: 1415,  // 11:35 PM IST
    primeWindows: [[540, 780], [1170, 1415]],
    hours: "9:00 AM – 11:35 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 2.0,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 1.0,
    minAaaRvol: 1.5,
    spotLtp: null,
    simBase: 220,
    simScale: 0.1,
    patternTol: 0.0015, // 0.15% (~0.33 pts on 220)
  },
  COPPER: {
    id: "COPPER",
    label: "COPPER",
    exchange: "MCX",
    futSegment: "MCX_COMM",
    futInstrument: "FUTCOM",
    scripExch: "MCX",
    symbolPrefix: "COPPER-",
    chainUnderlying: { scrip: "FUT", seg: "MCX_COMM" },
    wallZone: 2.5,
    slBuffer: 0.3,
    minRisk: 1.0,
    maxRisk: 6.0,
    maxPainBand: 2.0,
    wallOiBand: 5,
    overlapBand: 1.5,
    retestBand: 0.6,
    lot: 2500,
    wallMapRange: 35,
    sessionOpenMin: 540,
    sessionStart: 540, // 9:00 AM IST
    sessionEnd: 1415,  // 11:35 PM IST
    primeWindows: [[540, 780], [1170, 1415]],
    hours: "9:00 AM – 11:35 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 2.5,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 1.2,
    minAaaRvol: 1.5,
    spotLtp: null,
    simBase: 850,
    simScale: 0.2,
    patternTol: 0.0012, // 0.12% (~1.0 pt on 850)
  },
};

export const DEFAULT_PROFILE = INSTRUMENTS.CRUDEOIL;
