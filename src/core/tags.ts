/**
 * Tags live in an entry's note as plain #tags, so the line grammar (line.ts) stays as it is and Obsidian
 * itself sees them (tag pane, search). These helpers read, add and remove them without touching the rest
 * of the note.
 *
 * A tag is what Obsidian takes as one: letters, numbers, "_", "-", "/" and emoji, not all digits, after a
 * space or at the start.
 */

const SET = "\\p{L}\\p{N}\\p{M}_\\-/\\p{Extended_Pictographic}";
/** One tag character; joiners keep emoji sequences whole. */
const CHAR = `(?:[${SET}]|\\u200d|\\ufe0f)`;
const TAG = new RegExp(`(^|\\s)#(${CHAR}+)`, "gu");
const NOT_CHAR = new RegExp(`(?:(?!\\u200d|\\ufe0f)[^${SET}])+`, "gu");

function isTag(t: string): boolean {
	return t !== "" && !/^[\d/]+$/.test(t);
}

/** The tags in a note, without "#", each once (first spelling wins), in order. */
export function tagsOf(note: string): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const m of note.matchAll(TAG)) {
		const t = m[2].replace(/\/+$/, "");
		if (!isTag(t) || seen.has(t.toLowerCase())) continue;
		seen.add(t.toLowerCase());
		out.push(t);
	}
	return out;
}

/** A typed tag made valid: no "#", spaces become "-", other marks dropped. Empty when nothing is left. */
export function normTag(raw: string): string {
	const t = raw
		.trim()
		.replace(/^#+/, "")
		.replace(/\s+/g, "-")
		.replace(NOT_CHAR, "")
		.replace(/\/{2,}/g, "/")
		.replace(/^\/+|\/+$/g, "");
	return isTag(t) ? t : "";
}

function tidy(s: string): string {
	return s.replace(/[ \t]{2,}/g, " ").trim();
}

export function hasTag(note: string, tag: string): boolean {
	const t = normTag(tag).toLowerCase();
	return !!t && tagsOf(note).some((x) => x.toLowerCase() === t);
}

/** The note with the tag added at the end. Unchanged when it is already there or not a tag. */
export function addTag(note: string, tag: string): string {
	const t = normTag(tag);
	if (!t || hasTag(note, t)) return tidy(note);
	return tidy(`${note} #${t}`);
}

/** The note with every use of the tag taken out (not its sub-tags). */
export function removeTag(note: string, tag: string): string {
	const t = normTag(tag).toLowerCase();
	if (!t) return tidy(note);
	return tidy(note.replace(TAG, (all, pre: string, name: string) => (name.replace(/\/+$/, "").toLowerCase() === t ? pre : all)));
}

/** The note's words with the tags taken out. */
export function withoutTags(note: string): string {
	return tidy(note.replace(TAG, (all, pre: string, name: string) => (isTag(name.replace(/\/+$/, "")) ? pre : all)));
}

/** Words and tags back into one note: the words, then each tag the words do not already have. */
export function joinNote(words: string, tags: string[]): string {
	let note = tidy(words.replace(/\s*[\r\n]+\s*/g, " "));
	for (const t of tags) note = addTag(note, t);
	return note;
}
