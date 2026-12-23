/**
 * What "Insert tracked time…" offers and writes: one fuzzy list of days, weeks, months, paths, tags and a search, each
 * written as plain text (the summary) or as a live ```hours``` block. And "Find when…": the entries a search
 * finds, newest first. Pure.
 */
import type { Day, DayEntry } from "./day";
import { fold, matchesSearch, parseSearch } from "./query";
import { tagsOf } from "./tags";
import { addDays, duration, isYmd, monthEndOf, monthStartOf, weekStartOf } from "./time";

export type InsertKind = "day" | "week" | "month" | "path" | "tag" | "search";

export interface InsertPick {
	kind: InsertKind;
	/** "Today", "Last week", "School/Math", "#focus", `Search "essay"`. */
	label: string;
	/** What it covers: "Tue 22 Dec", "last 30 days", "all time". */
	aux: string;
	/** First day (day, week, month). */
	date?: string;
	path?: string;
	tag?: string;
	query?: string;
}

/** How far back a path or a tag looks. */
export const RECENT_DAYS = 30;
/** A live search block reads at most a year (a block never reads more). */
export const LIVE_SEARCH_DAYS = 366;

export interface InsertContext {
	today: string;
	/** The note's date when it is a daily note, else today. */
	anchor: string;
	weekStart: number;
	paths: string[];
	tags: string[];
}

/** The first and last day a pick covers; null for a search (all time). */
export function spanOf(p: InsertPick, today: string, weekStart: number): [string, string] | null {
	if (p.kind === "day") return [p.date!, p.date!];
	if (p.kind === "week") {
		const from = weekStartOf(p.date!, weekStart);
		return [from, addDays(from, 6)];
	}
	if (p.kind === "month") return [monthStartOf(p.date!), monthEndOf(p.date!)];
	if (p.kind === "search") return null;
	return [addDays(today, 1 - RECENT_DAYS), today];
}

const dayWords = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/** The fixed rows: around the note's day when it is a daily note, else around today. */
function dateRows(c: InsertContext): InsertPick[] {
	const a = c.anchor, ws = c.weekStart;
	const own = a !== c.today;
	const rows: InsertPick[] = [];
	if (own) rows.push({ kind: "day", label: "This note's day", aux: dayWords(a), date: a });
	rows.push({ kind: "day", label: "Today", aux: dayWords(c.today), date: c.today });
	rows.push({ kind: "day", label: "Yesterday", aux: dayWords(addDays(c.today, -1)), date: addDays(c.today, -1) });
	const wk = weekStartOf(a, ws);
	rows.push({ kind: "week", label: own ? "That week" : "This week", aux: `from ${dayWords(wk)}`, date: wk });
	rows.push({ kind: "week", label: own ? "The week before" : "Last week", aux: `from ${dayWords(addDays(wk, -7))}`, date: addDays(wk, -7) });
	const mo = monthStartOf(a);
	const monthName = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
	rows.push({ kind: "month", label: own ? "That month" : "This month", aux: monthName(mo), date: mo });
	const before = monthStartOf(addDays(mo, -1));
	rows.push({ kind: "month", label: own ? "The month before" : "Last month", aux: monthName(before), date: before });
	return rows;
}

/**
 * How well `q` fits `text`: 3 starts it, 2 starts a word in it, 1 has its letters in order, 0 not at all. Case
 * and accents are ignored.
 */
export function fitScore(q: string, text: string): number {
	const a = fold(q.trim()), t = fold(text);
	if (!a) return 1;
	if (t.startsWith(a)) return 3;
	if (t.split(/[\s/#·-]+/).some((w) => w.startsWith(a))) return 2;
	let i = 0;
	for (const ch of t) if (ch === a[i]) i++;
	return i === a.length ? 1 : 0;
}

/**
 * The list "Insert tracked time…" shows for what is typed. Dates first, then paths and tags, best fit first; a typed
 * 2026-12-19 or 2026-12 becomes that day or month; anything typed can also be searched for, at the end (at
 * the top when nothing else fits).
 */
export function insertChoices(q: string, c: InsertContext): InsertPick[] {
	const query = q.trim();
	const out: InsertPick[] = [];
	if (isYmd(query)) out.push({ kind: "day", label: query, aux: dayWords(query), date: query });
	else if (/^\d{4}-\d{2}$/.test(query) && isYmd(`${query}-01`)) out.push({ kind: "month", label: query, aux: "that month", date: `${query}-01` });
	const pool: InsertPick[] = [
		...dateRows(c),
		...c.paths.map((p): InsertPick => ({ kind: "path", label: p, aux: `last ${RECENT_DAYS} days`, path: p })),
		...c.tags.map((t): InsertPick => ({ kind: "tag", label: `#${t}`, aux: `last ${RECENT_DAYS} days`, tag: t })),
	];
	const scored = pool.map((p, i) => ({ p, i, s: fitScore(query, p.label) })).filter((x) => x.s > 0);
	if (query) scored.sort((x, y) => y.s - x.s || x.i - y.i);
	out.push(...scored.map((x) => x.p));
	if (query) {
		const search: InsertPick = { kind: "search", label: `Search "${query}"`, aux: "all time", query };
		if (out.length) out.push(search);
		else out.unshift(search);
	}
	return out;
}

/** The ```hours``` block for a pick. Days, weeks and months keep to their dates; the rest look back from today. */
export function blockSource(p: InsertPick): string {
	const lines: string[] = [];
	if (p.kind === "day") lines.push(`date: ${p.date}`);
	else if (p.kind === "week" || p.kind === "month") lines.push(`range: ${p.kind}`, `date: ${p.date}`);
	else {
		lines.push(`days: ${p.kind === "search" ? LIVE_SEARCH_DAYS : RECENT_DAYS}`, "date: today");
		if (p.kind === "path") lines.push(`path: ${p.path}`);
		if (p.kind === "tag") lines.push(`tag: ${p.tag}`);
		if (p.kind === "search") lines.push(`search: ${p.query}`);
		lines.push("show: totals, list");
	}
	return "```hours\n" + lines.join("\n") + "\n```\n";
}

/**
 * Where a summary or block goes at the cursor: on lines of its own, a blank line above it when the line before has
 * words and a blank line after it before more words, the way Clips and Reel put in a quote. `before` and `after`
 * are the cursor's line either side of it, `prev` the line above. The cursor goes at the end of the text.
 */
export function placeBlock(text: string, before: string, after: string, prev: string): string {
	const pre = before.trim() ? "\n\n" : prev.trim() ? "\n" : "";
	return pre + text.replace(/\s+$/, "") + (after.trim() ? "\n\n" : "\n");
}

/** A link in your sentence: a space on each side where a word touches it, none before punctuation. */
export function placeInline(text: string, before: string, after: string): string {
	return (before && !/\s$/.test(before) ? " " : "") + text + (after && !/^[\s.,;:!?)\]]/.test(after) ? " " : "");
}

/** The summary, and the days list for a path, tag or search, with a blank line between so the list stays its own. */
export function withDays(summary: string, days: string): string {
	return days ? `${summary.replace(/\s+$/, "")}\n\n${days}` : summary;
}

/** The title the written summary gets: "Tracked today", "Tracked on School/Math, last 30 days". */
export function summaryTitle(p: InsertPick, today: string, weekStart: number): string {
	const span = spanOf(p, today, weekStart);
	if (p.kind === "day") return p.date === today ? "Tracked today" : `Tracked ${p.date}`;
	if (p.kind === "week") return `Tracked the week of ${span![0]}`;
	if (p.kind === "month") return `Tracked in ${span![0].slice(0, 7)}`;
	if (p.kind === "path") return `Tracked on ${p.path}, last ${RECENT_DAYS} days`;
	if (p.kind === "tag") return `Tracked with #${p.tag}, last ${RECENT_DAYS} days`;
	return `Tracked for "${p.query}"`;
}

/** The entry filter a pick asks for (null: everything in its span). */
export function keepFor(p: InsertPick, today: string): ((e: DayEntry) => boolean) | null {
	if (p.kind === "path") return (e) => matchesSearch(e, { ...parseSearch(""), path: p.path! }, tagsOf(e.note), today);
	if (p.kind === "tag") return (e) => matchesSearch(e, { ...parseSearch(""), tags: [p.tag!.toLowerCase()] }, tagsOf(e.note), today);
	if (p.kind === "search") {
		const s = parseSearch(p.query!);
		return (e) => matchesSearch(e, s, tagsOf(e.note), today);
	}
	return null;
}

/**
 * The days it was done on, newest first, each a link to its daily note: "- [[2026-12-19]] 1h 20m". Written
 * under a path, tag or search summary so the note says when, and each day opens in a click.
 */
export function dayLines(days: Day[], link: (date: string) => string, most = 20): string {
	const done = days.filter((d) => d.total > 0).sort((a, b) => (a.date < b.date ? 1 : -1));
	if (!done.length) return "";
	const lines = done.slice(0, most).map((d) => `- ${link(d.date)} ${duration(d.total)}`);
	if (done.length > most) lines.push(`- ${done.length - most} more days`);
	return `Days:\n${lines.join("\n")}\n`;
}

/** One entry "Find when…" found. */
export interface Found {
	entry: DayEntry;
	date: string;
}

/**
 * The entries a search finds, newest first (latest start first within a day). The same search as Review:
 * words (a slip allowed in long ones), #tags, path:, is:, has:, after:, before:, >1h, and a minus to leave out.
 * An empty search lists the newest entries.
 */
export function findEntries(days: Day[], q: string, today: string, most = 200): Found[] {
	const s = parseSearch(q);
	const out: Found[] = [];
	const sorted = [...days].sort((a, b) => (a.date < b.date ? 1 : -1));
	for (const d of sorted) {
		const fits = d.entries.filter((e) => matchesSearch(e, s, tagsOf(e.note), today)).sort((a, b) => b.start - a.start);
		for (const e of fits) {
			out.push({ entry: e, date: d.date });
			if (out.length >= most) return out;
		}
	}
	return out;
}
