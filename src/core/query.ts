/** What the path picker understands besides a path: "-15" at the end, or a time range like "13:00-14:10". */
import { DAY } from "./time";

/** "math -15" → ["math", 15]. */
export function splitAgo(q: string): [string, number] {
	const m = /^(.*?)\s+-(\d{1,3})\s*m?$/.exec(q);
	return m ? [m[1], +m[2]] : [q, 0];
}

export interface RangeQuery {
	/** The path part, as typed (may be empty). */
	path: string;
	/** Minutes after midnight. */
	start: number;
	/** Minutes after midnight of the start's day; past DAY when it ends after midnight. */
	end: number;
}

const TIME = String.raw`([01]?\d|2[0-3]):([0-5]\d)`;
const RANGE = String.raw`${TIME}\s*[-–—]\s*${TIME}`;

/**
 * "math 13:00-14:10", "13:00-14:10 math", "9:05 – 9:40 Gym" → the path and the block. Times are 24-hour
 * h:mm. An end at or before the start ends the next day ("23:30-0:15"). Null when there is no range.
 */
export function splitRange(q: string): RangeQuery | null {
	const t = q.trim();
	const after = new RegExp(String.raw`^(.*?)\s+${RANGE}$`).exec(t);
	const before = after ? null : new RegExp(String.raw`^${RANGE}(?:\s+(.*))?$`).exec(t);
	let path: string, h1: string, m1: string, h2: string, m2: string;
	if (after) [, path, h1, m1, h2, m2] = after;
	else if (before) [, h1, m1, h2, m2, path = ""] = before;
	else return null;
	const start = +h1 * 60 + +m1;
	let end = +h2 * 60 + +m2;
	if (end <= start) end += DAY;
	return { path: path.trim(), start, end };
}

export interface Search {
	/** Plain words: each must be in the path or the note. Lower case. */
	words: string[];
	/** "#math": the entry has that tag, or one under it (#math/algebra), never #mathematics. Lower case. */
	tags: string[];
	/** "path:School/Math" (or path:"Body Care"): the entry is on that path or under it. */
	path: string | null;
}

/** Reads a Review search: words, whole #tags and one path: filter. */
export function parseSearch(q: string): Search {
	const out: Search = { words: [], tags: [], path: null };
	const rest = q.replace(/(?:^|\s)path:(?:"([^"]*)"|(\S+))/i, (_m, quoted: string | undefined, bare: string | undefined) => {
		const p = (quoted ?? bare ?? "").trim();
		if (p) out.path = p;
		return " ";
	});
	for (const w of rest.toLowerCase().split(/\s+/).filter(Boolean)) {
		const t = w.replace(/^#+/, "").replace(/\/+$/, "");
		if (w.startsWith("#") && t) out.tags.push(t);
		else if (!w.startsWith("#")) out.words.push(w);
	}
	return out;
}

/** The search text for "only this path", quoted when the path has a space. */
export function pathQuery(path: string): string {
	return /\s/.test(path) ? `path:"${path}"` : `path:${path}`;
}

/** True when an entry fits the search. `shown` is the path after old names; `tags` its note's tags. */
export function matchesSearch(e: { shown: string; path: string; note: string }, s: Search, tags: string[]): boolean {
	if (s.path) {
		const a = e.shown.toLowerCase(), b = s.path.toLowerCase();
		if (a !== b && !a.startsWith(b + "/")) return false;
	}
	if (s.tags.length) {
		const have = tags.map((t) => t.toLowerCase());
		if (!s.tags.every((t) => have.some((h) => h === t || h.startsWith(t + "/")))) return false;
	}
	const text = `${e.shown} ${e.path} ${e.note}`.toLowerCase();
	return s.words.every((w) => text.includes(w));
}

/** Nothing to search for. */
export function isEmptySearch(s: Search): boolean {
	return !s.words.length && !s.tags.length && !s.path;
}
