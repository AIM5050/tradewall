import type { InstrumentId, InstrumentProfile } from "./instruments";

/** Trading windows in IST minutes-from-midnight, Mon–Fri. End includes a 5-min grace to catch the final candle close. */
export const SESSIONS: Record<InstrumentId, { start: number; end: number }> = {
  CRUDEOIL: { start: 9 * 60, end: 23 * 60 + 30 },   // 09:00 AM – 11:30 PM IST (MCX)
  NIFTY: { start: 9 * 60 + 15, end: 15 * 60 + 30 }, // 09:15 AM – 03:30 PM IST (NSE)
  BANKNIFTY: { start: 9 * 60 + 15, end: 15 * 60 + 30 }, // 09:15 AM – 03:30 PM IST (NSE)
  GOLDM: { start: 9 * 60, end: 23 * 60 + 35 },     // 09:00 AM – 11:35 PM IST (MCX)
  SILVERM: { start: 9 * 60, end: 23 * 60 + 35 },   // 09:00 AM – 11:35 PM IST (MCX)
  NATURALGAS: { start: 9 * 60, end: 23 * 60 + 35 },// 09:00 AM – 11:35 PM IST (MCX)
  COPPER: { start: 9 * 60, end: 23 * 60 + 35 },    // 09:00 AM – 11:35 PM IST (MCX)
};

export type SessionWindow =
  | { start: number; end: number }
  | { sessionStart: number; sessionEnd: number }
  | InstrumentProfile;

function getStart(s: SessionWindow): number {
  if ("sessionStart" in s) return s.sessionStart;
  return s.start;
}

function getEnd(s: SessionWindow): number {
  if ("sessionEnd" in s) return s.sessionEnd;
  return s.end;
}

/** IST weekday/day guard + window check for any session window (built-in or admin-defined instrument). */
export function isInSessionFor(s: SessionWindow, nowMs: number): boolean {
  const ist = new Date(nowMs + 330 * 60000);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  const min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return min >= getStart(s) && min <= getEnd(s);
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

export function entriesOpenFor(s: SessionWindow, nowMs: number): boolean {
  const m = istMinutes(nowMs);
  return m >= getStart(s) && m <= getEnd(s) - ENTRY_BUFFER_MIN;
}

export function squareOffDueFor(s: SessionWindow, nowMs: number): boolean {
  return istMinutes(nowMs) >= getEnd(s) - SQUAREOFF_BUFFER_MIN;
}

/** Human-readable cutoff times (IST) for any session window. */
export function cutoffLabelsFor(s: SessionWindow): { entriesClose: string; squareOff: string } {
  const end = getEnd(s);
  const fmt = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  return { entriesClose: fmt(end - ENTRY_BUFFER_MIN), squareOff: fmt(end - SQUAREOFF_BUFFER_MIN) };
}

// ---- Built-in id helpers (fall back to CRUDEOIL for unknown ids) ----

export function sessionFor(id: string): { start: number; end: number } {
  return SESSIONS[id as InstrumentId] ?? SESSIONS.CRUDEOIL;
}
export function isInSession(id: string, nowMs: number): boolean {
  return isInSessionFor(sessionFor(id), nowMs);
}
export function entriesOpen(id: string, nowMs: number): boolean {
  return entriesOpenFor(sessionFor(id), nowMs);
}
export function squareOffDue(id: string, nowMs: number): boolean {
  return squareOffDueFor(sessionFor(id), nowMs);
}
export function cutoffLabels(id: string): { entriesClose: string; squareOff: string } {
  return cutoffLabelsFor(sessionFor(id));
}
