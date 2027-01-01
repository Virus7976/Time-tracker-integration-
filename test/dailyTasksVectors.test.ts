// A port of ObsiTime's DailyTasksVectorsTest: runs daily-tasks-vectors.json, the inputs and outputs the phone runs
// too. A case that fails here fails there: change the file, then both codes, never one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as DailyTasks from "../src/core/dailyTasks";
import * as TaskBlock from "../src/core/taskBlock";
import * as Aims from "../src/core/aims";
import { Repeat, type DailyTask } from "../src/core/dailyTasks";
import type { TaskFormat, TaskOp } from "../src/core/taskBlock";

const FILE = "C:/Users/jakeg/Downloads/obsitime/core/src/test/resources/daily-tasks-vectors.json";
const skip = existsSync(FILE) ? false : "the vectors file is not on this machine";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Case = any;
const root: Record<string, Case> = skip ? {} : JSON.parse(readFileSync(FILE, "utf-8"));
const cases = (k: string): Case[] => root[k];
const fmt = (c: Case): TaskFormat => ({ dataview: c.format === "dataview", globalFilter: typeof c.filter === "string" ? c.filter : "" });
const op = (s: string): TaskOp => {
	if (s === "tick" || s === "untick" || s === "skip") return s;
	throw new Error("op " + s);
};
const tasks = (c: Case): DailyTask[] => (c.tasks as string[]).map((l) => DailyTasks.parseLine(l)!);

test("parse", { skip }, () => {
	for (const c of cases("parse")) {
		const line: string = c.line;
		const t = DailyTasks.parseLine(line);
		assert.ok(t, "no task: " + line);
		assert.equal(t.name, c.name, line);
		assert.equal(t.path, c.path, line);
		assert.equal(Repeat.text(t.repeat), c.repeat, line);
		assert.equal(t.minutes, Number(c.minutes), line);
		assert.equal(t.paused, c.paused === true || c.paused === "true", line);
		assert.deepEqual(t.was, c.was, line);
		assert.equal(t.start, c.start, line);
		assert.deepEqual(t.extra, c.extra, line);
		// What we write reads back as the same task.
		assert.ok(DailyTasks.sameTask(t, DailyTasks.parseLine(DailyTasks.formatLine(t))), line);
	}
	for (const e of root.notTasks as string[]) assert.equal(DailyTasks.parseLine(e), null, e);
});

test("due", { skip }, () => {
	for (const c of cases("due")) {
		const t = DailyTasks.parseLine(c.line)!;
		const off = new Set<string>(c.daysOff);
		for (const d of c.due as string[]) assert.ok(DailyTasks.isDue(t, d, (x) => off.has(x)), `${c.line} due ${d}`);
		for (const d of c.notDue as string[]) assert.ok(!DailyTasks.isDue(t, d, (x) => off.has(x)), `${c.line} not due ${d}`);
	}
});

test("lineEdits", { skip }, () => {
	for (const c of cases("lineEdits")) {
		const got = TaskBlock.editLine(c.line, op(c.op), c.date, fmt(c));
		assert.equal(got, c.expect, `${c.op}: ${c.line}`);
	}
});

test("notes", { skip }, () => {
	for (const c of cases("notes")) {
		const all = tasks(c);
		const due = (c.due as string[]).map((n) => DailyTasks.find(all, n)!);
		const got = c.op === "ensure" ? TaskBlock.ensure(c.note, due, c.date, fmt(c)) : TaskBlock.apply(c.note, DailyTasks.find(all, c.task)!, op(c.op), c.date, fmt(c), due);
		assert.equal(got, c.expect, c.about);
		assert.ok(TaskBlock.onlyTaskLinesChanged(c.note, got), c.about);
	}
});

test("read", { skip }, () => {
	for (const c of cases("read")) {
		const got = TaskBlock.read(c.note, tasks(c), { dataview: false, globalFilter: c.filter });
		const want = c.expect as Record<string, [string, string | null]>;
		assert.deepEqual([...got.keys()].sort(), Object.keys(want).sort());
		for (const [k, v] of Object.entries(want)) {
			assert.equal(got.get(k)!.state, v[0], k);
			assert.equal(got.get(k)!.date, v[1], k);
		}
	}
});

test("settings sections round trip", { skip }, () => {
	for (const c of cases("settings")) {
		const text: string = c.text;
		const ts = DailyTasks.parse(text);
		assert.deepEqual(ts.map((t) => t.name), c.tasks, c.about);
		assert.equal(DailyTasks.write(text, ts), text, "write back unchanged");
		for (const t of ts) assert.equal(DailyTasks.setTask(text, t), text, "setTask unchanged: " + t.name);
		const aims = Aims.parse(text);
		const want = c.aims as Case[];
		assert.deepEqual(aims.map((a) => a.name), want.map((w) => w.name));
		want.forEach((w, i) => {
			const a = aims[i];
			assert.equal(a.by, w.by);
			assert.deepEqual(a.paths, w.paths);
			assert.equal(a.note, w.note);
			assert.equal(a.becoming, w.becoming);
			assert.deepEqual(a.extra, w.extra);
			assert.deepEqual(a.steps, (w.steps as [string, boolean | string][]).map((s) => ({ text: s[0], done: s[1] === true || s[1] === "true" })));
			assert.equal(Aims.setAim(text, a), text, "setAim unchanged: " + a.name);
		});
	}
});
