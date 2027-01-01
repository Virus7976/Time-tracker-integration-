// A port of ObsiTime's DailyTasksTest: daily tasks, aims, the one thing and funnel counts, what the shared vectors
// do not cover. Dates only, no zones.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as DailyTasks from "../src/core/dailyTasks";
import * as TaskBlock from "../src/core/taskBlock";
import * as Aims from "../src/core/aims";
import * as OneThings from "../src/core/oneThing";
import * as Funnel from "../src/core/funnel";
import { dailyTask, Repeat } from "../src/core/dailyTasks";
import { EMOJI } from "../src/core/taskBlock";
import { aim } from "../src/core/aims";
import { oneThing } from "../src/core/oneThing";
import { DaySpreads } from "../src/core/funnel";
import { readRows } from "../src/core/shared";
import { Lines } from "../src/core/text";
import { addDays } from "../src/core/time";

const d = "2026-12-31";
const task = (line: string) => DailyTasks.parseLine(line)!;

// ------------------------------------------------------------ Definitions

test("setTask changes one line", () => {
	const text = "---\na: 1\n---\n## Daily tasks\n- Make bed\n- Read **School** ⏱ 20m\nMy text\n";
	const read = task("- Read **School** ⏱ 20m");
	assert.equal(DailyTasks.setTask(text, read), text);
	assert.equal(DailyTasks.setTask(text, { ...read, minutes: 30 }), "---\na: 1\n---\n## Daily tasks\n- Make bed\n- Read **School** ⏱ 30m\nMy text\n");
	const gym = dailyTask("Gym", { repeat: Repeat.weekdays([1, 3, 5]) });
	assert.equal(DailyTasks.setTask(text, gym), "---\na: 1\n---\n## Daily tasks\n- Make bed\n- Read **School** ⏱ 20m\n- Gym 🔁 every week on Monday, Wednesday, Friday\nMy text\n");
	const renamed = DailyTasks.rename(task("- Make bed"), "Make the bed");
	assert.equal(DailyTasks.setTask(text, renamed, "Make bed"), "---\na: 1\n---\n## Daily tasks\n- Make the bed (was Make bed)\n- Read **School** ⏱ 20m\nMy text\n");
	assert.equal(DailyTasks.removeTask(text, "make BED"), "---\na: 1\n---\n## Daily tasks\n- Read **School** ⏱ 20m\nMy text\n");
	assert.equal(DailyTasks.removeTask(text, "Nothing"), text);
});

test("section is added when missing", () => {
	const bed = task("- Make bed");
	assert.equal(DailyTasks.setTask("# Note\n", bed), "# Note\n\n## Daily tasks\n- Make bed\n");
	assert.equal(DailyTasks.setTask("", bed), "## Daily tasks\n- Make bed\n");
	assert.equal(DailyTasks.setTask("## Daily tasks\n- Make bed", dailyTask("Read")), "## Daily tasks\n- Make bed\n- Read");
	assert.equal(DailyTasks.setTask("## Daily tasks\r\n- Make bed\r\n", dailyTask("Read", { minutes: 20 })), "## Daily tasks\r\n- Make bed\r\n- Read ⏱ 20m\r\n");
});

test("write reorders and keeps lines", () => {
	const text = "## Daily tasks\n- Make bed 🔁 every day\n- Read\n\nAfter\n";
	const ts = DailyTasks.parse(text);
	assert.equal(DailyTasks.write(text, ts), text);
	assert.equal(DailyTasks.write(text, [...ts].reverse()), "## Daily tasks\n- Read\n- Make bed 🔁 every day\n\nAfter\n");
});

test("neighbours are never swallowed", () => {
	const templates = "## Daily tasks\n- Make bed\n## Day templates\n### School day\n- [ ] 08:30 – 15:00 **School**\n";
	assert.deepEqual(DailyTasks.parse(templates).map((t) => t.name), ["Make bed"]);
	assert.equal(DailyTasks.setTask(templates, dailyTask("Read")), "## Daily tasks\n- Make bed\n- Read\n## Day templates\n### School day\n- [ ] 08:30 – 15:00 **School**\n");
	const table = "## Daily tasks\n- Make bed\n| Path | Goal |\n| --- | --- |\n| School | 1h |\n";
	const out = DailyTasks.setTask(table, dailyTask("Read"));
	assert.equal(out, "## Daily tasks\n- Make bed\n- Read\n| Path | Goal |\n| --- | --- |\n| School | 1h |\n");
	assert.deepEqual(readRows(out).map((r) => r.path), ["School"]);
	assert.deepEqual(readRows(DailyTasks.write(out, [])).map((r) => r.path), ["School"]);
});

test("rename, find and due", () => {
	const t = task("- A");
	const back = DailyTasks.rename(DailyTasks.rename(t, "B"), "A");
	assert.equal(back.name, "A");
	assert.deepEqual(back.was, ["B"]);
	const journal = task("- Journal (was Diary)");
	assert.equal(DailyTasks.find([task("- Make bed"), journal], "diary"), journal);
	assert.equal(DailyTasks.find([journal], ""), null);
	const s = { daysOff: ["2026-12-31"] };
	assert.equal(DailyTasks.isDue(task("- Make bed"), d, s), false);
	assert.equal(DailyTasks.isDue(task("- Make bed"), addDays(d, 1), s), true);
	assert.deepEqual(DailyTasks.dueOn([task("- Floss 🔁 every weekday"), task("- Gym 🔁 every week on Sat")], d).map((x) => x.name), ["Floss"]);
});

// ------------------------------------------------------------ The daily note block

test("hand-written lines survive a tick", () => {
	const note = "# Day\n- [ ] Call bank 📅 2027-01-04 ⏫ #admin [owner:: me] ^call1\n- [ ] Make bed 🔁 every day 📅 2026-12-31 ^mb\n";
	const bed = task("- Make bed");
	const ticked = TaskBlock.apply(note, bed, "tick", d);
	assert.equal(ticked, "# Day\n- [ ] Call bank 📅 2027-01-04 ⏫ #admin [owner:: me] ^call1\n- [x] Make bed 🔁 every day 📅 2026-12-31 ✅ 2026-12-31 ^mb\n");
	assert.ok(TaskBlock.onlyTaskLinesChanged(note, ticked));
	assert.equal(TaskBlock.apply(ticked, bed, "untick", d), note, "tick then untick gives the same bytes");
	assert.equal(TaskBlock.read(ticked, [bed]).get(DailyTasks.key("Make bed"))!.state, "done");
});

test("guard catches other changes", () => {
	const old = "# Day\n- [ ] Make bed\n";
	assert.ok(TaskBlock.onlyTaskLinesChanged(old, "# Day\n- [x] Make bed ✅ 2026-12-31\n"));
	assert.ok(!TaskBlock.onlyTaskLinesChanged(old, "# Day changed\n- [ ] Make bed\n"));
	assert.ok(!TaskBlock.onlyTaskLinesChanged(old, "# Day\n- [x] Make bed now\n"));
	assert.ok(!TaskBlock.onlyTaskLinesChanged(old, "# Day\n"));
	assert.ok(TaskBlock.onlyTaskLinesChanged("a\n%% obsi-tasks %%\n- [ ] X\n%% /obsi-tasks %%\n", "a\n%% obsi-tasks %%\n- [ ] Y\n%% /obsi-tasks %%\n"));
});

test("never a note just for tasks", () => {
	assert.equal(TaskBlock.needsWrite(false, false), false);
	assert.equal(TaskBlock.needsWrite(true, false), true);
	assert.equal(TaskBlock.needsWrite(false, true), true);
	assert.equal(TaskBlock.ensure("# Day\n", [], d), "# Day\n");
});

test("Tasks plugin settings", () => {
	assert.deepEqual(TaskBlock.fromTasksPlugin(`{"globalFilter":"#task","taskFormat":"dataview","other":1}`), { dataview: true, globalFilter: "#task" });
	assert.deepEqual(TaskBlock.fromTasksPlugin(`{"taskFormat":"tasksPluginEmoji"}`), EMOJI);
	assert.deepEqual(TaskBlock.fromTasksPlugin(null), EMOJI);
	assert.deepEqual(TaskBlock.fromTasksPlugin("not json"), EMOJI);
	assert.deepEqual(TaskBlock.fromTasksPlugin("[1, 2]"), EMOJI);
});

// ------------------------------------------------------------ Aims

const aims = "## Aims\n\n### Engineering\nBy: 2027-09-01\nSteps:\n- [x] A ✅ 2026-11-02\n- [ ] B\n- [ ] C\n\n### Fitness\nPaths: Body\n\n## Day templates\n### School day\nDays: Mon\n";

test("aims read and steps", () => {
	const a = Aims.parse(aims);
	assert.deepEqual(a.map((x) => x.name), ["Engineering", "Fitness"]);
	assert.equal(Aims.byDate(a[0]), "2027-09-01");
	assert.deepEqual(Aims.nextStep(a[0]), [2, 3, { text: "B", done: false }]);
	assert.equal(Aims.nextStep(a[1]), null);
	assert.equal(Aims.aimOf(a, "Body/Gym"), a[1]);
	assert.equal(Aims.aimOf(a, "School"), null);
	assert.equal(Aims.editStep(aims, "engineering", 1, "tick", d), aims.replace("- [ ] B\n", "- [x] B ✅ 2026-12-31\n"));
	assert.equal(Aims.editStep(aims, "Engineering", 9, "tick", d), aims);
});

test("aims write only their lines", () => {
	const eng = Aims.parse(aims)[0];
	assert.equal(Aims.setAim(aims, { ...eng, becoming: "An engineer" }), aims.replace("By: 2027-09-01\n", "By: 2027-09-01\nBecoming: An engineer\n"));
	assert.equal(Aims.setAim(aims, aim("Music", { paths: ["Piano"] })), aims.replace("Paths: Body\n", "Paths: Body\n\n### Music\nPaths: Piano\n"));
	assert.equal(Aims.removeAim(aims, "Fitness"), aims.replace("\n### Fitness\nPaths: Body\n", ""));
	assert.equal(Aims.setAim(aims, { ...Aims.parse(aims)[1], name: "Health" }, "Fitness"), aims.replace("### Fitness", "### Health"));
	assert.equal(Aims.setAim("# x\n", aim("Run", { by: "2027-06-01" })), "# x\n\n## Aims\n\n### Run\nBy: 2027-06-01\n");
});

// ------------------------------------------------------------ The one thing

test("one thing keeps other front matter", () => {
	const note = "---\ntags: [daily]\nday-rating: 4\n---\nBody\n";
	const o = oneThing({ text: "Finish the lab", path: "School/Physics", done: "yes" });
	const out = OneThings.write(note, o);
	assert.equal(out, "---\ntags: [daily]\nday-rating: 4\none-thing: Finish the lab\none-thing-path: School/Physics\none-thing-done: yes\n---\nBody\n");
	assert.deepEqual(OneThings.read(out), o);
	assert.equal(OneThings.write(out, o), out);
	assert.equal(OneThings.write(out, oneThing()), note);
	assert.equal(OneThings.write("Body\n", oneThing()), "Body\n");
	const colon = oneThing({ text: "Lab: part 2", inTheWay: "Kids were sick", tried: "kept" });
	const back = OneThings.read(OneThings.write(note, colon));
	assert.deepEqual(back, colon);
	assert.equal(OneThings.inTheWayKind(back), null);
	assert.equal(OneThings.inTheWayOf("Avoided it"), "avoided");
	assert.equal(OneThings.inTheWayOf("plan-off"), "plan-off");
	assert.equal(OneThings.inTheWayOf("Plan was off"), "plan-off");
	assert.equal(OneThings.inTheWayOf("URGENT"), "urgent");
	assert.equal(OneThings.inTheWayOf(""), null);
});

test("auto done rule", () => {
	assert.equal(OneThings.autoDone(oneThing({ text: "Make bed" }), new Set(["make bed"]), null, false), "yes");
	const lab = oneThing({ text: "Lab", path: "School" });
	assert.equal(OneThings.autoDone(lab, new Set(), 0.5, false), "yes");
	assert.equal(OneThings.autoDone(lab, new Set(), 0.49, false), null);
	assert.equal(OneThings.autoDone(lab, new Set(), null, false), null);
	assert.equal(OneThings.autoDone(lab, new Set(), null, true), "yes");
	assert.equal(OneThings.autoDone({ ...lab, done: "partly" }, new Set(["lab"]), 1.0, true), "partly");
	assert.equal(OneThings.autoDone(oneThing(), new Set(), 1.0, true), null);
});

// ------------------------------------------------------------ Funnel counts and the floor

test("funnel column", () => {
	const s = "---\na: 1\n---\n| Path | Colour | Goal | Counts for | Counts |\n| ---- | ------ | ---- | ---------- | ------ |\n" +
		"| Business/Outreach |  |  | Daily tasks | Dials › Pitches › Conversations › Booked |\n| Cleaning |  |  | Daily tasks |  |\n";
	assert.deepEqual(Funnel.readSteps(s), new Map([["business/outreach", ["Dials", "Pitches", "Conversations", "Booked"]]]));
	assert.deepEqual(Funnel.readSteps("| Path | Counts for |\n| --- | --- |\n| Cleaning | Daily tasks |\n"), new Map());
	assert.deepEqual(Funnel.splitSteps("Calls, Demos > Won, won"), ["Calls", "Demos", "Won"]);

	const l = new Lines("| Path | Goal |\n| --- | --- |\n| Sales | 5 times a day |\n| Gym |  |\n");
	assert.ok(Funnel.setSteps(l, "sales", ["Calls", "Demos"]));
	assert.equal(l.toString(), "| Path | Goal | Counts |\n| --- | --- | ------ |\n| Sales | 5 times a day | Calls › Demos |\n| Gym |  |  |\n");
	assert.ok(!Funnel.setSteps(l, "Sales", ["Calls", "Demos"]));
	assert.ok(!Funnel.setSteps(l, "Nope", ["Calls"]));
	assert.deepEqual(Funnel.readSteps(l.toString()), new Map([["sales", ["Calls", "Demos"]]]));
	assert.equal(readRows(l).find((r) => r.path === "Sales")!.goal, "5 times a day");
});

test("funnel numbers", () => {
	const p = "Business/Outreach";
	const steps = ["Dials", "Pitches", "Conversations", "Booked"];
	assert.equal(Funnel.stepKey(p, "Dials"), "outreach-dials");
	assert.equal(Funnel.stepKey("Body Care", "Push ups"), "body-care-push-ups");
	const note = "---\noutreach-dials: 42\noutreach-pitches: 9\noutreach-booked: 1\n---\n";
	assert.deepEqual(Funnel.values(note, p, steps), [42, 9, 0, 1]);
	assert.equal(Funnel.add(note, p, "Conversations"), "---\noutreach-dials: 42\noutreach-pitches: 9\noutreach-booked: 1\noutreach-conversations: 1\n---\n");
	assert.deepEqual(Funnel.values(Funnel.add(note, p, "Dials"), p, steps), [43, 9, 0, 1]);
	assert.equal(Funnel.setValue(note, p, "Booked", 0), "---\noutreach-dials: 42\noutreach-pitches: 9\n---\n");
	// Over a spring-forward weekend: each date once.
	const from = "2027-03-13";
	const notes = new Map([[from, note], [addDays(from, 2), note]]);
	assert.deepEqual(Funnel.totals(from, addDays(from, 2), p, steps, (x) => notes.get(x)), [84, 18, 0, 2]);
	assert.deepEqual(Funnel.conversions([42, 9, 3, 1]), [9 / 42, 3 / 9, 1 / 3]);
	assert.deepEqual(Funnel.conversions([0, 0]), [null]);
	assert.equal(Funnel.formatValues([42, 9, 3, 1]), "42 › 9 › 3 › 1");
});

test("floor, average and best", () => {
	const v = new Map([[d, 8], [addDays(d, -1), 3], [addDays(d, -2), 5]]);
	assert.deepEqual(DaySpreads.of(d, (x) => v.get(x), { days: 7 }), { floor: 0, average: 16 / 7, best: 8, days: 7 });
	assert.deepEqual(DaySpreads.of(d, (x) => v.get(x), { days: 7, missingAsZero: false }), { floor: 3, average: 16 / 3, best: 8, days: 3 });
	assert.deepEqual(DaySpreads.of(d, (x) => v.get(x), { days: 7, missingAsZero: false, skip: (x) => x === addDays(d, -1) }), { floor: 5, average: 6.5, best: 8, days: 2 });
	assert.equal(DaySpreads.of(d, () => null, { days: 7, missingAsZero: false }), null);
	assert.equal(DaySpreads.of("2027-03-20", () => 1)!.days, 28);
});
