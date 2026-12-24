/**
 * A path's history in one line, for the Paths list in Settings: "41h 20m on 23 days · last yesterday".
 * Minutes are rolled up, so School counts School/Math too, as everywhere else in Hours.
 */
import type { Day } from "./day";
import { dayName, duration } from "./time";

export interface PathStat {
	/** Minutes over all time, children included. */
	min: number;
	/** Days with any of it. */
	days: number;
	/** The latest day with any of it. */
	last: string;
}

/** Per path key, from every tracked day. */
export function pathStats(days: Day[]): Map<string, PathStat> {
	const out = new Map<string, PathStat>();
	for (const d of days)
		for (const [key, min] of d.rolled) {
			if (min <= 0) continue;
			const s = out.get(key);
			if (!s) out.set(key, { min, days: 1, last: d.date });
			else {
				s.min += min;
				s.days++;
				if (d.date > s.last) s.last = d.date;
			}
		}
	return out;
}

/** "41h 20m on 23 days · last yesterday"; "Not tracked yet" when nothing is on it. */
export function statLine(s: PathStat | undefined, today: string): string {
	if (!s) return "Not tracked yet";
	return `${duration(s.min)} on ${s.days === 1 ? "1 day" : `${s.days} days`} · last ${dayName(s.last, today)}`;
}
