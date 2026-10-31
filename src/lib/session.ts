import type { InstrumentId } from "./instruments";

/** Trading windows in IST minutes-from-midnight, Mon–Fri. End includes a 5-min grace to catch the final candle close. */
export const SESSIONS: Record<InstrumentId, { start: number; end: number }> = {
  CRUDEOIL: { start: 9 * 60, end: 23 * 60 + 35 },
  NIFTY: { start: 9 * 60 + 15, end: 15 * 60 + 35 },
};

/** True when the instrument's market is open (IST, weekdays only). Exchange holidays are not modelled. */
export function isInSession(id: InstrumentId, nowMs: number): boolean {
  const ist = new Date(nowMs + 330 * 60000);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  const min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const s = SESSIONS[id];
  return min >= s.start && min <= s.end;
}

/** IST minutes-from-midnight for a timestamp. */
export function istMinutes(nowMs: number): number {
  const ist = new Date(nowMs + 330 * 60000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

/** No fresh entries in the last 50 minutes of the session (intraday-only desk). */
export const ENTRY_BUFFER_MIN = 50;
/** Everything is squared off 20 minutes before the session end — zero overnight carry. */
export const SQUAREOFF_BUFFER_MIN = 20;

export function entriesOpen(id: InstrumentId, nowMs: number): boolean {
  const m = istMinutes(nowMs);
  const s = SESSIONS[id];
  return m >= s.start && m <= s.end - ENTRY_BUFFER_MIN;
}

export function squareOffDue(id: InstrumentId, nowMs: number): boolean {
  return istMinutes(nowMs) >= SESSIONS[id].end - SQUAREOFF_BUFFER_MIN;
}

/** Human-readable cutoff times (IST) for the desk UI. */
export function cutoffLabels(id: InstrumentId): { entriesClose: string; squareOff: string } {
  const fmt = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  const s = SESSIONS[id];
  return { entriesClose: fmt(s.end - ENTRY_BUFFER_MIN), squareOff: fmt(s.end - SQUAREOFF_BUFFER_MIN) };
}
