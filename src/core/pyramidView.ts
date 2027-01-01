/**
 * The pyramid's screen rules, ported from ObsiTime's data/Pyramid.kt: the one thing's suggestions, moving a path
 * under an aim, the step line and the Becoming line. Pure, so tested.
 */
import { byDate, aimOf, nextStep, key as aimKey, type Aim } from "./aims";
import { key as taskKey } from "./dailyTasks";
import { cleanPath, keyOf, leafOf } from "./paths";
import type { OneThing } from "./oneThing";
import type { PlanItem } from "./plan";

const leaf = (p: string) => leafOf(p) || p;
/** An aim's date for sorting: no date sorts last (Kotlin's LocalDate.MAX). */
const sortDate = (a: Aim) => byDate(a) ?? "9999-12-31";

export interface OneThingIdea {
	text: string;
	path: string;
	/** Why it is offered, in the picker's second line. */
	why: string;
}

/**
 * What to offer as the one thing, best first, at most three: the first critical block of today's plan, yesterday's
 * one thing when it was not done, and the path of the nearest aim with the least time this week. `week` holds the
 * minutes so far this week by keyOf(path).
 */
export function oneThingSuggestions(plan: PlanItem[], yesterday: OneThing, aims: Aim[], week: Map<string, number>): OneThingIdea[] {
	const out: OneThingIdea[] = [];
	const crit = plan.find((p) => p.critical);
	if (crit) out.push({ text: leaf(crit.path), path: crit.path, why: "Critical in today's plan" });
	if (yesterday.text.trim() && yesterday.done !== "yes") out.push({ text: yesterday.text, path: yesterday.path, why: "Yesterday's, not done" });
	const near = aims.filter((a) => a.paths.length).sort((a, b) => (sortDate(a) < sortDate(b) ? -1 : sortDate(a) > sortDate(b) ? 1 : 0))[0];
	if (near) {
		let weakest: string | null = null;
		for (const p of near.paths) if (weakest === null || (week.get(keyOf(p)) ?? 0) < (week.get(keyOf(weakest)) ?? 0)) weakest = p;
		if (weakest !== null) out.push({ text: leaf(weakest), path: weakest, why: `Least time this week for ${near.name}` });
	}
	const seen = new Set<string>();
	return out.filter((o) => !seen.has(taskKey(o.text)) && !!seen.add(taskKey(o.text))).slice(0, 3);
}

/** The aims with `path` moved under the aim called `to` (null: under none). It leaves every other aim's list. */
export function movePath(aims: Aim[], path: string, to: string | null): Aim[] {
	const k = keyOf(path);
	return aims.map((a) => {
		const kept = a.paths.filter((p) => keyOf(p) !== k);
		return to !== null && aimKey(a.name) === aimKey(to) ? { ...a, paths: [...kept, cleanPath(path)] } : { ...a, paths: kept };
	});
}

/** The aims whose lists changed between before and after, to write one at a time. */
export function changedAims(before: Aim[], after: Aim[]): Aim[] {
	return after.filter((a, i) => {
		const b = before[i];
		return !b || b.paths.length !== a.paths.length || b.paths.some((p, j) => p !== a.paths[j]);
	});
}

/** "Step 2 of 3: Apply to the U of A", or null with no steps left. */
export function stepLine(a: Aim): string | null {
	const n = nextStep(a);
	return n ? `Step ${n[0]} of ${n[1]}: ${stepParts(n[2].text).text}` : null;
}

/**
 * The Becoming line Today shows on a hard day (rated 2 or less): the nearest aim that has one, as ObsiTime's
 * OneThingRows. Null on a better or unrated day, or when no aim says who it makes you.
 */
export function becomingLine(aims: Aim[], rating: number | null): { text: string; aim: string } | null {
	if (rating === null || rating > 2) return null;
	const a = aims.filter((x) => x.becoming.trim()).sort((x, y) => (sortDate(x) < sortDate(y) ? -1 : sortDate(x) > sortDate(y) ? 1 : 0))[0];
	return a ? { text: a.becoming.trim(), aim: a.name } : null;
}

/** The aim a path is under now, by name, or "" (for a picker's "Its aim now"). */
export function aimNameOf(aims: Aim[], path: string): string {
	return aimOf(aims, path)?.name ?? "";
}

/** A step's words for the screen and its due date: "Apply 📅 2027-02-01" → { text: "Apply", due: "2027-02-01" }. */
export function stepParts(text: string): { text: string; due: string | null } {
	const m = /\s*(?:📅|\[due::\s*)\s*(\d{4}-\d{2}-\d{2})\]?/u.exec(text);
	return m ? { text: (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim(), due: m[1] } : { text: text.trim(), due: null };
}

/** The aim row's short line: "By 2027-09-01 · Step 2 of 3". The steps themselves are rows under it. */
export function aimFlair(a: Aim): string {
	const n = nextStep(a);
	return [a.by ? `By ${a.by}` : "", n ? `Step ${n[0]} of ${n[1]}` : ""].filter(Boolean).join(" · ");
}
