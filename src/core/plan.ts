/**
 * The day's plan, kept in the daily note as plain task lines between two hidden markers:
 *
 *   %% hours-plan %%
 *   - [ ] 09:00 – 09:30 **Business/Outreach** #critical
 *   - [x] 09:30 – 11:00 **School/Math**
 *   %% /hours-plan %%
 *
 * The lines are tasks (a box first), so they never read as tracked entries, and the person can tick, edit or
 * move them by hand. Hours changes only the lines between the markers. The phone reads the same lines
 * (obsitime data/Plan.kt); change both or neither. Pure.
 */
import type { Day } from "./day";
import { cleanPath, isUnder, keyOf } from "./paths";
import { DAY, hhmm, parseHhmm } from "./time";
import { Lines } from "./text";
import { fmRange } from "./frontmatter";

export interface PlanItem {
	/** Minutes after midnight. */
	start: number;
	end: number;
	path: string;
	critical: boolean;
	/** Ticked by hand. */
	done: boolean;
}

export const CRITICAL_TAG = "#critical";
const OPEN = /^\s*%%\s*hours-plan\s*%%\s*$/;
const CLOSE = /^\s*%%\s*\/hours-plan\s*%%\s*$/;
const ITEM = /^\s*[-*+]\s+\[([ xX])\]\s+(\d{1,2}:\d{2})\s*[–—-]\s*(\d{1,2}:\d{2})\s+\*\*([^*]+?)\*\*(.*)$/;
const PLAN_HEADING = /^#{1,6}\s+(plan|today's plan|plan for today)\s*$/i;

/** Where the plan sits in a note: marker lines, or null when there is none. */
export function planRegion(l: Lines): { open: number; close: number } | null {
	for (let i = 0; i < l.length; i++) {
		if (!OPEN.test(l.lines[i])) continue;
		for (let j = i + 1; j < l.length; j++) if (CLOSE.test(l.lines[j])) return { open: i, close: j };
		return null;
	}
	return null;
}

/** One plan line, or null. */
export function parsePlanLine(t: string): PlanItem | null {
	const m = ITEM.exec(t.replace(/\r$/, ""));
	if (!m) return null;
	const start = parseHhmm(m[2]);
	let end = parseHhmm(m[3]);
	if (start === null || end === null) return null;
	if (end <= start) end += DAY;
	const path = cleanPath(m[4]);
	if (!path) return null;
	return { start, end, path, critical: /(^|\s)#critical(?=\s|$)/i.test(m[5]), done: m[1] !== " " };
}

/** The plan in a note's text, in time order. Empty when there is none. */
export function parsePlan(text: string): PlanItem[] {
	const l = new Lines(text);
	const r = planRegion(l);
	if (!r) return [];
	const out: PlanItem[] = [];
	for (let i = r.open + 1; i < r.close; i++) {
		const p = parsePlanLine(l.lines[i]);
		if (p) out.push(p);
	}
	return out.sort((a, b) => a.start - b.start);
}

export function formatPlanLine(p: PlanItem): string {
	const end = p.end >= DAY ? p.end - DAY : p.end;
	return `- [${p.done ? "x" : " "}] ${hhmm(p.start)} – ${hhmm(end)} **${p.path}**${p.critical ? ` ${CRITICAL_TAG}` : ""}`;
}

/**
 * The note with its plan set to `items`. The plan goes where it was; a new one goes under a "Plan" heading
 * when the note has one, else at the end. An empty plan removes the markers too. Nothing else changes.
 */
export function writePlan(text: string, items: PlanItem[]): string {
	const l = new Lines(text);
	const r = planRegion(l);
	const sorted = [...items].sort((a, b) => a.start - b.start);
	const body = sorted.map(formatPlanLine);
	if (r) {
		// Lines between the markers that are not plan lines (a note the person wrote) stay, after the plan.
		const kept: string[] = [];
		for (let i = r.open + 1; i < r.close; i++) if (l.lines[i].trim() && !parsePlanLine(l.lines[i])) kept.push(l.lines[i]);
		if (!sorted.length && !kept.length) {
			l.remove(r.open, r.close - r.open + 1);
			return l.toString();
		}
		l.remove(r.open + 1, r.close - r.open - 1);
		l.insert(r.open + 1, ...body, ...kept);
		return l.toString();
	}
	if (!sorted.length) return text;
	const block = ["%% hours-plan %%", ...body, "%% /hours-plan %%"];
	const h = l.lines.findIndex((t) => PLAN_HEADING.test(t.trim()));
	if (h >= 0) {
		l.insert(h + 1, ...block);
		return l.toString();
	}
	// At the end, after a blank line; right after the front matter when the note is only front matter.
	const fm = fmRange(l);
	let at = l.length;
	while (at > 0 && !l.lines[at - 1].trim()) at--;
	if (fm && at <= fm[1] + 1) at = fm[1] + 1;
	const lead = at > 0 && !(fm && at === fm[1] + 1) ? [""] : [];
	l.insert(at, ...lead, ...block);
	return l.toString();
}

/** True when `next` changes nothing but the plan's own lines (the check before every plan write). */
export function onlyPlanChanged(old: string, next: string): boolean {
	const strip = (t: string) => {
		const l = new Lines(t);
		const r = planRegion(l);
		const out = l.lines.filter((_, i) => !r || i < r.open || i > r.close);
		return out.filter((x) => x.trim() !== "").map((x) => x.replace(/\r$/, ""));
	};
	const a = strip(old), b = strip(next);
	return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Minutes tracked on the item's path (or a path under it) inside the item's window. */
export function doneMinutes(p: PlanItem, day: Day | null): number {
	if (!day) return 0;
	const k = keyOf(p.path);
	let m = 0;
	for (const e of day.entries) {
		if (keyOf(e.shown) !== k && !isUnder(e.shown, p.path)) continue;
		const s = Math.max(p.start, e.start), t = Math.min(p.end, e.until);
		if (t > s) m += t - s;
	}
	return m;
}

export interface PlanScore {
	planned: number;
	done: number;
	critical: number;
	criticalDone: number;
}

/** How the day went against the plan: minutes planned and minutes kept, all and critical only. */
export function planScore(plan: PlanItem[], day: Day | null): PlanScore {
	const s: PlanScore = { planned: 0, done: 0, critical: 0, criticalDone: 0 };
	for (const p of plan) {
		const len = p.end - p.start;
		const d = Math.min(len, doneMinutes(p, day));
		s.planned += len;
		s.done += d;
		if (p.critical) {
			s.critical += len;
			s.criticalDone += d;
		}
	}
	return s;
}

/** The block that holds `minute`, else the next one today, else null. */
export function planAt(plan: PlanItem[], minute: number): { item: PlanItem; now: boolean } | null {
	for (const p of plan) if (p.start <= minute && minute < p.end) return { item: p, now: true };
	const next = plan.filter((p) => p.start > minute).sort((a, b) => a.start - b.start)[0];
	return next ? { item: next, now: false } : null;
}

/** The block after the one running now (for "Then …"), when it starts within `within` minutes. */
export function planAfter(plan: PlanItem[], minute: number, runningPath: string | null, within = 90): PlanItem | null {
	const later = plan.filter((p) => p.start > minute - 1 && p.start - minute <= within && (!runningPath || keyOf(p.path) !== keyOf(runningPath)));
	return later.sort((a, b) => a.start - b.start)[0] ?? null;
}

/** Puts `path` in at `start` for `len` minutes: an item of the same path that ends there grows instead. */
export function addToPlan(plan: PlanItem[], path: string, start: number, len: number, critical: boolean): PlanItem[] {
	const end = start + len;
	// Whatever it covers is cut back or removed.
	const out: PlanItem[] = [];
	for (const p of plan) {
		if (p.end <= start || p.start >= end) out.push(p);
		else if (p.start < start && p.end > end) {
			out.push({ ...p, end: start }, { ...p, start: end });
		} else if (p.start < start) out.push({ ...p, end: start });
		else if (p.end > end) out.push({ ...p, start: end });
	}
	out.push({ start, end, path: cleanPath(path), critical, done: false });
	return joinPlan(out);
}

/** Blocks of the same path that touch become one block, so "school 8:00 to 9:30" never shows twice. */
export function joinPlan(plan: PlanItem[]): PlanItem[] {
	const out: PlanItem[] = [];
	for (const p of [...plan].sort((a, b) => a.start - b.start)) {
		const last = out[out.length - 1];
		if (last && last.end === p.start && keyOf(last.path) === keyOf(p.path) && last.critical === p.critical && last.done === p.done) last.end = p.end;
		else out.push({ ...p });
	}
	return out;
}

/** Where the next block goes: after the last one, or now rounded up to the half hour. */
export function nextFree(plan: PlanItem[], minute: number, step = 30): number {
	const last = plan.reduce((m, p) => Math.max(m, p.end), 0);
	const now = Math.ceil(minute / step) * step;
	return Math.min(DAY - step, Math.max(last, now));
}

/**
 * A count goal from a Goal cell: "5 times a day", "5 times a day +1 a week from 2026-12-31". The phone reads
 * no time in such a cell, so it ignores it. Null when the cell is not a count.
 */
export interface CountGoal {
	base: number;
	/** Added each week since `since`. */
	step: number;
	since: string | null;
}

const COUNT = /^\s*(?:≥|>=)?\s*(\d+)\s*(?:times|x|×)\s*(?:a|per|\/)?\s*day\b(?:.*?\+\s*(\d+)\s*(?:a|per|\/|each)?\s*week)?(?:.*?\bfrom\s+(\d{4}-\d{2}-\d{2}))?/i;

export function parseCount(cell: string): CountGoal | null {
	const m = COUNT.exec(cell);
	if (!m) return null;
	const base = +m[1];
	if (!(base > 0)) return null;
	return { base, step: m[2] ? +m[2] : 0, since: m[3] ?? null };
}

/** How many it asks for on `date`: the base, plus the step for each whole week since its start. */
export function countTarget(g: CountGoal, date: string): number {
	if (!g.step || !g.since) return g.base;
	const a = Date.parse(`${g.since}T00:00:00Z`), b = Date.parse(`${date}T00:00:00Z`);
	if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return g.base;
	return g.base + g.step * Math.floor((b - a) / (7 * 86400000));
}

export function formatCount(g: CountGoal): string {
	return `${g.base} times a day${g.step ? ` +${g.step} a week` : ""}${g.since ? ` from ${g.since}` : ""}`;
}

/** The front matter key a path's count is kept under in the daily note: "Business/Outreach" → "outreach". */
export function countKey(path: string): string {
	const leaf = cleanPath(path).split("/").pop() ?? path;
	return leaf.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "count";
}
