/**
 * A path's goal or limit, from the Goal column of ObsiTime.md: "≥ 4h day Mon-Fri", "≤ 1h day", "≥ 10h week".
 * The same reading as the phone (obsitime data/Goals.kt), so one cell means one thing on both. Pure.
 */
import type { Day, DayEntry } from "./day";
import { cleanPath, isUnder, keyOf, leafOf, parentOf, type PathRow } from "./paths";
import { duration, parseYmd } from "./time";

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
export function goalsProgress(rows: Map<string, PathRow>, today: Day, week: Day[], month: Day[]): GoalProgress[] {
	const out: GoalProgress[] = [];
	for (const row of rows.values()) {
		if (row.archived) continue;
		const g = parseGoal(row.goal);
		if (!g) continue;
		if (g.per === "day" && !countsOn(g, today.date)) continue;
		const span = g.per === "day" ? [today] : g.per === "week" ? week : month;
		const key = keyOf(row.path);
		const done = span.reduce((s, d) => s + (d.rolled.get(key) ?? 0), 0);
		const fill = Math.max(0, Math.min(1, done / g.minutes));
		out.push({ path: row.path, goal: g, done, target: g.minutes, fill, reached: g.atLeast && done >= g.minutes, over: !g.atLeast && done > g.minutes });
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
	const found = goalFor(run.shown, rows);
	if (!found || found.goal.per !== "day" || !countsOn(found.goal, today.date)) return null;
	const others = today.entries.filter((e) => e.id !== run.id && isUnder(e.shown, found.path)).reduce((s, e) => s + e.min, 0);
	const left = found.goal.minutes - others;
	if (left <= 0) return null;
	return { path: found.path, at: run.start + left, limit: !found.goal.atLeast, target: found.goal.minutes };
}

/** "Read: 1h today" / "Phone: 1h today, at your limit". */
export function pingText(p: GoalPing): string {
	const name = leafOf(p.path) || p.path;
	return p.limit ? `${name}: ${duration(p.target)} today, at your limit. Stop now, or keep going.` : `${name}: ${duration(p.target)} today. Goal reached.`;
}
