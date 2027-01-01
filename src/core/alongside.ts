/**
 * Alongside paths (the path table's Alongside column). A podcast or a commute can run at the same time as other paths
 * without stopping them: starting one keeps what runs, and starting a normal path keeps the alongside ones running.
 * Each has its own stop. Their time counts in full, overlaps with them are not flagged, and Review shows it on its own
 * line. As ObsiTime's data/Alongside.kt.
 *
 * The time log is one line of entries (an open entry ends at the next start), so a running alongside path is kept on
 * this device (its prefs) and written as a finished entry, with its own end, when it stops. A finished one waits while
 * an open entry that started before it runs, and is written as soon as that run ends (writable). Pure.
 */
import type { Day } from "./day";
import { ancestors, keyOf, type PathRow } from "./paths";
import { DAY, daysBetween, duration } from "./time";

/** One alongside run: its path, its calendar date and minute. */
export interface AlongRun {
	path: string;
	date: string;
	start: number;
}

/** A finished alongside run waiting to be written: date and start..end as the notes store them. */
export interface AlongDone {
	path: string;
	date: string;
	start: number;
	end: number;
}

/** True when the path, or a path it sits under, runs alongside. */
export function isAlongside(path: string, rows: Map<string, PathRow>): boolean {
	return ancestors(path).some((a) => rows.get(keyOf(a))?.alongside === true);
}

/** The run of a path among runs, or undefined. */
export function findRun(runs: AlongRun[], path: string): AlongRun | undefined {
	return runs.find((r) => keyOf(r.path) === keyOf(path));
}

/** What stopping a run at calendar date/minute leaves: the entry to keep, or null when too short (under `min`). */
export function stopRun(run: AlongRun, date: string, minute: number, min: number): AlongDone | null {
	const end = daysBetween(run.date, date) * DAY + minute;
	const length = end - run.start;
	if (length < 1 || length < min) return null;
	return { path: run.path, date: run.date, start: run.start, end };
}

/** Minutes a run has run at calendar date/minute. */
export function runMinutes(run: AlongRun, date: string, minute: number): number {
	return Math.max(0, daysBetween(run.date, date) * DAY + minute - run.start);
}

/** True when a finished run may go in the notes now: nothing runs in the log, or what runs started at or after it. */
export function writable(d: AlongDone, runDate: string | null, runStart: number | null): boolean {
	if (runDate === null || runStart === null) return true;
	return daysBetween(d.date, runDate) * DAY + runStart >= d.start;
}

/** Minutes of days on alongside paths: counted in full in the totals, shown on their own line in Review. */
export function alongsideMinutes(days: Day[], on: (path: string) => boolean): number {
	return days.reduce((s, d) => s + d.entries.filter((e) => on(e.shown)).reduce((t, e) => t + e.min, 0), 0);
}

/** "1h 20m alongside other paths" for Review, or null with none. */
export function alongsideLine(days: Day[], on: (path: string) => boolean): string | null {
	const m = alongsideMinutes(days, on);
	return m > 0 ? `${duration(m)} alongside other paths` : null;
}
