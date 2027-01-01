/**
 * Break reminders (the shared `break-after`: off, 60, 90 or 120 minutes). After that long tracking with no gap, the
 * status bar says "2h without a break". A gap of GAP_MIN minutes or more, an off-the-clock entry (Sleep) or a Break
 * path ends a stretch; Alongside paths (a podcast) neither end one nor fill a gap. As ObsiTime's data/BreakNudge.kt,
 * in minutes instead of milliseconds. Pure.
 */
import type { Day, DayEntry } from "./day";
import { leafOf } from "./paths";
import { DAY, daysBetween } from "./time";

export const BREAK_CHOICES = [60, 90, 120];
/** A gap this long between entries is a break. */
export const BREAK_GAP_MIN = 5;
/** Path names (last level) that are a break: starting one ends the stretch. */
const BREAK_NAMES = new Set(["break", "breaks", "rest", "pause"]);

export function isBreakPath(path: string): boolean {
	return BREAK_NAMES.has(leafOf(path).trim().toLowerCase());
}

/** One stretch of tracked time, in absolute minutes. */
export interface Span {
	start: number;
	end: number;
	path: string;
	off?: boolean;
	alongside?: boolean;
}

/**
 * When the stretch running at `now` began, or null when nothing runs, or what runs is off the clock or a break. Walks
 * back through entries that end within `gapMin` of the stretch, stopping at a longer gap, an off-the-clock entry or a
 * break. Alongside entries are left out.
 */
export function stretchStart(spans: Span[], now: number, gapMin = BREAK_GAP_MIN): number | null {
	const main = spans.filter((s) => !s.alongside && s.start <= now).sort((a, b) => b.end - a.end);
	const cur = main.find((s) => s.end >= now - 1);
	if (!cur || cur.off || isBreakPath(cur.path)) return null;
	let from = cur.start;
	for (const s of main) {
		if (s === cur) continue;
		if (s.end < from - gapMin) break;
		if (s.off || isBreakPath(s.path)) {
			// A break that ended inside the stretch: the stretch starts after it.
			if (s.end > from) from = s.end;
			break;
		}
		from = Math.min(from, s.start);
	}
	return from;
}

/** When the line is due for a stretch, or null with break reminders off. */
export function breakDueAt(stretch: number | null, breakAfter: number | null): number | null {
	return stretch === null || !breakAfter || breakAfter <= 0 ? null : stretch + breakAfter;
}

/** A day's entries as spans in minutes from the day's own midnight (entries of the next date go past 1440). */
export function spansOf(day: Day, off: (e: DayEntry) => boolean, alongside: (path: string) => boolean): Span[] {
	return [...day.spill, ...day.entries].map((e) => {
		const at = daysBetween(day.date, e.date) * DAY;
		return { start: e.start + at, end: e.until + at, path: e.shown, off: off(e), alongside: alongside(e.shown) };
	});
}

/** The longest no-gap stretch of a day in minutes. */
export function longestStretch(day: Day, off: (e: DayEntry) => boolean, alongside: (path: string) => boolean): number {
	const spans = spansOf(day, off, alongside);
	let best = 0;
	for (const s of spans) {
		if (s.alongside || s.off || isBreakPath(s.path)) continue;
		const from = stretchStart(spans, s.end);
		if (from === null) continue;
		best = Math.max(best, s.end - from);
	}
	return best;
}
