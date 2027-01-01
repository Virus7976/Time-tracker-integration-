/**
 * The day's one thing: "If I got one thing done today, what would make it a good day?" A line-for-line port of
 * ObsiTime's OneThing.kt (OneThingDone, InTheWay, Tried, OneThing, OneThings). Kept in the daily note's front
 * matter:
 *
 *   one-thing: Finish the physics lab
 *   one-thing-path: School/Physics
 *   one-thing-done: partly
 *   in-the-way: tired
 *   tried: kept
 *
 * inTheWay is kept as written, so free text survives; inTheWayKind reads one of the five chips from it.
 * The one thing links to a daily task when text is that task's name.
 */
import { Lines } from "./text";
import { cleanPath } from "./paths";
import { readFrontmatter, removeKey, setKey, yamlText } from "./frontmatter";
import { isBlank, key as taskKey } from "./dailyTasks";

/** `one-thing-done`: yes | partly | no. */
export type OneThingDone = "yes" | "partly" | "no";
const DONE_IDS: OneThingDone[] = ["yes", "partly", "no"];

export function oneThingDoneOf(v: string | null | undefined): OneThingDone | null {
	if (v == null) return null;
	const s = v.trim().toLowerCase();
	return DONE_IDS.find((x) => x === s) ?? null;
}

/** `in-the-way`: what stopped the one thing. The label is what the Review chip says. */
export type InTheWay = "distracted" | "tired" | "avoided" | "urgent" | "plan-off";

export const IN_THE_WAY: { id: InTheWay; label: string }[] = [
	{ id: "distracted", label: "Distracted" },
	{ id: "tired", label: "Tired" },
	{ id: "avoided", label: "Avoided it" },
	{ id: "urgent", label: "Something urgent" },
	{ id: "plan-off", label: "Plan was off" },
];

const NOT_WORD = /[^a-z]+/g;

/** The Review chip's words for an id. */
export function inTheWayLabel(id: InTheWay): string {
	return IN_THE_WAY.find((x) => x.id === id)!.label;
}

/** An id or a chip label in any case ("Avoided it", "plan was off"); null for free text. */
export function inTheWayOf(v: string | null | undefined): InTheWay | null {
	if (v == null) return null;
	const s = v.trim().toLowerCase().replace(NOT_WORD, "");
	if (!s) return null;
	return IN_THE_WAY.find((x) => x.id.replace(NOT_WORD, "") === s || x.label.toLowerCase().replace(NOT_WORD, "") === s)?.id ?? null;
}

/** `tried`: whether yesterday's "Try next" line was kept. */
export type Tried = "kept" | "drop";
const TRIED_IDS: Tried[] = ["kept", "drop"];

export function triedOf(v: string | null | undefined): Tried | null {
	if (v == null) return null;
	const s = v.trim().toLowerCase();
	return TRIED_IDS.find((x) => x === s) ?? null;
}

export interface OneThing {
	text: string;
	path: string;
	done: OneThingDone | null;
	inTheWay: string;
	tried: Tried | null;
}

/** A one thing with Kotlin's defaults for what is not given. */
export function oneThing(o: Partial<OneThing> = {}): OneThing {
	return { text: "", path: "", done: null, inTheWay: "", tried: null, ...o };
}

export function inTheWayKind(o: OneThing): InTheWay | null {
	return inTheWayOf(o.inTheWay);
}

export function isSet(o: OneThing): boolean {
	return !isBlank(o.text);
}

export const KEY = "one-thing";
export const KEY_PATH = "one-thing-path";
export const KEY_DONE = "one-thing-done";
export const KEY_IN_THE_WAY = "in-the-way";
export const KEY_TRIED = "tried";
export const KEYS = [KEY, KEY_PATH, KEY_DONE, KEY_IN_THE_WAY, KEY_TRIED];

/** Share of a critical block kept that counts the one thing as done. */
export const KEPT_SHARE = 0.5;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The one thing from a daily note's text; every field empty when the note has none. */
export function read(text: string): OneThing {
	const f = readFrontmatter(text);
	return {
		text: str(f[KEY]),
		path: cleanPath(str(f[KEY_PATH])),
		done: oneThingDoneOf(str(f[KEY_DONE])),
		inTheWay: str(f[KEY_IN_THE_WAY]),
		tried: triedOf(str(f[KEY_TRIED])),
	};
}

/**
 * The note with its one thing set to o, by line: each key that changed is set, an empty one is taken out, and
 * every other key and line stays byte for byte. The same text when nothing changed. Never adds front matter for
 * an empty one thing.
 */
export function write(text: string, o: OneThing): string {
	const l = new Lines(text);
	const orNull = (s: string) => (s ? yamlText(s) : null);
	const values: [string, string | null][] = [
		[KEY, orNull(o.text.trim())],
		[KEY_PATH, orNull(cleanPath(o.path))],
		// Plain words on purpose: yamlText would quote "yes" and "no".
		[KEY_DONE, o.done],
		[KEY_IN_THE_WAY, orNull(o.inTheWay.trim())],
		[KEY_TRIED, o.tried],
	];
	const have = readFrontmatter(l);
	let changed = false;
	for (const [k, v] of values) {
		if (v === null) {
			if (Object.prototype.hasOwnProperty.call(have, k) && removeKey(l, k)) changed = true;
		} else if (setKey(l, k, v)) changed = true;
	}
	return changed ? l.toString() : text;
}

/**
 * Whether the one thing counts as done without asking, else null (ask in Review: Done / Partly / No).
 * The answer already given wins. Otherwise done when its daily task was ticked (tickedTasks holds
 * DailyTasks.key of the day's ticked tasks), when its critical block was kept at least half
 * (criticalKeptShare, 0..1, null when there is none), or when its path's count target was reached.
 */
export function autoDone(o: OneThing, tickedTasks: Set<string>, criticalKeptShare: number | null, countReached: boolean): OneThingDone | null {
	if (o.done !== null) return o.done;
	if (!isSet(o) && !o.path) return null;
	if (isSet(o) && tickedTasks.has(taskKey(o.text))) return "yes";
	if (criticalKeptShare !== null && criticalKeptShare >= KEPT_SHARE) return "yes";
	if (countReached) return "yes";
	return null;
}
