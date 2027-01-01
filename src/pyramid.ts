/**
 * The goal pyramid in Hours: aims (top), paths and their goals (middle), daily tasks (bottom), the one thing, Try
 * next and funnel counts. The formats are core's (dailyTasks.ts, taskBlock.ts, aims.ts, oneThing.ts, funnel.ts),
 * so the phone reads and writes the same lines. Daily tasks and aims live in the shared settings note; ticks live in
 * the daily note between %% obsi-tasks %% markers, written only on a tick.
 */
import { Notice } from "obsidian";
import { aim, aimOf, editStep, nextStep, setAim as writeAim, type Aim } from "./core/aims";
import { dailyTask, dueOn, key as taskKey, setTask, type DailyTask } from "./core/dailyTasks";
import { add as addCount, readSteps, setSteps, splitSteps, stepKey, values as countValues } from "./core/funnel";
import { onlyKeysChanged } from "./core/frontmatter";
import { KEYS as ONE_THING_KEYS, oneThing, read as readOneThing, write as writeOneThing, type OneThing } from "./core/oneThing";
import { cleanPath, isUnder, keyOf, leafOf } from "./core/paths";
import { changedAims, movePath, oneThingSuggestions } from "./core/pyramidView";
import { emptyRow, isDayOff, weekStartDay } from "./core/shared";
import { apply, EMOJI, fromTasksPlugin, onlyTaskLinesChanged, read as readMarks, type TaskFormat, type TaskMark, type TaskOp } from "./core/taskBlock";
import { addDays, weekStartOf } from "./core/time";
import { askText, pickOne, type Choice } from "./ui";
import type HoursPlugin from "./main";

/** The Tasks plugin's format (dataview or emoji, global filter), so ticks read the way Tasks writes them. */
export async function taskFormat(plugin: HoursPlugin): Promise<TaskFormat> {
	try {
		const p = `${plugin.app.vault.configDir}/plugins/obsidian-tasks-plugin/data.json`;
		if (!(await plugin.app.vault.adapter.exists(p))) return EMOJI;
		return fromTasksPlugin(await plugin.app.vault.adapter.read(p));
	} catch {
		return EMOJI;
	}
}

export interface TaskNow {
	task: DailyTask;
	mark: TaskMark | null;
}

/** The daily tasks due on a date, with what the note says of each. */
export async function tasksOn(plugin: HoursPlugin, date: string): Promise<TaskNow[]> {
	const store = plugin.store;
	const due = dueOn(store.tasks, date, (d) => isDayOff(store.shared, d));
	if (!due.length) return [];
	const text = (await store.noteText(date).catch(() => null)) ?? "";
	const marks = readMarks(text, due, await taskFormat(plugin));
	return due.map((task) => ({ task, mark: marks.get(taskKey(task.name)) ?? null }));
}

/** Ticks, unticks or skips (Not today) a task in a date's note, with Undo. */
export async function setTaskState(plugin: HoursPlugin, task: DailyTask, op: TaskOp, date: string, undo = true): Promise<void> {
	const store = plugin.store;
	const fmt = await taskFormat(plugin);
	const due = dueOn(store.tasks, date, (d) => isDayOff(store.shared, d));
	// What it was, so Undo puts back exactly that (a done task unticked by mistake is done again).
	const was = readMarks((await store.noteText(date).catch(() => null)) ?? "", [task], fmt).get(taskKey(task.name))?.state ?? "open";
	let ok: boolean;
	try {
		// Only the task lines may change, as on the phone (TaskBlock.onlyTaskLinesChanged).
		ok = await store.editNote(date, (t) => apply(t, task, op, date, fmt, due.length ? due : [task]), onlyTaskLinesChanged);
	} catch (e) {
		new Notice(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
		return;
	}
	if (!ok) {
		new Notice("No daily note for that day, and it could not be made.");
		return;
	}
	plugin.changed();
	const back: TaskOp = was === "done" ? "tick" : was === "skipped" ? "skip" : "untick";
	if (undo && back !== op) plugin.undoNotice(op === "tick" ? `Done: ${task.name}.` : op === "skip" ? `Not today: ${task.name}.` : `Not done: ${task.name}.`, () => setTaskState(plugin, task, back, date, false));
}

/** Adds a daily task, on a path or not. */
export async function addDailyTask(plugin: HoursPlugin, path = ""): Promise<void> {
	const name = await askText(plugin.app, { title: path ? `Daily task for ${path}` : "Daily task", value: path ? leafOf(path) : "", placeholder: "Make bed", ok: "Add" });
	if (!name || !name.trim()) return;
	const t = dailyTask(name.trim(), { path: path ? cleanPath(path) : "" });
	await plugin.store.editSharedText((text) => setTask(text, t));
	plugin.changed();
	new Notice(`Daily task added: ${t.name}. Every day; change it in ${plugin.store.shared.folder}/ObsiTime.md.`);
}

/** Puts a path under an aim: one you have, or a new one typed in. */
export async function setAim(plugin: HoursPlugin, path: string): Promise<void> {
	const aims = plugin.store.aims;
	const now = aimOf(aims, path);
	const NONE = aim("");
	const choices: Choice<Aim>[] = aims.map((a) => ({ label: a.name, detail: a === now ? "Its aim now" : a.by ? `By ${a.by}` : undefined, value: a }));
	if (now) choices.push({ label: "No aim", detail: `Take ${leafOf(path) || path} off ${now.name}`, value: NONE });
	const picked = await pickOne(plugin.app, {
		placeholder: `${path} is for which aim?`,
		choices,
		enter: "set",
		typed: (q) => (q.trim() && !aims.some((a) => a.name.toLowerCase() === q.trim().toLowerCase()) ? { label: q.trim(), detail: "New aim", value: aim(q.trim()) } : null),
	});
	if (!picked) return;
	if (picked === NONE) return moveToAim(plugin, path, null);
	const k = keyOf(path);
	await plugin.store.editSharedText((text) => {
		let t = text;
		// One aim per path: off the old one first.
		if (now && now.name !== picked.name) t = writeAim(t, { ...now, paths: now.paths.filter((p) => keyOf(p) !== k) });
		const fresh = aim(picked.name, { ...picked, paths: picked.paths.some((p) => keyOf(p) === k) ? picked.paths : [...picked.paths, cleanPath(path)] });
		return writeAim(t, fresh);
	});
	plugin.changed();
	new Notice(`${leafOf(path) || path} is for ${picked.name}.`);
}

/** Moves a path under an aim (null: under none), leaving every other aim's list; only the aims that change are written. */
export async function moveToAim(plugin: HoursPlugin, path: string, to: string | null): Promise<void> {
	const before = plugin.store.aims;
	const after = movePath(before, path, to);
	const changed = changedAims(before, after);
	if (!changed.length) return;
	await plugin.store.editSharedText((text) => changed.reduce((t, a) => writeAim(t, a), text));
	plugin.changed();
	new Notice(to ? `${leafOf(path) || path} is for ${to}.` : `${leafOf(path) || path} is under no aim.`);
}

/** The command: pick a path (fuzzy), then its aim. */
export async function pickPathForAim(plugin: HoursPlugin): Promise<void> {
	const aims = plugin.store.aims;
	const paths = plugin.store.knownPaths();
	const path = await pickOne(plugin.app, {
		placeholder: "Move which path to an aim?",
		enter: "pick",
		choices: paths.map((p) => ({ label: p, detail: aimOf(aims, p)?.name, value: p })),
	});
	if (path) await setAim(plugin, path);
}

/** Moves a daily task to a path (or to none): its line in the settings note changes, nothing else. */
export async function moveTask(plugin: HoursPlugin, task?: DailyTask): Promise<void> {
	const store = plugin.store;
	const t = task ?? (await pickOne(plugin.app, {
		placeholder: "Move which daily task?",
		enter: "pick",
		choices: store.tasks.map((x) => ({ label: x.name, detail: x.path || undefined, value: x })),
	}));
	if (!t) return;
	const NONE = "\u0000";
	const choices: Choice<string>[] = store.knownPaths().map((p) => ({ label: p, detail: keyOf(p) === keyOf(t.path) ? "Its path now" : undefined, value: p }));
	if (t.path) choices.push({ label: "No path", detail: `Take ${t.name} off ${t.path}`, value: NONE });
	const to = await pickOne(plugin.app, {
		placeholder: `${t.name} goes on which path?`,
		enter: "move",
		choices,
		typed: (q) => (q.trim() && !choices.some((c) => keyOf(c.label) === keyOf(q)) ? { label: cleanPath(q), detail: "New path", value: cleanPath(q) } : null),
	});
	if (to === null) return;
	const path = to === NONE ? "" : cleanPath(to);
	if (keyOf(path) === keyOf(t.path)) return;
	await store.editSharedText((text) => setTask(text, { ...t, path }, t.name));
	plugin.changed();
	new Notice(path ? `${t.name} is on ${path}.` : `${t.name} is on no path.`);
}

/** Sets who an aim makes you (its Becoming line). Empty takes it away. */
export async function setBecoming(plugin: HoursPlugin, a: Aim): Promise<void> {
	const text = await askText(plugin.app, { title: `Becoming, for ${a.name}`, value: a.becoming, placeholder: "Someone who finishes what they start", ok: "Save" });
	if (text === null) return;
	await plugin.store.editSharedText((t) => writeAim(t, { ...a, becoming: text.trim().slice(0, 100) }));
	plugin.changed();
}

/** Ticks or unticks one of an aim's steps, with Undo. */
export async function toggleAimStep(plugin: HoursPlugin, a: Aim, index: number): Promise<void> {
	const step = a.steps[index];
	if (!step) return;
	const fmt = await taskFormat(plugin);
	const date = plugin.store.today();
	const op: TaskOp = step.done ? "untick" : "tick";
	await plugin.store.editSharedText((t) => editStep(t, a.name, index, op, date, fmt));
	plugin.changed();
	plugin.undoNotice(step.done ? `Not done: ${step.text}.` : `Done: ${step.text}.`, async () => {
		await plugin.store.editSharedText((t) => editStep(t, a.name, index, step.done ? "tick" : "untick", date, fmt));
		plugin.changed();
	});
}

/** A path's funnel steps ("Applied, Interview, Offer"), in the path table's Counts column, as the phone writes them. Empty takes them away. */
export async function editFunnel(plugin: HoursPlugin, path: string): Promise<void> {
	const store = plugin.store;
	const now = readSteps(store.sharedText).get(keyOf(path)) ?? [];
	const text = await askText(plugin.app, { title: `Steps for ${leafOf(path) || path}`, value: now.join(", "), placeholder: "Applied, Interview, Offer", ok: "Save" });
	if (text === null) return;
	const steps = splitSteps(text);
	if (!steps.length && !now.length) return;
	if (!store.rowMap().get(keyOf(path))) await store.saveRow(emptyRow(cleanPath(path)));
	await store.editShared((l) => {
		setSteps(l, path, steps);
	});
	plugin.changed();
	new Notice(steps.length ? `Steps for ${leafOf(path) || path}: ${steps.join(" › ")}.` : `No steps for ${leafOf(path) || path}.`);
}

/** Adds a step (a milestone) to the aim a path is under. */
export async function addStep(plugin: HoursPlugin, path: string): Promise<void> {
	const a = aimOf(plugin.store.aims, path);
	if (!a) {
		new Notice(`${leafOf(path) || path} has no aim yet. Set one first.`);
		return setAim(plugin, path);
	}
	const next = nextStep(a);
	const text = await askText(plugin.app, { title: `Step for ${a.name}`, value: "", placeholder: next ? `After: ${next[2].text}` : "First step", ok: "Add" });
	if (!text || !text.trim()) return;
	await plugin.store.editSharedText((t) => writeAim(t, { ...a, steps: [...a.steps, { text: text.trim(), done: false }] }));
	plugin.changed();
}

/** The one thing of a date, as its note's front matter says. */
export async function oneThingOn(plugin: HoursPlugin, date: string): Promise<OneThing> {
	const text = await plugin.store.noteText(date).catch(() => null);
	return text ? readOneThing(text) : oneThing();
}

export async function saveOneThing(plugin: HoursPlugin, date: string, o: OneThing): Promise<void> {
	try {
		// Only the one thing's own keys may change (the phone's DayNote.onlyKeysChanged with OneThings.KEYS).
		await plugin.store.editNote(date, (t) => writeOneThing(t, o), (a, b) => onlyKeysChanged(a, b, ONE_THING_KEYS_SET));
	} catch (e) {
		new Notice(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
		return;
	}
	plugin.changed();
}

const ONE_THING_KEYS_SET = new Set(ONE_THING_KEYS);

type OneChoice = { kind: "set"; text: string; path: string } | { kind: "done" } | { kind: "clear" };

/**
 * Asks for the one thing, as ObsiTime's OneThingSheet: an omni picker with a few suggestions (today's critical
 * block, yesterday's one thing when it was not done, the weakest path of the nearest aim), or type your own. Mark
 * done and Clear when one is set. A path linked makes its first plan block that day critical.
 */
export async function askOneThing(plugin: HoursPlugin, date: string): Promise<void> {
	const store = plugin.store;
	const was = await oneThingOn(plugin, date);
	const isToday = date === store.today();
	const [plan, yesterday, week] = await Promise.all([
		isToday ? plugin.readPlan(date).catch(() => []) : Promise.resolve([]),
		oneThingOn(plugin, addDays(date, -1)).catch(() => oneThing()),
		store.days(weekStartOf(date, weekStartDay(store.shared)), date).catch(() => []),
	]);
	const minutes = new Map<string, number>();
	for (const d of week) for (const [k, v] of d.rolled) minutes.set(k, (minutes.get(k) ?? 0) + v);
	const ideas = oneThingSuggestions(plan, yesterday, store.aims, minutes);
	const known = store.knownPaths();
	const pathFor = (words: string) => known.find((p) => keyOf(p) === keyOf(words) || leafOf(p).toLowerCase() === words.toLowerCase()) ?? "";
	const choices: Choice<OneChoice>[] = [];
	if (was.text.trim()) {
		choices.push({ label: was.text, detail: "The one thing now", value: { kind: "set", text: was.text, path: was.path } });
		if (isToday) choices.push({ label: was.done === "yes" ? "Open it again" : "Mark done", value: { kind: "done" } });
	}
	for (const o of ideas) if (o.text.trim() && taskKey(o.text) !== taskKey(was.text)) choices.push({ label: o.text, detail: o.why, value: { kind: "set", text: o.text, path: o.path } });
	if (was.text.trim()) choices.push({ label: "Clear", value: { kind: "clear" } });
	const picked = await pickOne(plugin.app, {
		placeholder: isToday ? "If one thing gets done, what would make it a good day?" : "Tomorrow's one thing",
		enter: "set",
		choices,
		typed: (q) => (q.trim() && !choices.some((c) => c.value.kind === "set" && taskKey(c.label) === taskKey(q)) ? { label: q.trim(), detail: "Your own", value: { kind: "set" as const, text: q.trim(), path: pathFor(q.trim()) } } : null),
	});
	if (!picked) return;
	if (picked.kind === "clear") return saveOneThing(plugin, date, oneThing({ tried: was.tried }));
	if (picked.kind === "done") return saveOneThing(plugin, date, { ...was, done: was.done === "yes" ? null : "yes" });
	const words = picked.text.trim();
	const path = picked.path || pathFor(words) || (taskKey(words) === taskKey(was.text) ? was.path : "");
	// A new one thing starts open; the same one keeps how it went.
	const same = taskKey(words) === taskKey(was.text);
	await saveOneThing(plugin, date, { ...was, text: words, path, ...(same ? {} : { done: null, inTheWay: "" }) });
	// A path linked: its first block that day becomes critical, so the plan protects it.
	if (path) {
		const day = await plugin.readPlan(date).catch(() => []);
		const i = day.findIndex((b) => isUnder(b.path, path));
		if (i >= 0 && !day.some((b) => b.critical && isUnder(b.path, path))) await plugin.savePlan(date, day.map((b, j) => (j === i ? { ...b, critical: true } : b)));
	}
}

/** Try next: yesterday's first "How could I improve?" line, or null. */
export async function tryNext(plugin: HoursPlugin, date: string): Promise<string | null> {
	const r = await plugin.dayRating(addDays(date, -1)).catch(() => null);
	return r?.improve[0] ?? null;
}

/** Paths with funnel steps (the Counts column), with a date's numbers: "Dials › Pitches", [42, 9]. */
export async function funnelsOn(plugin: HoursPlugin, date: string): Promise<{ path: string; steps: string[]; values: number[] }[]> {
	const steps = readSteps(plugin.store.sharedText);
	if (!steps.size) return [];
	const text = (await plugin.store.noteText(date).catch(() => null)) ?? "";
	const rows = plugin.store.rowMap();
	return [...steps].map(([k, s]) => {
		const path = rows.get(k)?.path || k;
		return { path, steps: s, values: countValues(text, path, s) };
	});
}

/** +1 (or -1) on one step of a path's funnel in a date's note. */
export async function bumpStep(plugin: HoursPlugin, date: string, path: string, step: string, by: number): Promise<void> {
	try {
		await plugin.store.editNote(date, (t) => addCount(t, path, step, by), (a, b) => onlyKeysChanged(a, b, new Set([stepKey(path, step)])));
	} catch (e) {
		new Notice(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
		return;
	}
	plugin.changed();
}
