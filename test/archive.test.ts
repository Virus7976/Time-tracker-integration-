import { test } from "node:test";
import assert from "node:assert/strict";
import { MemVault, Clock, makeStore, DAILY_JSON } from "./helpers";
import { SHARED_PATH } from "../src/core/shared";
import { WAITING_PATH } from "../src/core/store";

// Archive files ("Obsi/ObsiTime/Imported from <Source>.md"): read for every date, counted like any entry,
// never written by tracking, edited in place, gone when the file goes. (TimeArchiveTest.kt)

const ARCHIVE = "Obsi/ObsiTime/Imported from WorkingHours.md";
const ARCHIVE_TEXT = [
	"---",
	"tags: [hours-log]",
	"---",
	"%% hours import %%",
	"## 2025-03-01",
	"- 09:00 – 10:00 **School/Math** ★5 ^ta1",
	"- 10:00 – 10:30 **Phone** ^tsame",
	"## 2025-03-02",
	"- 08:00 – 09:00 **Body/Gym** ^ta2",
	"- 10:00 – 10:30 **Phone** ^tsame",
	"%% /hours import %%",
	"",
].join("\n");

function vault(extra: Record<string, string> = {}) {
	return new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, [ARCHIVE]: ARCHIVE_TEXT, ...extra });
}

test("an archive is counted for its dates", async () => {
	const v = vault();
	const s = makeStore(v, new Clock("2026-12-19 14:10"));
	await s.loadShared();
	const d = await s.day("2025-03-01");
	assert.deepEqual(d.entries.map((e) => e.path), ["School/Math", "Phone"]);
	assert.equal(d.total, 90);
	assert.deepEqual((await s.day("2025-03-02")).entries.map((e) => e.path), ["Body/Gym", "Phone"]);
	assert.equal((await s.day("2025-03-03")).entries.length, 0);
	assert.ok(s.isOurs(ARCHIVE));
	assert.ok(s.isArchive(ARCHIVE));
	assert.ok(!s.isArchive("Obsi/ObsiTime/old/Imported from X.md"), "only right in the folder");
	assert.ok(!s.isArchive("Obsi/ObsiTime/Imported from X.sync-conflict-20261219-101010-ABCDEFG.md"));
	assert.equal(s.archivePath("WorkingHours"), ARCHIVE);
	assert.equal(s.archivePath("Toggl/Track"), "Obsi/ObsiTime/Imported from Toggl Track.md");
	assert.equal((await s.archiveEntries())[0].entries.length, 4);
});

test("an archive is read in month mode too, and a move between modes leaves it alone", async () => {
	const v = vault({ [SHARED_PATH]: "---\nstorage: month\n---\n" });
	const s = makeStore(v, new Clock("2026-12-19 14:10"));
	await s.loadShared();
	assert.equal((await s.day("2025-03-01")).total, 90);
	assert.equal(await s.countIn("month"), 0);
});

test("tracking never writes the archive", async () => {
	const v = vault();
	const c = new Clock("2025-03-01 11:00");
	const s = makeStore(v, c);
	await s.loadShared();
	await s.start("Read");
	c.set("2025-03-01 11:30");
	await s.stop();
	await s.add("2025-03-01", { start: 12 * 60, end: 13 * 60, path: "Lunch", rating: null, note: "" });
	assert.equal(v.get(ARCHIVE), ARCHIVE_TEXT);
	assert.deepEqual((await s.day("2025-03-01")).entries.map((e) => e.path), ["School/Math", "Phone", "Read", "Lunch"]);
});

test("an edit rewrites the archived line in place, on that day only", async () => {
	const v = vault();
	const s = makeStore(v, new Clock("2026-12-19 14:10"));
	await s.loadShared();
	await s.edit("2025-03-02", "tsame", { start: 7 * 60, rating: 1, note: "Too long" });
	const want = ARCHIVE_TEXT.replace(
		"- 08:00 – 09:00 **Body/Gym** ^ta2\n- 10:00 – 10:30 **Phone** ^tsame",
		"- 08:00 – 09:00 **Body/Gym** ^ta2\n- 07:00 – 10:30 **Phone** ★1 Too long ^tsame",
	);
	assert.equal(v.get(ARCHIVE), want, "only that day's line changed, not the same id a day before");
	assert.equal(v.get("Daily/2025-03-02.md"), undefined, "no daily note is made");
	assert.equal((await s.day("2025-03-02")).entries.find((e) => e.id === "tsame")!.rating, 1);
	assert.equal((await s.day("2025-03-01")).entries.find((e) => e.id === "tsame")!.min, 30);
	await s.remove("2025-03-01", "tsame");
	const t = v.get(ARCHIVE)!;
	assert.ok(!t.includes("- 10:00 – 10:30 **Phone** ^tsame"));
	assert.ok(t.includes("- 07:00 – 10:30 **Phone** ★1 Too long ^tsame"), "the other day's line stays");
	assert.ok(t.includes("## 2025-03-01\n- 09:00 – 10:00 **School/Math** ★5 ^ta1\n## 2025-03-02"));
});

test("each file is parsed once per change", async () => {
	const v = vault();
	const s = makeStore(v, new Clock("2026-12-19 14:10"));
	await s.loadShared();
	await s.days("2025-01-01", "2025-12-31");
	assert.equal(v.reads.get(ARCHIVE), 1, "a year of days reads the archive once");
	await s.days("2025-02-01", "2025-03-31");
	await s.day("2025-03-01");
	assert.equal(v.reads.get(ARCHIVE), 1, "unchanged: taken from the cache");
	assert.ok(!s.cachedPaths().includes(WAITING_PATH));
	// Changed outside (git pull, the phone): read again.
	v.put(ARCHIVE, ARCHIVE_TEXT.replace("^ta1", "^ta1\n- 11:00 – 12:00 **Read** ^ta3"));
	assert.equal((await s.day("2025-03-01")).total, 150);
	assert.equal(v.reads.get(ARCHIVE), 2);
	// Our own edit forgets the parse too.
	await s.edit("2025-03-01", "ta3", { end: 11 * 60 + 30 });
	assert.equal((await s.day("2025-03-01")).total, 120);
});

test("Waiting is parsed once for a range too", async () => {
	const waiting = "---\ntags: [hours-log]\n---\n%% hours phone %%\n## 2025-03-05\n- 09:00 – 10:00 **Walk** ^tw1\n%% /hours phone %%\n";
	const v = vault({ [WAITING_PATH]: waiting });
	const s = makeStore(v, new Clock("2026-12-19 14:10"));
	await s.loadShared();
	assert.equal((await s.days("2025-03-01", "2025-03-31")).find((d) => d.date === "2025-03-05")!.total, 60);
	assert.equal(v.reads.get(WAITING_PATH), 1);
});

test("deleting the archive file takes it all out", async () => {
	const v = vault();
	const s = makeStore(v, new Clock("2026-12-19 14:10"));
	await s.loadShared();
	assert.equal((await s.day("2025-03-01")).total, 90);
	await v.delete(ARCHIVE);
	assert.equal((await s.day("2025-03-01")).total, 0);
	assert.ok(!s.cachedPaths().some((p) => s.isArchive(p)));
});

test("the date's own entry wins over the archive", async () => {
	const note = "# Time\n%% hours phone %%\n- 09:00 – 09:45 **School/Math** ★4 Redone ^ta1\n%% /hours phone %%\n";
	const v = vault({
		"Daily/2025-03-01.md": note,
		"Obsi/ObsiTime/Imported from Toggl.md": "%% hours import %%\n## 2025-03-01\n- 09:00 – 10:00 **School/Math** ^ta1\n- 13:00 – 14:00 **Gym** ^tg1\n%% /hours import %%\n",
	});
	const s = makeStore(v, new Clock("2026-12-19 14:10"));
	await s.loadShared();
	const d = await s.day("2025-03-01");
	assert.deepEqual(d.entries.map((e) => e.id), ["ta1", "tsame", "tg1"], "one ta1, from the note; one tsame, from the first archive");
	assert.equal(d.entries.find((e) => e.id === "ta1")!.min, 45);
	await s.edit("2025-03-01", "ta1", { rating: 2 });
	assert.ok(v.get("Daily/2025-03-01.md")!.includes("**School/Math** ★2 Redone ^ta1"));
	assert.equal(v.get(ARCHIVE), ARCHIVE_TEXT);
});

test("every entry: the archives too, each id once per date; twins of a union merge once; parsed once per change", async () => {
	const twin = "Daily/2026-12-19.md";
	const v = vault({
		[twin]: ["%% hours desk %%", "- 09:00 – 10:00 **A** ^tx", "- 09:00 – 09:40 **A** ^tx", "%% /hours desk %%", ""].join("\n"),
		"Daily/2025-03-01.md": ["%% hours desk %%", "- 10:00 – 10:30 **Phone** ^tsame", "%% /hours desk %%", ""].join("\n"),
	});
	const s = makeStore(v, new Clock("2026-12-19 14:10"));
	await s.loadShared();
	const all = await s.everyEntry();
	const keys = all.map((e) => `${e.date}|${e.id}`).sort();
	assert.deepEqual(keys, ["2025-03-01|ta1", "2025-03-01|tsame", "2025-03-02|ta2", "2025-03-02|tsame", "2026-12-19|tx"]);
	assert.equal(all.find((e) => e.date === "2025-03-01" && e.id === "tsame")!.path, "Phone");
	const stamp = s.logStamp();
	const reads = v.reads.get(ARCHIVE) ?? 0;
	await s.everyEntry();
	assert.equal(v.reads.get(ARCHIVE) ?? 0, reads, "an unchanged file is not read again");
	assert.equal(s.logStamp(), stamp);
	v.put(twin, v.get(twin)!);
	assert.notEqual(s.logStamp(), stamp, "a changed file changes the stamp");
});
