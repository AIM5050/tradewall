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
