/**
 * Two entries of one day that claim the same minutes. Mostly from the phone and the desktop tracking at once
 * and syncing later. Both count in the day's total until one gives way. The same rules and fixes as the
 * phone (obsitime data/Overlaps.kt and EntryMath.overlaps): Keep one whole, or Join them. Pure.
 */
import type { Day, DayEntry } from "./day";
import { keyOf, leafOf } from "./paths";
import { hhmm } from "./time";

export interface Overlap {
	a: DayEntry;
	b: DayEntry;
	from: number;
	to: number;
}

/** A shared minute or two is a hand-typed end a little late, not worth asking about. */
export const MIN_OVERLAP = 2;

/** What keeping one entry whole does to another. */
export type Trim =
	| { kind: "end"; other: DayEntry; end: number }
	| { kind: "start"; other: DayEntry; start: number }
	| { kind: "remove"; other: DayEntry }
	/** The kept one sits inside the other: it keeps up to cutFrom, and a copy runs again from cutTo. */
	| { kind: "cut"; other: DayEntry; cutFrom: number; cutTo: number };

/** Every pair of the day's own entries that share at least `min` minutes, earliest first. */
export function findOverlaps(day: Day, min = MIN_OVERLAP): Overlap[] {
	const es = day.entries.filter((e) => e.until > e.start).sort((x, y) => x.start - y.start || x.id.localeCompare(y.id));
	const out: Overlap[] = [];
	for (let i = 0; i < es.length; i++)
		for (let j = i + 1; j < es.length; j++) {
			const a = es[i], b = es[j];
			if (b.start >= a.until) break;
			const from = Math.max(a.start, b.start), to = Math.min(a.until, b.until);
			if (to - from >= min) out.push({ a, b, from, to });
		}
	return out;
}

export const samePath = (o: Overlap) => keyOf(o.a.shown) === keyOf(o.b.shown);

/** Minutes counted twice. */
export const doubled = (list: Overlap[]) => list.reduce((s, o) => s + (o.to - o.from), 0);

/** The trims that make room for `start`..`end` among `others` (the entry sheet's rule on the phone). */
export function trimsFor(others: DayEntry[], selfId: string | null, start: number, end: number): Trim[] {
	if (end <= start) return [];
	const out: Trim[] = [];
	for (const o of others) {
		if (o.id === selfId) continue;
		const oEnd = o.until;
		if (oEnd <= start || o.start >= end) continue;
		if (o.start >= start && oEnd <= end && !o.running) out.push({ kind: "remove", other: o });
		else if (o.start < start && oEnd <= end) out.push({ kind: "end", other: o, end: start });
		else if (o.start >= start) out.push({ kind: "start", other: o, start: end });
		else if (o.running) out.push({ kind: "end", other: o, end: start });
		else out.push({ kind: "cut", other: o, cutFrom: start, cutTo: end });
	}
	return out;
}

/** What keeping `keep` whole does to `other`. */
export function keepTrims(keep: DayEntry, other: DayEntry): Trim[] {
	return trimsFor([other], keep.id, keep.start, keep.until);
}

export interface Joined {
	first: DayEntry;
	second: DayEntry;
	start: number;
	/** Null while either runs. */
	end: number | null;
	rating: number | null;
	note: string;
}

/** Two entries as one: the earlier stays (it keeps its id), the other goes. Both notes kept once; the first rating wins. */
export function joinOf(a: DayEntry, b: DayEntry): Joined {
	const [first, second] = a.start <= b.start ? [a, b] : [b, a];
	const end = first.running || second.running ? null : Math.max(first.until, second.until);
	const notes = [first.note.trim(), second.note.trim()].filter(Boolean);
	return { first, second, start: first.start, end, rating: first.rating ?? second.rating, note: [...new Set(notes)].join(" ") };
}

const name = (e: DayEntry) => leafOf(e.shown) || e.shown;

/** "School and Reading, 09:00 to 09:40". */
export function overlapWords(o: Overlap): string {
	const who = samePath(o) ? `${name(o.a)} twice` : `${name(o.a)} and ${name(o.b)}`;
	return `${who}, ${hhmm(o.from)} to ${hhmm(o.to)}`;
}

/** "phone and desk" when the devices differ, else "". */
export function overlapDevices(o: Overlap): string {
	const a = o.a.device.trim(), b = o.b.device.trim();
	return !a || !b || a.toLowerCase() === b.toLowerCase() ? "" : `${a} and ${b}`;
}

/** "Reading ends at 09:00" for a fix's preview. */
export function trimWords(t: Trim): string {
	const n = name(t.other);
	switch (t.kind) {
		case "end": return `${n} ends at ${hhmm(t.end)}`;
		case "start": return `${n} starts at ${hhmm(t.start)}`;
		case "remove": return `${n} ${hhmm(t.other.start)} – ${hhmm(t.other.until)} goes`;
		case "cut": return `${n} is cut in two around it`;
	}
}
