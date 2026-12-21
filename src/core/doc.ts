/**
 * Our fenced regions inside a note. Each device owns one region and only ever changes lines inside it:
 *
 *   %% hours desk %%
 *   - 19:30 – 20:15 **Projects/Hours** ★4 Wrote the storage part ^t8a1c4
 *   %% /hours desk %%
 *
 * In a month or year file the region holds day headings ("## 2026-12-19") with the entries under them.
 * With "list entries" off the region is one Obsidian comment, so it does not show when reading:
 *
 *   %% hours desk
 *   - …
 *   /hours desk %%
 *
 * Everything outside the regions (and the front matter keys we own) is never touched.
 */
import { type Entry, formatLine, looksLikeEntry, parseLine, derivedId } from "./line";
import { fmRange } from "./frontmatter";
import { Lines } from "./text";
import { isYmd } from "./time";

export interface Region {
	device: string;
	/** Line of the opening marker. */
	open: number;
	/** Line of the closing marker, or -1 when it is missing (the region then runs to `end`). */
	close: number;
	/** Last line inside the region (close - 1, or the computed end when unclosed). */
	end: number;
	hidden: boolean;
}

export interface DocEntry extends Entry {
	device: string;
	date: string;
	/** Line index in the note. */
	line: number;
}

export interface BadLine {
	device: string;
	line: number;
	text: string;
}

export interface Parsed {
	regions: Region[];
	entries: DocEntry[];
	bad: BadLine[];
}

const OPEN = /^\s*%%\s*hours\s+([\w-]+)\s*(%%)?\s*$/;
const CLOSE = /^\s*(%%)?\s*\/hours\s+([\w-]+)\s*(%%)?\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const DAY_HEADING = /^#{1,6}\s+(\d{4}-\d{2}-\d{2})\s*$/;
const FENCE = /^\s*(```+|~~~+)/;

/** A region's opening or closing marker line. */
export function isRegionMarker(t: string): boolean {
	return OPEN.test(t) || CLOSE.test(t);
}

/** A day heading as month and year files have them: "## 2026-12-19". */
export function isDayHeading(t: string): boolean {
	return DAY_HEADING.test(t);
}

/** Device names are a word: letters, digits, "_" and "-". */
export function cleanDevice(name: string): string {
	return name.trim().toLowerCase().replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "") || "desk";
}

export function openMarker(device: string, hidden: boolean): string {
	return hidden ? `%% hours ${device}` : `%% hours ${device} %%`;
}
export function closeMarker(device: string, hidden: boolean): string {
	return hidden ? `/hours ${device} %%` : `%% /hours ${device} %%`;
}

/** Which lines are inside a code fence (or the front matter) and so never markers or headings. */
function codeMask(l: Lines): boolean[] {
	const mask = new Array<boolean>(l.length).fill(false);
	const fm = fmRange(l);
	if (fm) for (let i = fm[0]; i <= fm[1]; i++) mask[i] = true;
	let fence = "";
	for (let i = fm ? fm[1] + 1 : 0; i < l.length; i++) {
		const m = FENCE.exec(l.lines[i]);
		if (fence) {
			mask[i] = true;
			if (m && m[1][0] === fence[0] && m[1].length >= fence.length && l.lines[i].trim() === m[1]) fence = "";
		} else if (m) {
			fence = m[1];
			mask[i] = true;
		}
	}
	return mask;
}

export function findRegions(l: Lines): Region[] {
	const mask = codeMask(l);
	const out: Region[] = [];
	let cur: Region | null = null;
	const finish = (endLine: number) => {
		if (!cur) return;
		cur.end = endLine;
		out.push(cur);
		cur = null;
	};
	for (let i = 0; i < l.length; i++) {
		if (mask[i]) continue;
		const t = l.lines[i];
		const o = OPEN.exec(t);
		if (o) {
			finish(i - 1);
			cur = { device: o[1].toLowerCase(), open: i, close: -1, end: i, hidden: !o[2] };
			continue;
		}
		const c = CLOSE.exec(t);
		if (c && cur && c[2].toLowerCase() === cur.device) {
			cur.close = i;
			finish(i - 1);
			continue;
		}
		// An unclosed region stops at a heading that is not a day heading.
		if (cur && HEADING.test(t) && !DAY_HEADING.test(t)) finish(i - 1);
	}
	if (cur) finish(l.length - 1);
	// An unclosed region also stops before trailing blank lines.
	for (const r of out) if (r.close < 0) while (r.end > r.open && l.lines[r.end].trim() === "") r.end--;
	return out;
}

/** Reads every region. `date` is the day of a daily note; in month and year files day headings set it. */
export function parseDoc(text: string | Lines, date = ""): Parsed {
	const l = typeof text === "string" ? new Lines(text) : text;
	const regions = findRegions(l);
	const entries: DocEntry[] = [];
	const bad: BadLine[] = [];
	for (const r of regions) {
		let day = date;
		for (let i = r.open + 1; i <= r.end; i++) {
			const t = l.lines[i];
			// A blank line, or an empty bullet left by Enter at the end of the list, is not a mistake.
			if (!t.trim() || /^\s*[-*+]\s*$/.test(t)) continue;
			const dh = DAY_HEADING.exec(t);
			if (dh) {
				if (isYmd(dh[1])) day = dh[1];
				continue;
			}
			const e = parseLine(t);
			if (e && day) {
				if (!e.id) e.id = derivedId(e.start, e.path);
				entries.push({ ...e, device: r.device, date: day, line: i });
			} else bad.push({ device: r.device, line: i, text: t });
		}
	}
	return { regions, entries, bad };
}

// ---------------------------------------------------------------- Writing

export interface Place {
	/** "Time": the heading our regions go under in a daily note. Empty for month and year files. */
	heading: string;
	/** Day headings inside the region (month and year files). */
	dayHeadings: boolean;
	/** Region is one hidden comment. */
	hidden: boolean;
}

function headingIndex(l: Lines, name: string, mask: boolean[]): [number, number] | null {
	const want = name.trim().toLowerCase();
	for (let i = 0; i < l.length; i++) {
		if (mask[i]) continue;
		const m = HEADING.exec(l.lines[i]);
		if (m && m[2].trim().toLowerCase() === want) return [i, m[1].length];
	}
	return null;
}

function sectionEnd(l: Lines, at: number, level: number, mask: boolean[]): number {
	for (let i = at + 1; i < l.length; i++) {
		if (mask[i]) continue;
		const m = HEADING.exec(l.lines[i]);
		if (m && m[1].length <= level && !DAY_HEADING.test(l.lines[i])) return i;
	}
	return l.length;
}

/** Makes sure our region exists and has the right marker form. Returns it. */
export function ensureRegion(l: Lines, device: string, place: Place): Region {
	let r = findRegions(l).find((x) => x.device === device);
	if (r) {
		const o = openMarker(device, place.hidden), c = closeMarker(device, place.hidden);
		if (l.lines[r.open] !== o) l.lines[r.open] = o;
		if (r.close < 0) l.insert(closeAt(l, r), c);
		else if (l.lines[r.close] !== c) l.lines[r.close] = c;
		return findRegions(l).find((x) => x.device === device)!;
	}
	const block = [openMarker(device, place.hidden), closeMarker(device, place.hidden)];
	const mask = codeMask(l);
	const others = findRegions(l);
	let at = -1;
	if (place.heading) {
		const h = headingIndex(l, place.heading, mask);
		if (h) {
			const end = sectionEnd(l, h[0], h[1], mask);
			const inSection = others.filter((x) => x.open > h[0] && x.open < end);
			if (inSection.length) at = Math.max(...inSection.map((x) => (x.close >= 0 ? x.close : x.end))) + 1;
			else {
				at = h[0] + 1;
				// After an empty ```hours``` block (and anything else fenced) right under the heading.
				while (at < end && l.lines[at].trim() === "") at++;
				if (at < end && /^\s*(```+|~~~+)\s*hours\b/.test(l.lines[at])) {
					while (at < end && mask[at]) at++;
				} else at = h[0] + 1;
			}
		}
	}
	if (at < 0 && others.length) at = Math.max(...others.map((x) => (x.close >= 0 ? x.close : x.end))) + 1;
	if (at < 0) {
		// No heading and no region: add the heading (daily notes) after the last text, before any blank lines
		// the note ends with, so those stay as they were.
		let n = l.length;
		while (n > 0 && l.lines[n - 1].trim() === "") n--;
		const add: string[] = [];
		if (n > 0) add.push("");
		if (place.heading) add.push(`# ${place.heading.trim()}`);
		l.insert(n, ...add, ...block);
		return findRegions(l).find((x) => x.device === device)!;
	}
	const add = [...block];
	// A blank line between regions, so git sees an unchanged line between two devices' edits.
	if (at > 0 && l.lines[at - 1].trim() !== "" && others.some((x) => x.close === at - 1 || x.end === at - 1)) add.unshift("");
	if (at < l.length && l.lines[at].trim() !== "") add.push("");
	l.insert(at, ...add);
	return findRegions(l).find((x) => x.device === device)!;
}

/**
 * Where the missing end marker of an unclosed region goes: right after its last line that is ours (an entry,
 * a broken entry, a day heading), before the first line of the person's own text. So text typed under a
 * region whose end marker was deleted is never pulled into it.
 */
function closeAt(l: Lines, r: Region): number {
	let last = r.open;
	for (let i = r.open + 1; i <= r.end; i++) {
		const t = l.lines[i];
		if (!t.trim()) continue;
		if (parseLine(t) !== null || looksLikeEntry(t) || DAY_HEADING.test(t)) last = i;
		else break;
	}
	return last + 1;
}

/** Where an entry starting at `start` goes among the lines of one day inside a region. */
function slot(l: Lines, from: number, to: number, start: number): number {
	let at = from;
	for (let i = from; i <= to; i++) {
		const e = parseLine(l.lines[i]);
		if (e && e.start <= start) at = i + 1;
		else if (!e && l.lines[i].trim() && looksLikeEntry(l.lines[i])) at = i + 1;
	}
	return at;
}

/**
 * Writes an entry into a device's region: replaces the line with the same id anywhere in that region, or
 * adds it in start-time order (under its day heading in month and year files).
 */
export function putEntry(l: Lines, device: string, date: string, e: Entry, place: Place): void {
	const r = ensureRegion(l, device, place);
	const line = formatLine(e);
	const p = parseDoc(l, place.dayHeadings ? "" : date);
	const old = p.entries.find((x) => x.device === device && x.id === e.id && (!place.dayHeadings || x.date === date));
	if (old) {
		l.lines[old.line] = line;
		return;
	}
	if (!place.dayHeadings) {
		l.insert(slot(l, r.open + 1, r.end, e.start), line);
		return;
	}
	// Month and year files: find or add the day heading, in date order.
	const days: { date: string; line: number }[] = [];
	for (let i = r.open + 1; i <= r.end; i++) {
		const m = DAY_HEADING.exec(l.lines[i]);
		if (m) days.push({ date: m[1], line: i });
	}
	const k = days.findIndex((d) => d.date === date);
	if (k < 0) {
		const after = days.find((d) => d.date > date);
		l.insert(after ? after.line : r.end + 1, `## ${date}`, line);
		return;
	}
	const to = k + 1 < days.length ? days[k + 1].line - 1 : r.end;
	l.insert(slot(l, days[k].line + 1, to, e.start), line);
}

/**
 * Removes the entry with this id from any region (or only `device`'s). Drops a day heading left empty.
 * `date`: in a file with day headings, only the entry under that day (ids made from start and path repeat on
 * other days).
 */
export function removeEntry(l: Lines, id: string, device?: string, date?: string): boolean {
	const p = parseDoc(l, "x");
	const e = p.entries.find((x) => x.id === id && (!device || x.device === device) && (!date || x.date === date));
	if (!e) return false;
	l.remove(e.line);
	// A day heading with nothing under it now.
	const h = e.line - 1;
	if (h >= 0 && DAY_HEADING.test(l.lines[h])) {
		const nx = l.lines[h + 1];
		if (nx === undefined || DAY_HEADING.test(nx) || CLOSE.test(nx) || OPEN.test(nx)) l.remove(h);
	}
	return true;
}

/** Changes one entry's line wherever it is (any region). For edits the person makes on purpose. */
export function replaceEntry(l: Lines, e: Entry & { device: string }, dayHeadings: boolean, date: string): boolean {
	const p = parseDoc(l, dayHeadings ? "" : date);
	// With day headings, only the entry under `date`: the same id may be on another day.
	const old = p.entries.find((x) => x.id === e.id && x.device === e.device && (!dayHeadings || x.date === date));
	if (!old) return false;
	l.lines[old.line] = formatLine(e);
	return true;
}

/** Removes a device's whole region (used after moving entries elsewhere). */
export function removeRegion(l: Lines, device: string): boolean {
	const r = findRegions(l).find((x) => x.device === device);
	if (!r) return false;
	const last = r.close >= 0 ? r.close : r.end;
	let count = last - r.open + 1;
	// Take one blank line after it too, so no gap is left behind.
	if (r.open > 0 && l.lines[r.open - 1].trim() === "" && (last + 1 >= l.length || l.lines[last + 1].trim() === "")) {
		l.remove(r.open - 1, count + 1);
		return true;
	}
	// Text right above it: keep the blank below, so the next heading stays apart from that text.
	if (r.open === 0 && last + 1 < l.length && l.lines[last + 1].trim() === "") count++;
	l.remove(r.open, count);
	return true;
}
