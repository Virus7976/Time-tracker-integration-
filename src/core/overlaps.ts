/**
 * Two entries of one day that claim the same minutes. Mostly from the phone and the desktop tracking at once
 * and syncing later. Both count in the day's total until one gives way. The same rules and fixes as the
 * phone (obsitime data/Overlaps.kt and EntryMath.overlaps): Keep one whole, or Join them. Pure.
 */
import type { Day, DayEntry } from "./day";
import { keyOf, leafOf } from "./paths";
import { DAY, daysBetween, hhmm } from "./time";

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

/**
 * Every pair of the day's own entries that share at least `min` minutes, earliest first. A pair where either path runs
 * alongside others (a podcast on the drive) is not an overlap; the same path twice still is. Entries of the next date (a day that starts at 04:00)
 * compare in minutes of the day's own date.
 */
export function findOverlaps(day: Day, min = MIN_OVERLAP, alongside: (path: string) => boolean = () => false): Overlap[] {
	const at = (e: DayEntry) => daysBetween(day.date, e.date) * DAY;
	const es = day.entries.filter((e) => e.until > e.start).sort((x, y) => x.start + at(x) - (y.start + at(y)) || x.id.localeCompare(y.id));
	const out: Overlap[] = [];
	for (let i = 0; i < es.length; i++)
		for (let j = i + 1; j < es.length; j++) {
			const a = es[i], b = es[j];
			if (b.start + at(b) >= a.until + at(a)) break;
			if (keyOf(a.shown) !== keyOf(b.shown) && (alongside(a.shown) || alongside(b.shown))) continue;
			const from = Math.max(a.start + at(a), b.start + at(b)), to = Math.min(a.until + at(a), b.until + at(b));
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
	/** The two by start: earlier, later. */
	first: DayEntry;
	second: DayEntry;
	/** The entry that stays (its id and line): the running one when one runs, so the timer goes on; else the earlier. */
	keep: DayEntry;
	/** The entry that goes. */
	drop: DayEntry;
	start: number;
	/** Null while either runs. */
	end: number | null;
	rating: number | null;
	note: string;
	/** Another entry that starts inside the joined stretch: joining would cover it, so the join is refused. */
	blocker: DayEntry | null;
}

/**
 * Two entries as one, from the earlier start to the later end. The running one stays when one runs: it takes
 * the earlier start and keeps running (made the other way round, the earlier entry would run from its start,
 * a later entry in between would close it there, and the timer would stop). Else the earlier stays (it keeps
 * its id). Both notes kept once; the first rating wins. `day`: the day's entries, to find a blocker.
 */
export function joinOf(a: DayEntry, b: DayEntry, day: DayEntry[] = []): Joined {
	const [first, second] = a.start <= b.start ? [a, b] : [b, a];
	const running = second.running ? second : first.running ? first : null;
	const keep = running ?? first, drop = keep === first ? second : first;
	const end = running ? null : Math.max(first.until, second.until);
	const to = Math.max(first.until, second.until);
	const blocker = day.filter((x) => x.id !== a.id && x.id !== b.id && x.date === first.date && x.start > first.start && x.start < to).sort((x, y) => x.start - y.start)[0] ?? null;
	const notes = [first.note.trim(), second.note.trim()].filter(Boolean);
	return { first, second, keep, drop, start: first.start, end, rating: first.rating ?? second.rating, note: [...new Set(notes)].join(" "), blocker };
}

/** Why a join is refused, or null: "Not joined: Lunch starts at 12:10, inside that stretch." */
export function joinRefusal(j: Joined): string | null {
	return j.blocker ? `Not joined: ${j.blocker.shown} starts at ${hhmm(j.blocker.start)}, inside that stretch. Fix that one first.` : null;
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
