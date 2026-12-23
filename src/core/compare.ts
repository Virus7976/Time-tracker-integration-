/**
 * A range against the one before it, fairly, as the phone's Compare: a week still running is held against last
 * week up to the same weekday and minute, today against yesterday up to this time of day. Pure.
 */
import type { Day } from "./day";
import { keyOf } from "./paths";
import { addDays, daysBetween, DAY, duration, monthEndOf, monthStartOf } from "./time";

export type RangeKind = "day" | "week" | "month" | "year";

export interface Range {
	kind: RangeKind;
	from: string;
	to: string;
}

/** Smaller moves than this are "about the same", and a path needs this much change to be listed. */
export const SAME_MINUTES = 15;
export const CHANGE_MINUTES = 30;

export interface Change {
	path: string;
	now: number;
	before: number;
}

export interface Comparison {
	prior: Range;
	now: number;
	before: number;
	/** The range runs through today, so only the same part of the one before counts. */
	partial: boolean;
	changes: Change[];
}

/** The range just before. */
export function stepBack(r: Range): Range {
	if (r.kind === "day") return { kind: "day", from: addDays(r.from, -1), to: addDays(r.from, -1) };
	if (r.kind === "week") return { kind: "week", from: addDays(r.from, -7), to: addDays(r.from, -1) };
	if (r.kind === "month") {
		const s = monthStartOf(addDays(r.from, -1));
		return { kind: "month", from: s, to: monthEndOf(s) };
	}
	const y = +r.from.slice(0, 4) - 1;
	return { kind: "year", from: `${y}-01-01`, to: `${y}-12-31` };
}

/** The range to compare with and where to stop counting in it (a date and a minute of it, or null for all). */
export function priorOf(r: Range, today: string, nowMin: number): { prior: Range; cut: { date: string; minute: number } | null } {
	const prev = stepBack(r);
	if (r.to < today || r.from > today) return { prior: prev, cut: null };
	const cutDate = addDays(prev.from, daysBetween(r.from, today));
	if (cutDate > prev.to) return { prior: prev, cut: null };
	return { prior: { ...prev, to: cutDate }, cut: { date: cutDate, minute: Math.min(DAY, Math.max(0, nowMin)) } };
}

/** Minutes per exact path. On the cut day an entry counts only up to the cut minute; later days not at all. */
export function byPath(days: Day[], cut: { date: string; minute: number } | null = null): Map<string, { name: string; min: number }> {
	const out = new Map<string, { name: string; min: number }>();
	for (const d of days) {
		if (cut && d.date > cut.date) continue;
		for (const e of d.entries) {
			const m = cut && d.date === cut.date ? Math.max(0, Math.min(e.until, cut.minute) - e.start) : e.min;
			if (m <= 0) continue;
			const k = keyOf(e.shown);
			const was = out.get(k);
			out.set(k, { name: was?.name ?? e.shown, min: (was?.min ?? 0) + m });
		}
	}
	return out;
}

/** `current` are the days of `r` so far, `before` the days of the range before (more is fine). */
export function compareRanges(r: Range, current: Day[], before: Day[], today: string, nowMin: number): Comparison {
	const { prior, cut } = priorOf(r, today, nowMin);
	const now = byPath(current);
	const was = byPath(before.filter((d) => d.date >= prior.from && d.date <= prior.to), cut);
	const keys = new Set([...now.keys(), ...was.keys()]);
	const changes = [...keys]
		.map((k) => ({ path: (now.get(k) ?? was.get(k))!.name, now: now.get(k)?.min ?? 0, before: was.get(k)?.min ?? 0 }))
		.filter((c) => Math.abs(c.now - c.before) >= CHANGE_MINUTES)
		.sort((a, b) => Math.abs(b.now - b.before) - Math.abs(a.now - a.before) || a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
	const sum = (m: Map<string, { min: number }>) => [...m.values()].reduce((s, v) => s + v.min, 0);
	return { prior, now: sum(now), before: sum(was), partial: cut !== null, changes };
}

/** "yesterday", "last week", "the month before". */
export function priorName(r: Range, today: string): string {
	const running = r.to >= today;
	if (r.kind === "day") return r.from === today ? "yesterday" : "the day before";
	return `${running ? "last" : "the"} ${r.kind}${running ? "" : " before"}`;
}

/**
 * "1h 20m more than last week by now", "40m less than yesterday at this time", "About the same as last week".
 * Null when the range before has nothing tracked.
 */
export function compareWords(c: Comparison, r: Range, today: string): string | null {
	if (c.before <= 0) return null;
	const name = priorName(r, today);
	const tail = !c.partial ? "" : r.kind === "day" ? " at this time" : " by now";
	const d = c.now - c.before;
	if (Math.abs(d) < Math.max(SAME_MINUTES, c.before / 20)) return `About the same as ${name}${tail}`;
	return `${duration(Math.abs(d))} ${d > 0 ? "more" : "less"} than ${name}${tail}`;
}

/** "+2h 10m", "-40m". */
export function signed(delta: number): string {
	return (delta >= 0 ? "+" : "-") + duration(Math.abs(delta));
}
