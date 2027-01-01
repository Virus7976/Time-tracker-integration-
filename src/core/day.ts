/**
 * Builds days from entries of every device. Pure: the same entries and the same "now" give the same day on
 * the phone and the desktop.
 *
 * - An entry belongs to the day it started; its minutes all count there, even past midnight.
 * - An open entry ends at the next start from any device; the newest open entry is running until now.
 * - Gaps are the untracked minutes between the day's first tracked minute and its last (or now, today),
 *   counting time covered by an entry from the day before.
 */
import type { DocEntry } from "./doc";
import { Aliases, ancestors, slug, atDepth } from "./paths";
import { DAY, daysBetween, roundTo } from "./time";
import { hasOffTag } from "./offClock";

export interface Now {
	date: string;
	/** Minutes after midnight. */
	minute: number;
}

export interface DayEntry extends DocEntry {
	/** The path after old names are resolved. */
	shown: string;
	/** The end used for counting: its own, the next start, or now. */
	until: number;
	/** No end of its own and nothing started after it. */
	running: boolean;
	/** Minutes, until - start. */
	min: number;
	/** Off the clock (offClock.ts): shown on the day, left out of its totals. Set when the day was built with [BuildInput.offPath]. */
	off?: boolean;
}

export interface Gap {
	start: number;
	end: number;
}

export interface Day {
	date: string;
	entries: DayEntry[];
	total: number;
	/** Minutes rated Good (4 or 5). */
	good: number;
	/** Rated minutes. */
	rated: number;
	/** Average rating weighted by minutes, or null when nothing is rated. */
	rating: number | null;
	untracked: number;
	gaps: Gap[];
	/** Minutes per path key, rolled up: "school" holds School + School/Math + …. */
	rolled: Map<string, number>;
	/** Display name per path key. */
	names: Map<string, string>;
	/** Lines in our regions that could not be read. */
	bad: number;
	/** Entries from earlier days that run into this one (a night's sleep). */
	spill: DayEntry[];
	/**
	 * Keys in [rolled] that are off-the-clock paths (Sleep): there so a goal on Sleep sees its minutes, left out of
	 * lists of where time went ([sumDays] drops them).
	 */
	off?: Set<string>;
}

/** Absolute minutes from a fixed day, so entries on different days compare. */
const abs = (base: string, date: string, min: number) => daysBetween(base, date) * DAY + min;

export interface BuildInput {
	/** Entries of the days asked for and, when known, the day before (for spill-over) and the day after (to close open entries). */
	entries: DocEntry[];
	aliases?: Aliases;
	now?: Now;
	bad?: Map<string, number>;
	/**
	 * Off the clock (offClock.ts): paths whose time fills the day but never counts. Their entries (and any with
	 * #off) stay in the day and cover it, but leave the total, the ratings and every path that counts.
	 */
	offPath?: (path: string) => boolean;
}

/** Works out the end of every entry. Returns them sorted by start. */
export function resolveEnds(input: BuildInput): DayEntry[] {
	const base = input.entries.reduce((m, e) => (e.date < m ? e.date : m), input.now?.date ?? "9999-12-31");
	const al = input.aliases ?? new Aliases();
	const list = input.entries
		.map((e) => ({ e, a: abs(base, e.date, e.start) }))
		.sort((x, y) => x.a - y.a || (x.e.end === null ? 1 : 0) - (y.e.end === null ? 1 : 0));
	const nowAbs = input.now ? abs(base, input.now.date, input.now.minute) : null;
	return list.map(({ e, a }, i) => {
		let until: number;
		let running = false;
		if (e.end !== null) until = e.end;
		else {
			const next = list.slice(i + 1).find((x) => x.a > a);
			if (next) until = next.a - a + e.start;
			else {
				running = true;
				until = nowAbs !== null && nowAbs >= a ? nowAbs - a + e.start : e.start;
			}
		}
		return { ...e, shown: al.resolve(e.path), until, running, min: Math.max(0, until - e.start) };
	});
}

/** Builds each date in `dates` from the resolved entries. */
export function buildDays(dates: string[], input: BuildInput): Day[] {
	const all = resolveEnds(input);
	return dates.map((date) => buildOne(date, all, input));
}

function buildOne(date: string, all: DayEntry[], input: BuildInput): Day {
	const entries = all.filter((e) => e.date === date);
	const rolled = new Map<string, number>();
	const names = new Map<string, string>();
	const offKeys = new Set<string>();
	let total = 0, good = 0, rated = 0, ratingSum = 0;
	for (const e of entries) {
		const off = !!input.offPath && (input.offPath(e.shown) || hasOffTag(e.note));
		if (input.offPath) e.off = off;
		if (!off) {
			total += e.min;
			if (e.rating !== null) {
				rated += e.min;
				ratingSum += e.rating * e.min;
				if (e.rating >= 4) good += e.min;
			}
		}
		for (const p of ancestors(e.shown)) {
			const k = p.toLowerCase();
			if (!names.has(k)) names.set(k, p);
			// Off the clock: only toward paths that are off the clock themselves (Sleep, not Life above it).
			if (off && !input.offPath!(p)) continue;
			if (off) offKeys.add(k);
			rolled.set(k, (rolled.get(k) ?? 0) + e.min);
		}
	}
	// Covered stretches of this day, including spill-over from earlier days.
	const segs: Gap[] = [];
	for (const e of all) {
		const off = daysBetween(e.date, date) * DAY;
		const s = Math.max(0, e.start - off), t = Math.min(DAY, e.until - off);
		if (t > s || (t === s && e.date === date)) segs.push({ start: s, end: Math.max(s, t) });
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
		// Today: the time since the last entry ended is a gap too, while nothing runs.
		if (input.now && input.now.date === date && input.now.minute > cur) {
			gaps.push({ start: cur, end: input.now.minute });
			untracked += input.now.minute - cur;
		}
	}
	return {
		date,
		entries,
		total,
		good,
		rated,
		rating: rated > 0 ? Math.round((ratingSum / rated) * 10) / 10 : null,
		untracked,
		gaps,
		rolled,
		names,
		bad: input.bad?.get(date) ?? 0,
		spill: all.filter((e) => e.date < date && e.until - daysBetween(e.date, date) * DAY > 0),
		...(offKeys.size ? { off: offKeys } : {}),
	};
}

/** Sums days into one set of rolled-up totals. */
export function sumDays(days: Day[]): { total: number; good: number; rated: number; rating: number | null; untracked: number; rolled: Map<string, number>; names: Map<string, string>; ratings: Map<string, { sum: number; min: number }> } {
	const rolled = new Map<string, number>();
	const names = new Map<string, string>();
	const ratings = new Map<string, { sum: number; min: number }>();
	let total = 0, good = 0, rated = 0, sum = 0, untracked = 0;
	for (const d of days) {
		total += d.total;
		good += d.good;
		untracked += d.untracked;
		for (const [k, v] of d.rolled) if (!d.off?.has(k)) rolled.set(k, (rolled.get(k) ?? 0) + v);
		for (const [k, v] of d.names) if (!names.has(k)) names.set(k, v);
		for (const e of d.entries) {
			if (e.rating === null || e.off) continue;
			rated += e.min;
			sum += e.rating * e.min;
			for (const p of ancestors(e.shown)) {
				const k = p.toLowerCase();
				const r = ratings.get(k) ?? { sum: 0, min: 0 };
				r.sum += e.rating * e.min;
				r.min += e.min;
				ratings.set(k, r);
			}
		}
	}
	return { total, good, rated, rating: rated ? Math.round((sum / rated) * 10) / 10 : null, untracked, rolled, names, ratings };
}

// ---------------------------------------------------------------- Front matter values

export type KeyName = "total" | "untracked" | "good" | "rating" | "paths";
export const FIXED_KEYS = ["total", "untracked", "good", "rating", "summary"];

export interface KeyOptions {
	prefix: string;
	keys: KeyName[];
	depth: number;
	rounding: number;
}

/** The key for a path ("time-school-math"); a path whose name is a fixed key gets "-path" added. */
export function pathKey(path: string, prefix: string): string {
	const s = slug(path);
	return prefix + (FIXED_KEYS.includes(s) ? s + "-path" : s);
}

/** Front matter values for a day: key → number, or null for a key that should be removed. */
export function keyValues(day: Day, o: KeyOptions): Map<string, number | null> {
	const out = new Map<string, number | null>();
	const r = (n: number) => roundTo(n, o.rounding);
	if (o.keys.includes("total")) out.set(o.prefix + "total", r(day.total));
	if (o.keys.includes("untracked")) out.set(o.prefix + "untracked", r(day.untracked));
	if (o.keys.includes("good")) out.set(o.prefix + "good", r(day.good));
	if (o.keys.includes("rating")) out.set(o.prefix + "rating", day.rating);
	if (o.keys.includes("paths")) {
		for (const [k, v] of day.rolled) {
			const name = day.names.get(k) ?? k;
			if (name.split("/").length > o.depth) continue;
			const key = pathKey(atDepth(name, o.depth), o.prefix);
			if (v > 0) out.set(key, r(v));
		}
	}
	return out;
}

/** Path keys we may remove from a note: ones for paths we know of that now have no minutes. */
export function staleKeys(present: string[], fresh: Map<string, number | null>, known: string[], o: KeyOptions): string[] {
	const ours = new Set<string>();
	for (const p of known) for (const a of ancestors(p)) ours.add(pathKey(a, o.prefix));
	return present.filter((k) => ours.has(k) && !fresh.has(k));
}

/**
 * A day's list, newest first: entries and gaps (gaps shorter than `minGap` minutes left out) by start
 * time, latest on top, so what runs now comes first and each gap sits between its two neighbours.
 */
export function newestFirst<E extends { id: string; start: number }>(entries: E[], gaps: Gap[] = [], minGap = 0): (E | Gap)[] {
	const items: (E | Gap)[] = [...entries, ...gaps.filter((g) => g.end - g.start >= minGap)];
	const isGap = (x: E | Gap) => Number(!("id" in x));
	// The same start minute: the entry above the gap.
	return items.sort((a, b) => b.start - a.start || isGap(a) - isGap(b));
}
