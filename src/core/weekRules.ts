/**
 * Where weeks begin and which days are off, from the shared settings (`week-start`, `days-off`), so the plan, goals,
 * streaks, Review and the report agree with ObsiTime on the phone (data/WeekRules.kt). Pure.
 *
 * A day off pauses goals: a daily goal does not count on it (like a weekday it is not set for), and a week goal asks
 * for less in a week with days off (5 of 7 days on: 5/7 of the target). A whole week off is skipped.
 */
import type { Goal } from "./goals";
import { dayOffSpan } from "./shared";
import { addDays, daysBetween, isYmd, parseYmd, weekStartOf } from "./time";

/**
 * A week goal's target for the week starting `weekStartDate`, with its days off taken out: a goal (at least) shrinks
 * by the share of days off, a limit stays as it is. Null for a week that is all days off (skipped).
 */
export function weekTarget(g: Goal, weekStartDate: string, off: (date: string) => boolean): number | null {
	let offDays = 0;
	for (let i = 0; i < 7; i++) if (off(addDays(weekStartDate, i))) offDays++;
	if (offDays >= 7) return null;
	if (!g.atLeast || offDays === 0) return g.minutes;
	return Math.max(1, Math.round((g.minutes * (7 - offDays)) / 7));
}

/**
 * The entries with every day from `from` to `to` (both in, either order) off, written as one range. Single dates and
 * ranges that sit wholly inside go; ranges that touch or overlap it join into it. Other entries stay, in order.
 */
export function addRange(entries: string[], from: string, to: string): string[] {
	if (!isYmd(from) || !isYmd(to)) return entries;
	let [a, b] = from <= to ? [from, to] : [to, from];
	const out: string[] = [];
	for (const e of entries) {
		const span = dayOffSpan(e);
		// Touching or overlapping (a day apart counts as touching): it joins the new range.
		if (span && span[1] >= addDays(a, -1) && span[0] <= addDays(b, 1)) {
			if (span[0] < a) a = span[0];
			if (span[1] > b) b = span[1];
			continue;
		}
		out.push(e);
	}
	out.push(a === b ? a : `${a}..${b}`);
	return out;
}

/** The last day of the run of days off that holds `date`, or null when it is not off. Joins touching entries. */
export function offUntil(date: string, off: (date: string) => boolean, max = 400): string | null {
	if (!off(date)) return null;
	let d = date;
	for (let n = 0; n < max && off(addDays(d, 1)); n++) d = addDays(d, 1);
	return d;
}

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FULL_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A date after today: its weekday within a week ("Sun"), else the date ("12 Jan"). */
export function offDayWords(today: string, date: string): string {
	const d = parseYmd(date);
	if (!d) return date;
	const n = daysBetween(today, date);
	return n >= 0 && n <= 6 ? SHORT_DAYS[d.getDay()] : `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** The full weekday name of a date ("Sunday"). */
export function weekdayName(date: string): string {
	const d = parseYmd(date);
	return d ? FULL_DAYS[d.getDay()] : date;
}

/** Words for a day off: "No reminders today", or "Off until Sun" for a run that goes on past today. Null when not off. */
export function offWords(today: string, off: (date: string) => boolean): string | null {
	const end = offUntil(today, off);
	if (end === null) return null;
	if (end === today) return "No reminders today";
	return "Off until " + offDayWords(today, end);
}

/** The last day of a date's week. */
export function weekEnd(date: string, weekStart: number): string {
	return addDays(weekStartOf(date, weekStart), 6);
}
