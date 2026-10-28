// Deterministic MCX Crude Oil market simulator (demo mode).
export const M5 = 5 * 60 * 1000;
export const M15 = 15 * 60 * 1000;

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number; d: number; oi?: number };
export type Strike = {
  strike: number;
  ceOI: number;
  peOI: number;
  ceChg: number;
  peChg: number;
  ceGamma: number;
  peGamma: number;
  ceDelta?: number;
  peDelta?: number;
  ceTheta?: number;
  peTheta?: number;
  ceVega?: number;
  peVega?: number;
  ceIv?: number;
  peIv?: number;
};

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const TICKS_PER_CANDLE = 6;

export function createSim(seed = 7, now = Date.now(), opts: { base?: number; scale?: number } = {}) {
  const k = opts.scale ?? 1;
  const r = rng(seed);
  const gauss = () => {
    const u = Math.max(r(), 1e-9);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
  };
  const base = opts.base ?? 5920;
  let price = base;
  let drift = 0;
  let regimeLeft = 0;
  let ticks = 0;
  let futuresOi = Math.round(72000 * (k > 1 ? 2.5 : 1));
  const candles: Candle[] = [];
  const t0 = Math.floor(now / M5) * M5 - 120 * M5;

  const open = (t: number): Candle => {
    const p = Math.round(price);
    return { t, o: p, h: p, l: p, c: p, v: 0, d: 0, oi: futuresOi };
  };
  const tick = (c: Candle) => {
    if (regimeLeft <= 0) {
      drift = (r() - 0.5) * 3.2 * k;
      regimeLeft = 6 + Math.floor(r() * 18);
    }
    const mv = drift / 2 + (base - price) * 0.003 + gauss() * 2.4 * k;
    price += mv;
    const p = Math.round(price);
    c.c = p;
    c.h = Math.max(c.h, p);
    c.l = Math.min(c.l, p);
    const vol = Math.round(150 + r() * 450);
    c.v += vol;
    c.d += Math.round(vol * Math.sign(mv) * (0.4 + r() * 0.6));
  };

  for (let i = 0; i < 120; i++) {
    const c = open(t0 + i * M5);
    for (let k = 0; k < TICKS_PER_CANDLE; k++) tick(c);
    candles.push(c);
    futuresOi = Math.max(1000, futuresOi + Math.round(drift * 45 + gauss() * 90));
    regimeLeft--;
  }
  candles.push(open(t0 + 120 * M5));

  return {
    get candles() {
      return candles;
    },
    step() {
      tick(candles[candles.length - 1]!);
      ticks++;
      if (ticks >= TICKS_PER_CANDLE) {
        ticks = 0;
        regimeLeft--;
        candles.push(open(candles[candles.length - 1]!.t + M5));
        futuresOi = Math.max(1000, futuresOi + Math.round(drift * 45 + gauss() * 90));
        if (candles.length > 400) candles.shift();
      }
    },
    chain(): Strike[] {
      const spot = candles[candles.length - 1]!.c;
      const cr = rng(seed * 31 + candles.length);
      const shift = Math.round((drift * 10) / k / 50) * 50;
      const putAnchor = Math.round((base - 70 * k) / 50) * 50 + shift;
      const callAnchor = Math.round((base + 130 * k) / 50) * 50 + shift;
      const farCall = Math.round((base + 280 * k) / 50) * 50;
      const farPut = Math.round((base - 220 * k) / 50) * 50;
      const atm = Math.round(spot / 50) * 50;
      const rows: Strike[] = [];
      for (let s = atm - 600 * k; s <= atm + 600 * k; s += 50) {
        const x = s;
        const ceOI = Math.round(
          9000 * Math.exp(-(((x - callAnchor) / (110 * k)) ** 2)) +
            3500 * Math.exp(-(((x - farCall) / (160 * k)) ** 2)) +
            900 * Math.exp(-(((x - spot - 80 * k) / (400 * k)) ** 2)) +
            cr() * 300,
        );
        const peOI = Math.round(
          8500 * Math.exp(-(((x - putAnchor) / (110 * k)) ** 2)) +
            3000 * Math.exp(-(((x - farPut) / (160 * k)) ** 2)) +
            900 * Math.exp(-(((x - spot + 80 * k) / (400 * k)) ** 2)) +
            cr() * 300,
        );
        const gamma = (0.0022 / k) * Math.exp(-(((x - spot) / (140 * k)) ** 2));
        rows.push({
          strike: x,
          ceOI,
          peOI,
          ceChg: Math.round(ceOI * (-0.04 * drift + (cr() - 0.5) * 0.06)),
          peChg: Math.round(peOI * (0.04 * drift + (cr() - 0.5) * 0.06)),
          ceGamma: gamma,
          peGamma: gamma * (0.9 + cr() * 0.2),
          ceDelta: 1 / (1 + Math.exp((x - spot) / (90 * k))),
          peDelta: -1 / (1 + Math.exp((spot - x) / (90 * k))),
        });
      }
      return rows;
    },
  };
}
