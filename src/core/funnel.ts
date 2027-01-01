/**
 * Funnel counts and the floor, average and best day. A line-for-line port of ObsiTime's Funnel.kt (Funnel,
 * DaySpread, DaySpreads).
 *
 * Funnel counts: a path that counts steps in order, from the path table's "Counts" column:
 *
 *   | Path              | Colour | Goal | Counts                                  |
 *   | Business/Outreach |        |      | Dials › Pitches › Conversations › Booked |
 *
 * Steps split on "›" (or "»", "→", ">", commas). Each step's daily number sits in the daily note's front matter as
 * the path's count key plus the step, in the count goal's style: `outreach-dials: 42`, `outreach-booked: 1`.
 * Not the "Counts for" column (plan blocks a path fills): only a header that is exactly "Counts" is read.
 */
import { Lines } from "./text";
import { cleanPath, keyOf } from "./paths";
import { readFrontmatter, removeKey, setKey } from "./frontmatter";
import { addDays } from "./time";
import { replaceAll, TaskText } from "./dailyTasks";

const STEP_SPLIT = /[ \t]*(?:›|»|→|>|,)[ \t]*/;
const NOT_WORD = /[^\p{L}\p{N}]+/gu;
const EDGE_DASH = /^-+|-+$/g;
const ROW_START = /^\s*\|/;
const RULE = /^\s*\|?\s*:?-{2,}/;
const ROW_END = /\s*\|?\s*$/;

export function splitSteps(cell: string): string[] {
	const seen = new Set<string>();
	return cell.split(STEP_SPLIT).map((s) => replaceAll(s, TaskText.SPACES, " ").trim()).filter((s) => {
		if (!s || seen.has(s.toLowerCase())) return false;
		seen.add(s.toLowerCase());
		return true;
	});
}

export function formatSteps(steps: string[]): string {
	return steps.join(" › ");
}

function slugPart(s: string, empty: string): string {
	return s.toLowerCase().replace(NOT_WORD, "-").replace(EDGE_DASH, "") || empty;
}

/** The count key of a path, as the count goal writes it: its last segment ("Business/Outreach" → "outreach"). */
export function countKey(path: string): string {
	const segs = cleanPath(path).split("/");
	return slugPart(segs[segs.length - 1], "count");
}

/** The front matter key of one step: "Business/Outreach", "Dials" → "outreach-dials". */
export function stepKey(path: string, step: string): string {
	return countKey(path) + "-" + slugPart(step, "step");
}

// ------------------------------------------------------------ The column

/** A table row's cells, trimmed, with "\\|" read as "|" (TimeShared.cells). */
function cells(line: string): string[] {
	let t = line.trim();
	if (t.startsWith("|")) t = t.slice(1);
	if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
	const out: string[] = [];
	let cur = "";
	for (let i = 0; i < t.length; i++) {
		if (t[i] === "\\" && t[i + 1] === "|") {
			cur += "|";
			i++;
		} else if (t[i] === "|") {
			out.push(cur.trim());
			cur = "";
		} else cur += t[i];
	}
	out.push(cur.trim());
	return out;
}

interface Table {
	head: number;
	path: number;
	counts: number;
	first: number;
	last: number;
}

/** The first table with a Path column, as the path table is read. */
function table(l: Lines): Table | null {
	for (let i = 0; i < l.length - 1; i++) {
		if (!ROW_START.test(l.lines[i])) continue;
		const head = cells(l.lines[i]).map((c) => c.toLowerCase());
		const p = head.indexOf("path");
		if (p < 0 || !RULE.test(l.lines[i + 1])) continue;
		let last = i + 1;
		while (last + 1 < l.length && ROW_START.test(l.lines[last + 1])) last++;
		return { head: i, path: p, counts: head.indexOf("counts"), first: i + 2, last };
	}
	return null;
}

/** Every path's steps, keyed by keyOf. Paths with no steps are left out. */
export function readSteps(settingsText: string): Map<string, string[]> {
	const l = new Lines(settingsText);
	const t = table(l);
	const out = new Map<string, string[]>();
	if (!t || t.counts < 0) return out;
	for (let i = t.first; i <= t.last; i++) {
		const c = cells(l.lines[i]);
		const p = cleanPath(c[t.path] ?? "");
		const s = splitSteps(c[t.counts] ?? "");
		if (p && s.length && !out.has(keyOf(p))) out.set(keyOf(p), s);
	}
	return out;
}

/**
 * Sets a path's steps in its row, adding the "Counts" column when the table has none. The row must exist
 * (setRow adds it); false when there is no table or no such row, or nothing changed.
 */
export function setSteps(l: Lines, path: string, steps: string[]): boolean {
	let t = table(l);
	if (!t) return false;
	let row = -1;
	for (let i = t.first; i <= t.last; i++) if (keyOf(cells(l.lines[i])[t.path] ?? "") === keyOf(path)) {
		row = i;
		break;
	}
	if (row < 0) return false;
	const value = formatSteps(steps);
	if (t.counts < 0) {
		if (!steps.length) return false;
		l.lines[t.head] = l.lines[t.head].replace(ROW_END, "") + " | Counts |";
		l.lines[t.head + 1] = l.lines[t.head + 1].replace(ROW_END, "") + " | ------ |";
		for (let i = t.first; i <= t.last; i++) l.lines[i] = l.lines[i].replace(ROW_END, "") + " |  |";
		t = table(l)!;
	}
	const c = cells(l.lines[row]);
	while (c.length <= t.counts) c.push("");
	if (c[t.counts] === value) return false;
	c[t.counts] = value;
	l.lines[row] = "| " + c.map((x) => x.split("|").join("\\|")).join(" | ") + " |";
	return true;
}

// ------------------------------------------------------------ The numbers

/** Kotlin's String.toDoubleOrNull, for the forms a count is written in. */
const DOUBLE = /^[+-]?(NaN|Infinity|((\d+\.?\d*|\.\d+)([eE][+-]?\d+)?)[fFdD]?)$/;

function number(v: unknown): number {
	if (typeof v !== "string") return 0;
	const s = v.trim();
	const d = DOUBLE.test(s) ? parseFloat(s.replace(/[fFdD]$/, "")) : 0;
	return Number.isFinite(d) && d > 0 ? Math.min(Math.trunc(d), 2147483647) : 0;
}

/** The day's number per step, in step order, from a daily note's text (0 when missing). */
export function values(noteText: string, path: string, steps: string[]): number[] {
	const f = readFrontmatter(noteText);
	return steps.map((s) => number(f[stepKey(path, s)]));
}

/** The note with one step's number set (a key at 0 or below is taken out). The same text when unchanged. */
export function setValue(noteText: string, path: string, step: string, n: number): string {
	const l = new Lines(noteText);
	const k = stepKey(path, step);
	const changed = n <= 0 ? removeKey(l, k) : setKey(l, k, String(n));
	return changed ? l.toString() : noteText;
}

/** +delta on one step (the running notice's "+1"). */
export function add(noteText: string, path: string, step: string, delta = 1): string {
	return setValue(noteText, path, step, number(readFrontmatter(noteText)[stepKey(path, step)]) + delta);
}

/** Each step's total over from..to (both in). note gives a day's note text, null when there is none. */
export function totals(from: string, to: string, path: string, steps: string[], note: (date: string) => string | null | undefined): number[] {
	const sum = steps.map(() => 0);
	for (let d = from; d <= to; d = addDays(d, 1)) {
		const t = note(d);
		if (t != null) values(t, path, steps).forEach((v, i) => (sum[i] += v));
	}
	return sum;
}

/** Step to step conversion: totals[i + 1] / totals[i], null where the step before is 0. One shorter than totals. */
export function conversions(totals: number[]): (number | null)[] {
	const out: (number | null)[] = [];
	for (let i = 1; i < totals.length; i++) out.push(totals[i - 1] <= 0 ? null : totals[i] / totals[i - 1]);
	return out;
}

/** "42 › 9 › 3 › 1". */
export function formatValues(values: number[]): string {
	return values.join(" › ");
}

// ------------------------------------------------------------ The floor

/** The worst, average and best day over a window: "Floor 3 · average 5 · best 8". */
export interface DaySpread {
	floor: number;
	average: number;
	best: number;
	days: number;
}

export interface DaySpreadOptions {
	/** How many days, ending on end. 28 by default. */
	days?: number;
	/** A day with nothing kept counts as 0 (true, the default), else it is left out. */
	missingAsZero?: boolean;
	/** Days to leave out (days off, days before learn-from). */
	skip?: (date: string) => boolean;
}

export const DaySpreads = {
	/**
	 * Floor, average and best over the days ending on end (both in), for a path's daily minutes or a count.
	 * value gives a day's number, null when nothing was kept; with missingAsZero such a day counts as 0, else it
	 * is left out. Days skip says are left out. Null when no day counts.
	 */
	of(end: string, value: (date: string) => number | null | undefined, o: DaySpreadOptions = {}): DaySpread | null {
		const days = o.days ?? 28;
		const missingAsZero = o.missingAsZero ?? true;
		const skip = o.skip ?? (() => false);
		const vals: number[] = [];
		for (let i = days - 1; i >= 0; i--) {
			const d = addDays(end, -i);
			if (skip(d)) continue;
			const v = value(d) ?? (missingAsZero ? 0 : null);
			if (v !== null) vals.push(v);
		}
		if (!vals.length) return null;
		return { floor: Math.min(...vals), average: vals.reduce((a, b) => a + b, 0) / vals.length, best: Math.max(...vals), days: vals.length };
	},
};
