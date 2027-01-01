/**
 * The learned-setup offers of the goal pyramid, as evidence functions for the offer engine (learned.ts), ported from
 * ObsiTime's data/PyramidOffers.kt and the pyramid parts of LearnedSetup.candidates. Ids are shared with the phone,
 * so a "Not now" on either side is never asked again: `daily-task:<path>` and `floor:<path>`. Pure.
 */
import type { Day } from "./day";
import { dailyTask, key as taskKey, parseRepeat, Repeat, type DailyTask } from "./dailyTasks";
import { DaySpreads, type DaySpread } from "./funnel";
import { formatGoal } from "./goals";
import { cleanPath, isUnder, keyOf, leafOf, type PathRow } from "./paths";
import { addDays, DAY, duration, parseYmd } from "./time";
import { DAILY_TASK_KIND, FLOOR_KIND, MIN_DAYS, MIN_SHARE, WINDOW_DAYS, type SetupOffer } from "./learned";

export const HABIT_WINDOW = 7;
export const HABIT_DAYS = 4;
export const HABIT_MIN = 10;
export const FLOOR_WEEKS = 4;
export const FLOOR_MIN = 60;
export const FLOOR_STEP = 15;

export type Part = "mornings" | "afternoons" | "evenings";

export function partOf(minute: number): Part {
	const m = ((minute % DAY) + DAY) % DAY;
	return m < 12 * 60 ? "mornings" : m < 17 * 60 ? "afternoons" : "evenings";
}

export const dailyTaskId = (path: string) => `${DAILY_TASK_KIND}:${cleanPath(path)}`;
export const floorId = (path: string) => `${FLOOR_KIND}:${cleanPath(path)}`;

/** "Reading on 5 of 7 mornings. Make it a daily task?" */
export function dailyTaskOffer(days: Day[], today: string, tasks: DailyTask[], offClock: (path: string) => boolean, declined: (id: string) => boolean): SetupOffer | null {
	const window = new Set(Array.from({ length: HABIT_WINDOW }, (_, i) => addDays(today, -(i + 1))));
	const hits = new Map<string, { k: string; part: Part; dates: Set<string> }>();
	const shown = new Map<string, string>();
	for (const d of days) {
		if (!window.has(d.date)) continue;
		const byPath = new Map<string, typeof d.entries>();
		for (const e of d.entries) if (e.shown.trim()) (byPath.get(keyOf(e.shown)) ?? byPath.set(keyOf(e.shown), []).get(keyOf(e.shown))!).push(e);
		for (const [k, list] of byPath) {
			if (list.reduce((t, e) => t + e.min, 0) < HABIT_MIN) continue;
			if (!shown.has(k)) shown.set(k, list[0].shown);
			const part = partOf(Math.min(...list.map((e) => e.start)));
			const hk = `${k}|${part}`;
			(hits.get(hk) ?? hits.set(hk, { k, part, dates: new Set() }).get(hk)!).dates.add(d.date);
		}
	}
	let best: { k: string; part: Part; dates: Set<string> } | null = null;
	for (const h of hits.values()) {
		if (h.dates.size < HABIT_DAYS) continue;
		const path = shown.get(h.k);
		if (!path || offClock(path) || declined(dailyTaskId(path))) continue;
		if (tasks.some((t) => (t.path && keyOf(t.path) === h.k) || taskKey(t.name) === taskKey(leafOf(path)))) continue;
		if (!best || h.dates.size > best.dates.size || (h.dates.size === best.dates.size && h.k > best.k)) best = h;
	}
	if (!best) return null;
	const path = shown.get(best.k)!;
	const n = best.dates.size;
	const weekdaysOnly = [...best.dates].every((x) => {
		const w = parseYmd(x)?.getDay();
		return w !== undefined && w !== 0 && w !== 6;
	});
	const repeat = weekdaysOnly && n >= 5 ? Repeat.weekdays(Repeat.WEEKDAYS) : Repeat.EVERY_DAY;
	const leaf = leafOf(path) || path;
	return { id: dailyTaskId(path), kind: DAILY_TASK_KIND, text: `${leaf} on ${n} of ${HABIT_WINDOW} ${best.part}. Make it a daily task?`, path, target: Repeat.text(repeat), days: n };
}

/** The daily task a Yes on dailyTaskOffer adds. */
export function taskFor(o: SetupOffer): DailyTask {
	const path = o.path ?? "";
	return dailyTask(leafOf(path) || path, { path, repeat: parseRepeat(o.target ?? "") });
}

/** The first day of the week holding a date (weekStart 0 Sunday … 6 Saturday). */
export function weekStartOf(date: string, weekStart: number): string {
	const w = parseYmd(date)!.getDay();
	return addDays(date, -(((w - weekStart) % 7) + 7) % 7);
}

/** Floor, average and best week of a path over the last FLOOR_WEEKS whole weeks before today's week. */
export function weekSpread(path: string, today: string, weekStart: number, day: (date: string) => Day | undefined): DaySpread | null {
	const thisWeek = weekStartOf(today, weekStart);
	const k = keyOf(path);
	const lastDay = parseYmd(addDays(thisWeek, -1))!.getDay();
	return DaySpreads.of(
		addDays(thisWeek, -1),
		(end) => {
			const week = Array.from({ length: 7 }, (_, i) => day(addDays(end, -i))).filter((d): d is Day => !!d);
			if (!week.some((d) => d.total > 0)) return null;
			return week.reduce((t, d) => t + (d.rolled.get(k) ?? 0), 0);
		},
		{ days: FLOOR_WEEKS * 7, missingAsZero: false, skip: (d) => parseYmd(d)!.getDay() !== lastDay },
	);
}

/** "Floor 3h · average 5h · best 8h", a week. */
export function spreadWords(s: DaySpread): string {
	return `Floor ${duration(s.floor)} · average ${duration(Math.trunc(s.average))} · best ${duration(s.best)}`;
}

/** "Your lowest week was 3h. Make 3h your minimum?" */
export function floorOffer(path: string, spread: DaySpread | null, row: PathRow | undefined, offClock: boolean, declined: (id: string) => boolean): SetupOffer | null {
	const s = spread;
	if (!s || s.days < FLOOR_WEEKS || s.floor < FLOOR_MIN || offClock) return null;
	if ((row?.goal ?? "").trim()) return null;
	if (declined(floorId(path))) return null;
	const m = Math.floor(s.floor / FLOOR_STEP) * FLOOR_STEP;
	const words = duration(m);
	return { id: floorId(path), kind: FLOOR_KIND, text: `Your lowest week was ${words}. Make ${words} your minimum?`, path, target: formatGoal({ atLeast: true, minutes: m, per: "week", days: [] }), days: s.days * 7 };
}

/** True when a path was done on MIN_SHARE of the days tracked in the last WINDOW_DAYS: a habit of weeks, not one week. */
export function habitHolds(days: Day[], path: string, today: string): boolean {
	const from = addDays(today, -WINDOW_DAYS);
	const window = days.filter((d) => d.date >= from && d.date < today && d.entries.some((e) => e.min > 0));
	if (window.length < MIN_DAYS) return false;
	const k = keyOf(path);
	const hit = window.filter((d) => d.entries.filter((e) => keyOf(e.shown) === k).reduce((t, e) => t + e.min, 0) >= HABIT_MIN).length;
	return hit >= window.length * MIN_SHARE;
}

/** The two pyramid evidence functions for learned.ts candidates (its `extra`), as LearnedSetup.candidates wires them. */
export function pyramidEvidence(o: { today: string; tasks: DailyTask[]; rows: Map<string, PathRow>; weekStart: number; offClock: (path: string) => boolean; declined: (id: string) => boolean; focus?: string | null }): ((days: Day[]) => SetupOffer | null)[] {
	return [
		(days) => dailyTaskOffer(days, o.today, o.tasks, o.offClock, (id) => o.declined(id) || (id.startsWith(DAILY_TASK_KIND + ":") && !habitHolds(days, id.slice(id.indexOf(":") + 1), o.today))),
		(days) => {
			const seen = new Set<string>();
			const paths = [...o.tasks.map((t) => t.path), ...(o.focus ? [o.focus] : [])].filter((p) => p.trim() && !seen.has(keyOf(p)) && seen.add(keyOf(p)));
			if (!paths.length) return null;
			const byDate = new Map(days.map((d) => [d.date, d]));
			const weekFrom = weekStartOf(o.today, o.weekStart);
			const from = addDays(weekFrom, -FLOOR_WEEKS * 7);
			let best: SetupOffer | null = null;
			for (const p of paths) {
				const spread = weekSpread(p, o.today, o.weekStart, (d) => byDate.get(d));
				const f = floorOffer(p, spread, o.rows.get(keyOf(p)), o.offClock(p), o.declined);
				if (!f) continue;
				const tracked = days.filter((d) => d.date >= from && d.date < weekFrom && d.entries.some((e) => isUnder(e.shown, p) && e.min > 0)).length;
				const x = { ...f, days: tracked };
				if (!best || x.days > best.days) best = x;
			}
			return best;
		},
	];
}
