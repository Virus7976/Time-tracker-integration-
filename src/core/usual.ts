/**
 * What you usually start now, and how long a path usually runs, learned from your own days with no AI. The same
 * rules as the phone (UsualTimes.kt, UsualLength.kt), so "usually now" and "longer than usual" agree on both. Pure.
 */
import type { Day } from "./day";
import { keyOf, type PathRow } from "./paths";
import { daysBetween, DAY, duration, hhmm, parseYmd } from "./time";

/** Minutes either side of a usual time that still count as "at that time". */
export const WINDOW = 25;
export const WEEKS = 6;
const POOL_DAYS = 21;
const MIN_HITS = 3;

export interface UsualSlot {
	path: string;
	minute: number;
	hits: number;
	seen: number;
	/** Learned from every weekday (or every weekend day) rather than this weekday alone. */
	pooled: boolean;
}

/** Minutes apart on a clock face: 23:50 and 00:10 are 20 apart. */
export function clockDistance(a: number, b: number): number {
	const d = (((a - b) % DAY) + DAY) % DAY;
	return Math.min(d, DAY - d);
}

/** The middle of a few times that sit close together, safe across midnight. */
export function clockMedian(list: number[]): number {
	if (!list.length) return 0;
	const p = list[0];
	const signedOf = (d: number) => {
		const m = ((d % DAY) + DAY) % DAY;
		return m > DAY / 2 ? m - DAY : m;
	};
	const rel = list.map((x) => p + signedOf(x - p)).sort((a, b) => a - b);
	return ((rel[Math.floor(rel.length / 2)] % DAY) + DAY) % DAY;
}

const weekday = (date: string) => parseYmd(date)?.getDay() ?? -1;
const isWeekend = (wd: number) => wd === 0 || wd === 6;

/** Each day's starts per path key: a resume within ten minutes and one-minute taps left out. */
function starts(d: Day): Map<string, number[]> {
	const by = new Map<string, number[]>();
	const lastEnd = new Map<string, number>();
	for (const e of [...d.entries].sort((a, b) => a.start - b.start)) {
		const k = keyOf(e.shown);
		if (!k) continue;
		const prev = lastEnd.get(k);
		lastEnd.set(k, e.until);
		if (!e.running && e.min < 2) continue;
		if (prev !== undefined && e.start - prev >= 0 && e.start - prev <= 10) continue;
		const l = by.get(k) ?? [];
		l.push(e.start);
		by.set(k, l);
	}
	return by;
}

function slots(days: Day[], skip: Set<string>, share: number, pooled: boolean, minSeen: number): UsualSlot[] {
	const seen = days.length;
	if (seen < minSeen) return [];
	const need = Math.max(MIN_HITS, Math.ceil(share * seen));
	const per = new Map<string, [number, number][]>();
	const names = new Map<string, string>();
	days.forEach((d, i) => {
		for (const e of d.entries) if (!names.has(keyOf(e.shown))) names.set(keyOf(e.shown), e.shown);
		for (const [k, list] of starts(d)) if (!skip.has(k)) for (const s of list) per.set(k, [...(per.get(k) ?? []), [i, s]]);
	});
	const out: UsualSlot[] = [];
	for (const [k, all] of per) {
		let left = [...all];
		while (left.length) {
			const daysNear = (s: number) => new Set(left.filter((x) => clockDistance(x[1], s) <= WINDOW).map((x) => x[0])).size;
			let best = left[0], bestN = -1;
			for (const s of left) {
				const n = daysNear(s[1]);
				if (n > bestN) {
					best = s;
					bestN = n;
				}
			}
			const near = left.filter((x) => clockDistance(x[1], best[1]) <= WINDOW);
			const hits = new Set(near.map((x) => x[0])).size;
			if (hits < need) break;
			out.push({ path: names.get(k) ?? k, minute: clockMedian(near.map((x) => x[1])), hits, seen, pooled });
			left = left.filter((x) => !near.includes(x));
		}
	}
	return out;
}

/** The usual times of `date`, from the days before it (the last six weeks are looked at). */
export function learnUsual(days: Day[], date: string, rows: Map<string, PathRow> = new Map(), off: Set<string> = new Set()): UsualSlot[] {
	const wd = weekday(date);
	if (wd < 0) return [];
	const past = days.filter((d) => d.date < date && daysBetween(d.date, date) <= WEEKS * 7 && d.total > 0);
	const same = past.filter((d) => weekday(d.date) === wd);
	const pool = past.filter((d) => daysBetween(d.date, date) <= POOL_DAYS && isWeekend(weekday(d.date)) === isWeekend(wd));
	const skip = new Set([...off, ...[...rows.values()].filter((r) => r.archived).map((r) => keyOf(r.path))]);
	const out = slots(same, skip, 0.6, false, 3);
	for (const p of slots(pool, skip, 0.7, true, 5))
		if (!out.some((s) => keyOf(s.path) === keyOf(p.path) && clockDistance(s.minute, p.minute) <= WINDOW * 2)) out.push(p);
	return out.sort((a, b) => a.minute - b.minute);
}

/** The slot due at `minute` today: within its window, not what runs, not already started near that time today. */
export function dueSlot(list: UsualSlot[], minute: number, today: Day | null, running: string | null): UsualSlot | null {
	const run = running ? keyOf(running) : null;
	let best: UsualSlot | null = null;
	for (const s of list) {
		const k = keyOf(s.path);
		if (k === run || minute - s.minute < -5 || minute - s.minute > WINDOW) continue;
		if (today?.entries.some((e) => keyOf(e.shown) === k && e.start >= s.minute - 60 && e.start <= minute)) continue;
		if (!best || s.hits / s.seen > best.hits / best.seen) best = s;
	}
	return best;
}

/** "On 5 of the last 6 Tuesdays, around 19:30." / "Most weekdays, around 7:00." */
export function usualWhy(s: UsualSlot, date: string): string {
	const at = `around ${hhmm(s.minute)}`;
	const wd = weekday(date);
	if (s.pooled) return `${isWeekend(wd) ? "Most weekends" : "Most weekdays"}, ${at}`;
	const d = parseYmd(date);
	const name = d ? d.toLocaleDateString(undefined, { weekday: "long" }) : "day";
	return `On ${s.hits} of the last ${s.seen} ${name}s, ${at}`;
}

// ---------------------------------------------------------------- Usual length

export const LENGTH_SAMPLES = 4;
const MIN_MINUTES = 3;
const FLOOR = 30;
const CEILING = 16 * 60;

export interface UsualLength {
	median: number;
	/** The length nine in ten entries stay under. */
	long: number;
	samples: number;
}

function percentile(sorted: number[], p: number): number {
	if (!sorted.length) return 0;
	const i = Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length))) - 1;
	return sorted[i];
}

/** How long that exact path usually runs, from finished entries of 3 minutes or more. Null with fewer than 4. */
export function usualLength(days: Day[], path: string): UsualLength | null {
	const key = keyOf(path);
	if (!key) return null;
	const seen = new Set<string>();
	const lengths: number[] = [];
	for (const d of days)
		for (const e of d.entries) {
			if (e.running || e.min < MIN_MINUTES || keyOf(e.shown) !== key) continue;
			if (seen.has(`${e.date}|${e.id}`)) continue;
			seen.add(`${e.date}|${e.id}`);
			lengths.push(e.min);
		}
	if (lengths.length < LENGTH_SAMPLES) return null;
	lengths.sort((a, b) => a - b);
	return { median: percentile(lengths, 0.5), long: percentile(lengths, 0.9), samples: lengths.length };
}

/** Minutes after the start when a run has gone on longer than this path ever does (between 30 min and 16 h). */
export function longAfter(u: UsualLength): number {
	return Math.min(CEILING, Math.max(FLOOR, Math.max(u.long + 15, Math.floor((u.median * 3) / 2))));
}

/** The usual end of a run that has gone `ran` minutes: start plus the usual length, when that is already past. */
export function usualEnd(u: UsualLength | null, ran: number): number | null {
	return u && u.median >= 1 && u.median < ran ? u.median : null;
}

/** "usually 45m". */
export function lengthWords(u: UsualLength): string {
	return `usually ${duration(u.median)}`;
}
