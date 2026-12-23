/**
 * The options of the ```hours``` code block, one per line, and the entry filters they ask for. Pure.
 *
 *   range: day | week | month
 *   days: 7                   (the last 7 days up to the date)
 *   date: 2026-12-19 | today | yesterday
 *   from: 2026-12-01
 *   to: 2026-12-31
 *   show: bar, totals, worth, list, tags, goals, year
 *   path: School
 *   tag: focus
 *   search: essay #draft      (the same search as Review)
 */
import type { Day, DayEntry } from "./day";
import { ancestors, cleanPath, isUnder } from "./paths";
import { matchesSearch, parseSearch } from "./query";
import { hasTag, normTag, tagsOf } from "./tags";
import { isYmd } from "./time";

export const SHOW = ["bar", "totals", "worth", "list", "tags", "goals", "year"] as const;
export type Show = (typeof SHOW)[number];
/** What an empty block shows: the day as it always has. Tags and goals are asked for by name. */
export const DEFAULT_SHOW: Show[] = ["bar", "totals", "worth", "list"];

export interface BlockOptions {
	range: "day" | "week" | "month";
	/** The last N days up to the date; 0 when not set. */
	days: number;
	date: string;
	from: string;
	to: string;
	show: Show[];
	path: string;
	tag: string;
	/** A Review search: words, #tags, path:, is:, has: and the rest. */
	search: string;
	errors: string[];
}

const DATE_WORDS = ["today", "yesterday", "tomorrow"];

export function parseOptions(source: string): BlockOptions {
	const o: BlockOptions = { range: "day", days: 0, date: "", from: "", to: "", show: [...DEFAULT_SHOW], path: "", tag: "", search: "", errors: [] };
	for (const raw of source.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith("#") || line.startsWith("//")) continue;
		const m = /^([\w-]+)\s*:\s*(.*)$/.exec(line);
		if (!m) {
			o.errors.push(`Not an option: ${line}`);
			continue;
		}
		const k = m[1].toLowerCase(), v = m[2].trim();
		if (k === "range") {
			if (v === "day" || v === "week" || v === "month") o.range = v;
			else o.errors.push(`range is day, week or month`);
		} else if (k === "days") {
			const n = Number(v);
			if (Number.isInteger(n) && n >= 1 && n <= 366) o.days = n;
			else o.errors.push("days is a number from 1 to 366");
		} else if (k === "date" || k === "from" || k === "to") {
			if (DATE_WORDS.includes(v) || isYmd(v)) o[k] = v;
			else o.errors.push(`${k} is a date like 2026-12-19`);
		} else if (k === "show") {
			const parts = v.split(/[\s,]+/).filter(Boolean).map((x) => x.toLowerCase());
			const bad = parts.filter((x) => !(SHOW as readonly string[]).includes(x));
			if (bad.length) o.errors.push(`show takes ${SHOW.join(", ")}`);
			o.show = parts.filter((x): x is Show => (SHOW as readonly string[]).includes(x));
		} else if (k === "path") o.path = cleanPath(v);
		else if (k === "tag") o.tag = normTag(v);
		else if (k === "search") o.search = v;
		else o.errors.push(`Unknown option: ${k}`);
	}
	return o;
}

/** Keeps only the entries `keep` says yes to and works the numbers out again (no gaps: they mean nothing then). */
export function filterDay(day: Day, keep: (e: DayEntry) => boolean): Day {
	const entries = day.entries.filter(keep);
	const rolled = new Map<string, number>();
	const names = new Map<string, string>();
	let total = 0, good = 0, rated = 0, sum = 0;
	for (const e of entries) {
		total += e.min;
		if (e.rating !== null) {
			rated += e.min;
			sum += e.rating * e.min;
			if (e.rating >= 4) good += e.min;
		}
		for (const a of ancestors(e.shown)) {
			const k = a.toLowerCase();
			rolled.set(k, (rolled.get(k) ?? 0) + e.min);
			if (!names.has(k)) names.set(k, day.names.get(k) ?? a);
		}
	}
	return { ...day, entries, total, good, rated, rating: rated ? Math.round((sum / rated) * 10) / 10 : null, rolled, names, gaps: [], untracked: 0, spill: day.spill.filter(keep) };
}

/** The block's path, tag and search filters on a day; the day itself when none is set. */
export function blockFilter(day: Day, o: Pick<BlockOptions, "path" | "tag"> & { search?: string }, today = ""): Day {
	if (!o.path && !o.tag && !o.search) return day;
	const s = o.search ? parseSearch(o.search) : null;
	return filterDay(day, (e) => (!o.path || isUnder(e.shown, o.path)) && (!o.tag || hasTag(e.note, o.tag)) && (!s || matchesSearch(e, s, tagsOf(e.note), today)));
}
