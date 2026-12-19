/**
 * One entry line. The grammar is shared with the ObsiTime app on the phone; change both or neither.
 *
 *   - <HH:mm> – [<HH:mm>[+N]] **<path>** [★<1-5>] [<note>] ^<id>
 *
 * - An open end ("14:10 – **Phone** ^t7k2m9") is a running entry.
 * - "+1" means the end is on the next day ("+2" two days on). An end before the start with no "+" is read
 *   as the next day too, since that is what a person typing it means.
 * - The id is a block id: "t" and 6 base-36 characters when we make it. Any block id is read.
 * - Reading is forgiving (hyphen or em dash, 7:05 for 07:05, "*" or "+" bullets, indent, no id).
 *   Writing is always the one exact form above.
 */
import { DAY, hhmm, parseHhmm } from "./time";
import { cleanPath } from "./paths";

export interface Entry {
	/** Block id without the "^". */
	id: string;
	/** Minutes after midnight of the day it started. */
	start: number;
	/** Minutes after the same midnight (over 1440 when it ended on a later day), or null while running. */
	end: number | null;
	path: string;
	/** 1 to 5, or null when not rated. Bad/OK/Good are 1/3/5. */
	rating: number | null;
	/** Free markdown: #tags, [[links]]. One line. */
	note: string;
	/** False when the line had no block id; one is added the next time the line is written. */
	hasId: boolean;
}

const LINE = /^\s*[-*+]\s+(\d{1,2}:\d{2})\s*[–—-]\s*(?:(\d{1,2}:\d{2})(?:\s*\+(\d{1,2}))?\s+)?\*\*([^*]+?)\*\*(?:\s+★\s?([1-5])(?=\s|$))?(.*?)$/;
const ID_AT_END = /\s\^([A-Za-z0-9-]+)\s*$|^\^([A-Za-z0-9-]+)\s*$/;

/** True for a line that looks like it was meant as an entry (a bullet with a time first). */
export function looksLikeEntry(line: string): boolean {
	return /^\s*[-*+]\s+\d{1,2}:\d{2}\s*[–—-]/.test(line);
}

/** Reads one line. Null when it is not an entry. */
export function parseLine(line: string): Entry | null {
	const m = LINE.exec(line.replace(/\r$/, ""));
	if (!m) return null;
	const start = parseHhmm(m[1]);
	if (start === null) return null;
	let end: number | null = null;
	if (m[2] !== undefined) {
		const e = parseHhmm(m[2]);
		if (e === null) return null;
		const plus = m[3] !== undefined ? +m[3] : 0;
		end = e + plus * DAY;
		if (m[3] === undefined && end < start) end += DAY;
	}
	const path = cleanPath(m[4]);
	if (!path) return null;
	let rest = m[6] ?? "";
	let id = "";
	const idm = ID_AT_END.exec(rest);
	if (idm) {
		id = idm[1] ?? idm[2];
		rest = rest.slice(0, idm.index);
	}
	return {
		id,
		start,
		end,
		path,
		rating: m[5] !== undefined ? +m[5] : null,
		note: rest.trim(),
		hasId: id !== "",
	};
}

/** The one exact form of a line. */
export function formatLine(e: Entry): string {
	let s = `- ${hhmm(e.start)} – `;
	if (e.end !== null) {
		const days = Math.floor(e.end / DAY);
		s += hhmm(e.end) + (days > 0 ? `+${days}` : "") + " ";
	}
	s += `**${cleanPath(e.path)}**`;
	if (e.rating !== null) s += ` ★${Math.min(5, Math.max(1, Math.round(e.rating)))}`;
	const note = cleanNote(e.note);
	if (note) s += " " + note;
	s += ` ^${e.id}`;
	return s;
}

/** A note fit for one line: no line breaks, and no trailing "^id" that would be read as ours. */
export function cleanNote(note: string): string {
	return note.replace(/\s*[\r\n]+\s*/g, " ").replace(/\s\^[A-Za-z0-9-]+\s*$/, "").trim();
}

/** Minutes an entry lasted; a running one counts up to now (minutes after its start day's midnight). */
export function minutes(e: Entry, nowMin?: number): number {
	const end = e.end ?? nowMin ?? e.start;
	return Math.max(0, end - e.start);
}

/** "t" + 6 base-36 characters. */
export function newId(rand: () => number = Math.random): string {
	let s = "t";
	for (let i = 0; i < 6; i++) s += "0123456789abcdefghijklmnopqrstuvwxyz"[Math.floor(rand() * 36) % 36];
	return s;
}

/** A stable id for a line written by hand with none: from its start and path. */
export function derivedId(start: number, path: string): string {
	let h = 2166136261;
	const s = `${start}|${path.toLowerCase()}`;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 16777619) >>> 0;
	}
	return "t" + (h % 2176782336).toString(36).padStart(6, "0").slice(-6);
}
