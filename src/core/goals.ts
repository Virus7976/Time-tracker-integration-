/**
 * A path's goal or limit, from the Goal column of ObsiTime.md: "≥ 4h day Mon-Fri", "≤ 1h day", "≥ 10h week".
 * The same reading as the phone (obsitime data/Goals.kt), so one cell means one thing on both. Pure.
 */
import type { Day, DayEntry } from "./day";
import { isOffEntry, isOffPath } from "./offClock";
import { cleanPath, isUnder, keyOf, leafOf, parentOf, type PathRow } from "./paths";
import { addDays, duration, parseYmd, weekStartOf } from "./time";
import { weekTarget } from "./weekRules";

/** No days off. */
const NONE = (_date: string) => false;

export type GoalPer = "day" | "week" | "month";

export interface Goal {
	/** True: reach it. False: a limit, stay under it. */
	atLeast: boolean;
	minutes: number;
	per: GoalPer;
	/** Weekdays a daily goal counts on, 0 Sunday … 6 Saturday. Empty: every day. */
	days: number[];
}

/** Monday first, as the phone writes them. JS day numbers. */
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const SHORT = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const AMOUNT = /(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)(?![a-z])/g;
const RANGE = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*-\s*(mon|tue|wed|thu|fri|sat|sun)[a-z]*/g;

/** The goal in a Goal cell, or null when the cell is empty or says nothing we can read. */
export function parseGoal(text: string): Goal | null {
	const t = text.trim().toLowerCase();
	if (!t) return null;
	const atLeast = !(t.startsWith("≤") || t.startsWith("<") || t.startsWith("max") || t.startsWith("at most") || t.startsWith("under"));
	let minutes = 0;
	for (const m of t.matchAll(AMOUNT)) {
		const n = Number(m[1].replace(",", "."));
		if (!Number.isFinite(n)) continue;
		minutes += m[2].startsWith("h") ? Math.round(n * 60) : Math.round(n);
	}
	if (minutes <= 0) return null;
	// "week", "weeks", "weekly", never "weekdays" or "weekends" (those are days of a daily goal).
	const per: GoalPer = /\b(weeks?|weekly|wk)\b/.test(t) ? "week" : /\b(months?|monthly|mo)\b/.test(t) ? "month" : "day";
	return { atLeast, minutes, per, days: weekdays(t) };
}

function weekdays(t: string): number[] {
	if (t.includes("weekdays")) return ORDER.slice(0, 5);
	if (t.includes("weekend")) return ORDER.slice(5);
	const out = new Set<number>();
	for (const m of t.matchAll(RANGE)) {
		const a = SHORT.indexOf(m[1]), b = SHORT.indexOf(m[2]);
		for (let i = a; ; i = (i + 1) % 7) {
			out.add(ORDER[i]);
			if (i === b) break;
		}
	}
	const rest = t.replace(RANGE, " ");
	for (const m of rest.matchAll(/\b(mon|tue|wed|thu|fri|sat|sun)/g)) out.add(ORDER[SHORT.indexOf(m[1])]);
	return ORDER.filter((d) => out.has(d));
}

/** "Mon to Fri", "Sat, Sun"; in a cell "Mon-Fri", "Sat Sun". */
export function dayWords(days: number[], cell = false): string {
	const idx = ORDER.map((d, i) => (days.includes(d) ? i : -1)).filter((i) => i >= 0);
	const name = (i: number) => SHORT[i][0].toUpperCase() + SHORT[i].slice(1);
	const run = idx.length > 2 && idx[idx.length - 1] - idx[0] === idx.length - 1;
	return run ? name(idx[0]) + (cell ? "-" : " to ") + name(idx[idx.length - 1]) : idx.map(name).join(cell ? " " : ", ");
}

/** "4h a day, Mon to Fri", "Under 1h a day". */
export function goalWords(g: Goal): string {
	const each = g.per === "week" ? "a week" : g.per === "month" ? "a month" : "a day";
	const on = g.days.length === 0 || g.days.length === 7 ? "" : ", " + dayWords(g.days);
	return (g.atLeast ? `${duration(g.minutes)} ${each}` : `Under ${duration(g.minutes)} ${each}`) + on;
}

/** The cell text, in the column's own style: "≥ 4h day Mon-Fri". */
export function formatGoal(g: Goal): string {
	const on = g.days.length === 0 || g.days.length === 7 ? "" : " " + dayWords(g.days, true);
	return (g.atLeast ? "≥ " : "≤ ") + duration(g.minutes).replace(/ /g, "") + " " + g.per + on;
}

/** A daily goal counts on this date (always true for week and month goals). */
export function countsOn(g: Goal, date: string): boolean {
	if (g.per !== "day" || !g.days.length) return true;
	const d = parseYmd(date);
	return !!d && g.days.includes(d.getDay());
}

/** The goal that holds for a path: its own, or its nearest parent's. */
export function goalFor(path: string, rows: Map<string, PathRow>): { path: string; goal: Goal } | null {
	let p = cleanPath(path);
	while (p) {
		const row = rows.get(keyOf(p));
		const g = row ? parseGoal(row.goal) : null;
		if (g) return { path: row!.path || p, goal: g };
		p = parentOf(p);
	}
	return null;
}

export interface GoalProgress {
	path: string;
	goal: Goal;
	/** Minutes so far in the goal's own span (today, this week, this month). */
	done: number;
	target: number;
	/** 0..1. */
	fill: number;
	reached: boolean;
	/** A limit that has been passed. */
	over: boolean;
}

/**
 * Every goal set in the paths table, measured over its own span: day goals on `today`, week goals on
 * `week` (the days of this week so far), month goals on `month`. A daily goal that does not count today
 * is left out. Goals first, then limits; nearest to done first.
 */
export function goalsProgress(rows: Map<string, PathRow>, today: Day, week: Day[], month: Day[], o: { off?: (date: string) => boolean; weekStart?: number } = {}): GoalProgress[] {
	const off = o.off ?? NONE;
	const out: GoalProgress[] = [];
	for (const row of rows.values()) {
		if (row.archived) continue;
		const g = parseGoal(row.goal);
		if (!g) continue;
		// A day off pauses a daily goal, like a weekday it is not set for.
		if (g.per === "day" && (!countsOn(g, today.date) || off(today.date))) continue;
		// A week with days off asks for less; a whole week off shows no goal.
		const target = g.per === "week" ? weekTarget(g, weekStartOf(week[0]?.date ?? today.date, o.weekStart ?? 1), off) : g.minutes;
		if (target === null) continue;
		const span = g.per === "day" ? [today] : g.per === "week" ? week : month;
		const key = keyOf(row.path);
		const done = span.reduce((s, d) => s + (d.rolled.get(key) ?? 0), 0);
		const fill = Math.max(0, Math.min(1, done / target));
		out.push({ path: row.path, goal: g, done, target, fill, reached: g.atLeast && done >= target, over: !g.atLeast && done > target });
	}
	return out.sort((a, b) => Number(b.goal.atLeast) - Number(a.goal.atLeast) || Number(a.reached) - Number(b.reached) || b.fill - a.fill || a.path.localeCompare(b.path));
}

export interface GoalPing {
	/** Where the goal lives (the run's path or a parent). */
	path: string;
	/** Minutes after midnight when the run reaches it. */
	at: number;
	limit: boolean;
	target: number;
}

/**
 * When the running entry reaches today's daily goal or limit, as on the phone (GoalPing.kt): other entries
 * under the goal's path count toward it. Null with no daily goal today, or one already reached before the
 * run started.
 */
export function nextPing(run: DayEntry, rows: Map<string, PathRow>, today: Day): GoalPing | null {
	if (run.date !== today.date) return null;
	// Off the clock (Sleep): never a goal notice while it runs.
	if (isOffEntry(run, rows)) return null;
	const found = goalFor(run.shown, rows);
	if (!found || found.goal.per !== "day" || !countsOn(found.goal, today.date)) return null;
	const goalOff = isOffPath(found.path, rows);
	const others = today.entries.filter((e) => e.id !== run.id && isUnder(e.shown, found.path) && (goalOff || !isOffEntry(e, rows))).reduce((s, e) => s + e.min, 0);
	const left = found.goal.minutes - others;
	if (left <= 0) return null;
	return { path: found.path, at: run.start + left, limit: !found.goal.atLeast, target: found.goal.minutes };
}

/** "Read: 1h today" / "Phone: 1h today, at your limit". */
export function pingText(p: GoalPing): string {
	const name = leafOf(p.path) || p.path;
	return p.limit ? `${name}: ${duration(p.target)} today, at your limit. Stop now, or keep going.` : `${name}: ${duration(p.target)} today. Goal reached.`;
}

/**
 * Minutes toward a goal for its path (and everything under it) over `days`, and the target for those days: a
 * daily goal over a week counts only its weekdays; week and month goals are scaled to the days given. Null when
 * the goal counts on none of them. As the phone's Goals.progress.
 */
export function progressOver(g: Goal, path: string, days: Day[]): { done: number; target: number } | null {
	const key = keyOf(path);
	const counted = g.per === "day" ? days.filter((d) => countsOn(g, d.date)) : days;
	if (!counted.length) return null;
	const done = counted.reduce((s, d) => s + (d.rolled.get(key) ?? 0), 0);
	const n = counted.length;
	const target = g.per === "day" ? g.minutes * n : Math.max(1, Math.round((g.minutes * n) / (g.per === "week" ? 7 : 30)));
	return { done, target };
}

export interface GoalHits {
	hit: number;
	of: number;
	per: GoalPer;
	atLeast: boolean;
}

/** Days (or weeks) as minutes per date, for the goal maths below. */
function byDate(days: Day[], key: string): Map<string, { done: number; tracked: boolean }> {
	const m = new Map<string, { done: number; tracked: boolean }>();
	for (const d of days) m.set(d.date, { done: d.rolled.get(key) ?? 0, tracked: d.total > 0 });
	return m;
}

const keptBy = (g: Goal, done: number, tracked: boolean, target = g.minutes) => (g.atLeast ? done >= target : tracked && done <= target);

/**
 * How many of the days (or weeks) in `days` reached a goal or kept a limit, as the phone's Goals.hits:
 * - Daily goals count only their weekdays. Today counts once reached; until then it is still open and left out
 *   (a limit already passed today counts as missed at once).
 * - A limit counts only days with something tracked: there is no telling an empty day was kept.
 * - Weekly goals count the weeks that start inside `days`; the week still running only once reached, a week cut
 *   off by the end of the range not at all.
 * Null for a monthly goal, or when nothing counts.
 */
export function goalHits(g: Goal, path: string, days: Day[], today: string, weekStart = 1, off: (date: string) => boolean = NONE): GoalHits | null {
	const list = days.filter((d) => d.date <= today);
	if (!list.length) return null;
	const by = byDate(list, keyOf(path));
	let hit = 0, of = 0;
	if (g.per === "day") {
		for (const d of list) {
			// Days off pause a goal, like a weekday it is not set for.
			if (!countsOn(g, d.date) || off(d.date)) continue;
			const { done, tracked } = by.get(d.date)!;
			if (!g.atLeast && !tracked) continue;
			const ok = keptBy(g, done, tracked);
			if (d.date === today && !ok && (g.atLeast || done <= g.minutes)) continue;
			of++;
			if (ok) hit++;
		}
	} else if (g.per === "week") {
		const first = list[0].date, last = list[list.length - 1].date;
		const starts = [...new Set(list.map((d) => weekStartOf(d.date, weekStart)))].filter((w) => w >= first);
		for (const w of starts) {
			// A whole week off is not judged; a week with days off asks for less.
			const target = weekTarget(g, w, off);
			if (target === null) continue;
			const week = Array.from({ length: 7 }, (_, i) => addDays(w, i)).filter((d) => d <= today);
			const done = week.reduce((s, d) => s + (by.get(d)?.done ?? 0), 0);
			const tracked = week.some((d) => by.get(d)?.tracked);
			if (!g.atLeast && !tracked) continue;
			const ok = keptBy(g, done, tracked, target);
			const end = addDays(w, 6);
			const current = end >= today;
			if (!current && end > last) continue;
			if (current && !ok && (g.atLeast || done <= target)) continue;
			of++;
			if (ok) hit++;
		}
	} else return null;
	return of ? { hit, of, per: g.per, atLeast: g.atLeast } : null;
}

/** "Hit 18 of 22 days", "Kept on 20 of 22 days", "Hit 3 of 4 weeks". */
export function hitsWords(h: GoalHits): string {
	const unit = h.per === "week" ? (h.of === 1 ? "week" : "weeks") : h.of === 1 ? "day" : "days";
	return `${h.atLeast ? "Hit" : "Kept on"} ${h.hit} of ${h.of} ${unit}`;
}

/**
 * How many days (or weeks) in a row a goal was reached or a limit kept, counted back from today, as the phone's
 * Streaks: today (this week) counts once reached and is otherwise still open; a limit passed today breaks the run
 * at once; a weekday goal skips its other days; a past day with nothing tracked breaks a limit's run. Only the
 * days given are looked at.
 */
export function goalStreak(g: Goal, path: string, days: Day[], today: string, weekStart = 1, off: (date: string) => boolean = NONE): number {
	if (!days.length) return 0;
	const by = byDate(days, keyOf(path));
	const first = days.reduce((m, d) => (d.date < m ? d.date : m), days[0].date);
	let n = 0;
	if (g.per === "day") {
		for (let d = today; d >= first; d = addDays(d, -1)) {
			// A day off is like a weekday the goal is not set for: it neither adds nor breaks.
			if (!countsOn(g, d) || off(d)) continue;
			const v = by.get(d) ?? { done: 0, tracked: false };
			const kept = keptBy(g, v.done, v.tracked);
			if (d === today) {
				if (!g.atLeast && v.done > g.minutes) return 0;
				if (g.atLeast && kept) n++;
			} else if (kept) n++;
			else break;
		}
		return n;
	}
	if (g.per !== "week") return 0;
	const thisWeek = weekStartOf(today, weekStart);
	for (let w = thisWeek; w === thisWeek || w >= first; w = addDays(w, -7)) {
		// A whole week off is skipped; a week with days off asks for less.
		const target = weekTarget(g, w, off);
		if (target === null) continue;
		const week = Array.from({ length: 7 }, (_, i) => addDays(w, i)).filter((d) => d <= today);
		const done = week.reduce((s, d) => s + (by.get(d)?.done ?? 0), 0);
		const tracked = week.some((d) => by.get(d)?.tracked);
		const kept = keptBy(g, done, tracked, target);
		if (w === thisWeek) {
			if (!g.atLeast && done > target) return 0;
			if (g.atLeast && kept) n++;
		} else if (kept) n++;
		else break;
	}
	return n;
}

/** "6 days in a row", "3 weeks in a row"; null under two (one is not a run yet). */
export function streakWords(g: Goal, n: number): string | null {
	if (n < 2) return null;
	return g.per === "week" ? `${n} weeks in a row` : `${n} days in a row`;
}
