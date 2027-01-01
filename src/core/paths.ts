/**
 * Paths: "School/Math/Homework". One concept, like a nested tag. Segments split by "/", any depth; the tree
 * is the set of paths used plus the rows of the shared settings file. Paths compare without case.
 */

/** Tidies a typed path: trims each segment, drops empty ones and characters that would break a line. */
export function cleanPath(p: string): string {
	return p
		.replace(/[*\r\n^[\]|]/g, "")
		.split("/")
		.map((s) => s.replace(/\s+/g, " ").trim())
		.filter(Boolean)
		.join("/");
}

export const keyOf = (p: string) => cleanPath(p).toLowerCase();

export function segments(p: string): string[] {
	return cleanPath(p).split("/").filter(Boolean);
}

/** "School/Math/Homework" → ["School", "School/Math", "School/Math/Homework"]. */
export function ancestors(p: string): string[] {
	const s = segments(p);
	return s.map((_, i) => s.slice(0, i + 1).join("/"));
}

/** The path cut to depth levels ("School/Math/Homework", 1 → "School"). */
export function atDepth(p: string, depth: number): string {
	return segments(p).slice(0, Math.max(1, depth)).join("/");
}

export function parentOf(p: string): string {
	return segments(p).slice(0, -1).join("/");
}

export function leafOf(p: string): string {
	const s = segments(p);
	return s[s.length - 1] ?? "";
}

/** True when p is q or under q. */
export function isUnder(p: string, q: string): boolean {
	const a = keyOf(p), b = keyOf(q);
	return a === b || a.startsWith(b + "/");
}

/** A frontmatter key part: "School/Math" → "school-math", "Body Care" → "body-care". */
export function slug(p: string): string {
	return segments(p)
		.map((s) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, ""))
		.filter(Boolean)
		.join("-");
}

export interface PathRow {
	path: string;
	colour: string;
	goal: string;
	keywords: string[];
	/** Old names that now count as this path. */
	aliases: string[];
	archived: boolean;
	/**
	 * Off the clock (see offClock.ts): true = fills the day but never counts, false = counts, null = follow the
	 * parent. Undefined keeps whatever the file says when the row is written.
	 */
	offClock?: boolean | null;
	/** "Alongside" column: may run at the same time as another entry without counting as an overlap. */
	alongside?: boolean;
	/** "Rate" column: money per hour, or null for none. */
	rate?: number | null;
	/** "Ask" column: always ask for this path's note and tags when it stops, whatever `ask-details` says. */
	ask?: boolean;
	/** "Counts for" column: plan blocks this path also fills ("Cleaning" → "Daily tasks"). Its children too. */
	countsFor?: string[];
}

/**
 * True when time on `entryPath` fills a plan block on `blockPath`: the same path, a path under it, or a path whose
 * row (or a parent's row) lists the block in "Counts for". A listed path X covers block B when B is X or under X.
 * (TimePaths.fillsBlock)
 */
export function fillsBlock(entryPath: string, blockPath: string, rows: Map<string, PathRow>): boolean {
	if (!keyOf(blockPath) || !keyOf(entryPath)) return false;
	if (isUnder(entryPath, blockPath)) return true;
	return ancestors(entryPath).some((a) => rows.get(keyOf(a))?.countsFor?.some((x) => !!keyOf(x) && isUnder(blockPath, x)) === true);
}

/** Resolves old names to new ones. A rename of a parent carries its children ("Old/Sub" → "New/Sub"). */
export class Aliases {
	private map = new Map<string, string>();

	/** A path with a settings row is written the row's way: "CLaude" shows as "claude" when the row says so. */
	constructor(rows: PathRow[] = []) {
		// Each row's own spelling first; an old name listed on another row wins over it.
		for (const r of rows) if (cleanPath(r.path)) this.map.set(keyOf(r.path), cleanPath(r.path));
		for (const r of rows) for (const a of r.aliases) if (cleanPath(a)) this.map.set(keyOf(a), cleanPath(r.path));
	}

	resolve(p: string): string {
		let cur = cleanPath(p);
		// A chain (a → b, b → c) resolves fully; a loop stops after a few steps.
		for (let n = 0; n < 8; n++) {
			const s = segments(cur);
			let hit = "";
			for (let i = s.length; i > 0; i--) {
				const to = this.map.get(s.slice(0, i).join("/").toLowerCase());
				if (to !== undefined) {
					hit = [to, ...s.slice(i)].join("/");
					break;
				}
			}
			if (!hit) return cur;
			// The same path, perhaps spelled with other capitals: take the row's spelling and stop.
			if (keyOf(hit) === keyOf(cur)) return hit;
			cur = hit;
		}
		return cur;
	}
}

// ---------------------------------------------------------------- Colour

const HEX = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;

export function normColour(c: string): string {
	const m = HEX.exec(c.trim());
	if (!m) return "";
	let h = m[1].toLowerCase();
	if (h.length === 3) h = h.split("").map((x) => x + x).join("");
	return "#" + h;
}

/** Mixes a colour toward white by t (0..1). */
export function lighten(hex: string, t: number): string {
	const c = normColour(hex);
	if (!c) return "";
	const n = parseInt(c.slice(1), 16);
	const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * t));
	return "#" + ch.map((v) => v.toString(16).padStart(2, "0")).join("");
}

/**
 * The colour of a path: its own, else the nearest ancestor's made lighter by 18% per level down.
 * "" when nothing up the tree has one (the view then uses the theme's accent).
 */
export function colourOf(p: string, rows: Map<string, PathRow>): string {
	const anc = ancestors(p);
	for (let i = anc.length - 1; i >= 0; i--) {
		const c = normColour(rows.get(anc[i].toLowerCase())?.colour ?? "");
		if (c) return i === anc.length - 1 ? c : lighten(c, Math.min(0.6, 0.18 * (anc.length - 1 - i)));
	}
	return "";
}

// ---------------------------------------------------------------- Matching (the picker)

/** How well a query word matches one segment: 0 none, higher is better. */
function wordScore(q: string, seg: string): number {
	const s = seg.toLowerCase();
	if (!q) return 1;
	if (s === q) return 10;
	if (s.startsWith(q)) return 8;
	// The start of a word inside the segment ("hw" for "Home Work" is a subsequence; "work" is a word start).
	if (s.split(/[\s_-]+/).some((w) => w.startsWith(q))) return 6;
	if (s.includes(q)) return 4;
	let i = 0;
	for (const ch of s) if (ch === q[i]) i++;
	return i === q.length ? 2 : 0;
}

/**
 * Fuzzy match per segment. "sch/ma" and "math hw" both find School/Math/Homework: each query word must
 * match a segment, in order, one segment per word. Extra words match keywords and old names too.
 * Returns a score (0 = no match); more exact and shallower wins.
 */
export function matchPath(query: string, path: string, extra: string[] = []): number {
	const words = query.toLowerCase().split(/[\s/]+/).filter(Boolean);
	if (!words.length) return 1;
	const segs = segments(path);
	let best = 0;
	// Greedy in order, but try each start so "ma" can skip "School".
	const walk = (wi: number, si: number, acc: number): void => {
		if (wi === words.length) {
			// Fewer leftover segments after the last matched one = closer.
			best = Math.max(best, acc - (segs.length - si) * 0.5);
			return;
		}
		for (let j = si; j < segs.length; j++) {
			const sc = wordScore(words[wi], segs[j]);
			if (sc > 0) walk(wi + 1, j + 1, acc + sc - (j - si) * 0.25);
		}
	};
	walk(0, 0, 0);
	if (best > 0) return best;
	// Keywords and old names: every word must hit one of them.
	const ex = extra.map((e) => e.toLowerCase());
	if (ex.length && words.every((w) => ex.some((e) => wordScore(w, e) >= 4))) return 3;
	return 0;
}

// ---------------------------------------------------------------- Choosing a path

export interface PathPool {
	/** Recent paths, most likely first. */
	recents: string[];
	/** Every path known: the settings rows and every path seen. */
	known: string[];
	rows: Map<string, PathRow>;
	aliases: Aliases;
}

export interface PathChoice {
	path: string;
	/** Not a path yet: typing it starts a new one. */
	isNew: boolean;
	/** An archived path, typed in full. */
	archived?: boolean;
	recent: boolean;
	score: number;
}

/** Every path and parent path you can pick, by key, without archived ones. */
function pickable(pool: PathPool): Map<string, string> {
	const all = new Map<string, string>();
	for (const p of [...pool.recents, ...pool.known])
		for (const a of ancestors(p)) if (!all.has(a.toLowerCase()) && !pool.rows.get(a.toLowerCase())?.archived) all.set(a.toLowerCase(), a);
	return all;
}

/**
 * The paths that match a query, best first: with no query, recent ones first; else the best match, then the
 * recent one, then the shorter. A typed path that is not known yet comes last, marked new.
 */
export function rankPaths(q: string, pool: PathPool): PathChoice[] {
	const all = pickable(pool);
	const recentRank = new Map(pool.recents.map((p, i) => [keyOf(p), i]));
	const rank = (p: string) => recentRank.get(keyOf(p)) ?? 1e6;
	const out: PathChoice[] = [];
	for (const [k, p] of all) {
		const row = pool.rows.get(k);
		const score = matchPath(q, p, [...(row?.keywords ?? []), ...(row?.aliases ?? [])]);
		if (score > 0) out.push({ path: p, isNew: false, recent: recentRank.has(k), score });
	}
	out.sort((a, b) => (!q.trim() ? rank(a.path) - rank(b.path) || a.path.localeCompare(b.path) : b.score - a.score || rank(a.path) - rank(b.path) || a.path.length - b.path.length));
	// An archived path is hidden from the list, but typing it in full still picks it.
	const st = pathStatus(q, pool);
	if (st.kind === "new" || st.kind === "archived") out.push({ path: st.path, isNew: st.kind === "new", archived: st.kind === "archived", recent: false, score: 0 });
	return out;
}

export type PathStatus = { kind: "empty" } | { kind: "known"; path: string } | { kind: "new"; path: string } | { kind: "archived"; path: string } | { kind: "old"; path: string; to: string };

/** What a typed path is: one you have, a new one (perhaps a typo), an archived one, or an old name. */
export function pathStatus(q: string, pool: PathPool): PathStatus {
	const typed = cleanPath(q);
	if (!typed) return { kind: "empty" };
	const k = typed.toLowerCase();
	const to = pool.aliases.resolve(typed);
	if (keyOf(to) !== k) return { kind: "old", path: typed, to };
	if (pool.rows.get(k)?.archived) return { kind: "archived", path: typed };
	const known = pickable(pool).get(k);
	return known ? { kind: "known", path: known } : { kind: "new", path: typed };
}
