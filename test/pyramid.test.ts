// The pyramid's offers (a port of ObsiTime's PyramidOffers) and the store's text edits of the settings note and the daily note.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dailyTaskOffer, floorOffer, partOf, taskFor, weekStartOf } from "../src/core/pyramidOffers";
import { dailyTask, parse as parseTasks, setTask } from "../src/core/dailyTasks";
import { apply, read } from "../src/core/taskBlock";
import { SHARED_PATH } from "../src/core/shared";
import { days, e, hm } from "./fixtures";
import { Clock, DAILY_JSON, makeStore, MemVault } from "./helpers";

test("pyramid: a habit at one part of the day becomes a daily task offer", () => {
	const today = "2027-01-11";
	const dates = Array.from({ length: 7 }, (_, i) => `2027-01-0${i + 4}`);
	const ds = days(dates, dates.slice(0, 5).map((d, i) => e(d, `r${i}`, hm(7), hm(7, 30), "Body/Stretch")));
	const o = dailyTaskOffer(ds, today, [], () => false, () => false)!;
	assert.equal(o.id, "daily-task:Body/Stretch");
	assert.equal(o.text, "Stretch on 5 of 7 mornings. Make it a daily task?");
	assert.equal(o.target, "every weekday");
	assert.equal(taskFor(o).name, "Stretch");
	assert.equal(dailyTaskOffer(ds, today, [dailyTask("Stretch")], () => false, () => false), null, "a task already there");
	assert.equal(dailyTaskOffer(ds, today, [], () => false, (id) => id === "daily-task:Body/Stretch"), null);
	assert.equal(partOf(hm(13)), "afternoons");
	assert.equal(partOf(hm(25)), "mornings");
	assert.equal(weekStartOf("2027-01-13", 1), "2027-01-11");
});

test("pyramid: the floor is the lowest week, rounded down, when there is no goal", () => {
	const s = { floor: 200, average: 300, best: 400, days: 4 };
	const o = floorOffer("Reading", s, undefined, false, () => false)!;
	assert.equal(o.text, "Your lowest week was 3h 15m. Make 3h 15m your minimum?");
	assert.equal(floorOffer("Reading", { ...s, days: 3 }, undefined, false, () => false), null);
	assert.equal(floorOffer("Reading", { ...s, floor: 50 }, undefined, false, () => false), null);
	assert.equal(floorOffer("Reading", s, { path: "Reading", goal: "30m day" } as never, false, () => false), null);
});

test("pyramid: tasks go into the settings note and ticks into the daily note", async () => {
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, "Templates/Daily Note Template.md": "# Time\n", [SHARED_PATH]: "---\ntotals-writer: desk\n---\n\n## Paths\n" });
	const s = makeStore(v, new Clock("2027-01-11 09:00"));
	await s.loadShared();
	await s.editSharedText((t) => setTask(t, dailyTask("Make bed")));
	assert.deepEqual(s.tasks.map((t) => t.name), ["Make bed"]);
	assert.ok(v.get(SHARED_PATH)!.includes("## Paths"), "the rest of the note stays");
	const task = parseTasks(v.get(SHARED_PATH)!)[0];
	assert.ok(await s.editNote("2027-01-11", (t) => apply(t, task, "tick", "2027-01-11")));
	const note = v.get("Daily/2027-01-11.md")!;
	assert.equal(read(note, [task]).get("make bed")?.state, "done");
});

test("pyramid: ticks, Not today, the one thing and funnel counts change notes that already hold them", async () => {
	const { onlyTaskLinesChanged } = await import("../src/core/taskBlock");
	const { onlyKeysChanged } = await import("../src/core/frontmatter");
	const { KEYS, write: writeOne, oneThing } = await import("../src/core/oneThing");
	const { add, stepKey } = await import("../src/core/funnel");
	const day = "---\ntags: daily\none-thing: Finish the lab\njob-hunt-applied: 1\n---\n# Today\n- [ ] Call dentist 📅 2027-01-11 ⏫ #health ^dent1\n";
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, "Templates/Daily Note Template.md": "# Time\n", [SHARED_PATH]: "---\ntotals-writer: desk\n---\n\n## Paths\n", "Daily/2027-01-11.md": day });
	const s = makeStore(v, new Clock("2027-01-11 09:00"));
	await s.loadShared();
	const bed = dailyTask("Make bed"), read2 = dailyTask("Read");
	const due = [bed, read2];
	const tick = (t: typeof bed, op: "tick" | "untick" | "skip") => s.editNote("2027-01-11", (x) => apply(x, t, op, "2027-01-11", undefined, due), onlyTaskLinesChanged);
	await tick(bed, "tick");
	// The block is there now: without the task check, changing its lines is refused as "your own text".
	await assert.rejects(s.editNote("2027-01-11", (x) => apply(x, read2, "skip", "2027-01-11", undefined, due)));
	await tick(read2, "skip");
	await tick(bed, "untick");
	await tick(bed, "tick");
	const n = v.get("Daily/2027-01-11.md")!;
	assert.equal(read(n, due).get("make bed")?.state, "done");
	assert.equal(read(n, due).get("read")?.state, "skipped");
	assert.ok(n.includes("- [ ] Call dentist 📅 2027-01-11 ⏫ #health ^dent1"), "the person's task keeps every field");
	// The one thing changes from one text to another; only its keys.
	const keys = new Set(KEYS);
	await s.editNote("2027-01-11", (x) => writeOne(x, oneThing({ text: "Apply to the U of A", done: "partly" })), (a, b) => onlyKeysChanged(a, b, keys));
	assert.match(v.get("Daily/2027-01-11.md")!, /one-thing: Apply to the U of A/);
	// A funnel count goes from 1 to 2.
	await s.editNote("2027-01-11", (x) => add(x, "Job hunt", "Applied", 1), (a, b) => onlyKeysChanged(a, b, new Set([stepKey("Job hunt", "Applied")])));
	assert.match(v.get("Daily/2027-01-11.md")!, /job-hunt-applied: 2/);
	// The check still refuses a change outside what it allows.
	await assert.rejects(s.editNote("2027-01-11", (x) => x.replace("Call dentist", "Call mum"), onlyTaskLinesChanged));
	assert.ok(onlyKeysChanged("---\na: 1\nb: x\n---\nbody\n", "---\na: 2\nb: x\n---\nbody\n", new Set(["a"])));
	assert.ok(!onlyKeysChanged("---\na: 1\nb: x\n---\nbody\n", "---\na: 2\nb: y\n---\nbody\n", new Set(["a"])));
	assert.ok(!onlyKeysChanged("---\na: 1\n---\nbody\n", "---\na: 2\n---\nbody!\n", new Set(["a"])));
});
