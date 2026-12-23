/**
 * Moving many entries earlier or later at once, as the phone's BulkShift. Pure.
 * - Start and end move together, so each entry keeps its length. A running entry moves its start only; one with
 *   no end of its own that the next start closes gets an explicit end, so it never becomes the running one.
 * - An entry stays on its own day: one whose start would go before 0:00 or past 23:59 is left as it is. Its end
 *   may still pass midnight.
 * - Nothing moves past now on today: no entry ends, or starts, in the future.
 */
import type { DayEntry } from "./day";
import { DAY, duration } from "./time";

export const STEPS = [-60, -30, -15, -5, 5, 15, 30, 60];

/** The new start and end for `e`, or null when it stays. */
export function shiftEdit(e: DayEntry, by: number, today = "", nowMinute = Infinity): { start: number; end: number | null } | null {
	if (!by) return null;
	const start = e.start + by;
	if (start < 0 || start >= DAY) return null;
	const until = e.end === null && !e.running ? e.until : null;
	const end = e.end !== null ? e.end + by : until !== null ? until + by : null;
	if (end !== null && end <= start) return null;
	if (e.date === today && (start > nowMinute || (end ?? start) > nowMinute)) return null;
	return { start, end };
}

/**
 * "+15", "-1h", "20m earlier", "1h 30m later", "-90" → minutes (negative is earlier). Null when it says nothing.
 * A bare number is minutes.
 */
export function parseShift(text: string): number | null {
	const t = text.trim().toLowerCase();
	if (!t) return null;
	let sign = /^-|earlier|back|before/.test(t) ? -1 : 1;
	if (/^\+/.test(t)) sign = 1;
	let min = 0, any = false;
	for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)?/g)) {
		const n = Number(m[1].replace(",", "."));
		if (!Number.isFinite(n)) continue;
		any = true;
		min += m[2]?.startsWith("h") ? Math.round(n * 60) : Math.round(n);
	}
	return any && min ? sign * min : null;
}

/** "+15m", "-1h". */
export function shiftLabel(by: number): string {
	return (by > 0 ? "+" : "-") + duration(Math.abs(by)).replace(/ /g, "");
}

/** "3 moved 15m later", "Moved 1h earlier", with ", 1 left as is" when some could not move. */
export function shiftWords(moved: number, by: number, skipped: number): string {
	const how = `${duration(Math.abs(by))} ${by > 0 ? "later" : "earlier"}`;
	const head = moved === 0 ? "Nothing moved" : moved === 1 ? `Moved ${how}` : `${moved} moved ${how}`;
	return skipped > 0 ? `${head}, ${skipped} left as is` : head;
}
