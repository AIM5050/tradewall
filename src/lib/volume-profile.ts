import type { Candle } from "./sim";

export type VolumeProfile = {
  poc: number;
  vah: number;
  val: number;
  totalVolume: number;
};

function tickVolumes(candles: Candle[], tickSize: number) {
  const tickVol = new Map<number, number>();
  let totalVolume = 0;
  for (const c of candles) {
    const low = Math.floor(c.l / tickSize) * tickSize;
    const high = Math.ceil(c.h / tickSize) * tickSize;
    const steps = Math.max(1, Math.round((high - low) / tickSize) + 1);
    const volPerTick = (c.v || 1) / steps;
    for (let p = low; p <= high; p += tickSize) {
      const rounded = Math.round(p * 100) / 100;
      tickVol.set(rounded, (tickVol.get(rounded) || 0) + volPerTick);
      totalVolume += volPerTick;
    }
  }
  return { tickVol, totalVolume };
}

/**
 * Computes session Point of Control (POC), Value Area High (VAH), and Value Area Low (VAL).
 * The Value Area covers the central 70% of total traded session volume expanding from POC.
 */
export function computeVolumeProfile(candles: Candle[], tickSize = 1): VolumeProfile | null {
  if (!candles.length) return null;
  const { tickVol, totalVolume } = tickVolumes(candles, tickSize);
  if (tickVol.size === 0) return null;

  let poc = 0;
  let maxVol = -1;
  for (const [p, v] of tickVol.entries()) {
    if (v > maxVol) {
      maxVol = v;
      poc = p;
    }
  }

  const sorted = Array.from(tickVol.keys()).sort((a, b) => a - b);
  const pocIdx = sorted.indexOf(poc);
  let up = pocIdx;
  let down = pocIdx;
  let currentVol = maxVol;
  const target = totalVolume * 0.7;

  while (currentVol < target && (up < sorted.length - 1 || down > 0)) {
    const vUp = up < sorted.length - 1 ? tickVol.get(sorted[up + 1]!) || 0 : 0;
    const vDn = down > 0 ? tickVol.get(sorted[down - 1]!) || 0 : 0;
    if (vUp >= vDn && up < sorted.length - 1) {
      up++;
      currentVol += vUp;
    } else if (down > 0) {
      down--;
      currentVol += vDn;
    } else if (up < sorted.length - 1) {
      up++;
      currentVol += vUp;
    } else {
      break;
    }
  }

  return {
    poc,
    vah: sorted[up] ?? poc,
    val: sorted[down] ?? poc,
    totalVolume: Math.round(totalVolume),
  };
}

export type ProfileBin = { low: number; high: number; vol: number; inValue: boolean; isPoc: boolean; isLvn: boolean };

/** Groups the session's tick volume into display bins for the profile ladder (pure, display-only). */
export function profileBins(candles: Candle[], tickSize: number, vp: VolumeProfile, binCount = 24): ProfileBin[] {
  const { tickVol } = tickVolumes(candles, tickSize);
  if (!tickVol.size) return [];
  const prices = Array.from(tickVol.keys());
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const n = Math.max(1, Math.min(binCount, Math.round((hi - lo) / tickSize) + 1));
  const size = (hi - lo + tickSize) / n;
  const bins: ProfileBin[] = Array.from({ length: n }, (_, i) => ({
    low: lo + i * size,
    high: lo + (i + 1) * size,
    vol: 0,
    inValue: false,
    isPoc: false,
    isLvn: false,
  }));
  for (const [p, v] of tickVol) {
    const i = Math.min(n - 1, Math.floor((p - lo) / size));
    bins[i]!.vol += v;
  }
  const maxVol = Math.max(...bins.map((b) => b.vol));
  for (const b of bins) {
    b.inValue = b.high > vp.val && b.low <= vp.vah;
    b.isPoc = vp.poc >= b.low && vp.poc < b.high;
    b.isLvn = b.vol < maxVol * 0.25;
  }
  return bins;
}
