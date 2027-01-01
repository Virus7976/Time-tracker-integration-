/**
 * For Dataview and other scripts: app.plugins.plugins.hours.api
 *
 *   await api.day("2026-12-19")          one day: entries, totals, gaps
 *   await api.range("2026-12-01", "2026-12-31")
 *   await api.totals("2026-12-01", "2026-12-31", { by: 1 })   minutes per path
 *   await api.running()                  what runs now, or null
 *
 * Everything returned is plain data (numbers in minutes, dates as "YYYY-MM-DD").
 */
import { isAlongside } from "./core/alongside";
import { sumDays, type Day, type DayEntry } from "./core/day";
import { goalsProgress, goalWords } from "./core/goals";
import { findOverlaps } from "./core/overlaps";
import { addDays, hhmm, isYmd, monthStartOf, weekStartOf } from "./core/time";
import type HoursPlugin from "./main";

export interface ApiEntry {
	id: string;
	date: string;
	start: string;
	end: string | null;
	minutes: number;
	path: string;
	/** As written, before old names are resolved. */
	written: string;
	rating: number | null;
	note: string;
	tags: string[];
	device: string;
	running: boolean;
}

export interface ApiDay {
	date: string;
	total: number;
	good: number;
	rating: number | null;
	untracked: number;
	paths: Record<string, number>;
	entries: ApiEntry[];
	gaps: { start: string; end: string }[];
}

const hm = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function entryOut(e: DayEntry): ApiEntry {
	return {
		id: e.id,
		date: e.date,
		start: hm(e.start),
		end: e.running ? null : hm(e.until) + (e.until >= 1440 ? `+${Math.floor(e.until / 1440)}` : ""),
		minutes: e.min,
		path: e.shown,
		written: e.path,
		rating: e.rating,
		note: e.note,
		tags: [...e.note.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)].map((m) => m[1]),
		device: e.device,
		running: e.running,
	};
}

function dayOut(d: Day): ApiDay {
	const paths: Record<string, number> = {};
	for (const [k, v] of d.rolled) paths[d.names.get(k) ?? k] = v;
	return {
		date: d.date,
		total: d.total,
		good: d.good,
		rating: d.rating,
		untracked: d.untracked,
		paths,
		entries: d.entries.map(entryOut),
		gaps: d.gaps.map((g) => ({ start: hm(g.start), end: hm(g.end) })),
	};
}

const toDate = (x: unknown, today: string): string => {
	if (typeof x === "string" && isYmd(x)) return x;
	// Dataview passes Luxon dates; anything with toISODate or a Date works.
	if (x && typeof x === "object") {
		const o = x as { toISODate?: () => string; getFullYear?: () => number };
		if (typeof o.toISODate === "function") return o.toISODate();
		if (x instanceof Date) return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
	}
	return today;
};

export class HoursApi {
	constructor(private plugin: HoursPlugin) {}

	private get today() {
		return this.plugin.store.today();
	}

	async day(date?: unknown): Promise<ApiDay> {
		return dayOut(await this.plugin.store.day(toDate(date, this.today)));
	}

	async range(from: unknown, to: unknown): Promise<ApiDay[]> {
		const a = toDate(from, this.today), b = toDate(to, this.today);
		if (b < a) return [];
		// Long ranges are read a month at a time so a year never blocks.
		const out: ApiDay[] = [];
		for (let s = a; s <= b; s = addDays(s, 31)) {
			const e = addDays(s, 30) < b ? addDays(s, 30) : b;
			out.push(...(await this.plugin.store.days(s, e)).map(dayOut));
		}
		return out;
	}

	/** Minutes per path over a range. `by` cuts paths to that depth (1 = top paths only). */
	async totals(from: unknown, to?: unknown, o: { by?: number } = {}): Promise<Record<string, number>> {
		const a = toDate(from, this.today), b = to === undefined || to === null ? a : toDate(to, this.today);
		const days = b < a ? [] : await this.plugin.store.days(a, b);
		const s = sumDays(days);
		const out: Record<string, number> = {};
		for (const [k, v] of s.rolled) {
			const name = s.names.get(k) ?? k;
			if (o.by && name.split("/").length > o.by) continue;
			out[name] = v;
		}
		return out;
	}

	async running(): Promise<ApiEntry | null> {
		const r = await this.plugin.store.running();
		return r ? entryOut(r) : null;
	}

	/** Every goal and limit of the paths table as of a date: minutes done, the target, reached, over. */
	async goals(date?: unknown): Promise<{ path: string; goal: string; per: string; done: number; target: number; reached: boolean; over: boolean }[]> {
		const d = toDate(date, this.today), store = this.plugin.store;
		const wk = weekStartOf(d, this.plugin.weekStart()), mo = monthStartOf(d);
		const month = await store.days(mo < wk ? mo : wk, d);
		const day = month[month.length - 1];
		return goalsProgress(store.rowMap(), day, month.filter((x) => x.date >= wk), month.filter((x) => x.date >= mo), { off: this.plugin.isDayOff, weekStart: this.plugin.weekStart() }).map((g) => ({ path: g.path, goal: goalWords(g.goal), per: g.goal.per, done: g.done, target: g.target, reached: g.reached, over: g.over }));
	}

	/** Entries of a day that claim the same minutes, as "HH:MM" from and to with both entries. */
	async overlaps(date?: unknown): Promise<{ from: string; to: string; minutes: number; a: ApiEntry; b: ApiEntry }[]> {
		const day = await this.plugin.store.day(toDate(date, this.today));
		return findOverlaps(day, undefined, (p) => isAlongside(p, this.plugin.store.rowMap())).map((o) => ({ from: hhmm(o.from), to: hhmm(o.to), minutes: o.to - o.from, a: entryOut(o.a), b: entryOut(o.b) }));
	}
}
