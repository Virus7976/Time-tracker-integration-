/**
 * A day's daily tasks in its daily note. A line-for-line port of ObsiTime's TaskBlock.kt (TaskFormat, TaskState,
 * TaskOp, TaskMark, TaskBlock), with the same vectors (daily-tasks-vectors.json).
 */
import { Lines } from "./text";
import { cleanPath } from "./paths";
import { fmRange } from "./frontmatter";
import { key as taskKey, isBlank, replaceAll, TaskText, type DailyTask } from "./dailyTasks";

/**
 * How the vault writes tasks, from the Tasks plugin's settings (`.obsidian/plugins/obsidian-tasks-plugin/data.json`).
 * dataview: dates as `[completion:: 2026-12-31]` instead of `✅ 2026-12-31`. globalFilter: only lines holding it
 * are tasks (often "#task"); our lines carry it at the front.
 */
export interface TaskFormat {
	dataview: boolean;
	globalFilter: string;
}

export const EMOJI: TaskFormat = { dataview: false, globalFilter: "" };

export function taskFormat(o: Partial<TaskFormat> = {}): TaskFormat {
	return { ...EMOJI, ...o };
}

/** From the Tasks plugin's data.json text; the emoji format with no filter when it is missing or unreadable. */
export function fromTasksPlugin(json: string | null | undefined): TaskFormat {
	if (json == null || isBlank(json)) return EMOJI;
	let o: unknown;
	try {
		o = JSON.parse(json);
	} catch {
		return EMOJI;
	}
	if (!o || typeof o !== "object" || Array.isArray(o)) return EMOJI;
	const s = (k: string) => {
		const v = (o as Record<string, unknown>)[k];
		return typeof v === "string" ? v : "";
	};
	return { dataview: s("taskFormat").toLowerCase() === "dataview", globalFilter: s("globalFilter").trim() };
}

export type TaskState = "open" | "done" | "skipped";

export type TaskOp = "tick" | "untick" | "skip";

/** A daily task's state in a note: where its line is, and the date on its ✅ or ❌ when it has one. */
export interface TaskMark {
	name: string;
	state: TaskState;
	date: string | null;
	line: number;
	inBlock: boolean;
}

/**
 * A day's daily tasks in its daily note, between markers, as Tasks plugin lines:
 *
 *   %% obsi-tasks %%
 *   - [x] Make bed ⏳ 2026-12-31 ✅ 2026-12-31
 *   - [ ] Read **School/English** ⏳ 2026-12-31
 *   - [-] Gym ⏳ 2026-12-31 ❌ 2026-12-31
 *   %% /obsi-tasks %%
 *
 * No `🔁` on them, so ticking one in Obsidian never makes the Tasks plugin add a next copy. A tick, untick or skip
 * changes one line only: the box, and a ✅ or ❌ date put before a trailing `^blockid`; every other field the user
 * typed (📅, ⏫, #tags, [field:: value]) stays. A matching task line the user wrote elsewhere in the note is ticked
 * where it is instead. Plain `[x]` with no date and Dataview `[completion:: …]` read as done.
 *
 * The block is written only when the note is being written anyway or on the first tick (needsWrite): never a
 * new note just to list tasks. Missed tasks never carry over to the next day.
 */
export const OPEN = "%% obsi-tasks %%";
export const CLOSE = "%% /obsi-tasks %%";
const OPEN_RE = /^[ \t]*%%[ \t]*obsi-tasks[ \t]*%%[ \t]*$/;
const CLOSE_RE = /^[ \t]*%%[ \t]*\/obsi-tasks[ \t]*%%[ \t]*$/;
const PLAN_CLOSE = /^[ \t]*%%[ \t]*\/hours-plan[ \t]*%%[ \t]*$/;
const TASK_HEADING = /^#{1,6}[ \t]+(tasks|daily tasks|today's tasks)[ \t]*$/i;
const TRAIL_ID = /[ \t]+\^[A-Za-z0-9-]+$/;

/**
 * True when tasks should be written into the day's note now: the note is being written anyway (time, plan,
 * review), or the user just ticked, skipped or unticked one. Never create a note only to list tasks.
 */
export function needsWrite(writingNoteAnyway: boolean, userChangedATask: boolean): boolean {
	return writingNoteAnyway || userChangedATask;
}

/** The marker lines [open, close], or null when the note has no complete block. */
export function region(l: Lines): [number, number] | null {
	const code = TaskText.codeMask(l);
	for (let i = 0; i < l.length; i++) {
		if (code[i] || !OPEN_RE.test(l.lines[i])) continue;
		for (let j = i + 1; j < l.length; j++) if (!code[j] && CLOSE_RE.test(l.lines[j])) return [i, j];
		return null;
	}
	return null;
}

// ------------------------------------------------------------ One line

function boxState(c: string): TaskState {
	if (c === "x" || c === "X") return "done";
	if (c === "-") return "skipped";
	return "open";
}

/** The state of a task line, or null when the line is not a task. */
export function stateOf(line: string): TaskState | null {
	const m = TaskText.LINE.exec(line);
	if (!m) return null;
	const s = boxState(m[2][0]);
	// A [completion:: date] on an open box still reads as done (Dataview's own way of marking it).
	return s === "open" && TaskText.DONE_DATE.test(m[4]) ? "done" : s;
}

/** The date on a line's ✅/[completion::] (done) or ❌/[cancelled::] (skipped). */
export function dateOf(line: string, state: TaskState): string | null {
	if (state === "done") return TaskText.dateIn(TaskText.DONE_DATE, line);
	if (state === "skipped") return TaskText.dateIn(TaskText.SKIP_DATE, line);
	return null;
}

/** The name key a task line matches daily tasks by, or null when it is not a task line. */
export function keyOf(line: string, fmt: TaskFormat = EMOJI): string | null {
	const m = TaskText.LINE.exec(line);
	return m ? TaskText.bareKey(m[4], fmt.globalFilter) : null;
}

function stateToken(op: TaskOp, date: string, fmt: TaskFormat): string | null {
	const d = date;
	if (op === "tick") return fmt.dataview ? `[completion:: ${d}]` : `✅ ${d}`;
	if (op === "skip") return fmt.dataview ? `[cancelled:: ${d}]` : `❌ ${d}`;
	return null;
}

/** desc with token added at the end, before a trailing `^blockid` and trailing spaces. */
function addToken(desc: string, token: string): string {
	let n = desc.length;
	while (n > 0 && (desc[n - 1] === " " || desc[n - 1] === "\t")) n--;
	const trail = desc.slice(n);
	const core = desc.slice(0, n);
	const b = TRAIL_ID.exec(core);
	return b ? core.slice(0, b.index) + " " + token + b[0] + trail : `${core} ${token}${trail}`;
}

/**
 * One task line ticked, unticked or skipped: the box and the ✅/❌ date only (or their Dataview fields). A line
 * already in that state comes back unchanged, so its own date stays. A line that is not a task is unchanged.
 */
export function editLine(line: string, op: TaskOp, date: string, fmt: TaskFormat = EMOJI): string {
	const m = TaskText.LINE.exec(line);
	if (!m) return line;
	const now = stateOf(line);
	const desc = m[4];
	if (op === "tick" && now === "done") return line;
	if (op === "skip" && now === "skipped") return line;
	if (op === "untick" && now === "open" && !TaskText.STATE.test(desc)) return line;
	let d = replaceAll(desc, TaskText.STATE, "");
	const token = stateToken(op, date, fmt);
	if (token !== null) d = addToken(d, token);
	const box = op === "tick" ? "x" : op === "skip" ? "-" : " ";
	return m[1] + box + m[3] + d;
}

/** A new line for task on date in state. */
export function formatLine(task: DailyTask, state: TaskState, date: string, fmt: TaskFormat = EMOJI): string {
	const d = date;
	let sb = "- [ ] ";
	const f = fmt.globalFilter.trim();
	if (f && TaskText.filterRegex(f)?.test(task.name) !== true) sb += f + " ";
	sb += replaceAll(task.name, TaskText.SPACES, " ").trim();
	if (task.path) sb += " **" + cleanPath(task.path) + "**";
	sb += fmt.dataview ? ` [scheduled:: ${d}]` : ` ⏳ ${d}`;
	if (state === "done") return editLine(sb, "tick", date, fmt);
	if (state === "skipped") return editLine(sb, "skip", date, fmt);
	return sb;
}

// ------------------------------------------------------------ The note

interface Hit {
	line: number;
	inBlock: boolean;
	task: DailyTask;
}

/**
 * Every task line in the note matched to a daily task (by name or a `was` name). Lines in the block always
 * count; a line elsewhere counts only when it holds the global filter (when there is one), as in the Tasks
 * plugin. Code blocks are skipped.
 */
function hits(l: Lines, tasks: DailyTask[], fmt: TaskFormat): Hit[] {
	const byKey = new Map<string, DailyTask>();
	for (const t of tasks) if (!byKey.has(taskKey(t.name))) byKey.set(taskKey(t.name), t);
	for (const t of tasks) for (const w of t.was) if (!byKey.has(taskKey(w))) byKey.set(taskKey(w), t);
	const r = region(l);
	const code = TaskText.codeMask(l);
	const filter = TaskText.filterRegex(fmt.globalFilter);
	const out: Hit[] = [];
	for (let i = 0; i < l.length; i++) {
		if (code[i]) continue;
		const m = TaskText.LINE.exec(l.lines[i]);
		if (!m) continue;
		const inBlock = r !== null && i > r[0] && i < r[1];
		if (!inBlock && filter !== null && !filter.test(m[4])) continue;
		const t = byKey.get(TaskText.bareKey(m[4], fmt.globalFilter));
		if (!t) continue;
		out.push({ line: i, inBlock, task: t });
	}
	return out;
}

function rank(s: TaskState): number {
	return s === "done" ? 2 : s === "skipped" ? 1 : 0;
}

/**
 * Each listed task's state in the note, keyed by DailyTasks.key of its current name. Done wins over skipped,
 * skipped over open, when a task has more than one line. Tasks with no line are left out (not done).
 */
export function read(text: string, tasks: DailyTask[], fmt: TaskFormat = EMOJI): Map<string, TaskMark> {
	const l = new Lines(text);
	const out = new Map<string, TaskMark>();
	for (const h of hits(l, tasks, fmt)) {
		const s = stateOf(l.lines[h.line]);
		if (s === null) continue;
		const k = taskKey(h.task.name);
		const mark: TaskMark = { name: h.task.name, state: s, date: dateOf(l.lines[h.line], s), line: h.line, inBlock: h.inBlock };
		const had = out.get(k);
		if (!had || rank(s) > rank(had.state) || (rank(s) === rank(had.state) && h.inBlock && !had.inBlock)) out.set(k, mark);
	}
	return out;
}

/** Where a new block goes: after the plan, else under a Tasks heading, else at the end (after front matter). */
function insertBlock(l: Lines, body: string[]): void {
	const block = [OPEN, ...body, CLOSE];
	const code = TaskText.codeMask(l);
	for (let i = 0; i < l.length; i++) if (!code[i] && PLAN_CLOSE.test(l.lines[i])) {
		l.insert(i + 1, ...block);
		return;
	}
	for (let i = 0; i < l.length; i++) if (!code[i] && TASK_HEADING.test(l.lines[i].trim())) {
		l.insert(i + 1, ...block);
		return;
	}
	const fm = fmRange(l);
	let at = l.length;
	while (at > 0 && isBlank(l.lines[at - 1])) at--;
	if (fm !== null && at <= fm[1] + 1) {
		l.insert(fm[1] + 1, ...block);
		return;
	}
	if (at > 0) l.insert(at, "", ...block);
	else l.insert(at, ...block);
}

function distinctByKey(tasks: DailyTask[]): DailyTask[] {
	const seen = new Set<string>();
	return tasks.filter((t) => {
		const k = taskKey(t.name);
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
}

/**
 * The note with a line for every task in due that has none yet (open, in the block; the block is added when
 * missing). Lines already there are never changed or removed. The same text when nothing is missing. Call it
 * only when needsWrite says so.
 */
export function ensure(text: string, due: DailyTask[], date: string, fmt: TaskFormat = EMOJI): string {
	if (!due.length) return text;
	const l = new Lines(text);
	const have = new Set(hits(l, due, fmt).map((h) => taskKey(h.task.name)));
	const missing = distinctByKey(due).filter((t) => !have.has(taskKey(t.name)));
	if (!missing.length) return text;
	const lines = missing.map((t) => formatLine(t, "open", date, fmt));
	const r = region(l);
	if (r) l.insert(r[1], ...lines);
	else insertBlock(l, lines);
	return l.toString();
}

/**
 * Ticks, unticks or skips task in the day's note: its block line, else a matching line the user wrote
 * elsewhere (box and date only), else a new block line. On the first tick the block is made with the rest of
 * due as open lines. Untick with no line changes nothing.
 */
export function apply(text: string, task: DailyTask, op: TaskOp, date: string, fmt: TaskFormat = EMOJI, due: DailyTask[] = [task]): string {
	const l = new Lines(text);
	const mine = hits(l, [task], fmt);
	const hit = mine.find((h) => h.inBlock) ?? mine[0];
	if (hit) {
		const next = editLine(l.lines[hit.line], op, date, fmt);
		if (next === l.lines[hit.line]) return text;
		l.lines[hit.line] = next;
		return l.toString();
	}
	if (op === "untick") return text;
	const state: TaskState = op === "tick" ? "done" : "skipped";
	const r = region(l);
	if (r) {
		l.insert(r[1], formatLine(task, state, date, fmt));
		return l.toString();
	}
	const tk = taskKey(task.name);
	const others = new Set(hits(l, due, fmt).map((h) => taskKey(h.task.name)));
	const list = distinctByKey(due.some((t) => taskKey(t.name) === tk) ? due : [...due, task]);
	const body: string[] = [];
	for (const t of list) {
		const k = taskKey(t.name);
		if (k === tk) body.push(formatLine(task, state, date, fmt));
		else if (!others.has(k)) body.push(formatLine(t, "open", date, fmt));
	}
	insertBlock(l, body);
	return l.toString();
}

/** A line as the guard compares it: the box blank and the ✅/❌ dates gone. */
function normalized(line: string): string {
	const m = TaskText.LINE.exec(line);
	if (!m) return line;
	return m[1] + " " + m[3] + replaceAll(m[4], TaskText.STATE, "").trimEnd();
}

/**
 * True when next changes nothing but task lines: the obsi-tasks block (added, or its lines), and elsewhere only
 * a task line's box and its done or skipped date. The check before every task write.
 */
export function onlyTaskLinesChanged(old: string, next: string): boolean {
	const strip = (t: string) => {
		const l = new Lines(t);
		const r = region(l);
		return l.lines.filter((_, i) => r === null || i < r[0] || i > r[1]).filter((x) => !isBlank(x)).map(normalized);
	};
	const a = strip(old), b = strip(next);
	return a.length === b.length && a.every((x, i) => x === b[i]);
}
