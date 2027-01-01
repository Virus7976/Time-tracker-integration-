/**
 * Day starts at (the shared `day-starts`, "00:00" by default). A night owl sets 04:00: then 01:30 is still the day
 * before, for everything that decides "which day" (Today, Review's days, goals and streaks, the plan, rate the day).
 * As ObsiTime's data/DayStart.kt.
 *
 * The notes do not move: every entry is written under the calendar date it started on, and days are built as calendar
 * days. This turns those calendar days into the days as the person sees them. A logical day D runs from D at the start
 * minute to D+1 at the same time, so its minutes are counted from D's midnight and go past 1440 (01:30 after it is
 * 1530). Its entries keep their own date and start, so an edit still finds them in their note. With 00:00 nothing
 * changes: every function hands back what it got. Pure.
 */
import type { Day, DayEntry, Gap, Now } from "./day";
import { ancestors } from "./paths";
import { addDays, DAY, daysBetween, hhmm, parseHhmm } from "./time";

/** The choices Settings offers first; any other time can be typed too. */
export const DAY_START_CHOICES = ["00:00", "03:00", "04:00", "05:00"];
/** The latest start allowed: a day that starts after noon would put the afternoon in the day before. */
export const DAY_START_LATEST = 12 * 60;

/** The setting's words: "Midnight" for 00:00, else the time. */
export function dayStartWords(minute: number, clock: (m: number) => string = hhmm): string {
	return minute <= 0 ? "Midnight" : clock(minute);
}

/** A typed time as the setting's "HH:MM" ("4" and "4:30" work too), or null when it is not a time before noon. */
export function cleanDayStart(text: string): string | null {
	const m = /^(\d{1,2})(?:[:.h](\d{2}))?$/.exec(text.trim());
	if (!m) return null;
	const h = +m[1], mm = +(m[2] || "0");
	if (h > 23 || mm > 59) return null;
	const minute = h * 60 + mm;
	return minute >= DAY_START_LATEST ? null : hhmm(minute);
}

/** The minutes of a "HH:MM" start, 0 when unreadable, never past noon. */
export function startMinute(dayStarts: string): number {
	return Math.max(0, Math.min(DAY - 1, parseHhmm(dayStarts) ?? 0));
}

/** The calendar moment as a moment of its logical day: 01:30 on the 14th is the 13th at 1530 with a 04:00 start. */
export function logicalPoint(p: Now, start: number): Now {
	return start > 0 && p.minute < start ? { date: addDays(p.date, -1), minute: p.minute + DAY } : p;
}

/** A logical day's moment back on the calendar: the 13th at 1530 is the 14th at 90. For writing a new entry. */
export function calendarPoint(date: string, minute: number): Now {
	if (minute >= 0 && minute < DAY) return { date, minute };
	const days = Math.floor(minute / DAY);
	return { date: addDays(date, days), minute: ((minute % DAY) + DAY) % DAY };
}

/** Minutes from `base`'s midnight to the midnight of the entry's own date. */
export function offsetOf(base: string, e: { date: string }): number {
	return daysBetween(base, e.date) * DAY;
}

/** The logical day an entry belongs to: the day its start falls in. */
export function logicalDateOf(e: { date: string; start: number }, start: number): string {
	return logicalPoint({ date: e.date, minute: e.start }, start).date;
}

/**
 * The logical days from..to built from the calendar days in `cal` (which should hold from-1..to+1: a day's early
 * hours are in the calendar day after it, and a night before it spills in). `now` is the calendar moment, for today's
 * untracked time. Missing calendar days count as empty. With start 0 the calendar days come back.
 */
export function logicalDays(cal: Day[], from: string, to: string, start: number, now?: Now): Day[] {
	if (start <= 0) return cal.filter((d) => d.date >= from && d.date <= to);
	const byDate = new Map(cal.map((d) => [d.date, d]));
	const seen = new Set<string>();
	const all: DayEntry[] = [];
	for (const d of cal)
		for (const e of d.entries) {
			const k = `${e.date}|${e.id}`;
			if (seen.has(k)) continue;
			seen.add(k);
			all.push(e);
		}
	const n = daysBetween(from, to);
	if (n < 0) return [];
	const lnow = now ? logicalPoint(now, start) : undefined;
	const out: Day[] = [];
	for (let i = 0; i <= n; i++) {
		const d = addDays(from, i);
		out.push(one(d, all, start, lnow, byDate.get(d)));
	}
	return out;
}

function one(date: string, all: DayEntry[], start: number, lnow: Now | undefined, cal: Day | undefined): Day {
	const entries = all.filter((e) => logicalDateOf(e, start) === date).sort((a, b) => offsetOf(date, a) + a.start - (offsetOf(date, b) + b.start));
	const from = start, to = start + DAY;
	const spill = all.filter((e) => logicalDateOf(e, start) < date && offsetOf(date, e) + e.until > from);
	const rolled = new Map<string, number>();
	const names = new Map<string, string>();
	const offKeys = new Set<string>();
	let total = 0, good = 0, rated = 0, sum = 0;
	for (const e of entries) {
		// Off the clock (set when the calendar day was built with offPath): in the day, out of its totals.
		const off = e.off === true;
		if (!off) {
			total += e.min;
			if (e.rating !== null) {
				rated += e.min;
				sum += e.rating * e.min;
				if (e.rating >= 4) good += e.min;
			}
		}
		for (const p of ancestors(e.shown)) {
			const k = p.toLowerCase();
			if (!names.has(k)) names.set(k, p);
			if (off && !cal?.off?.has(k) && !offKeysOf(all, k)) continue;
			if (off) offKeys.add(k);
			rolled.set(k, (rolled.get(k) ?? 0) + e.min);
		}
	}
	// Covered stretches of the window, as buildDays works them out for a calendar day.
	const segs: Gap[] = [];
	for (const e of [...spill, ...entries]) {
		const off = offsetOf(date, e);
		const s = Math.max(from, e.start + off);
		const t = Math.min(to, e.until + off);
		if (t > s || (t === s && entries.includes(e))) segs.push({ start: s, end: Math.max(s, t) });
	}
	segs.sort((a, b) => a.start - b.start);
	const gaps: Gap[] = [];
	let untracked = 0;
	if (segs.length) {
		let cur = segs[0].end;
		for (const s of segs.slice(1)) {
			if (s.start > cur) {
				gaps.push({ start: cur, end: s.start });
				untracked += s.start - cur;
			}
			cur = Math.max(cur, s.end);
		}
		if (lnow && lnow.date === date && lnow.minute > cur) {
			gaps.push({ start: cur, end: lnow.minute });
			untracked += lnow.minute - cur;
		}
	}
	const rating = rated > 0 ? Math.round((sum / rated) * 10) / 10 : null;
	return { date, entries, total, good, rated, rating, untracked, gaps, rolled, names, bad: cal?.bad ?? 0, spill, ...(offKeys.size ? { off: offKeys } : {}) };
}

/** True when some off entry's own path is this key or under it, so the key is an off path (Sleep, not Life above it). */
function offKeysOf(all: DayEntry[], k: string): boolean {
	return all.some((e) => e.off === true && e.shown.toLowerCase() === k);
}

/**
 * An entry as a moment of its logical day: 00:30 on the 14th is the 13th at 1470 with a 04:00 start. For what
 * compares a running entry with the minute now (a goal's ping), so both count from the same midnight.
 */
export function logicalEntry<T extends { date: string; start: number; until: number }>(e: T, start: number): T {
	if (start <= 0) return e;
	const date = logicalDateOf(e, start);
	if (date === e.date) return e;
	const off = offsetOf(date, e);
	return { ...e, date, start: e.start + off, until: e.until + off };
}

/**
 * A logical day's plan in its own minutes: a block written before the day start ("01:00-02:00" in the plan of a
 * day that starts at 04:00) is the small hours after it, so it moves past 1440. With 00:00 the plan comes back.
 */
export function liftPlan<T extends { start: number; end: number }>(plan: T[], start: number): T[] {
	if (start <= 0) return plan;
	return plan.map((p) => (p.start < start ? { ...p, start: p.start + DAY, end: p.end + DAY } : p));
}

/**
 * A logical day with every entry counted from the day's own midnight ([logicalEntry]), so a lifted plan block
 * ([liftPlan]) and the small-hours entry that kept it line up. Only for comparing minutes; an edit needs the
 * entries as they are. With 00:00 the day comes back.
 */
export function inOwnMinutes(day: Day, start: number): Day {
	if (start <= 0) return day;
	return { ...day, entries: day.entries.map((e) => logicalEntry(e, start)) };
}
