import { type evaluate } from "./engine";

export type StrikeOiSnapshot = {
  strike: number;
  ceChg: number;
  peChg: number;
  ceOi: number;
  peOi: number;
};

export type MarketTapeSnapshot = {
  id: string;
  instrument: string;
  t: number;
  price: number;
  cvdSlope: number;
  netGex: number;
  vah: number | null;
  val: number | null;
  poc: number | null;
  deltaCallWall: number;
  deltaPutWall: number;
  callWall: number;
  putWall: number;
  maxPain: number;
  totalCeChg5: number;
  totalPeChg5: number;
  netOiChg5: number;
  spotStrikes: StrikeOiSnapshot[];
};

/** Extracts 5-minute snapshot metrics including spot +/- 5 strikes */
export function extractMarketSnapshot(
  instrument: string,
  t: number,
  ev: NonNullable<ReturnType<typeof evaluate>>
): MarketTapeSnapshot {
  const price = ev.price;
  const rows = [...ev.analysis.rows].sort((a, b) => a.strike - b.strike);

  // Find ATM strike index
  let atmIdx = 0;
  let minDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const diff = Math.abs(rows[i]!.strike - price);
    if (diff < minDiff) {
      minDiff = diff;
      atmIdx = i;
    }
  }

  // Slice ATM-5 to ATM+5 (up to 11 strikes)
  const start = Math.max(0, atmIdx - 5);
  const end = Math.min(rows.length, atmIdx + 6);
  const spotSlice = rows.slice(start, end);

  let totalCeChg5 = 0;
  let totalPeChg5 = 0;

  const spotStrikes: StrikeOiSnapshot[] = spotSlice.map((r) => {
    const ceChg = r.ceChg ?? 0;
    const peChg = r.peChg ?? 0;
    totalCeChg5 += ceChg;
    totalPeChg5 += peChg;
    return {
      strike: r.strike,
      ceChg,
      peChg,
      ceOi: r.ceOI ?? 0,
      peOi: r.peOI ?? 0,
    };
  });

  return {
    id: `${instrument}-${t}`,
    instrument,
    t,
    price,
    cvdSlope: Math.round(ev.cvdSlope * 10) / 10,
    netGex: ev.analysis.netGex,
    vah: ev.anchors.vah,
    val: ev.anchors.val,
    poc: ev.anchors.poc,
    deltaCallWall: ev.analysis.deltaWeightedCallWall ?? ev.analysis.callWall,
    deltaPutWall: ev.analysis.deltaWeightedPutWall ?? ev.analysis.putWall,
    callWall: ev.analysis.callWall,
    putWall: ev.analysis.putWall,
    maxPain: ev.analysis.maxPain,
    totalCeChg5,
    totalPeChg5,
    netOiChg5: totalPeChg5 - totalCeChg5,
    spotStrikes,
  };
}

/** LocalStorage persistence for Browser Direct mode */
export function getLocalSnapshots(instrument: string): MarketTapeSnapshot[] {
  try {
    const raw = localStorage.getItem(`mcx-desk-snapshots-${instrument}`);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveLocalSnapshot(snap: MarketTapeSnapshot): MarketTapeSnapshot[] {
  try {
    const key = `mcx-desk-snapshots-${snap.instrument}`;
    const prev = getLocalSnapshots(snap.instrument);
    if (prev.some((p) => p.id === snap.id || p.t === snap.t)) return prev;
    const next = [snap, ...prev].slice(0, 150); // retain last 150 snapshots
    localStorage.setItem(key, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

export function clearLocalSnapshots(instrument: string): void {
  try {
    localStorage.removeItem(`mcx-desk-snapshots-${instrument}`);
  } catch {
    // ignore
  }
}
