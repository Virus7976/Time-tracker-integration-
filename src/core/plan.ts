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
import { cleanPath, fillsBlock, keyOf, type PathRow } from "./paths";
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

/**
 * A plan typed by hand: the lines under a "## Plan" heading, up to the next heading, when the note has no
 * markers yet. Only task lines count there ("- [ ] 14:00 gym"), so nothing else under the heading is taken.
 */
export function headingPlan(l: Lines): { heading: number; lines: number[] } | null {
	if (planRegion(l)) return null;
	const h = l.lines.findIndex((t) => PLAN_HEADING.test(t.trim()));
	if (h < 0) return null;
	const lines: number[] = [];
	for (let i = h + 1; i < l.length && !/^#{1,6}\s/.test(l.lines[i]); i++) if (parsePlanLine(l.lines[i], true)) lines.push(i);
	return { heading: h, lines };
}

/** "9:30", "9:30pm", "21:30", "9pm". Null for a bare "9": that could be a count, not a time. */
function clock(s: string, bareOk: boolean): number | null {
	const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(s.trim());
	if (!m || (!m[2] && !m[3] && !bareOk)) return null;
	let h = +m[1];
	const mi = m[2] ? +m[2] : 0;
	if (m[3]) {
		if (h < 1 || h > 12) return null;
		h = (h % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0);
	}
	return h > 23 || mi > 59 ? null : h * 60 + mi;
}

const LOOSE = /^\s*(?:[-*+]\s+)?(?:\[([ xX])\]\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)(?:\s*(?:[–—-]|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?))?\s+(.+?)\s*$/i;

/**
 * One plan line, or null. The plugin writes "- [ ] 09:00 – 09:30 **School/Math** #critical"; typed by hand
 * these work too: "- [ ] 9-10:30 School", "- [ ] 2pm gym #critical", "14:00 outreach". With no end, the
 * block runs to the next one (see parsePlan); `end` is -1 until then. `needBox`: only task lines.
 */
export function parsePlanLine(t: string, needBox = false): PlanItem | null {
	const line = t.replace(/\r$/, "");
	const m = ITEM.exec(line);
	if (m) {
		const start = parseHhmm(m[2]);
		let end = parseHhmm(m[3]);
		if (start === null || end === null) return null;
		if (end <= start) end += DAY;
		const path = cleanPath(m[4]);
		if (!path) return null;
		return { start, end, path, critical: /(^|\s)#critical(?=\s|$)/i.test(m[5]), done: m[1] !== " " };
	}
	const n = LOOSE.exec(line);
	if (!n || (needBox && n[1] === undefined)) return null;
	const start = clock(n[2], !!n[3]);
	let end = n[3] ? clock(n[3], true) : -1;
	if (start === null || end === null) return null;
	if (end >= 0 && end <= start) end += DAY;
	const rest = n[4];
	const critical = /(^|\s)#critical(?=\s|$)/i.test(rest);
	const path = cleanPath(rest.replace(/\*\*/g, "").replace(/(^|\s)#[\w/-]+/g, " ").replace(/\s+/g, " ").trim());
	if (!path) return null;
	return { start, end, path, critical, done: (n[1] ?? " ") !== " " };
}

/** A block with no end runs to the next block, or 30 minutes when nothing follows soon. */
function fillEnds(items: PlanItem[]): PlanItem[] {
	const out = [...items].sort((a, b) => a.start - b.start);
	out.forEach((p, i) => {
		if (p.end >= 0) return;
		const next = out.slice(i + 1).find((q) => q.start > p.start);
		p.end = next && next.start - p.start <= 4 * 60 ? next.start : p.start + 30;
	});
	return out;
}

/** The plan in a note's text, in time order. Empty when there is none. */
export function parsePlan(text: string): PlanItem[] {
	const l = new Lines(text);
	const r = planRegion(l);
	const out: PlanItem[] = [];
	if (r) {
		for (let i = r.open + 1; i < r.close; i++) {
			const p = parsePlanLine(l.lines[i]);
			if (p) out.push(p);
		}
	} else {
		const h = headingPlan(l);
		if (!h) return [];
		for (const i of h.lines) out.push(parsePlanLine(l.lines[i], true) as PlanItem);
	}
	return fillEnds(out);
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
	const typed = headingPlan(l);
	if (typed && typed.lines.length) {
		// A plan typed by hand under the heading: those lines become the plan block, in their place.
		const first = typed.lines[0];
		for (const i of [...typed.lines].reverse()) l.remove(i, 1);
		if (sorted.length) l.insert(first, "%% hours-plan %%", ...body, "%% /hours-plan %%");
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
		const typed = r ? null : new Set(headingPlan(l)?.lines ?? []);
		const out = l.lines.filter((_, i) => (!r || i < r.open || i > r.close) && !typed?.has(i));
		return out.filter((x) => x.trim() !== "").map((x) => x.replace(/\r$/, ""));
	};
	const a = strip(old), b = strip(next);
	return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * Minutes tracked inside the item's window on its path, a path under it, or a path whose "Counts for" lists it
 * (fillsBlock: Cleaning counting for Daily tasks fills a Daily tasks block).
 */
export function doneMinutes(p: PlanItem, day: Day | null, rows: Map<string, PathRow> = new Map()): number {
	if (!day) return 0;
	let m = 0;
	for (const e of day.entries) {
		if (!fillsBlock(e.shown, p.path, rows)) continue;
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
export function planScore(plan: PlanItem[], day: Day | null, offPath?: (path: string) => boolean, rows: Map<string, PathRow> = new Map()): PlanScore {
	const s: PlanScore = { planned: 0, done: 0, critical: 0, criticalDone: 0 };
	for (const p of plan) {
		// Off the clock (a Sleep block): on the plan, never in how much of it was kept.
		if (offPath?.(p.path)) continue;
		const len = p.end - p.start;
		const d = Math.min(len, doneMinutes(p, day, rows));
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

/**
 * Puts blocks into the free time of a plan, from `from` on: a block that starts in time already planned is
 * left out, one that runs into a planned block stops there. Nothing already planned changes.
 */
export function placeFree(plan: PlanItem[], blocks: PlanItem[], from: number): PlanItem[] {
	const out = plan.map((p) => ({ ...p }));
	for (const b of [...blocks].sort((x, y) => x.start - y.start)) {
		const start = Math.max(b.start, from);
		if (start >= b.end || start >= DAY) continue;
		if (out.some((p) => p.start <= start && start < p.end)) continue;
		const next = out.filter((p) => p.start > start).reduce((m, p) => Math.min(m, p.start), DAY);
		const end = Math.min(b.end, next);
		if (end - start < 15) continue;
		out.push({ ...b, start, end, done: false });
	}
	return joinPlan(out);
}

/** Your usual day as blocks: each usual start on its half hour, for its usual length (30 minutes to 3 hours). */
export function usualBlocks(usual: { path: string; minute: number }[], lengthOf: (path: string) => number, step = 30): PlanItem[] {
	return usual.map((u) => {
		const start = Math.round(u.minute / step) * step;
		const len = Math.max(step, Math.min(180, Math.round(lengthOf(u.path) / step) * step));
		return { start, end: Math.min(DAY, start + len), path: u.path, critical: false, done: false };
	});
}
