/**
 * The shared settings file, `Obsi/ObsiTime/ObsiTime.md`: the settings both devices agree on (front matter)
 * and the path tree (a table). Both the phone and the desktop edit it, by line: a key or a row at a time,
 * on a fresh read, so two devices rarely touch the same line.
 */
import { readFrontmatter, setKey, yamlText, type Yaml } from "./frontmatter";
import { cleanDevice } from "./doc";
import { cleanPath, keyOf, normColour, type PathRow } from "./paths";
import type { KeyName } from "./day";
import { Lines } from "./text";

export const SHARED_PATH = "Obsi/ObsiTime/ObsiTime.md";

export type StorageMode = "daily-note" | "month" | "year";
export type RatingScale = "faces" | "stars" | "off";

export interface Shared {
	storage: StorageMode;
	/** Folder of month and year files. */
	folder: string;
	monthName: string;
	yearName: string;
	/** Daily note overrides; empty = read from Obsidian's daily notes or Periodic Notes. */
	dailyFolder: string;
	dailyFormat: string;
	dailyTemplate: string;
	dailyHeading: string;
	createDaily: boolean;
	totals: boolean;
	totalsWriter: string;
	keyPrefix: string;
	keyDepth: number;
	keys: KeyName[];
	rounding: number;
	listEntries: boolean;
	rating: RatingScale;
	/** "every-stop" | "over-<n>-min" | "end-of-day" | "never". */
	ask: string;
	mode: string;
	awake: string;
	daysOff: string[];
	devices: Record<string, string>;
	/** Colours of tags, by tag in lower case: { physics: "#4c7bd9" }. */
	tagColours: Record<string, string>;
	/** "HH:MM" from which "Rate the day" shows and asks, on the phone and the desktop. */
	rateAt: string;
}

export const DEFAULT_SHARED: Shared = {
	storage: "daily-note",
	folder: "Obsi/ObsiTime",
	monthName: "YYYY-MM",
	yearName: "YYYY",
	dailyFolder: "",
	dailyFormat: "",
	dailyTemplate: "",
	dailyHeading: "Time",
	createDaily: true,
	totals: true,
	totalsWriter: "phone",
	keyPrefix: "time-",
	keyDepth: 1,
	keys: ["total", "untracked", "good", "rating", "paths"],
	rounding: 1,
	listEntries: true,
	rating: "faces",
	ask: "over-10-min",
	mode: "every-minute",
	awake: "06:30-22:30",
	daysOff: [],
	devices: {},
	tagColours: {},
	rateAt: "20:00",
};

/** Field → front matter key. */
export const KEY_OF: Record<keyof Shared, string> = {
	storage: "storage",
	folder: "folder",
	monthName: "month-name",
	yearName: "year-name",
	dailyFolder: "daily-folder",
	dailyFormat: "daily-format",
	dailyTemplate: "daily-template",
	dailyHeading: "daily-heading",
	createDaily: "create-daily",
	totals: "totals",
	totalsWriter: "totals-writer",
	keyPrefix: "key-prefix",
	keyDepth: "key-depth",
	keys: "keys",
	rounding: "rounding",
	listEntries: "list-entries",
	rating: "rating",
	ask: "ask",
	mode: "mode",
	awake: "awake",
	daysOff: "days-off",
	devices: "devices",
	tagColours: "tag-colours",
	rateAt: "rate-at",
};

const ALL_KEYS: KeyName[] = ["total", "untracked", "good", "rating", "paths"];

const str = (v: Yaml | undefined, d: string) => (typeof v === "string" ? v : d);
const bool = (v: Yaml | undefined, d: boolean) => (typeof v === "string" ? /^(true|yes|on)$/i.test(v) ? true : /^(false|no|off)$/i.test(v) ? false : d : d);
const num = (v: Yaml | undefined, d: number, ok: (n: number) => boolean) => {
	const n = typeof v === "string" ? Number(v) : NaN;
	return Number.isFinite(n) && ok(n) ? n : d;
};
const list = (v: Yaml | undefined, d: string[]) => (Array.isArray(v) ? v : typeof v === "string" && v.trim() ? v.split(",").map((x) => x.trim()).filter(Boolean) : d);
const pick = <T extends string>(v: Yaml | undefined, choices: readonly T[], d: T) => (typeof v === "string" && (choices as readonly string[]).includes(v) ? (v as T) : d);

/** Reads the settings; anything missing or wrong falls back to its default. */
export function readShared(text: string): Shared {
	const f = readFrontmatter(text);
	const d = DEFAULT_SHARED;
	const keys = list(f["keys"], d.keys).filter((k): k is KeyName => (ALL_KEYS as string[]).includes(k));
	const ask = str(f["ask"], d.ask);
	return {
		storage: pick(f["storage"], ["daily-note", "month", "year"] as const, d.storage),
		folder: cleanFolder(str(f["folder"], d.folder)) || d.folder,
		monthName: str(f["month-name"], d.monthName) || d.monthName,
		yearName: str(f["year-name"], d.yearName) || d.yearName,
		dailyFolder: cleanFolder(str(f["daily-folder"], "")),
		dailyFormat: str(f["daily-format"], ""),
		dailyTemplate: str(f["daily-template"], ""),
		dailyHeading: str(f["daily-heading"], d.dailyHeading).trim() || d.dailyHeading,
		createDaily: bool(f["create-daily"], d.createDaily),
		totals: bool(f["totals"], d.totals),
		totalsWriter: str(f["totals-writer"], d.totalsWriter).trim().toLowerCase() || d.totalsWriter,
		keyPrefix: str(f["key-prefix"], d.keyPrefix),
		keyDepth: num(f["key-depth"], d.keyDepth, (n) => Number.isInteger(n) && n >= 1 && n <= 6),
		keys: f["keys"] === undefined ? d.keys : keys,
		rounding: num(f["rounding"], d.rounding, (n) => [1, 5, 15].includes(n)),
		listEntries: bool(f["list-entries"], d.listEntries),
		rating: pick(f["rating"], ["faces", "stars", "off"] as const, d.rating),
		ask: /^(every-stop|end-of-day|never|over-\d+-min)$/.test(ask) ? ask : d.ask,
		mode: pick(f["mode"], ["every-minute", "normal"] as const, "every-minute"),
		awake: str(f["awake"], d.awake),
		daysOff: list(f["days-off"], []),
		devices: typeof f["devices"] === "object" && !Array.isArray(f["devices"]) ? { ...f["devices"] } : {},
		tagColours: tagColoursOf(f["tag-colours"]),
		rateAt: /^([01]?\d|2[0-3]):[0-5]\d$/.test(str(f["rate-at"], "").trim()) ? str(f["rate-at"], "").trim() : d.rateAt,
	};
}

/** Tag colours from the front matter: tag names in lower case, colours as #rrggbb; anything else dropped. */
function tagColoursOf(v: Yaml | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	if (!v || typeof v !== "object" || Array.isArray(v)) return out;
	for (const [k, c] of Object.entries(v)) {
		const tag = k.trim().replace(/^#/, "").toLowerCase();
		const hex = typeof c === "string" ? normColour(c) : "";
		if (tag && hex) out[tag] = hex;
	}
	return out;
}

export function cleanFolder(p: string): string {
	return p.replace(/\\/g, "/").split("/").map((s) => s.trim()).filter((s) => s && s !== "." && s !== "..").join("/");
}

/**
 * The device that writes the front matter totals, so exactly one does. A device is "seen" once it has put
 * its name in `devices` (each device records itself there when it starts and the settings file exists).
 * - The named writer (`totals-writer`) when it has been seen.
 * - Else the first seen device by name, so the default "phone" never stops totals in a vault with no phone.
 * - Else "" (no device seen yet, so no settings file): whichever device runs writes them.
 * The ObsiTime phone app must use the same rule.
 */
export function totalsWriterOf(s: Pick<Shared, "totalsWriter" | "devices">): string {
	const named = cleanDevice(s.totalsWriter);
	const seen = Object.keys(s.devices).map(cleanDevice).sort();
	return seen.includes(named) ? named : seen[0] ?? "";
}

/** Minutes from "over-10-min" (0 = every stop, Infinity = never ask at stop). */
export function askAfter(ask: string): number {
	if (ask === "every-stop") return 0;
	const m = /^over-(\d+)-min$/.exec(ask);
	if (m) return +m[1];
	return Infinity;
}

/** Sets one setting by line. Returns true when the text changed. */
export function setShared<K extends keyof Shared>(l: Lines, field: K, value: Shared[K]): boolean {
	return setKey(l, KEY_OF[field], yamlText(value));
}

/** A new settings file with every setting written out, so people can see and change them. */
export function newSharedFile(s: Shared = DEFAULT_SHARED): string {
	const lines = ["---"];
	for (const k of Object.keys(KEY_OF) as (keyof Shared)[]) lines.push(`${KEY_OF[k]}: ${yamlText(s[k])}`);
	lines.push("tags: [hours-settings]", "---", TABLE_HEAD.join(" | ").replace(/^/, "| ") + " |", "| ---- | ------ | ---- | -------- | --------- |", "");
	return lines.join("\n");
}

// ---------------------------------------------------------------- The path table

const TABLE_HEAD = ["Path", "Colour", "Goal", "Keywords", "Old names"];
const COLS: Record<string, keyof PathRow> = {
	path: "path", colour: "colour", color: "colour", goal: "goal", keywords: "keywords", "old names": "aliases", archived: "archived",
	"off the clock": "offClock", "off-the-clock": "offClock", "off clock": "offClock", "off-clock": "offClock", offclock: "offClock",
};
/** The Off the clock column's name, as the phone writes it too. */
const OFF_CLOCK_HEAD = "Off the clock";

function cells(line: string): string[] {
	let t = line.trim();
	if (t.startsWith("|")) t = t.slice(1);
	if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
	const out: string[] = [];
	let cur = "";
	for (let i = 0; i < t.length; i++) {
		if (t[i] === "\\" && t[i + 1] === "|") {
			cur += "|";
			i++;
		} else if (t[i] === "|") {
			out.push(cur.trim());
			cur = "";
		} else cur += t[i];
	}
	out.push(cur.trim());
	return out;
}

interface Table {
	head: number;
	cols: (keyof PathRow | null)[];
	/** First and last row lines (last < first when there are no rows). */
	first: number;
	last: number;
}

function findTable(l: Lines): Table | null {
	for (let i = 0; i < l.length - 1; i++) {
		if (!/^\s*\|/.test(l.lines[i])) continue;
		const head = cells(l.lines[i]).map((c) => COLS[c.toLowerCase()] ?? null);
		if (!head.includes("path") || !/^\s*\|?\s*:?-{2,}/.test(l.lines[i + 1])) continue;
		let last = i + 1;
		while (last + 1 < l.length && /^\s*\|/.test(l.lines[last + 1])) last++;
		return { head: i, cols: head, first: i + 2, last };
	}
	return null;
}

function rowOf(line: string, cols: (keyof PathRow | null)[]): PathRow | null {
	const c = cells(line);
	const r: PathRow = { path: "", colour: "", goal: "", keywords: [], aliases: [], archived: false };
	cols.forEach((k, i) => {
		const v = (c[i] ?? "").trim();
		if (k === "path") r.path = cleanPath(v);
		else if (k === "colour") r.colour = normColour(v);
		else if (k === "goal") r.goal = v;
		else if (k === "keywords") r.keywords = v.split(/[\s,]+/).filter(Boolean);
		else if (k === "aliases") r.aliases = v.split(/\s*[,;]\s*/).map(cleanPath).filter(Boolean);
		else if (k === "archived") r.archived = /^(yes|true|x|archived|✓)$/i.test(v);
		else if (k === "offClock") r.offClock = /^(yes|true|on|x|off|✓)$/i.test(v) ? true : /^(no|false|counts?)$/i.test(v) ? false : null;
	});
	return r.path ? r : null;
}

export function readRows(text: string | Lines): PathRow[] {
	const l = typeof text === "string" ? new Lines(text) : text;
	const t = findTable(l);
	if (!t) return [];
	const out: PathRow[] = [];
	const seen = new Set<string>();
	for (let i = t.first; i <= t.last; i++) {
		const r = rowOf(l.lines[i], t.cols);
		if (r && !seen.has(keyOf(r.path))) {
			seen.add(keyOf(r.path));
			out.push(r);
		}
	}
	return out;
}

const esc = (s: string) => s.replace(/\|/g, "\\|");

function rowText(r: PathRow, cols: (keyof PathRow | null)[], old: string[]): string {
	const out = cols.map((k, i) => {
		switch (k) {
			case "path": return esc(r.path);
			case "colour": return r.colour;
			case "goal": return esc(r.goal);
			case "keywords": return esc(r.keywords.join(" "));
			case "aliases": return esc(r.aliases.join(", "));
			case "archived": return r.archived ? "yes" : "";
			// Undefined: the row came from somewhere that does not know the column; the cell stays as it was.
			case "offClock": return r.offClock === undefined ? (old[i] ?? "") : r.offClock === true ? "yes" : r.offClock === false ? "no" : "";
			default: return old[i] ?? "";
		}
	});
	return "| " + out.join(" | ") + " |";
}

/**
 * Writes one row (matched by path, any case): replaces it or adds it at the end of the table. Adds the
 * table when there is none, and an "Archived" column only when a row is archived.
 */
export function setRow(l: Lines, row: PathRow): void {
	let t = findTable(l);
	if (!t) {
		let n = l.length;
		// Above the first heading (the phone's "## Auto track" table lives under one), never inside its section.
		const heading = l.lines.findIndex((x, i) => i > 0 && /^#{1,6}\s/.test(x) && !inFrontMatter(l, i));
		if (heading > 0) n = heading;
		while (n > 0 && l.lines[n - 1].trim() === "") n--;
		l.insert(n, ...(n > 0 && l.lines[n - 1] !== "---" ? [""] : []), "| " + TABLE_HEAD.join(" | ") + " |", "| ---- | ------ | ---- | -------- | --------- |");
		t = findTable(l)!;
	}
	if (row.archived && !t.cols.includes("archived")) {
		l.lines[t.head] = l.lines[t.head].replace(/\s*\|?\s*$/, "") + " | Archived |";
		l.lines[t.head + 1] = l.lines[t.head + 1].replace(/\s*\|?\s*$/, "") + " | -------- |";
		for (let i = t.first; i <= t.last; i++) l.lines[i] = l.lines[i].replace(/\s*\|?\s*$/, "") + " |  |";
		t = findTable(l)!;
	}
	if (typeof row.offClock === "boolean" && !t.cols.includes("offClock")) {
		l.lines[t.head] = l.lines[t.head].replace(/\s*\|?\s*$/, "") + ` | ${OFF_CLOCK_HEAD} |`;
		l.lines[t.head + 1] = l.lines[t.head + 1].replace(/\s*\|?\s*$/, "") + " | --- |";
		for (let i = t.first; i <= t.last; i++) l.lines[i] = l.lines[i].replace(/\s*\|?\s*$/, "") + " |  |";
		t = findTable(l)!;
	}
	for (let i = t.first; i <= t.last; i++) {
		const r = rowOf(l.lines[i], t.cols);
		if (r && keyOf(r.path) === keyOf(row.path)) {
			const next = rowText(row, t.cols, cells(l.lines[i]));
			if (next !== l.lines[i]) l.lines[i] = next;
			return;
		}
	}
	l.insert(t.last + 1, rowText(row, t.cols, []));
}

/** True when line i is inside the front matter at the top. */
function inFrontMatter(l: Lines, i: number): boolean {
	if (l.lines[0]?.trim() !== "---") return false;
	const end = l.lines.findIndex((x, k) => k > 0 && x.trim() === "---");
	return end < 0 || i <= end;
}

/** Removes a row by path. */
export function removeRow(l: Lines, path: string): boolean {
	const t = findTable(l);
	if (!t) return false;
	for (let i = t.first; i <= t.last; i++) {
		const r = rowOf(l.lines[i], t.cols);
		if (r && keyOf(r.path) === keyOf(path)) {
			l.remove(i);
			return true;
		}
	}
	return false;
}

export function emptyRow(path: string): PathRow {
	return { path: cleanPath(path), colour: "", goal: "", keywords: [], aliases: [], archived: false };
}

/** The minute of the day "Rate the day" starts: "20:00" is 1200. */
export function rateMinute(s: Shared): number {
	const [h, m] = s.rateAt.split(":").map(Number);
	return (h ?? 20) * 60 + (m ?? 0);
}
