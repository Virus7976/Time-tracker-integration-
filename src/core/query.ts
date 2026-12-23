/** What the path picker understands besides a path: "-15" at the end, or a time range like "13:00-14:10". */
import { addDays, DAY, isYmd } from "./time";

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

/** `is:` states the search knows, as on the phone. */
export const STATES = ["good", "ok", "bad", "rated", "unrated", "running"] as const;

export interface Search {
	/** Plain words: each must be in the path or the note. Lower case, accents kept (matching folds them). */
	words: string[];
	/** "-word": no entry with this word. */
	not: string[];
	/** "#math" or tag:math: the entry has that tag, or one under it (#math/algebra), never #mathematics. Lower case. */
	tags: string[];
	/** "-#math": not that tag. */
	notTags: string[];
	/** "path:School/Math" (or path:"Body Care"): the entry is on that path or under it. */
	path: string | null;
	/** "-path:Phone": not on that path. */
	notPaths: string[];
	/** is:good, is:unrated, is:running … all must hold. */
	is: string[];
	/** has:notes, has:tags. */
	has: string[];
	/** after:7d, after:2026-12-01 (that day counts). As typed. */
	after: string | null;
	/** before:2026-12 (that day does not count). As typed. */
	before: string | null;
	/** >1h, <15m: minutes. */
	longer: number | null;
	shorter: number | null;
}

const FILTER = /(?:^|\s)(-?)(path|tag|is|has|after|before):(?:"([^"]*)"|(\S*))/gi;

/** "1h", "90m", "1h30m", "45" → minutes. */
function minutesOf(t: string): number | null {
	let m = 0, any = false;
	for (const x of t.toLowerCase().matchAll(/(\d+(?:[.,]\d+)?)\s*(h|m)?/g)) {
		any = true;
		const n = Number(x[1].replace(",", "."));
		m += x[2] === "h" ? Math.round(n * 60) : Math.round(n);
	}
	return any ? m : null;
}

/**
 * Reads a Review search, the same filters as every Obsi search box: words, whole #tags, path:, is:good (ok, bad,
 * rated, unrated, running), has:notes, has:tags, after:7d, before:2026-12, >1h, <15m, and a minus before any of
 * them (or a word) to leave those out.
 */
export function parseSearch(q: string): Search {
	const out: Search = { words: [], not: [], tags: [], notTags: [], path: null, notPaths: [], is: [], has: [], after: null, before: null, longer: null, shorter: null };
	const rest = q.replace(FILTER, (_m, neg: string, key: string, quoted: string | undefined, bare: string | undefined) => {
		const v = (quoted ?? bare ?? "").trim();
		const k = key.toLowerCase();
		if (!v) return " ";
		if (k === "path") {
			if (neg) out.notPaths.push(v);
			else out.path = v;
		} else if (k === "tag") (neg ? out.notTags : out.tags).push(v.replace(/^#+/, "").replace(/\/+$/, "").toLowerCase());
		else if (k === "is") out.is.push((neg ? "-" : "") + v.toLowerCase());
		else if (k === "has") out.has.push((neg ? "-" : "") + v.toLowerCase().replace(/^note$/, "notes").replace(/^tag$/, "tags"));
		else if (k === "after") out.after = v.toLowerCase();
		else if (k === "before") out.before = v.toLowerCase();
		return " ";
	});
	for (const w of rest.toLowerCase().split(/\s+/).filter(Boolean)) {
		const neg = w.startsWith("-") && w.length > 1;
		const word = neg ? w.slice(1) : w;
		const len = /^([<>])=?(\d.*)$/.exec(word);
		if (len && !neg) {
			const m = minutesOf(len[2]);
			if (m !== null) {
				if (len[1] === ">") out.longer = m;
				else out.shorter = m;
				continue;
			}
		}
		const t = word.replace(/^#+/, "").replace(/\/+$/, "");
		if (word.startsWith("#")) {
			if (t) (neg ? out.notTags : out.tags).push(t);
		} else (neg ? out.not : out.words).push(word);
	}
	return out;
}

/** The search text for "only this path", quoted when the path has a space. */
export function pathQuery(path: string): string {
	return /\s/.test(path) ? `path:"${path}"` : `path:${path}`;
}

/** Lower case with accents taken off: "Café" → "cafe". */
export function fold(s: string): string {
	return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** True when `a` and `b` differ by at most one letter added, dropped, changed or two swapped. */
function oneSlip(a: string, b: string): boolean {
	if (Math.abs(a.length - b.length) > 1) return false;
	let i = 0;
	while (i < a.length && i < b.length && a[i] === b[i]) i++;
	if (i === a.length || i === b.length) return Math.abs(a.length - b.length) <= 1;
	if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
	return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** A word is in the text: as written, with accents folded, or (5 letters and up) with one slip in one word. */
export function hasWord(text: string, word: string): boolean {
	const t = fold(text), w = fold(word);
	if (!w || t.includes(w)) return true;
	if (w.length < 5) return false;
	return t.split(/[^\p{L}\p{N}]+/u).some((x) => x.length >= 4 && oneSlip(x, w));
}

/**
 * The first date an after: value lets in, or the first a before: value keeps out: "today", "yesterday", "7d",
 * "2w", "week", "month", "year", "2026-12", "2026-12-05". Null when it is not a date.
 */
export function dateOfFilter(v: string, today: string): string | null {
	const ymd = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(v);
	if (ymd) {
		if (ymd[3]) return isYmd(v) ? v : null;
		const first = `${ymd[1]}-${ymd[2]}-01`;
		// after:2026-12 lets December in; before:2026-12 keeps it out. A month means its first day either way.
		return isYmd(first) ? first : null;
	}
	if (/^\d{4}$/.test(v)) return `${v}-01-01`;
	if (v === "today") return today;
	if (v === "yesterday") return addDays(today, -1);
	if (v === "week") return addDays(today, -6);
	if (v === "month") return addDays(today, -29);
	if (v === "year") return addDays(today, -364);
	const n = /^(\d+)\s*(d|w|m|y)$/.exec(v);
	if (n) return addDays(today, -(+n[1] * { d: 1, w: 7, m: 30, y: 365 }[n[2] as "d" | "w" | "m" | "y"]));
	return null;
}

/** The fields of an entry a search looks at. Missing ones are left out of the test that needs them. */
export interface Searchable {
	shown: string;
	path: string;
	note: string;
	date?: string;
	rating?: number | null;
	running?: boolean;
	min?: number;
}

const under = (shown: string, p: string) => {
	const a = shown.toLowerCase(), b = p.toLowerCase().replace(/\/+$/, "");
	return a === b || a.startsWith(b + "/");
};
const hasTagIn = (have: string[], t: string) => have.some((h) => h === t || h.startsWith(t + "/"));

/** True when an entry fits the search. `shown` is the path after old names; `tags` its note's tags. */
export function matchesSearch(e: Searchable, s: Search, tags: string[], today = ""): boolean {
	if (s.path && !under(e.shown, s.path)) return false;
	if (s.notPaths.some((p) => under(e.shown, p))) return false;
	const have = tags.map((t) => t.toLowerCase());
	if (!s.tags.every((t) => hasTagIn(have, t))) return false;
	if (s.notTags.some((t) => hasTagIn(have, t))) return false;
	for (const raw of s.is) {
		const neg = raw.startsWith("-");
		const st = neg ? raw.slice(1) : raw;
		const r = e.rating ?? null;
		const yes =
			st === "good" ? r !== null && r >= 4 :
			st === "ok" ? r === 3 :
			st === "bad" ? r !== null && r <= 2 :
			st === "rated" ? r !== null :
			st === "unrated" ? r === null :
			st === "running" ? !!e.running : true;
		if (yes === neg) return false;
	}
	for (const raw of s.has) {
		const neg = raw.startsWith("-");
		const what = neg ? raw.slice(1) : raw;
		const words = e.note.replace(/(^|\s)#[^\s#]+/g, " ").trim();
		const yes = what === "notes" ? !!words : what === "tags" ? have.length > 0 : true;
		if (yes === neg) return false;
	}
	if (e.date && today) {
		const a = s.after ? dateOfFilter(s.after, today) : null;
		const b = s.before ? dateOfFilter(s.before, today) : null;
		if (a && e.date < a) return false;
		if (b && e.date >= b) return false;
	}
	if (e.min !== undefined) {
		if (s.longer !== null && e.min <= s.longer) return false;
		if (s.shorter !== null && e.min >= s.shorter) return false;
	}
	const text = `${e.shown} ${e.path} ${e.note}`;
	if (s.not.some((w) => fold(text).includes(fold(w)))) return false;
	return s.words.every((w) => hasWord(text, w));
}

/** Nothing to search for. */
export function isEmptySearch(s: Search): boolean {
	return !s.words.length && !s.not.length && !s.tags.length && !s.notTags.length && !s.path && !s.notPaths.length && !s.is.length && !s.has.length && !s.after && !s.before && s.longer === null && s.shorter === null;
}

/** The search looks through all time (words, tags, dates), not only the range on screen. */
export function searchesAllTime(s: Search): boolean {
	return !!(s.words.length || s.tags.length || s.after || s.before);
}

/** The filters a Review search box offers after a colon, for the hint row. */
export const FILTER_HINTS: [string, string][] = [
	["path:", "a path and the ones under it"],
	["tag:", "a tag"],
	["is:", "good, ok, bad, rated, unrated, running"],
	["has:", "notes or tags"],
	["after:", "7d, week, 2026-12"],
	["before:", "yesterday, 2026-12"],
	[">1h", "longer than"],
	["-word", "leave out"],
];
