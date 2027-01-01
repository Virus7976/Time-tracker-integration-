/**
 * Details are an entry's note and its #tags (tags stay `#words` in the one-line note). When to ask for them, which
 * entries still lack them, the tag a path usually has, and the tags and notes per path for Review. As ObsiTime's
 * data/Details.kt.
 *
 * Two settings live in the shared settings note, so the phone follows them too: `ask-details: off | stop | evening`
 * (default evening) and the path table's Ask column (a path that always asks when it stops: Reading asks which book).
 */
import type { Day, DayEntry } from "./day";
import { keyOf } from "./paths";
import { addTag, tagsOf, withoutTags } from "./tags";

export type DetailsMode = "off" | "stop" | "evening";

export const DETAILS_MODES: [DetailsMode, string][] = [
	["off", "Never"],
	["stop", "When it stops"],
	["evening", "In the evening review"],
];

/** The mode a setting value means; anything unknown is the default, evening. */
export function detailsModeOf(v: string | null | undefined): DetailsMode {
	const s = (v ?? "").trim().toLowerCase();
	if (s === "off" || s === "never" || s === "no" || s === "false") return "off";
	if (s === "stop" || s === "stopped" || s === "on-stop" || s === "every-stop") return "stop";
	return "evening";
}

/** True when the entry already has details: any note at all (words or tags). */
export function hasDetails(note: string): boolean {
	return note.trim() !== "";
}

/**
 * Ask for details as an entry stops? Never for an off-the-clock path or an entry that has a note already. A path
 * marked Ask always asks; otherwise only in "stop" mode. A run under `minMinutes` is a mis-tap, not asked.
 */
export function askAtStop(mode: DetailsMode, pathAsks: boolean, offClock: boolean, note: string, minutes: number, minMinutes = 2): boolean {
	return !offClock && !hasDetails(note) && minutes >= minMinutes && (pathAsks || mode === "stop");
}

/** "date|id": one entry, for the skipped list. */
export function detailsKey(date: string, id: string): string {
	return `${date}|${id}`;
}

/**
 * The entries the evening review offers to fill in: ended, at least `minMinutes` long, no note, not off the clock,
 * not skipped before. Longest first, at most `limit`.
 */
export function missingDetails(day: Day | null | undefined, offClock: (path: string) => boolean = () => false, skipped: Set<string> = new Set(), limit = 5, minMinutes = 5): DayEntry[] {
	if (!day) return [];
	return day.entries
		.filter((e) => !e.running && e.min >= minMinutes && !hasDetails(e.note) && !offClock(e.shown) && !skipped.has(detailsKey(e.date || day.date, e.id)))
		.sort((a, b) => b.min - a.min || a.start - b.start)
		.slice(0, limit);
}

/** Keeps only today's and yesterday's keys, so the skipped list never grows. */
export function keepRecent(keys: string[], today: string, yesterday: string): string[] {
	return [...new Set(keys.filter((k) => k.startsWith(`${today}|`) || k.startsWith(`${yesterday}|`)))];
}

/** Tags used in these days, most used first (ties: the one used last first), each once, as last spelled. */
export function recentTagsOf(days: Day[], limit = 12): string[] {
	const count = new Map<string, { name: string; n: number; last: string }>();
	for (const d of days)
		for (const e of d.entries)
			for (const t of tagsOf(e.note)) {
				const k = t.toLowerCase();
				const c = count.get(k) ?? { name: t, n: 0, last: "" };
				c.n++;
				const at = d.date + String(e.start).padStart(5, "0");
				if (at >= c.last) {
					c.last = at;
					c.name = t;
				}
				count.set(k, c);
			}
	return [...count.values()].sort((a, b) => b.n - a.n || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0)).slice(0, limit).map((c) => c.name);
}

/** The tags used with one path, most used first: the first ones offered for that path. */
export function tagsForPath(days: Day[], path: string, limit = 12): string[] {
	const key = keyOf(path);
	if (!key) return [];
	return recentTagsOf(days.map((d) => ({ ...d, entries: d.entries.filter((e) => keyOf(e.shown) === key) })), limit);
}

/**
 * The tag a path usually has: when at least `minEntries` of its entries exist and at least half carry a tag, its most
 * used tag. Null otherwise (a path you rarely tag is not nagged).
 */
export function usualTag(days: Day[], path: string, minEntries = 3): string | null {
	const key = keyOf(path);
	if (!key) return null;
	const mine = days.flatMap((d) => d.entries.filter((e) => keyOf(e.shown) === key && !e.running));
	if (mine.length < minEntries) return null;
	const tagged = mine.filter((e) => tagsOf(e.note).length > 0).length;
	if (tagged * 2 < mine.length) return null;
	return tagsForPath(days, path, 1)[0] ?? null;
}

/** Minutes per tag of the entries on a path or under it, biggest first ("#algebra 1h 40m"). */
export function pathTagTotals(days: Day[], path: string, offClock: (e: DayEntry) => boolean = () => false): [string, number][] {
	const key = keyOf(path);
	const min = new Map<string, number>();
	const names = new Map<string, string>();
	for (const d of days)
		for (const e of d.entries) {
			const k = keyOf(e.shown);
			if (k !== key && !k.startsWith(key + "/")) continue;
			if (offClock(e)) continue;
			for (const t of tagsOf(e.note)) {
				const tk = t.toLowerCase();
				min.set(tk, (min.get(tk) ?? 0) + e.min);
				if (!names.has(tk)) names.set(tk, t);
			}
		}
	return [...min].filter(([, m]) => m > 0).sort((a, b) => b[1] - a[1]).map(([k, m]) => [names.get(k)!, m]);
}

/** The last few notes written on a path (their words, tags left out), newest first, each once. */
export function recentNotes(days: Day[], path: string, limit = 3): string[] {
	const key = keyOf(path);
	const out: string[] = [];
	const seen = new Set<string>();
	for (const d of [...days].sort((a, b) => (a.date < b.date ? 1 : -1)))
		for (const e of d.entries.filter((x) => keyOf(x.shown) === key).sort((a, b) => b.start - a.start)) {
			const w = withoutTags(e.note).trim();
			if (!w || seen.has(w.toLowerCase())) continue;
			seen.add(w.toLowerCase());
			out.push(w);
			if (out.length >= limit) return out;
		}
	return out;
}

/** A typed reply ("ch 3 #algebra") merged into the note already there: new words after the old, no tag twice. */
export function mergeReply(existing: string, typed: string): string {
	const add = typed.replace(/\n/g, " ").trim();
	if (!add) return existing;
	const words = withoutTags(add).trim();
	let out = existing.trim();
	if (words) out = out ? `${out} ${words}` : words;
	for (const t of tagsOf(add)) out = addTag(out, t);
	return out;
}
