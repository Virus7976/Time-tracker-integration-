/**
 * The shared settings file, `Obsi/ObsiTime/ObsiTime.md`: the settings both devices agree on (front matter)
 * and the path tree (a table). Both the phone and the desktop edit it, by line: a key or a row at a time,
 * on a fresh read, so two devices rarely touch the same line.
 */
import { readFrontmatter, removeKey, setKey, yamlText, type Yaml } from "./frontmatter";
import { addDays, DAY, isYmd, parseHhmm, parseYmd, ymd } from "./time";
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
	/** `week-start`: mon | sun | sat. Where weeks begin in totals, goals and reviews. */
	weekStart: WeekStart;
	/**
	 * `day-starts`: "HH:MM" at which a new day begins, "00:00" by default. A night owl sets "04:00", so 01:30 still
	 * counts as the day before. Only grouping and "today" shift: entries stay under their calendar date in the notes.
	 */
	dayStarts: string;
	/** `awake-mon` … `awake-sun`: "HH:MM-HH:MM" for one weekday, over [awake]. May run past midnight. */
	awakeDays: Partial<Record<Weekday, string>>;
	/** `min-entry`: 1 | 2 | 5. Entries shorter than this many minutes are not kept. */
	minEntry: number;
	/** `rounding-scope`: totals | review | export | all. Where [rounding] applies. */
	roundingScope: RoundingScope;
	/** `break-after`: off | 60 | 90 | 120. Minutes of tracking with no gap before a break reminder; 0 = off. */
	breakAfter: number;
	/** `ask-details`: off | stop | evening. When to ask for an entry's note and tags. A path with Ask is asked at stop. */
	askDetails: AskDetails;
	/** `learn-from`: "YYYY-MM-DD", "" = all history (Fresh start). Usual times, suggestions and learned setup skip days before it. */
	learnFrom: string;
	/** `declined-offers`: ids of learned-setup offers declined on any device. */
	declinedOffers: string[];
	/** `offer-shown`: "YYYY-MM-DD" of the last day a learned-setup offer showed on any device, "" = never. */
	offerShown: string;
}

export type WeekStart = "mon" | "sun" | "sat";
export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type RoundingScope = "totals" | "review" | "export" | "all";
export type AskDetails = "off" | "stop" | "evening";

/** Weekday (Date.getDay(), 0 = Sunday) → its `awake-xxx` key part. */
export const WEEKDAYS: Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** The weekdays in the order the settings list them. */
export const AWAKE_DAYS: Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
/** `week-start` value → Date.getDay() of the first day. */
export const WEEK_START_OF: Record<WeekStart, number> = { mon: 1, sun: 0, sat: 6 };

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
	weekStart: "mon",
	dayStarts: "00:00",
	awakeDays: {},
	minEntry: 1,
	roundingScope: "totals",
	breakAfter: 0,
	askDetails: "evening",
	learnFrom: "",
	declinedOffers: [],
	offerShown: "",
};

/** Field → front matter key, in the order a new file lists them (the phone's order). The awake-xxx keys are apart. */
export const KEY_OF: Record<Exclude<keyof Shared, "awakeDays">, string> = {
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
	roundingScope: "rounding-scope",
	minEntry: "min-entry",
	listEntries: "list-entries",
	rating: "rating",
	ask: "ask",
	askDetails: "ask-details",
	mode: "mode",
	awake: "awake",
	learnFrom: "learn-from",
	declinedOffers: "declined-offers",
	offerShown: "offer-shown",
	weekStart: "week-start",
	dayStarts: "day-starts",
	breakAfter: "break-after",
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
		weekStart: pick(typeof f["week-start"] === "string" ? f["week-start"].trim().toLowerCase() : undefined, ["mon", "sun", "sat"] as const, d.weekStart),
		dayStarts: HHMM.test(str(f["day-starts"], "").trim()) ? str(f["day-starts"], "").trim() : d.dayStarts,
		awakeDays: awakeDaysOf(f),
		minEntry: num(f["min-entry"], d.minEntry, (n) => [1, 2, 5].includes(n)),
		roundingScope: pick(f["rounding-scope"], ["totals", "review", "export", "all"] as const, d.roundingScope),
		breakAfter: breakAfterOf(f["break-after"]),
		askDetails: pick(f["ask-details"], ["off", "stop", "evening"] as const, d.askDetails),
		learnFrom: ymdOrBlank(f["learn-from"]),
		declinedOffers: list(f["declined-offers"], []),
		offerShown: ymdOrBlank(f["offer-shown"]),
	};
}

const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;
const AWAKE_RE = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/;

function ymdOrBlank(v: Yaml | undefined): string {
	return typeof v === "string" && isYmd(v.trim()) ? v.trim() : "";
}

function breakAfterOf(v: Yaml | undefined): number {
	if (typeof v !== "string") return 0;
	const t = v.trim();
	if (/^(off|false|no|0)?$/i.test(t)) return 0;
	return num(t, 0, (n) => n === 60 || n === 90 || n === 120);
}

function awakeDaysOf(f: Record<string, Yaml>): Partial<Record<Weekday, string>> {
	const out: Partial<Record<Weekday, string>> = {};
	for (const day of AWAKE_DAYS) {
		const v = f["awake-" + day];
		if (typeof v === "string" && AWAKE_RE.test(v.trim())) out[day] = v.trim();
	}
	return out;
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

/** A setting's value as written: break-after 0 is "off". */
function valueOf<K extends keyof Shared>(field: K, value: Shared[K]): string | number | boolean | string[] | Record<string, string> {
	if (field === "breakAfter") return (value as number) > 0 ? (value as number) : "off";
	return value as string | number | boolean | string[] | Record<string, string>;
}

/**
 * Sets one setting by line. Returns true when the text changed. "awakeDays" sets each `awake-xxx` key whose hours
 * changed and removes the ones that now have none; a weekday that reads the same is left alone.
 */
export function setShared<K extends keyof Shared>(l: Lines, field: K, value: Shared[K]): boolean {
	if (field === "awakeDays") {
		const now = awakeDaysOf(readFrontmatter(l));
		const next = value as Partial<Record<Weekday, string>>;
		let changed = false;
		for (const day of AWAKE_DAYS) {
			const v = (next[day] ?? "").trim();
			if (v === (now[day] ?? "")) continue;
			changed = (v ? setKey(l, "awake-" + day, yamlText(v)) : removeKey(l, "awake-" + day)) || changed;
		}
		return changed;
	}
	return setKey(l, KEY_OF[field as Exclude<keyof Shared, "awakeDays">], yamlText(valueOf(field, value)));
}

/** A new settings file with every setting written out, so people can see and change them. */
export function newSharedFile(s: Shared = DEFAULT_SHARED): string {
	const lines = ["---"];
	for (const k of Object.keys(KEY_OF) as Exclude<keyof Shared, "awakeDays">[]) lines.push(`${KEY_OF[k]}: ${yamlText(valueOf(k, s[k]))}`);
	lines.push("tags: [hours-settings]", "---", TABLE_HEAD.join(" | ").replace(/^/, "| ") + " |", "| ---- | ------ | ---- | -------- | --------- |", "");
	return lines.join("\n");
}

// ---------------------------------------------------------------- The path table

const TABLE_HEAD = ["Path", "Colour", "Goal", "Keywords", "Old names"];
const COLS: Record<string, keyof PathRow> = {
	path: "path", colour: "colour", color: "colour", goal: "goal", keywords: "keywords", "old names": "aliases", archived: "archived",
	"off the clock": "offClock", "off-the-clock": "offClock", "off clock": "offClock", "off-clock": "offClock", offclock: "offClock",
	alongside: "alongside", rate: "rate", ask: "ask", "counts for": "countsFor",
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
		else if (k === "alongside") r.alongside = YES_CELL.test(v);
		else if (k === "rate") r.rate = rateOf(v);
		else if (k === "ask") r.ask = YES_CELL.test(v);
		else if (k === "countsFor") r.countsFor = v.split(/\s*[,;]\s*/).map(cleanPath).filter(Boolean);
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
			case "alongside": return r.alongside === undefined ? (old[i] ?? "") : r.alongside ? "yes" : "";
			case "rate": return r.rate === undefined ? (old[i] ?? "") : rateText(r.rate);
			case "ask": return r.ask === undefined ? (old[i] ?? "") : r.ask ? "yes" : "";
			case "countsFor": return r.countsFor === undefined ? (old[i] ?? "") : esc(r.countsFor.join(", "));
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
	if (row.alongside && !t.cols.includes("alongside")) t = addColumn(l, t, "Alongside");
	if (row.rate !== undefined && row.rate !== null && !t.cols.includes("rate")) t = addColumn(l, t, "Rate");
	if (row.ask && !t.cols.includes("ask")) t = addColumn(l, t, "Ask");
	if (row.countsFor?.length && !t.cols.includes("countsFor")) t = addColumn(l, t, "Counts for");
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

/** Adds a column at the end of the table: its head, its rule and an empty cell on every row (as the phone does). */
function addColumn(l: Lines, t: Table, name: string): Table {
	l.lines[t.head] = l.lines[t.head].replace(/\s*\|?\s*$/, "") + ` | ${name} |`;
	l.lines[t.head + 1] = l.lines[t.head + 1].replace(/\s*\|?\s*$/, "") + " | " + "-".repeat(Math.max(3, name.length)) + " |";
	for (let i = t.first; i <= t.last; i++) l.lines[i] = l.lines[i].replace(/\s*\|?\s*$/, "") + " |  |";
	return findTable(l)!;
}

const YES_CELL = /^(yes|true|x|archived|✓)$/i;

/** A "Rate" cell: a number of zero or more ("25", "12.5", "12,5", "$25"); anything else is no rate. */
export function rateOf(v: string): number | null {
	const t = v.trim().replace(/^\$/, "").replace(/,/g, ".").trim();
	if (!t || !/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return null;
	const n = Number(t);
	return Number.isFinite(n) && n >= 0 ? n : null;
}

export function rateText(r: number | null | undefined): string {
	return r === null || r === undefined ? "" : String(r);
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

// ---------------------------------------------------------------- Setup keys (TimeSettings helpers)

/** Date.getDay() of the first day of the week. */
export function weekStartDay(s: Pick<Shared, "weekStart">): number {
	return WEEK_START_OF[s.weekStart] ?? 1;
}

/** [dayStarts] as minutes after midnight (240 for "04:00"); 0 when unreadable. */
export function dayStartMinute(s: Pick<Shared, "dayStarts">): number {
	return parseHhmm(s.dayStarts) ?? 0;
}

/**
 * The day a moment belongs to, with `day-starts`: at "04:00", 2027-03-14 01:30 belongs to 2027-03-13. Wall-clock
 * based, so a DST change never moves the boundary. For grouping and "today" only.
 */
export function logicalDate(s: Pick<Shared, "dayStarts">, date: string, minute: number): string {
	return minute < dayStartMinute(s) ? addDays(date, -1) : date;
}

/** [logicalDate] for a local Date. */
export function logicalDay(s: Pick<Shared, "dayStarts">, d: Date): string {
	return logicalDate(s, ymd(d), d.getHours() * 60 + d.getMinutes());
}

/** "06:30-22:30" as minutes [start, end]; end below start runs past midnight. A bad value means all day. */
export function awakeMinutes(text: string): [number, number] {
	const p = (text ?? "").split("-").map((x) => x.trim());
	const a = p[0] !== undefined ? parseHhmm(p[0]) : null;
	const b = p[1] !== undefined ? parseHhmm(p[1]) : null;
	return a === null || b === null ? [0, DAY] : [a, b];
}

/** The awake hours text for a date: its weekday's `awake-xxx` when set, else `awake`. */
export function awakeOn(s: Pick<Shared, "awake" | "awakeDays">, date: string): string {
	const d = parseYmd(date);
	return (d && s.awakeDays[WEEKDAYS[d.getDay()]]) || s.awake;
}

export function awakeRange(s: Pick<Shared, "awake" | "awakeDays">, date: string): [number, number] {
	return awakeMinutes(awakeOn(s, date));
}

/**
 * True when a minute of a date is inside the awake hours. Minutes after midnight that a wrapped range of the day
 * before reaches (Friday "08:00-01:00" at Saturday 00:30) count as awake. With no weekday overrides this is the
 * old single-range rule.
 */
export function isAwakeAt(s: Pick<Shared, "awake" | "awakeDays">, date: string, minute: number): boolean {
	if (!isYmd(date)) {
		const [a, b] = awakeMinutes(s.awake);
		return a <= b ? minute >= a && minute < b : minute >= a || minute < b;
	}
	const [a, b] = awakeRange(s, date);
	const today = a <= b ? minute >= a && minute < b : minute >= a;
	const [pa, pb] = awakeRange(s, addDays(date, -1));
	return today || (pa > pb && minute < pb);
}

/** Minutes before a break reminder, or null when `break-after` is off. */
export function breakAfterMinutes(s: Pick<Shared, "breakAfter">): number | null {
	return s.breakAfter > 0 ? s.breakAfter : null;
}

/** True when `rounding` applies in a place ("totals", "review" or "export"). */
export function roundsIn(s: Pick<Shared, "roundingScope">, place: "totals" | "review" | "export"): boolean {
	return s.roundingScope === "all" || s.roundingScope === place;
}

/** The rounding step for a place: `rounding` when the scope covers it, else 1 (exact). */
export function roundingIn(s: Pick<Shared, "roundingScope" | "rounding">, place: "totals" | "review" | "export"): number {
	return roundsIn(s, place) ? s.rounding : 1;
}

/** The fewest minutes a finished run must have to be kept: `min-entry`, never below 1. */
export function minKeep(s: Pick<Shared, "minEntry">): number {
	return Math.max(1, s.minEntry || 1);
}

/** True when learning may use a date: no `learn-from`, or the date on or after it. An unreadable date only with none. */
export function learnsFrom(s: Pick<Shared, "learnFrom">, date: string): boolean {
	if (!s.learnFrom) return true;
	if (!isYmd(date)) return false;
	return date >= s.learnFrom;
}

/** True when no learned offer has been shown today yet (on any device). */
export function mayOffer(s: Pick<Shared, "offerShown">, today: string): boolean {
	return s.offerShown !== today;
}

// ---------------------------------------------------------------- Declined offers

/**
 * An offer id as stored in `declined-offers`: lower case, spaces and list characters turned into "-", so it fits
 * a YAML flow list. "Off the clock:Body/Sleep" → "off-the-clock:body/sleep".
 */
export function offerId(id: string): string {
	return id.trim().toLowerCase().replace(/[\s,[\]{}#"']+/g, "-").replace(/^-+|-+$/g, "");
}

/** The list with an id declined (added once, cleaned). Other entries stay as written, in order. */
export function declineOffer(entries: string[], id: string): string[] {
	const k = offerId(id);
	if (!k || entries.some((e) => offerId(e) === k)) return entries;
	return [...entries, k];
}

/** The list without an id, so the offer may come again. */
export function undeclineOffer(entries: string[], id: string): string[] {
	const k = offerId(id);
	return entries.filter((e) => offerId(e) !== k);
}

/** True when the offer was declined on some device. */
export function hasDeclined(s: Pick<Shared, "declinedOffers">, id: string): boolean {
	const k = offerId(id);
	return !!k && s.declinedOffers.some((e) => offerId(e) === k);
}

// ---------------------------------------------------------------- Days off

/**
 * The first and last day of a `days-off` entry: "2026-12-25" is that one day, "2027-01-02..2027-01-09" is every day
 * from the first to the last, both in. Null for an unreadable entry or one that ends before it starts.
 */
export function dayOffSpan(entry: string): [string, string] | null {
	const t = entry.trim();
	const i = t.indexOf("..");
	if (i < 0) return isYmd(t) ? [t, t] : null;
	const a = t.slice(0, i).trim(), b = t.slice(i + 2).trim();
	if (!isYmd(a) || !isYmd(b) || b < a) return null;
	return [a, b];
}

/** Every day off in the entries, ranges expanded. */
export function expandDaysOff(entries: string[]): Set<string> {
	const out = new Set<string>();
	for (const e of entries) {
		const span = dayOffSpan(e);
		if (!span) continue;
		for (let d = span[0]; d <= span[1]; d = addDays(d, 1)) out.add(d);
	}
	return out;
}

/** True when a date is a day off: inside a range, or written exactly so. */
export function isDayOff(s: Pick<Shared, "daysOff">, date: string): boolean {
	return s.daysOff.some((e) => {
		if (e.trim() === date) return true;
		const span = dayOffSpan(e);
		return !!span && date >= span[0] && date <= span[1];
	});
}

const spanText = (a: string, b: string) => (a === b ? a : `${a}..${b}`);

/**
 * The entries with a date made a day off or a work day. Turning on adds the date (once). Turning off removes a
 * single date, or splits a range around it. Other entries stay as written, in order; a new single date is sorted in
 * when the list was sorted.
 */
export function setDayOff(entries: string[], date: string, off: boolean): string[] {
	if (off) {
		if (entries.some((e) => e.trim() === date) || (isYmd(date) && expandDaysOff(entries).has(date))) return entries;
		const out = [...entries, date];
		const sorted = [...entries].sort();
		return entries.every((e, i) => e === sorted[i]) ? out.sort() : out;
	}
	const out: string[] = [];
	for (const e of entries) {
		if (e.trim() === date) continue;
		const span = dayOffSpan(e);
		if (!isYmd(date) || !span || date < span[0] || date > span[1]) {
			out.push(e);
			continue;
		}
		if (span[0] < date) out.push(spanText(span[0], addDays(date, -1)));
		if (date < span[1]) out.push(spanText(addDays(date, 1), span[1]));
	}
	return out;
}

/** A range of days off from `from` to `to` (both in), added as one entry unless every day is off already. */
export function addDaysOffRange(entries: string[], from: string, to: string): string[] {
	if (!isYmd(from) || !isYmd(to)) return entries;
	const [a, b] = from <= to ? [from, to] : [to, from];
	if (a === b) return setDayOff(entries, a, true);
	const have = expandDaysOff(entries);
	let all = true;
	for (let d = a; d <= b; d = addDays(d, 1)) if (!have.has(d)) all = false;
	return all ? entries : [...entries, spanText(a, b)];
}
