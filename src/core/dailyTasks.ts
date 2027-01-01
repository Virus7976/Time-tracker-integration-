/**
 * Daily tasks: the bottom of the pyramid, a small thing to get done on the days it is due (make bed, 20 minutes of
 * reading). A line-for-line port of ObsiTime's DailyTasks.kt (Repeat, DailyTask, TaskText, DailyTasks), with the
 * same vectors (daily-tasks-vectors.json), so the phone and the desktop read and write the same bytes.
 *
 * Dates are "YYYY-MM-DD" strings. Weekdays are numbered as java.time's DayOfWeek: 1 Monday ... 7 Sunday.
 */
import { Lines } from "./text";
import { cleanPath } from "./paths";
import { daysBetween, parseYmd, ymd } from "./time";

// ------------------------------------------------------------ Regex helpers

const globals = new WeakMap<RegExp, RegExp>();

/** The same regex with the g flag, for replace and matchAll. */
export function g(re: RegExp): RegExp {
	let out = globals.get(re);
	if (!out) {
		out = re.flags.includes("g") ? re : new RegExp(re.source, re.flags + "g");
		globals.set(re, out);
	}
	return out;
}

/** Kotlin's Regex.replace: every match replaced. */
export function replaceAll(s: string, re: RegExp, by: string): string {
	return s.replace(g(re), by);
}

/** Kotlin's isBlank. */
export const isBlank = (s: string) => s.trim() === "";

/** "2026-12-31" for a real date, else null. */
export function ymdOf(s: string): string | null {
	const d = parseYmd(s);
	return d ? ymd(d) : null;
}

/** The weekday of a date: 1 Monday ... 7 Sunday. */
export function dayOfWeek(date: string): number {
	const [y, m, d] = date.split("-").map(Number);
	return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
}

// ------------------------------------------------------------ Repeat

/**
 * How often a daily task comes due, in the words of the Obsidian Tasks plugin's `🔁` field. Only the subset a
 * daily list needs is read: `every day`, `every N days`, `every weekday`, `every week on Monday, Wednesday`.
 * Anything else is kept as written (other) and is never due, so a rule we cannot read never nags.
 */
export type Repeat =
	/** Every n days counted from the task's start date (`➕`); n = 1 is every day. */
	| { kind: "days"; n: number }
	/** On these weekdays (1 Monday ... 7 Sunday, sorted). Monday to Friday reads and writes as "every weekday". */
	| { kind: "weekdays"; days: number[] }
	/** A rule we cannot read, kept as written. Never due. */
	| { kind: "other"; raw: string };

const sortedDays = (days: Iterable<number>) => [...new Set(days)].sort((a, b) => a - b);

export const Repeat = {
	days: (n: number): Repeat => ({ kind: "days", n }),
	weekdays: (days: Iterable<number>): Repeat => ({ kind: "weekdays", days: sortedDays(days) }),
	other: (raw: string): Repeat => ({ kind: "other", raw }),
	EVERY_DAY: { kind: "days", n: 1 } as Repeat,
	WEEKDAYS: [1, 2, 3, 4, 5] as readonly number[],

	/** Kotlin's data class equality (weekdays compare as sets). */
	same(a: Repeat, b: Repeat): boolean {
		if (a.kind === "days" && b.kind === "days") return a.n === b.n;
		if (a.kind === "weekdays" && b.kind === "weekdays") return sameList(sortedDays(a.days), sortedDays(b.days));
		if (a.kind === "other" && b.kind === "other") return a.raw === b.raw;
		return false;
	},

	/** The rule as the Tasks plugin writes it. */
	text(r: Repeat): string {
		switch (r.kind) {
			case "days":
				return r.n <= 1 ? "every day" : `every ${r.n} days`;
			case "weekdays": {
				const days = sortedDays(r.days);
				return sameList(days, Repeat.WEEKDAYS) ? "every weekday" : "every week on " + days.map((d) => dayName(d)).join(", ");
			}
			case "other":
				return r.raw;
		}
	},
};

function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
	return a.length === b.length && a.every((x, i) => x === b[i]);
}

// ------------------------------------------------------------ DailyTask

/**
 * The bottom of the pyramid: a small thing to get done on the days it is due (make bed, 20 minutes of reading).
 * Done or not done; it never writes time. With minutes it ticks itself once that much time is tracked on path.
 */
export interface DailyTask {
	name: string;
	/** Optional path it belongs to ("School/Math"), "" for none. */
	path: string;
	repeat: Repeat;
	/** `⏱ 20m`: ticks itself after this many minutes tracked on path that day; 0 = tick by hand only. */
	minutes: number;
	/** `⏸`: kept but never due. */
	paused: boolean;
	/** `(was Old name)`: earlier names, so instances in older notes still count. */
	was: string[];
	/** `➕ YYYY-MM-DD`: not due before it; the day "every N days" counts from. */
	start: string | null;
	/** Tasks fields we do not use (`📅 …`, `⏫`, `[priority:: high]`, `^id`), kept as written, in order. */
	extra: string[];
}

/** A task with Kotlin's defaults for what is not given. */
export function dailyTask(name: string, o: Partial<Omit<DailyTask, "name">> = {}): DailyTask {
	return { name, path: "", repeat: Repeat.EVERY_DAY, minutes: 0, paused: false, was: [], start: null, extra: [], ...o };
}

/** Kotlin's data class equality. */
export function sameTask(a: DailyTask | null | undefined, b: DailyTask | null | undefined): boolean {
	if (!a || !b) return a === b;
	return a.name === b.name && a.path === b.path && Repeat.same(a.repeat, b.repeat) && a.minutes === b.minutes && a.paused === b.paused &&
		sameList(a.was, b.was) && a.start === b.start && sameList(a.extra, b.extra);
}

const sameTasks = (a: DailyTask[], b: DailyTask[]) => a.length === b.length && a.every((t, i) => sameTask(t, b[i]));

// ------------------------------------------------------------ TaskText

/** Whitespace as Java's `\s` sees it (ASCII only), as the Kotlin regexes have it. */
const S = String.raw`[ \t\n\x0B\f\r]`;
const SIG = "📅|⏳|🛫|➕|✅|❌|🏁|🆔|⛔|🔺|⏫|🔼|🔽|⏬|⏱|⏸|🔁";

/**
 * Field patterns shared by the daily task definitions, the daily note block and aim steps. The Tasks plugin's emoji
 * signifiers and Dataview `[key:: value]` / `(key:: value)` fields, read anywhere in a line.
 */
export const TaskText = {
	/** A Tasks list item: 1 prefix up to "[", 2 the box character, 3 "]" and the spaces after it, 4 the rest. */
	LINE: /^([ \t>]*(?:[-*+]|\d+[.)])[ \t]+\[)([^\]])(\][ \t]+)(.*)$/u,
	BULLET: /^([ \t]*[-*+][ \t]+)(.*)$/u,
	BOX: /^\[[^\]]\][ \t]+/u,

	DV: /[ \t]*([[(])[ \t]*(\w[\w -]*?)[ \t]*::[ \t]*([^\])]*?)[ \t]*[\])]/u,
	REPEAT: new RegExp(String.raw`[ \t]*🔁\uFE0F?[ \t]*((?:(?!${SIG}|\*\*|\([ \t]*was[ \t]|\[[^\]]*::|\([^)]*::|[ \t]#|[ \t]+\^[A-Za-z0-9-]+[ \t]*$).)*)`, "iu"),
	PATH: /[ \t]*\*\*([^*]+?)\*\*/u,
	WAS: /[ \t]*\([ \t]*was[ \t]+([^)]*?)[ \t]*\)/iu,
	MINUTES: /[ \t]*⏱\uFE0F?[ \t]*(?:(\d+)[ \t]*h(?:ours?|rs?)?(?!\w))?[ \t]*(?:(\d+)[ \t]*(?:(?:m|mins?|minutes?)(?!\w))?)?/u,
	PAUSED: /[ \t]*⏸\uFE0F?/u,
	START: /[ \t]*➕\uFE0F?[ \t]*(\d{4}-\d{2}-\d{2})/u,
	DATE_FIELD: /[ \t]*(?:📅|⏳|🛫|➕|✅|❌)\uFE0F?[ \t]*\d{4}-\d{2}-\d{2}/u,
	OTHER_FIELD: /[ \t]*(?:(?:🔺|⏫|🔼|🔽|⏬)\uFE0F?|🆔\uFE0F?[ \t]*[\w-]+|⛔\uFE0F?[ \t]*[\w-]+(?:[ \t]*,[ \t]*[\w-]+)*|🏁\uFE0F?[ \t]*\w+)/u,
	BLOCK_ID: /[ \t]+\^[A-Za-z0-9-]+[ \t]*$/u,
	TAG: new RegExp(String.raw`(^|[ \t])#[^ \t\n\x0B\f\r#]+`, "u"),
	SPACES: new RegExp(S + "+", "u"),

	/** A done or skipped date in either format: `✅ d`, `❌ d`, `[completion:: d]`, `[cancelled:: d]`. */
	STATE: /[ \t]*(?:(?:✅|❌)\uFE0F?[ \t]*\d{4}-\d{2}-\d{2}|[[(][ \t]*(?:completion|cancelled)[ \t]*::[^\])]*[\])])/iu,
	DONE_DATE: /(?:✅\uFE0F?[ \t]*|[[(][ \t]*completion[ \t]*::[ \t]*)(\d{4}-\d{2}-\d{2})/iu,
	SKIP_DATE: /(?:❌\uFE0F?[ \t]*|[[(][ \t]*cancelled[ \t]*::[ \t]*)(\d{4}-\d{2}-\d{2})/iu,

	/** A name compared without case, tags or extra spaces. */
	key(s: string): string {
		return replaceAll(replaceAll(s, TaskText.TAG, " "), TaskText.SPACES, " ").trim().toLowerCase();
	},

	/** The Tasks global filter as a whole word ("#task" does not match "#tasks"). */
	filterRegex(filter: string, flags = "u"): RegExp | null {
		const f = filter.trim();
		if (!f) return null;
		return new RegExp(String.raw`(^|[ \t])` + f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + String.raw`(?=[ \t]|$)`, flags);
	},

	/**
	 * A task line's description with every field taken out (dates, priority, recurrence, Dataview fields,
	 * `**Path**`, `^id`, the global filter), as a key. What a line is matched to a daily task by.
	 */
	bareKey(desc: string, filter = ""): string {
		let s = desc;
		const f = TaskText.filterRegex(filter, "gu");
		if (f) s = s.replace(f, " ");
		for (const r of [TaskText.DV, TaskText.REPEAT, TaskText.DATE_FIELD, TaskText.OTHER_FIELD, TaskText.MINUTES, TaskText.PAUSED, TaskText.PATH, TaskText.BLOCK_ID]) s = replaceAll(s, r, " ");
		return TaskText.key(s);
	},

	/** A date in a field, or null. */
	dateIn(r: RegExp, s: string): string | null {
		const m = r.exec(s);
		return m ? ymdOf(m[1]) : null;
	},

	/** Code fence lines and the lines inside them. */
	codeMask(l: Lines): boolean[] {
		const out = new Array<boolean>(l.length).fill(false);
		let fence: string | null = null;
		for (let i = 0; i < l.length; i++) {
			const t = l.lines[i].trim();
			if (fence === null) {
				if (t.startsWith("```") || t.startsWith("~~~")) {
					fence = t.slice(0, 3);
					out[i] = true;
				}
			} else {
				out[i] = true;
				if (t.startsWith(fence)) fence = null;
			}
		}
		return out;
	},
};

// ------------------------------------------------------------ DailyTasks

/**
 * Daily task definitions, kept in the shared settings note (Obsi/ObsiTime/ObsiTime.md) so ObsiTime and Hours read
 * the same list. One plain bullet per task, in the Obsidian Tasks plugin's own words so the line reads naturally in
 * Obsidian:
 *
 *   ## Daily tasks
 *   - Make bed
 *   - Read **School/English** 🔁 every weekday ⏱ 20m
 *   - Gym 🔁 every week on Monday, Wednesday, Friday
 *   - Water plants 🔁 every 3 days ➕ 2026-12-01
 *   - Journal ⏸ (was Diary)
 *
 * No checkbox, so the Tasks plugin does not list the definitions as tasks. Dataview fields work too:
 * `[repeat:: every weekday]`, `[path:: School]`, `[created:: 2026-12-01]`. No rule means every day.
 *
 * The section ends at the first line that is not a bullet or blank, so a table, a heading or the user's own text
 * after it is never taken in or rewritten. Lines are edited one at a time; an unchanged task keeps its exact line.
 */
export const HEADING = "## Daily tasks";
const SECTION = /^##[ \t]+daily tasks[ \t]*$/i;
const EVERY_N = /^every (\d+) days?$/;
const WEEK_ON = /^every (?:1 )?weeks? on (.+)$/;
const DAY_SPLIT = new RegExp(String.raw`${S.slice(0, -1)},;/]+|\band\b`);
const DAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const ANCHOR = "1970-01-01";
const TRUE = /^(true|yes|on|x)$/i;

/** "Monday" for 1. */
export function dayName(d: number): string {
	const n = DAY_NAMES[d - 1];
	return n.charAt(0).toUpperCase() + n.slice(1);
}

/** A day word ("Mon", "tues", "Thursday", any case) or null. Two letters at least. */
export function parseDay(w: string): number | null {
	const k = w.trim().toLowerCase();
	if (k.length < 2) return null;
	const i = DAY_NAMES.findIndex((n) => n.startsWith(k));
	return i >= 0 && DAY_NAMES.filter((n) => n.startsWith(k)).length === 1 ? i + 1 : null;
}

/** A Tasks recurrence rule (case and spaces ignored; "when done" read as a fixed rule). */
export function parseRepeat(raw: string): Repeat {
	let t = replaceAll(raw, TaskText.SPACES, " ").trim().toLowerCase();
	if (t.endsWith(" when done")) t = t.slice(0, -" when done".length);
	t = t.trim();
	if (!t || t === "every day" || t === "daily") return Repeat.EVERY_DAY;
	if (t === "every weekday") return Repeat.weekdays(Repeat.WEEKDAYS);
	const n = EVERY_N.exec(t);
	if (n) {
		const v = parseInt(n[1], 10);
		if (Number.isSafeInteger(v) && v >= 1 && v <= 2147483647) return Repeat.days(v);
	}
	const w = WEEK_ON.exec(t);
	if (w) {
		const words = w[1].split(DAY_SPLIT).filter((x) => !isBlank(x));
		const days = words.map((x) => parseDay(x));
		if (days.length && days.every((d) => d !== null)) return Repeat.weekdays(days);
	}
	return Repeat.other(replaceAll(raw, TaskText.SPACES, " ").trim());
}

/** A task name compared without case, tags or extra spaces. */
export function key(name: string): string {
	return TaskText.key(name);
}

// ------------------------------------------------------------ One line

function takeAll(s: string, r: RegExp, each: (m: RegExpMatchArray) => void): string {
	for (const m of s.matchAll(g(r))) each(m);
	return replaceAll(s, r, " ");
}

/** Kotlin's toIntOrNull for digits: null past Int.MAX_VALUE. */
function intOf(s: string | undefined): number | null {
	if (s === undefined) return null;
	const v = parseInt(s, 10);
	return Number.isFinite(v) && v <= 2147483647 ? v : null;
}

/** One definition line ("- Read **School** 🔁 every weekday"), or null when it is not a bullet or has no name. */
export function parseLine(line: string): DailyTask | null {
	const b = TaskText.BULLET.exec(line);
	if (!b) return null;
	let s = b[2].replace(TaskText.BOX, "");
	let path = "";
	let rule: string | null = null;
	let minutes = 0;
	let paused = false;
	let start: string | null = null;
	const was: string[] = [];
	const extra: string[] = [];
	s = takeAll(s, TaskText.WAS, (m) => {
		const v = (m[1] ?? "").trim();
		if (v) was.push(v);
	});
	s = takeAll(s, TaskText.DV, (m) => {
		const v = (m[3] ?? "").trim();
		switch ((m[2] ?? "").trim().toLowerCase()) {
			case "repeat":
			case "recurrence":
				rule = v;
				break;
			case "path":
				path = cleanPath(v);
				break;
			case "created":
			case "start":
				start = ymdOf(v) ?? start;
				break;
			case "paused":
				paused = paused || TRUE.test(v);
				break;
			default:
				extra.push(m[0].trim());
		}
	});
	s = takeAll(s, TaskText.REPEAT, (m) => {
		rule = (m[1] ?? "").trim();
	});
	s = takeAll(s, TaskText.PATH, (m) => {
		if (!path) path = cleanPath(m[1]);
	});
	s = takeAll(s, TaskText.MINUTES, (m) => {
		const h = intOf(m[1]) ?? 0;
		const mm = intOf(m[2]) ?? 0;
		if (h * 60 + mm > 0) minutes = h * 60 + mm;
	});
	s = takeAll(s, TaskText.PAUSED, () => {
		paused = true;
	});
	s = takeAll(s, TaskText.START, (m) => {
		start = ymdOf(m[1]) ?? start;
	});
	s = takeAll(s, TaskText.DATE_FIELD, (m) => {
		extra.push(m[0].trim());
	});
	s = takeAll(s, TaskText.OTHER_FIELD, (m) => {
		extra.push(m[0].trim());
	});
	s = takeAll(s, TaskText.BLOCK_ID, (m) => {
		extra.push(m[0].trim());
	});
	const name = replaceAll(s, TaskText.SPACES, " ").trim();
	if (!name) return null;
	const r = rule as string | null;
	return { name, path, repeat: r !== null ? parseRepeat(r) : Repeat.EVERY_DAY, minutes, paused, was, start, extra };
}

/** "20m", "1h", "1h 30m". */
export function formatMinutes(m: number): string {
	if (m % 60 === 0) return `${Math.trunc(m / 60)}h`;
	if (m > 60) return `${Math.trunc(m / 60)}h ${m % 60}m`;
	return `${m}m`;
}

/** A task's line, without the "- " in front. Every day is written with no rule, like a plain bullet. */
export function formatBody(t: DailyTask): string {
	let sb = replaceAll(t.name, TaskText.SPACES, " ").trim();
	if (t.path) sb += " **" + cleanPath(t.path) + "**";
	if (!Repeat.same(t.repeat, Repeat.EVERY_DAY)) sb += " 🔁 " + Repeat.text(t.repeat);
	if (t.start !== null) sb += " ➕ " + t.start;
	if (t.minutes > 0) sb += " ⏱ " + formatMinutes(t.minutes);
	if (t.paused) sb += " ⏸";
	for (const w of t.was) sb += " (was " + w + ")";
	for (const e of t.extra) sb += " " + e;
	return sb;
}

export function formatLine(t: DailyTask): string {
	return "- " + formatBody(t);
}

// ------------------------------------------------------------ Due

/** The settings' days off, for the isDue that reads single dates in `days-off`. */
export interface DaysOff {
	daysOff: string[];
}

/**
 * True when task is due on date. date is the day as the user sees it: with a `day-starts` setting, pass the
 * logical date (logicalDate), never a wall-clock date. Paused tasks, days off and days before the task's start
 * are never due; missed days never carry over.
 *
 * Kotlin's second overload (with TimeSettings) is the DaysOff form: it reads single dates in `days-off`.
 */
export function isDue(task: DailyTask, date: string, isDayOff: ((d: string) => boolean) | DaysOff = () => false): boolean {
	const off = typeof isDayOff === "function" ? isDayOff : (d: string) => isDayOff.daysOff.map((x) => x.trim()).includes(d);
	if (task.paused || off(date)) return false;
	const s = task.start;
	if (s !== null && date < s) return false;
	const r = task.repeat;
	switch (r.kind) {
		case "days": {
			if (r.n <= 1) return true;
			const n = daysBetween(s ?? ANCHOR, date);
			return ((n % r.n) + r.n) % r.n === 0;
		}
		case "weekdays":
			return r.days.includes(dayOfWeek(date));
		case "other":
			return false;
	}
}

/** The tasks due on date, in list order. */
export function dueOn(tasks: DailyTask[], date: string, isDayOff: ((d: string) => boolean) | DaysOff = () => false): DailyTask[] {
	return tasks.filter((t) => isDue(t, date, isDayOff));
}

/** The task called name now or before (its `was` names). */
export function find(tasks: DailyTask[], name: string): DailyTask | null {
	const k = key(name);
	if (!k) return null;
	return tasks.find((t) => key(t.name) === k) ?? tasks.find((t) => t.was.some((w) => key(w) === k)) ?? null;
}

/** task renamed, with its old name kept in `was` so older notes still count. */
export function rename(task: DailyTask, newName: string): DailyTask {
	const n = replaceAll(newName, TaskText.SPACES, " ").trim();
	if (key(n) === key(task.name)) return { ...task, name: n };
	const seen = new Set<string>();
	const was = [...task.was, task.name].filter((w) => key(w) !== key(n)).filter((w) => {
		const k = key(w);
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
	return { ...task, name: n, was };
}

// ------------------------------------------------------------ The section

/** The section's lines [heading, last task line], or null when the note has none. */
export function region(l: Lines): [number, number] | null {
	let h = -1;
	for (let i = 0; i < l.length; i++) if (SECTION.test(l.lines[i].trim())) {
		h = i;
		break;
	}
	if (h < 0) return null;
	let last = h;
	let i = h + 1;
	while (i < l.length) {
		const t = l.lines[i];
		if (isBlank(t)) {
			i++;
			continue;
		}
		if (!TaskText.BULLET.test(t)) break;
		last = i;
		i++;
	}
	return [h, last];
}

/** The tasks in a settings note, in order; a second task with the same name is ignored. */
export function parse(text: string | Lines): DailyTask[] {
	const l = typeof text === "string" ? new Lines(text) : text;
	const r = region(l);
	if (!r) return [];
	const out: DailyTask[] = [];
	const seen = new Set<string>();
	for (let i = r[0] + 1; i <= r[1]; i++) {
		const t = parseLine(l.lines[i]);
		if (!t) continue;
		const k = key(t.name);
		if (!seen.has(k)) {
			seen.add(k);
			out.push(t);
		}
	}
	return out;
}

function lineOf(l: Lines, r: [number, number], name: string): number {
	const k = key(name);
	for (let i = r[0] + 1; i <= r[1]; i++) {
		const t = parseLine(l.lines[i]);
		if (t && key(t.name) === k) return i;
	}
	return -1;
}

/** The same line with a new body, keeping its indent and bullet. */
function rewrite(line: string, t: DailyTask): string {
	const prefix = TaskText.BULLET.exec(line)?.[1] ?? "- ";
	return prefix + formatBody(t);
}

/** Adds the section at the end of the note, after a blank line. Returns its heading line. */
function addSection(l: Lines): number {
	let n = l.length;
	while (n > 0 && isBlank(l.lines[n - 1])) n--;
	const add: string[] = [];
	if (n > 0) add.push("");
	add.push(HEADING);
	l.insert(n, ...add);
	return n + add.length - 1;
}

/**
 * Sets one task by line: the line of the task named oldName is rewritten (kept as is when it already reads
 * as task), else the task is added after the last one. The section is added at the end when missing.
 */
export function setTask(text: string, task: DailyTask, oldName: string = task.name): string {
	const l = new Lines(text);
	let r = region(l);
	if (!r) {
		addSection(l);
		r = region(l)!;
	}
	let i = lineOf(l, r, oldName);
	if (i < 0 && key(oldName) !== key(task.name)) i = lineOf(l, r, task.name);
	if (i >= 0) {
		if (sameTask(parseLine(l.lines[i]), task)) return text;
		l.lines[i] = rewrite(l.lines[i], task);
	} else l.insert(r[1] + 1, formatLine(task));
	return l.toString();
}

/** Takes a task's line out. The same text when there is no such task. */
export function removeTask(text: string, name: string): string {
	const l = new Lines(text);
	const r = region(l);
	if (!r) return text;
	const i = lineOf(l, r, name);
	if (i < 0) return text;
	l.remove(i);
	return l.toString();
}

/**
 * The whole list set to tasks, in that order (for a reorder). Tasks that read the same keep their exact line;
 * the heading stays where it is. The same text when nothing changed.
 */
export function write(text: string, tasks: DailyTask[]): string {
	const seen = new Set<string>();
	const want = tasks.filter((t) => {
		const k = key(t.name);
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
	const l = new Lines(text);
	if (sameTasks(parse(l), want)) return text;
	let r = region(l);
	if (!r) {
		if (!want.length) return text;
		addSection(l);
		r = region(l)!;
	}
	const old = l.lines.slice(r[0] + 1, r[1] + 1).filter((x) => parseLine(x) !== null);
	const body = want.map((t) => old.find((x) => sameTask(parseLine(x), t)) ?? formatLine(t));
	if (r[1] > r[0]) l.remove(r[0] + 1, r[1] - r[0]);
	l.insert(r[0] + 1, ...body);
	return l.toString();
}
