// Per-instrument profiles: exchange routing + strategy thresholds scaled to each market.
export type InstrumentId = "CRUDEOIL" | "NIFTY";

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
  /** Option chain underlying: Crude chain hangs off the future, Nifty off the index (scrip 13) */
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
  /** Spot index LTP source for futures-basis tracking (null = no spot feed, basis pillar exempt) */
  spotLtp: { seg: string; id: number } | null;
  /** Session window in IST minutes-from-midnight (start = open, end = last trade minute + grace) */
  sessionStart: number;
  sessionEnd: number;
  /** Prime windows (IST minutes) with the cleanest institutional flow; signals outside get penalized when the session-window toggle is on */
  primeWindows: [number, number][];
  /** Simulator */
  simBase: number;
  simScale: number;
  hours: string;
  /** Peak equality tolerance percentage for Double Top/Bottom and H&S patterns (e.g. 0.0010 = 0.10%) */
  patternTol?: number;
};

export const INSTRUMENTS: Record<InstrumentId, InstrumentProfile> = {
  CRUDEOIL: {
    id: "CRUDEOIL", label: "CRUDEOIL", exchange: "MCX",
    futSegment: "MCX_COMM", futInstrument: "FUTCOM", scripExch: "MCX", symbolPrefix: "CRUDEOIL-",
    chainUnderlying: { scrip: "FUT", seg: "MCX_COMM" },
    wallZone: 20, slBuffer: 2, minRisk: 4, maxRisk: 60, maxPainBand: 10, wallOiBand: 50, overlapBand: 50, retestBand: 5,
    lot: 100, wallMapRange: 350, sessionOpenMin: 660,sessionStart: 660, // 11:00 AM IST (660 mins)
    sessionEnd: 1350,   // 10:30 PM IST (1350 mins)
    primeWindows: [[660, 780], [1170, 1350]],
    hours: "11:00 AM – 10:30 PM IST",
     atrPeriod: 14, maxCandleAtrMult: 2, overextendPts: 20, minAaaRr: 1.8, htfClearanceR: 1.5, trapBand: 10, minAaaRvol: 1.5, spotLtp: null, sessionStart: 540, sessionEnd: 1415, primeWindows: [[540, 780], [1170, 1415]], simBase: 5920, simScale: 1, hours: "9:00 AM – 11:30 PM IST",
    patternTol: 0.0010, // 0.10% (~8.5 pts on 8,500)
  },
  NIFTY: {
    id: "NIFTY", label: "NIFTY", exchange: "NSE",
    futSegment: "NSE_FNO", futInstrument: "FUTIDX", scripExch: "NSE", symbolPrefix: "NIFTY-",
    chainUnderlying: { scrip: 13, seg: "IDX_I" },
    wallZone: 40, slBuffer: 5, minRisk: 15, maxRisk: 120, maxPainBand: 25, wallOiBand: 100, overlapBand: 100, retestBand: 12,
    lot: 75, wallMapRange: 600,     sessionOpenMin: 600,
    sessionStart: 600, // 10:00 AM IST (600 mins)
    sessionEnd: 915,   // 03:15 PM IST (915 mins)
    primeWindows: [[600, 690], [795, 915]],
    hours: "10:00 AM – 3:15 PM IST",
   atrPeriod: 14, maxCandleAtrMult: 2, overextendPts: 30, minAaaRr: 1.8, htfClearanceR: 1.5, trapBand: 15, minAaaRvol: 1.5, spotLtp: { seg: "IDX_I", id: 13 }, sessionStart: 555, sessionEnd: 935, primeWindows: [[555, 690], [795, 935]], simBase: 24500, simScale: 3, hours: "9:15 AM – 3:30 PM IST",
    patternTol: 0.0010, // 0.10% (~25 pts on 24,700)
  },
};

export const DEFAULT_PROFILE = INSTRUMENTS.CRUDEOIL;
