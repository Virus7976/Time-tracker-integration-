import { test } from "node:test";
import assert from "node:assert/strict";
import { MemVault, Clock, makeStore, DAILY_JSON } from "./helpers";

// Undo writes back the exact line, in the file it was in (store.undo with a Was from edit or remove).

const D = "2026-12-21";
const PATH = `Daily/${D}.md`;
const ODD = "-   09:00 – 10:00   **A**  ★4  #x ^ta"; // spacing no writer makes: Undo must keep it
const NOTE = ["# Time", "%% hours desk %%", ODD, "- 10:00 – 11:00 **B** ^tb", "%% /hours desk %%", ""].join("\n");
const ARCHIVE = "Obsi/ObsiTime/Imported from WorkingHours.md";
const ARCHIVE_TEXT = ["---", "tags: [hours-log]", "---", "%% hours import %%", "## 2025-03-01", "- 09:00 – 10:00 **School/Math** ★5 ^ta1", "- 11:00 – 11:30 **Phone** ^ta2", "%% /hours import %%", ""].join("\n");

/** The entry lines of the note, in order. */
const entryLines = (t: string) => t.split("\n").filter((x) => /\^t[a-z0-9]+$/.test(x));

function setup() {
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, [PATH]: NOTE, [ARCHIVE]: ARCHIVE_TEXT });
	return { v, s: makeStore(v, new Clock(`${D} 12:00`)) };
}

test("Undo of an edit puts the exact line back", async () => {
	const { v, s } = setup();
	await s.loadShared();
	const was = await s.edit(D, "ta", { end: 9 * 60 + 30, note: "#y" });
	assert.equal(was.raw, ODD);
	assert.notEqual(v.get(PATH), NOTE);
	await s.undo(was);
	assert.deepEqual(entryLines(v.get(PATH)!), [ODD, "- 10:00 – 11:00 **B** ^tb"]);
});

test("Undo of a new start puts the line back in its place, exactly", async () => {
	const { v, s } = setup();
	await s.loadShared();
	const was = await s.edit(D, "ta", { start: 10 * 60 + 30 });
	await s.undo(was);
	assert.deepEqual(entryLines(v.get(PATH)!), [ODD, "- 10:00 – 11:00 **B** ^tb"]);
});

test("Undo of a delete puts the line back exactly", async () => {
	const { v, s } = setup();
	await s.loadShared();
	const was = (await s.remove(D, "ta"))!;
	assert.ok(!v.get(PATH)!.includes("^ta\n"));
	await s.undo(was);
	assert.deepEqual(entryLines(v.get(PATH)!), [ODD, "- 10:00 – 11:00 **B** ^tb"]);
});

test("Undo of a deleted archive entry puts it back in its Imported from file, not the daily note", async () => {
	const { v, s } = setup();
	await s.loadShared();
	const was = (await s.remove("2025-03-01", "ta1"))!;
	assert.equal(was.path, ARCHIVE);
	await s.undo(was);
	assert.equal(v.get(ARCHIVE), ARCHIVE_TEXT);
	assert.equal(v.get("Daily/2025-03-01.md"), undefined, "no daily note made for it");
});

test("Undo keeps an end given instead (an entry stopped since does not run again)", async () => {
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, [PATH]: ["%% hours desk %%", "- 09:00 – **A** ^ta", "%% /hours desk %%", ""].join("\n") });
	const s = makeStore(v, new Clock(`${D} 12:00`));
	await s.loadShared();
	const was = await s.edit(D, "ta", { note: "#late" });
	await s.edit(D, "ta", { end: 11 * 60 });
	await s.undo(was, { end: 11 * 60 });
	assert.ok(v.get(PATH)!.includes("- 09:00 – 11:00 **A** ^ta"), v.get(PATH));
});
