/**
 * The goal pyramid in Hours: aims (top), paths and their goals (middle), daily tasks (bottom), the one thing, Try
 * next and funnel counts. The formats are core's (dailyTasks.ts, taskBlock.ts, aims.ts, oneThing.ts, funnel.ts),
 * so the phone reads and writes the same lines. Daily tasks and aims live in the shared settings note; ticks live in
 * the daily note between %% obsi-tasks %% markers, written only on a tick.
 */
import { Notice } from "obsidian";
import { aim, aimOf, nextStep, setAim as writeAim, type Aim } from "./core/aims";
import { dailyTask, dueOn, key as taskKey, setTask, type DailyTask } from "./core/dailyTasks";
import { add as addCount, readSteps, values as countValues } from "./core/funnel";
import { oneThing, read as readOneThing, write as writeOneThing, type OneThing } from "./core/oneThing";
import { cleanPath, keyOf, leafOf } from "./core/paths";
import { isDayOff } from "./core/shared";
import { apply, EMOJI, fromTasksPlugin, read as readMarks, type TaskFormat, type TaskMark, type TaskOp } from "./core/taskBlock";
import { addDays } from "./core/time";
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
	const ok = await store.editNote(date, (t) => apply(t, task, op, date, fmt, due.length ? due : [task]));
	if (!ok) {
		new Notice("No daily note for that day, and it could not be made.");
		return;
	}
	plugin.changed();
	if (undo) plugin.undoNotice(op === "tick" ? `Done: ${task.name}.` : op === "skip" ? `Not today: ${task.name}.` : `Not done: ${task.name}.`, () => setTaskState(plugin, task, "untick", date, false));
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
	const choices: Choice<Aim>[] = aims.map((a) => ({ label: a.name, detail: a === now ? "Its aim now" : a.by ? `By ${a.by}` : undefined, value: a }));
	const picked = await pickOne(plugin.app, {
		placeholder: `${path} is for which aim?`,
		choices,
		enter: "set",
		typed: (q) => (q.trim() && !aims.some((a) => a.name.toLowerCase() === q.trim().toLowerCase()) ? { label: q.trim(), detail: "New aim", value: aim(q.trim()) } : null),
	});
	if (!picked) return;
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
	await plugin.store.editNote(date, (t) => writeOneThing(t, o));
	plugin.changed();
}

/** Asks for the one thing: the words, and a path when it names one. */
export async function askOneThing(plugin: HoursPlugin, date: string): Promise<void> {
	const was = await oneThingOn(plugin, date);
	const text = await askText(plugin.app, { title: "The one thing", value: was.text, placeholder: "If only one thing gets done today", ok: "Save" });
	if (text === null) return;
	const words = text.trim();
	const path = plugin.store.knownPaths().find((p) => keyOf(p) === keyOf(words) || leafOf(p).toLowerCase() === words.toLowerCase()) ?? was.path;
	await saveOneThing(plugin, date, { ...was, text: words, path: words ? path : "" });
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
	await plugin.store.editNote(date, (t) => addCount(t, path, step, by));
	plugin.changed();
}
