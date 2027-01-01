/**
 * Aims: the top of the pyramid. A line-for-line port of ObsiTime's Aims.kt (AimStep, Aim, Aims), with the same
 * vectors (daily-tasks-vectors.json).
 */
import { Lines } from "./text";
import { cleanPath, isUnder } from "./paths";
import { isBlank, replaceAll, TaskText, ymdOf } from "./dailyTasks";
import { editLine, EMOJI, stateOf, type TaskFormat, type TaskOp } from "./taskBlock";

/** One milestone under an aim, a Tasks checkbox. text has its ✅/❌ date taken out. */
export interface AimStep {
	text: string;
	done: boolean;
}

/**
 * The top of the pyramid: what the paths under it are for ("Get into engineering", by September).
 * by is kept as written; byDate reads it as a date.
 */
export interface Aim {
	name: string;
	by: string;
	paths: string[];
	/** A link to the user's own note ("[[Engineering]]"), as written. */
	note: string;
	/** Who this makes you ("Someone who finishes what they start"). */
	becoming: string;
	steps: AimStep[];
	/** Other "Key: value" lines under the aim, kept as written. */
	extra: string[];
}

/** An aim with Kotlin's defaults for what is not given. */
export function aim(name: string, o: Partial<Omit<Aim, "name">> = {}): Aim {
	return { name, by: "", paths: [], note: "", becoming: "", steps: [], extra: [], ...o };
}

/** by read as a date, or null. */
export function byDate(a: Aim): string | null {
	return ymdOf(a.by.trim());
}

const sameList = <T>(a: T[], b: T[], eq: (x: T, y: T) => boolean = (x, y) => x === y) => a.length === b.length && a.every((x, i) => eq(x, b[i]));

/** Kotlin's data class equality. */
export function sameStep(a: AimStep | null | undefined, b: AimStep | null | undefined): boolean {
	if (!a || !b) return a === b;
	return a.text === b.text && a.done === b.done;
}

/** Kotlin's data class equality. */
export function sameAim(a: Aim | null | undefined, b: Aim | null | undefined): boolean {
	if (!a || !b) return a === b;
	return a.name === b.name && a.by === b.by && sameList(a.paths, b.paths) && a.note === b.note && a.becoming === b.becoming &&
		sameList(a.steps, b.steps, sameStep) && sameList(a.extra, b.extra);
}

/**
 * Aims in the shared settings note, after the daily tasks:
 *
 *   ## Aims
 *
 *   ### Get into engineering
 *   By: 2027-09-01
 *   Paths: School/Math, School/Physics
 *   Note: [[Engineering]]
 *   Becoming: Someone who finishes what they start
 *   Steps:
 *   - [x] Finish Math 30-1 ✅ 2026-11-02
 *   - [ ] Apply to the U of A 📅 2027-02-01
 *
 * The section ends at the first line that is not blank, an `###` aim name, a `Key: value` line or a checkbox, so
 * the day templates, the path table or the user's own text after it is never taken in. Each aim is rewritten only
 * when it changed, and then only its own lines; a step that reads the same keeps its exact line.
 */
export const HEADING = "## Aims";
const SECTION = /^##[ \t]+aims[ \t]*$/i;
const NAME = /^###[ \t]+(.+?)[ \t]*$/;
const KEYLINE = /^([A-Za-z][A-Za-z ]{0,30}?)[ \t]*:(?:[ \t]+(.*))?$/;
const LIST_SPLIT = /[ \t]*[,;][ \t]*/;

export function key(name: string): string {
	return replaceAll(name, TaskText.SPACES, " ").trim().toLowerCase();
}

function ours(t: string): boolean {
	const s = t.trim();
	return !s || NAME.test(s) || KEYLINE.test(s) || TaskText.LINE.test(t);
}

/** The section's lines [heading, last], or null when the note has none. */
export function region(l: Lines): [number, number] | null {
	let h = -1;
	for (let i = 0; i < l.length; i++) if (SECTION.test(l.lines[i].trim())) {
		h = i;
		break;
	}
	if (h < 0) return null;
	let last = h;
	let i = h + 1;
	while (i < l.length && ours(l.lines[i])) {
		if (!isBlank(l.lines[i])) last = i;
		i++;
	}
	return [h, last];
}

/** A step line as a step, or null. */
export function parseStep(line: string): AimStep | null {
	const m = TaskText.LINE.exec(line);
	if (!m) return null;
	const text = replaceAll(replaceAll(m[4], TaskText.STATE, ""), TaskText.SPACES, " ").trim();
	if (!text) return null;
	return { text, done: stateOf(line) === "done" };
}

/** The aims in lines [from, to]; each starts at its `###` line. */
function parseRange(l: Lines, from: number, to: number): Aim[] {
	const out: Aim[] = [];
	let cur: Aim | null = null;
	const flush = () => {
		const a = cur;
		if (!a) return;
		if (a.name && !out.some((x) => key(x.name) === key(a.name))) out.push(a);
	};
	for (let i = from; i <= to; i++) {
		const raw = l.lines[i];
		const t = raw.trim();
		if (!t) continue;
		const n = NAME.exec(t);
		if (n) {
			flush();
			cur = aim(replaceAll(n[1], TaskText.SPACES, " ").trim());
			continue;
		}
		const a: Aim | null = cur;
		if (!a) continue;
		const step = TaskText.LINE.test(raw) ? parseStep(raw) : null;
		if (step) {
			cur = { ...a, steps: [...a.steps, step] };
			continue;
		}
		if (TaskText.LINE.test(raw)) continue;
		const k = KEYLINE.exec(t);
		if (!k) continue;
		const v = (k[2] ?? "").trim();
		switch (k[1].trim().toLowerCase()) {
			case "by":
				cur = { ...a, by: v };
				break;
			case "paths":
			case "path":
				cur = { ...a, paths: v.split(LIST_SPLIT).map((p) => cleanPath(p)).filter((p) => p) };
				break;
			case "note":
				cur = { ...a, note: v };
				break;
			case "becoming":
				cur = { ...a, becoming: v };
				break;
			case "steps":
				break;
			default:
				cur = { ...a, extra: [...a.extra, t] };
		}
	}
	flush();
	return out;
}

export function parse(text: string | Lines): Aim[] {
	const l = typeof text === "string" ? new Lines(text) : text;
	const r = region(l);
	if (!r) return [];
	if (r[1] <= r[0]) return [];
	return parseRange(l, r[0] + 1, r[1]);
}

/** An aim's lines; old are its lines as they were, so steps that read the same keep their exact line. */
export function aimLines(a: Aim, old: string[] = []): string[] {
	const out = [`### ${replaceAll(a.name, TaskText.SPACES, " ").trim()}`];
	if (!isBlank(a.by)) out.push(`By: ${a.by.trim()}`);
	if (a.paths.length) out.push("Paths: " + a.paths.join(", "));
	if (!isBlank(a.note)) out.push(`Note: ${a.note.trim()}`);
	if (!isBlank(a.becoming)) out.push(`Becoming: ${a.becoming.trim()}`);
	out.push(...a.extra);
	if (a.steps.length) {
		out.push("Steps:");
		const oldSteps = old.filter((x) => parseStep(x) !== null);
		for (const s of a.steps) {
			const at = oldSteps.findIndex((x) => sameStep(parseStep(x), s));
			if (at >= 0) {
				out.push(oldSteps[at]);
				oldSteps.splice(at, 1);
			} else out.push(`- [${s.done ? "x" : " "}] ${s.text}`);
		}
	}
	return out;
}

/** The lines of the aim called name: [its ### line, its last line], or null. */
function aimRange(l: Lines, r: [number, number], name: string): [number, number] | null {
	const k = key(name);
	for (let i = r[0] + 1; i <= r[1]; i++) {
		const n = NAME.exec(l.lines[i].trim());
		if (n && key(n[1]) === k) {
			let last = i;
			let j = i + 1;
			while (j <= r[1] && !NAME.test(l.lines[j].trim())) {
				if (!isBlank(l.lines[j])) last = j;
				j++;
			}
			return [i, last];
		}
	}
	return null;
}

/**
 * Sets one aim: the aim called oldName has its lines replaced (left alone when it already reads as aim),
 * else the aim is added at the end of the section, after a blank line. The section is added when missing.
 */
export function setAim(text: string, a: Aim, oldName: string = a.name): string {
	const l = new Lines(text);
	let r = region(l);
	if (!r) {
		let n = l.length;
		while (n > 0 && isBlank(l.lines[n - 1])) n--;
		const add: string[] = [];
		if (n > 0) add.push("");
		add.push(HEADING);
		l.insert(n, ...add);
		r = region(l)!;
	}
	const at = aimRange(l, r, oldName) ?? (key(oldName) !== key(a.name) ? aimRange(l, r, a.name) : null);
	if (at) {
		if (sameAim(parseRange(l, at[0], at[1])[0], a)) return text;
		const old = l.lines.slice(at[0], at[1] + 1);
		l.remove(at[0], at[1] - at[0] + 1);
		l.insert(at[0], ...aimLines(a, old));
	} else {
		l.insert(r[1] + 1, "", ...aimLines(a));
	}
	return l.toString();
}

/** Takes an aim and its lines out (and the blank line before it). The same text when there is none. */
export function removeAim(text: string, name: string): string {
	const l = new Lines(text);
	const r = region(l);
	if (!r) return text;
	const at = aimRange(l, r, name);
	if (!at) return text;
	let from = at[0];
	if (from - 1 > r[0] && isBlank(l.lines[from - 1])) from--;
	l.remove(from, at[1] - from + 1);
	return l.toString();
}

/** Ticks, unticks or skips step index (0-based) of the aim called name: one line, as in the daily note. */
export function editStep(text: string, name: string, index: number, op: TaskOp, date: string, fmt: TaskFormat = EMOJI): string {
	const l = new Lines(text);
	const r = region(l);
	if (!r) return text;
	const at = aimRange(l, r, name);
	if (!at) return text;
	let n = 0;
	for (let i = at[0] + 1; i <= at[1]; i++) {
		if (parseStep(l.lines[i]) === null) continue;
		if (n === index) {
			const next = editLine(l.lines[i], op, date, fmt);
			if (next === l.lines[i]) return text;
			l.lines[i] = next;
			return l.toString();
		}
		n++;
	}
	return text;
}

/** "Step 7 of 23": the first step not done, 1-based, with the count. Null when there are no steps or all are done. */
export function nextStep(a: Aim): [number, number, AimStep] | null {
	const i = a.steps.findIndex((s) => !s.done);
	return i < 0 ? null : [i + 1, a.steps.length, a.steps[i]];
}

/** The aim a path sits under: the first aim listing it or one of its parents. */
export function aimOf(aims: Aim[], path: string): Aim | null {
	return aims.find((a) => a.paths.some((p) => isUnder(path, p))) ?? null;
}
