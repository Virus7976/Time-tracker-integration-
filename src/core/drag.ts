/**
 * Dragging an edge of an entry on the day bar. An edge it shares with the entry next to it moves both, so a
 * day tracked end to end stays end to end. A free edge stops at its neighbour. Pure.
 */
import type { Day, DayEntry } from "./day";
import { DAY } from "./time";

export type Edge = "start" | "end";

export interface DragPlan {
	/** The range the edge may move in, minutes of the day. */
	min: number;
	max: number;
	/** The neighbour whose touching edge moves too. */
	partner: DayEntry | null;
}

/**
 * Where an edge of `e` may go on `day`; null when it cannot move (a running end, an entry from yesterday, the
 * end of an entry that runs past midnight: the bar ends at midnight, and dragging there would cut it off).
 */
export function dragPlan(day: Day, e: DayEntry, edge: Edge, nowMin: number | null = null): DragPlan | null {
	if (!day.entries.some((x) => x.id === e.id)) return null;
	const others = day.entries.filter((x) => x.id !== e.id && x.until > x.start);
	if (edge === "end") {
		if (e.running || e.until > DAY) return null;
		const next = others.filter((x) => x.start >= e.until - 1 && x.start <= e.until + 1).sort((x, y) => x.start - y.start)[0] ?? null;
		const later = others.filter((x) => x.start >= e.until).reduce((m, x) => Math.min(m, x.start), Infinity);
		const cap = nowMin ?? DAY;
		if (next) return { min: e.start + 1, max: Math.min(next.running ? (nowMin ?? next.until) : next.until, DAY) - 1, partner: next };
		return { min: e.start + 1, max: Math.min(later, cap, DAY), partner: null };
	}
	const prev = others.filter((x) => !x.running && x.until >= e.start - 1 && x.until <= e.start + 1).sort((x, y) => y.until - x.until)[0] ?? null;
	const earlier = others.filter((x) => x.until <= e.start).reduce((m, x) => Math.max(m, x.until), 0);
	const top = (e.running ? (nowMin ?? e.until) : e.until) - 1;
	if (prev) return { min: prev.start + 1, max: top, partner: prev };
	return { min: Math.max(0, earlier, ...day.spill.map((s) => s.until - DAY)), max: top, partner: null };
}

/** A pointer's minute, snapped to `step` and held inside the plan. */
export function snapMinute(raw: number, plan: DragPlan, step = 5): number {
	const s = step > 1 ? Math.round(raw / step) * step : Math.round(raw);
	return Math.max(plan.min, Math.min(plan.max, s));
}
