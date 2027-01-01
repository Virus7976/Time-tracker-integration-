/**
 * "Off the clock": time that fills the day but never counts in totals, goals or reviews (sleep, a nap). It still
 * shows on the time log, the day strip and the plan (quieter), and it still covers the day: no gap, no "nothing
 * tracked" reminder while it runs. As the phone's OffClock.
 *
 * Kept in the "Off the clock" column of the path table (ObsiTime.md): `yes` = off the clock, `no` = counts, empty
 * = follow the parent path. A path named Sleep or Nap (at any level) is off the clock until it is switched. One
 * entry is off the clock with `#off` in its note.
 */
import { keyOf, leafOf, parentOf, cleanPath, type PathRow } from "./paths";
import { DAY } from "./time";

/** Path names that are off the clock until switched. */
const DEFAULT_OFF = new Set(["sleep", "nap"]);

/** The tag that takes one entry off the clock. */
export const OFF_TAG = "off";

const TAG = /(^|\s)#off(?=$|[^\p{L}\p{N}_/-])/iu;

/** True when time on `path` is off the clock: its own switch, else the nearest parent's, else Sleep or Nap. */
export function isOffPath(path: string, rows: Map<string, PathRow>): boolean {
	let p = cleanPath(path);
	while (p) {
		const v = rows.get(keyOf(p))?.offClock;
		if (v === true || v === false) return v;
		if (DEFAULT_OFF.has(leafOf(p).toLowerCase())) return true;
		p = parentOf(p);
	}
	return false;
}

/** True when a note has the `#off` tag. */
export function hasOffTag(note: string): boolean {
	return TAG.test(note ?? "");
}

/** One entry: its path, or `#off` in its note. */
export function isOffEntry(e: { shown: string; note: string }, rows: Map<string, PathRow>): boolean {
	return isOffPath(e.shown, rows) || hasOffTag(e.note);
}

/**
 * What to write in `path`'s cell to make it `off`: null (an empty cell) when that is what it would be anyway from
 * its parent or the Sleep and Nap default, so the table only holds real choices.
 */
export function switchFor(path: string, off: boolean, rows: Map<string, PathRow>): boolean | null {
	const without = new Map(rows);
	const k = keyOf(path);
	const r = without.get(k);
	if (r) without.set(k, { ...r, offClock: null });
	return isOffPath(path, without) === off ? null : off;
}

/**
 * True when an off-the-clock path may be offered at `minute`: in the night outside the `awake` hours
 * ("06:30-22:30", an hour into them either side). A path that counts is always offered.
 */
export function offerable(path: string, minute: number, rows: Map<string, PathRow>, awake: string): boolean {
	if (!isOffPath(path, rows)) return true;
	const m = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(awake ?? "");
	if (!m) return true;
	const from = Number(m[1]) * 60 + Number(m[2]);
	const to = Number(m[3]) * 60 + Number(m[4]);
	if (from === to || from >= DAY || to > DAY) return true;
	const x = ((minute % DAY) + DAY) % DAY;
	return from < to ? x < from + 60 || x >= to - 60 : x >= to - 60 && x < from + 60;
}
