/**
 * The last check before any write to a note: Hours may add, change and remove only its own lines. Those are
 * the lines of its regions that it can read (markers, entry lines, day headings) and front matter keys holding
 * a plain number (or nothing), which is what totals look like. Everything else in the old text (the person's
 * writing, other plugins' blocks, keys with words or lists, lines in a region it cannot read) must still be in
 * the new text, in the same order. Blank lines may come and go (a region brings one with it). A git conflict
 * made only of such lines is ours too, its markers included. (TimeSafety.kt)
 */
import { conflictZones } from "./conflict";
import { findRegions } from "./doc";
import { fmRange, splitComment } from "./frontmatter";
import { parseLine } from "./line";
import { Lines } from "./text";

/**
 * A write that would have changed the person's own text, so it was not made. The file is as it was; the
 * caller keeps what it meant to write somewhere of its own (the Waiting file) or says so.
 */
export class UnsafeWriteError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UnsafeWriteError";
	}
}

/** The file kept changing while we tried to write it (sync saving it at that moment). Nothing was written. */
export class ChangedWhileWritingError extends Error {
	constructor(path: string) {
		super(`${path} changed while saving. Nothing was written; try again.`);
		this.name = "ChangedWhileWritingError";
	}
}

/** True for the two errors that mean "nothing was written, and that was on purpose". */
export function isRefusal(e: unknown): boolean {
	return e instanceof UnsafeWriteError || e instanceof ChangedWhileWritingError;
}

const NUMBER_OR_EMPTY = /^-?\d+(\.\d+)?$|^$/;
const KEY_LINE = /^([A-Za-z0-9_][\w\-.]*)\s*:(.*)$/;
const DAY_HEADING = /^#{1,6}\s+\d{4}-\d{2}-\d{2}\s*$/;
const stripBom = (s: string) => s.replace(/^\uFEFF/, "");

/**
 * True when `next` keeps every line of `old` that is not ours. `ownKey` narrows which front matter keys count
 * as ours (by default any key with a number); a key that is not ours is kept even when it holds one.
 */
export function keepsTheirText(old: string, next: string, ownKey: (key: string) => boolean = () => true): boolean {
	if (old === next) return true;
	const theirs = theirLines(new Lines(old), ownKey);
	if (!theirs.length) return true;
	// A byte order mark may move to a new first line (front matter added above): compare without it.
	const lines = new Lines(next).lines.map((t, i) => (i === 0 ? stripBom(t) : t));
	let j = 0;
	for (const t of theirs) {
		while (j < lines.length && lines[j] !== t) j++;
		if (j === lines.length) return false;
		j++;
	}
	return true;
}

/** The lines of a note that are not ours, in order. Blank lines are left out. */
export function theirLines(l: Lines, ownKey: (key: string) => boolean = () => true): string[] {
	const ours = new Array<boolean>(l.length).fill(false);
	const fm = fmRange(l);
	if (fm)
		for (let i = fm[0] + 1; i < fm[1]; i++) {
			const m = KEY_LINE.exec(l.lines[i]);
			if (!m) continue;
			// Only a one-line key: a key with a block under it (a list, a map) is the person's.
			const nx = l.lines[i + 1];
			const block = nx !== undefined && i + 1 < fm[1] && (nx.startsWith(" ") || nx.startsWith("\t") || nx.startsWith("-"));
			const value = splitComment(m[2])[0].trim();
			if (!block && NUMBER_OR_EMPTY.test(value) && ownKey(m[1])) ours[i] = true;
		}
	for (const r of findRegions(l)) {
		ours[r.open] = true;
		if (r.close >= 0) ours[r.close] = true;
		for (let i = r.open + 1; i <= r.end; i++) {
			const t = l.lines[i];
			if (parseLine(t) !== null || DAY_HEADING.test(t)) ours[i] = true;
		}
	}
	// A git conflict made only of our lines (conflict.ts), markers and all: merging it takes those away.
	for (const z of conflictZones(l)) if (z.ours) for (let i = z.from; i <= z.to; i++) ours[i] = true;
	const out: string[] = [];
	for (let i = 0; i < l.length; i++) if (!ours[i] && l.lines[i].trim()) out.push(i === 0 ? stripBom(l.lines[i]) : l.lines[i]);
	return out;
}

/**
 * True when the text read back is what the file holds. Obsidian reads a file that is not UTF-8 (or has broken
 * bytes) with U+FFFD in place of what it could not read; writing that back would change the note in places we
 * never meant to touch, so such a note is never written. (Core checks the bytes; here the text is all we get.)
 */
export function roundTrips(text: string): boolean {
	return !text.includes("\uFFFD");
}

/**
 * The whole check for one write: the old text must be plain, and the change must keep the person's text
 * (`ownKey` as in keepsTheirText; null for a file that is ours alone, where only the encoding is checked).
 * Throws UnsafeWriteError (with nothing written) when it fails.
 */
export function checkWrite(path: string, old: string, next: string, ownKey: ((key: string) => boolean) | null = () => true): void {
	if (old === next) return;
	if (!roundTrips(old)) throw new UnsafeWriteError(`${path} is not plain UTF-8 text, so Hours left it as it was.`);
	if (ownKey && !keepsTheirText(old, next, ownKey)) throw new UnsafeWriteError(`Hours did not change ${path}: the change would have touched your own text.`);
}
