/**
 * A path's year, a cell a day (Review's Year view and the block's `show: year`), as the phone's YearMath. Pure.
 * - A cell is fuller for more time. With a daily goal a cell is full once the goal is reached, so a glance shows
 *   the days that made it. Without one, the fullest cell is the year's busiest day (the top 5% are all full, so
 *   one marathon day does not wash the rest out).
 * - A run is days in a row with any time on the path. The current run counts today only once it has some, so a
 *   morning before the habit does not show the run broken.
 * - No path ("") means everything tracked.
 */
import type { Day } from "./day";
import { keyOf } from "./paths";
import { dateRange, duration } from "./time";

export interface YearCell {
	date: string;
	minutes: number;
	/** 0 for nothing, else 0.2..1. */
	fill: number;
}

export interface PathYear {
	cells: YearCell[];
	days: number;
	minutes: number;
	longest: number;
	current: number;
}

export function pathYear(days: Day[], year: number, today: string, path: string, dailyGoal: number | null = null): PathYear {
	const key = keyOf(path);
	const by = new Map(days.map((d) => [d.date, d]));
	const first = `${year}-01-01`;
	const lastOfYear = `${year}-12-31`;
	const last = lastOfYear < today ? lastOfYear : today;
	if (last < first) return { cells: [], days: 0, minutes: 0, longest: 0, current: 0 };
	const dates = dateRange(first, last);
	const mins = dates.map((d) => {
		const day = by.get(d);
		return day ? (key ? (day.rolled.get(key) ?? 0) : day.total) : 0;
	});
	let top = dailyGoal && dailyGoal > 0 ? dailyGoal : 0;
	if (!top) {
		const done = mins.filter((m) => m > 0).sort((a, b) => a - b);
		top = done.length ? Math.max(1, done[Math.floor((done.length - 1) * 0.95)]) : 1;
	}
	const cells = dates.map((date, i) => ({ date, minutes: mins[i], fill: mins[i] <= 0 ? 0 : Math.min(1, Math.max(0.2, 0.2 + (0.8 * mins[i]) / top)) }));
	let longest = 0, run = 0;
	for (const m of mins) {
		run = m > 0 ? run + 1 : 0;
		longest = Math.max(longest, run);
	}
	let current = 0;
	for (let i = mins.length - 1; i >= 0; i--) {
		if (mins[i] > 0) current++;
		else if (dates[i] === today && current === 0) continue;
		else break;
	}
	return { cells, days: mins.filter((m) => m > 0).length, minutes: mins.reduce((s, m) => s + m, 0), longest, current };
}

/** "142 days · 96h · best run 12 days · 4 in a row now". */
export function yearWords(y: PathYear): string {
	return [
		y.days === 1 ? "1 day" : `${y.days} days`,
		duration(y.minutes),
		y.longest >= 2 ? `best run ${y.longest} days` : "",
		y.current >= 2 && y.current !== y.longest ? `${y.current} in a row now` : "",
	].filter(Boolean).join(" · ");
}

/**
 * The cells laid out as a calendar: one column per week (weeks start on `weekStart`), seven rows. Days before the
 * first of the year are null, so the grid lines up with the weekday rows.
 */
export function weekColumns(cells: YearCell[], weekStart = 1): (YearCell | null)[][] {
	if (!cells.length) return [];
	const [y, m, d] = cells[0].date.split("-").map(Number);
	const lead = (new Date(y, m - 1, d).getDay() - weekStart + 7) % 7;
	const flat: (YearCell | null)[] = [...Array<null>(lead).fill(null), ...cells];
	const cols: (YearCell | null)[][] = [];
	for (let i = 0; i < flat.length; i += 7) cols.push(flat.slice(i, i + 7));
	return cols;
}
