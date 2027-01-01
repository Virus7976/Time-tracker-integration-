// Small builders for days in tests, as ObsiTime's TimeFixtures: entries go through the real buildDays.
import { buildDays, type Day, type Now } from "../src/core/day";
import type { DocEntry } from "../src/core/doc";
import type { PathRow } from "../src/core/paths";
import { isOffPath } from "../src/core/offClock";

export function e(date: string, id: string, start: number, end: number | null, path: string, rating: number | null = null, note = "", device = "phone"): DocEntry {
	return { id, start, end, path, rating, note, hasId: true, device, date, line: -1 };
}

export const hm = (h: number, m = 0) => h * 60 + m;

/** The days `dates`, built from `entries`, with "now" at `now` when given. `rows`: off the clock from the path table. */
export function days(dates: string[], entries: DocEntry[], now?: Now, rows?: Map<string, PathRow>): Day[] {
	return buildDays(dates, { entries, now, ...(rows ? { offPath: (p: string) => isOffPath(p, rows) } : {}) });
}

export function day(date: string, entries: DocEntry[], now?: Now): Day {
	return days([date], entries, now)[0];
}
