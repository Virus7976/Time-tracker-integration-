/**
 * Review the day: each plan block against the day, as ObsiTime's data/DayReview.kt. A block is **kept** when at least
 * half of it was tracked on its path inside its window. It **moved** when it was not kept there but the path got the
 * time elsewhere that day (time on the path outside every window planned for it, handed to the unkept blocks in time
 * order). It was **missed** when neither, once its end has passed; a block still to come is **ahead**.
 *
 * Only a missed block can carry the "Cleaning filled Daily tasks" offer (CountsFor.evidence), so Hours and the phone
 * ask about the same blocks. Pure.
 */
import type { Day } from "./day";
import { fillsBlock, isUnder, keyOf, type PathRow } from "./paths";
import { doneMinutes, type PlanItem } from "./plan";

export type BlockStatus = "kept" | "moved" | "missed" | "ahead";

export interface ReviewBlock {
	item: PlanItem;
	status: BlockStatus;
	/** Minutes tracked in its window. */
	inside: number;
	/** Minutes it got at other times (moved). */
	elsewhere: number;
	/** The minute the moved time started, or null. */
	movedTo: number | null;
}

/** The parts of a..b not covered by any of the windows. */
export function outside(a: number, b: number, windows: [number, number][]): [number, number][] {
	let parts: [number, number][] = b > a ? [[a, b]] : [];
	for (const [s, t] of windows) {
		parts = parts.flatMap(([x, y]): [number, number][] => {
			if (t <= x || s >= y) return [[x, y]];
			const out: [number, number][] = [];
			if (s > x) out.push([x, s]);
			if (y > t) out.push([t, y]);
			return out;
		});
	}
	return parts;
}

/** `entry` is `path` or under it. */
const onPath = (entry: string, path: string) => keyOf(entry) === keyOf(path) || isUnder(entry, path);

/**
 * Each block of `plan` against `day`, sorted by start. `nowMin` is the minute now for today (blocks ending after it
 * are ahead), or null for a day that is over.
 */
export function reviewBlocks(plan: PlanItem[], day: Day | null, nowMin: number | null = null, rows: Map<string, PathRow> = new Map()): ReviewBlock[] {
	const sorted = [...plan].sort((a, b) => a.start - b.start);
	const pool = new Map<number, number>();
	const firstAt = new Map<number, number>();
	sorted.forEach((p, i) => {
		const windows = sorted.filter((it) => onPath(it.path, p.path) || onPath(p.path, it.path));
		let out = 0;
		let first: number | null = null;
		for (const e of day?.entries ?? []) {
			if (!fillsBlock(e.shown, p.path, rows)) continue;
			// Time inside any block the entry fills stays there: Cleaning in its own block never moves to Daily tasks.
			const own = [...windows, ...sorted.filter((it) => fillsBlock(e.shown, it.path, rows))];
			for (const [a, b] of outside(e.start, e.until, own.map((w): [number, number] => [w.start, w.end]))) {
				out += b - a;
				if (first === null || a < first) first = a;
			}
		}
		pool.set(i, out);
		if (first !== null) firstAt.set(i, first);
	});
	// Each path's pool is shared by its blocks: what one unkept block takes, the next cannot.
	const used = new Map<string, number>();
	return sorted.map((p, i): ReviewBlock => {
		const len = p.end - p.start;
		const inside = Math.min(len, doneMinutes(p, day, rows));
		if (inside * 2 >= len) return { item: p, status: "kept", inside, elsewhere: 0, movedTo: null };
		const key = keyOf(p.path);
		const ahead = nowMin !== null && p.end > nowMin;
		const free = Math.max(0, (pool.get(i) ?? 0) - (used.get(key) ?? 0));
		const need = Math.max(0, Math.floor((len + 1) / 2) - inside);
		if (need >= 1 && need <= free) {
			used.set(key, (used.get(key) ?? 0) + need);
			return { item: p, status: "moved", inside, elsewhere: need, movedTo: firstAt.get(i) ?? null };
		}
		return { item: p, status: ahead ? "ahead" : "missed", inside, elsewhere: 0, movedTo: null };
	});
}

/** The missed blocks of a day's plan, off-the-clock blocks (Sleep) left out: what the counts-for offer looks at. */
export function missedBlocks(plan: PlanItem[], day: Day | null, nowMin: number | null, rows: Map<string, PathRow>, offPath: (path: string) => boolean): { start: number; end: number; path: string }[] {
	return reviewBlocks(plan.filter((p) => !offPath(p.path)), day, nowMin, rows)
		.filter((b) => b.status === "missed")
		.map((b) => ({ start: b.item.start, end: b.item.end, path: b.item.path }));
}
