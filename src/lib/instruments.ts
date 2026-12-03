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
  /** Minimum price tick increment */
  tickSize?: number;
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
    overlapBand: 25,
    retestBand: 5,
    lot: 100,
    wallMapRange: 350,
    sessionOpenMin: 540,
    sessionStart: 540, // 09:00 AM IST (MCX open)
    sessionEnd: 1410,  // 11:30 PM IST (MCX close)
    primeWindows: [[540, 780], [1170, 1410]],
    hours: "09:00 AM – 11:30 PM IST",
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
    patternTol: 0.0010,
    tickSize: 1,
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
    overlapBand: 30,
    retestBand: 12,
    lot: 75,
    wallMapRange: 600,
    sessionOpenMin: 555,
    sessionStart: 555, // 09:15 AM IST (NSE open)
    sessionEnd: 930,   // 03:30 PM IST (NSE close)
    primeWindows: [[555, 690], [795, 930]],
    hours: "09:15 AM – 03:30 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 30,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 15,
    minAaaRvol: 1.5,
    spotLtp: { seg: "IDX_I", id: 13 },
    simBase: 24200,
    simScale: 2,
    patternTol: 0.0008,
    tickSize: 0.05,
  },
  BANKNIFTY: {
    id: "BANKNIFTY",
    label: "BANKNIFTY",
    exchange: "NSE",
    futSegment: "NSE_FNO",
    futInstrument: "FUTIDX",
    scripExch: "NSE",
    symbolPrefix: "BANKNIFTY-",
    chainUnderlying: { scrip: 25, seg: "IDX_I" },
    wallZone: 80,
    slBuffer: 10,
    minRisk: 30,
    maxRisk: 250,
    maxPainBand: 50,
    wallOiBand: 200,
    overlapBand: 50,
    retestBand: 25,
    lot: 30,
    wallMapRange: 1500,
    sessionOpenMin: 555,
    sessionStart: 555, // 09:15 AM IST (NSE open)
    sessionEnd: 930,   // 03:30 PM IST (NSE close)
    primeWindows: [[555, 690], [795, 930]],
    hours: "09:15 AM – 03:30 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 60,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 30,
    minAaaRvol: 1.5,
    spotLtp: { seg: "IDX_I", id: 25 },
    simBase: 51200,
    simScale: 3,
    patternTol: 0.0008,
    tickSize: 0.05,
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
    wallZone: 150,
    slBuffer: 25,
    minRisk: 40,
    maxRisk: 400,
    maxPainBand: 100,
    wallOiBand: 500,
    overlapBand: 200,
    retestBand: 40,
    lot: 10,
    wallMapRange: 2000,
    sessionOpenMin: 540,
    sessionStart: 540, // 09:00 AM IST
    sessionEnd: 1415,  // 11:35 PM IST
    primeWindows: [[540, 780], [1170, 1415]],
    hours: "09:00 AM – 11:35 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 150,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 50,
    minAaaRvol: 1.5,
    spotLtp: null,
    simBase: 78500,
    simScale: 5,
    patternTol: 0.0010,
    tickSize: 1,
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
    wallZone: 250,
    slBuffer: 50,
    minRisk: 60,
    maxRisk: 600,
    maxPainBand: 200,
    wallOiBand: 500,
    overlapBand: 300,
    retestBand: 60,
    lot: 5,
    wallMapRange: 3500,
    sessionOpenMin: 540,
    sessionStart: 540, // 09:00 AM IST
    sessionEnd: 1415,  // 11:35 PM IST
    primeWindows: [[540, 780], [1170, 1415]],
    hours: "09:00 AM – 11:35 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 250,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 80,
    minAaaRvol: 1.5,
    spotLtp: null,
    simBase: 92000,
    simScale: 6,
    patternTol: 0.0012,
    tickSize: 1,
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
    wallZone: 2,
    slBuffer: 0.4,
    minRisk: 0.8,
    maxRisk: 10,
    maxPainBand: 1,
    wallOiBand: 5,
    overlapBand: 2,
    retestBand: 0.5,
    lot: 1250,
    wallMapRange: 40,
    sessionOpenMin: 540,
    sessionStart: 540, // 09:00 AM IST
    sessionEnd: 1415,  // 11:35 PM IST
    primeWindows: [[540, 780], [1170, 1415]],
    hours: "09:00 AM – 11:35 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 2.5,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 1,
    minAaaRvol: 1.5,
    spotLtp: null,
    simBase: 245,
    simScale: 0.1,
    patternTol: 0.0015,
    tickSize: 0.1,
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
    wallZone: 3,
    slBuffer: 0.5,
    minRisk: 1,
    maxRisk: 12,
    maxPainBand: 1.5,
    wallOiBand: 5,
    overlapBand: 3,
    retestBand: 0.6,
    lot: 2500,
    wallMapRange: 50,
    sessionOpenMin: 540,
    sessionStart: 540, // 09:00 AM IST
    sessionEnd: 1415,  // 11:35 PM IST
    primeWindows: [[540, 780], [1170, 1415]],
    hours: "09:00 AM – 11:35 PM IST",
    atrPeriod: 14,
    maxCandleAtrMult: 2,
    overextendPts: 3.5,
    minAaaRr: 1.8,
    htfClearanceR: 1.5,
    trapBand: 1.2,
    minAaaRvol: 1.5,
    spotLtp: null,
    simBase: 840,
    simScale: 0.2,
    patternTol: 0.0012,
    tickSize: 0.05,
  },
};

export const DEFAULT_PROFILE = INSTRUMENTS.CRUDEOIL;
