import type { Candle } from "./sim";

export type VolumeProfile = {
  poc: number;
  vah: number;
  val: number;
  totalVolume: number;
};

/**
 * Computes session Point of Control (POC), Value Area High (VAH), and Value Area Low (VAL).
 * The Value Area covers the central 70% of total traded session volume expanding from POC.
 */
export function computeVolumeProfile(candles: Candle[], tickSize = 1): VolumeProfile | null {
  if (!candles.length) return null;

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

  if (tickVol.size === 0) return null;

  // 1. Identify Point of Control (POC) — price bin with highest volume
  let poc = 0;
  let maxVol = -1;
  for (const [p, v] of tickVol.entries()) {
    if (v > maxVol) {
      maxVol = v;
      poc = p;
    }
  }

  // 2. Expand outward from POC until 70% of total volume is encompassed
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
