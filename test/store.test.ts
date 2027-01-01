import { test } from "node:test";
import assert from "node:assert/strict";
import { MemVault, Clock, makeStore, DAILY_JSON, DESK_WRITES } from "./helpers";
import { SHARED_PATH } from "../src/core/shared";
import { WAITING_PATH } from "../src/core/store";
import { parseDoc } from "../src/core/doc";
import { readFrontmatter } from "../src/core/frontmatter";

const TEMPLATE = "---\ntags:\n  - daily\nm_log:\nb_log:\n---\n# {{date:dddd}}\n\n# Schedule\n\n# Time\n```hours\n```\n\n# Notes\n";

function vault(extra: Record<string, string> = {}) {
	return new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, "Templates/Daily Note Template.md": TEMPLATE, ...extra });
}

test("start makes today's note from the template and writes the entry under # Time", async () => {
	const v = vault();
	const c = new Clock("2026-12-19 14:10");
	const s = makeStore(v, c);
	await s.loadShared();
	const r = await s.start("School/Math");
	const note = v.get("Daily/2026-12-19.md")!;
	// No phone seen: this desk writes the totals too.
	assert.equal(note, `---\ntags:\n  - daily\nm_log:\nb_log:\ntime-total: 0\ntime-untracked: 0\ntime-good: 0\n---\n# Saturday\n\n# Schedule\n\n# Time\n\`\`\`hours\n\`\`\`\n%% hours desk %%\n- 14:10 – **School/Math** ^${r.entry.id}\n%% /hours desk %%\n\n# Notes\n`);
	assert.equal(r.ended, null);
	assert.equal(v.get(SHARED_PATH), undefined, "no settings file is made just by tracking");
	const run = await s.running();
	assert.equal(run!.id, r.entry.id);
});

test("switching ends ours at that minute; stop writes the end; a run under a minute is dropped", async () => {
	const v = vault();
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c);
	await s.loadShared();
	const a = await s.start("Read");
	c.set("2026-12-19 09:45");
	const b = await s.start("Phone");
	assert.equal(b.ended!.id, a.entry.id);
	assert.equal(b.ended!.min, 45);
	c.set("2026-12-19 10:00");
	const ended = await s.stop();
	assert.equal(ended!.min, 15);
	assert.equal(await s.running(), null);
	const d = await s.day("2026-12-19");
	assert.deepEqual(d.entries.map((e) => [e.path, e.start, e.end]), [["Read", 540, 585], ["Phone", 585, 600]]);
	// A start and stop in the same minute leaves nothing.
	await s.start("Oops");
	const none = await s.stop();
	assert.equal(none, null);
	assert.equal((await s.day("2026-12-19")).entries.length, 2);
	assert.equal(await s.stop(), null, "stop with nothing running does nothing");
});

test("an entry running past midnight ends with +1 in the day it started", async () => {
	const v = vault();
	const c = new Clock("2026-12-19 23:12");
	const s = makeStore(v, c);
	await s.loadShared();
	const r = await s.start("Body/Sleep");
	c.set("2026-12-20 06:48");
	await s.start("Body/Eating");
	assert.ok(v.get("Daily/2026-12-19.md")!.includes(`- 23:12 – 06:48+1 **Body/Sleep** ^${r.entry.id}`));
	assert.ok(v.get("Daily/2026-12-20.md")!.includes("- 06:48 – **Body/Eating**"));
	const d = await s.day("2026-12-19");
	// Sleep is off the clock: its minutes stay on the day it started (Sleep's own row), out of the total.
	assert.equal(d.rolled.get("body/sleep"), 456);
	assert.equal(d.total, 0);
	assert.equal((await s.days("2026-12-19", "2026-12-19", true))[0].total, 456);
});

test("another device's running entry: our start closes it without touching its lines; stop ends it in place", async () => {
	const phoneNote = "# Time\n%% hours phone %%\n- 08:00 – **Phone** ^tphone1\n%% /hours phone %%\n";
	const v = vault({ [SHARED_PATH]: "---\ndevices: { phone: UTC, desk: UTC }\n---\n", "Daily/2026-12-19.md": phoneNote });
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c);
	await s.loadShared();
	const r = await s.start("Work");
	assert.equal(r.ended, null);
	const note = v.get("Daily/2026-12-19.md")!;
	assert.ok(note.startsWith(phoneNote.slice(0, phoneNote.indexOf("%% /hours phone %%") + 18)), "the phone's lines are untouched");
	const d = await s.day("2026-12-19");
	assert.equal(d.entries.find((e) => e.id === "tphone1")!.until, 540);
	// Now the phone starts again later; we stop: the phone's running line gets the end.
	v.put("Daily/2026-12-19.md", v.get("Daily/2026-12-19.md")!.replace("%% /hours phone %%", "- 09:30 – **Call** ^tphone2\n%% /hours phone %%"));
	c.set("2026-12-19 10:00");
	const ended = await s.stop();
	assert.equal(ended!.id, "tphone2");
	assert.ok(v.get("Daily/2026-12-19.md")!.includes("- 09:30 – 10:00 **Call** ^tphone2"));
});

test("start N minutes ago: never before the last entry's end", async () => {
	const v = vault({ "Daily/2026-12-19.md": "# Time\n%% hours phone %%\n- 09:00 – 09:50 **Read** ^a\n%% /hours phone %%\n" });
	const c = new Clock("2026-12-19 10:00");
	const s = makeStore(v, c);
	await s.loadShared();
	const r = await s.start("Phone", new Date(2026, 11, 19, 9, 30));
	assert.equal(r.entry.start, 9 * 60 + 50);
	const r2 = await s.start("Gym", new Date(2026, 11, 19, 9, 40));
	assert.equal(r2.entry.start, 9 * 60 + 50, "the running entry is replaced, not overlapped");
	assert.equal((await s.running())!.path, "Gym");
});

test("start N minutes ago: never before what is running", async () => {
	const v = vault();
	const c = new Clock("2026-12-19 10:00");
	const s = makeStore(v, c);
	await s.loadShared();
	await s.start("A");
	c.set("2026-12-19 10:30");
	await s.start("B", new Date(2026, 11, 19, 10, 20));
	let d = await s.day("2026-12-19");
	assert.deepEqual(d.entries.map((e) => [e.path, e.start, e.end]), [["A", 600, 620], ["B", 620, null]]);
	await s.start("C", new Date(2026, 11, 19, 9, 0));
	d = await s.day("2026-12-19");
	assert.deepEqual(d.entries.map((e) => [e.path, e.start]), [["A", 600], ["C", 620]], "B was replaced (zero minutes)");
});

test("edit, rate, note, remove and add, in any order, keep the note around them", async () => {
	const v = vault();
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c);
	await s.loadShared();
	const a = await s.start("Read");
	c.set("2026-12-19 10:00");
	await s.stop();
	await s.edit("2026-12-19", a.entry.id, { rating: 5, note: "Chapter 3 #focus" });
	assert.ok(v.get("Daily/2026-12-19.md")!.includes(`- 09:00 – 10:00 **Read** ★5 Chapter 3 #focus ^${a.entry.id}`));
	const g = await s.add("2026-12-19", { start: 7 * 60, end: 8 * 60, path: "Gym", rating: null, note: "" });
	await s.edit("2026-12-19", a.entry.id, { start: 6 * 60 });
	const d = await s.day("2026-12-19");
	assert.deepEqual(d.entries.map((e) => e.path), ["Read", "Gym"]);
	assert.equal(parseDoc(v.get("Daily/2026-12-19.md")!, "2026-12-19").entries[0].path, "Read", "a new start moves the line into order");
	await s.remove("2026-12-19", g.id);
	assert.equal((await s.day("2026-12-19")).entries.length, 1);
	await assert.rejects(s.edit("2026-12-19", "nope", { rating: 1 }));
	assert.ok(v.get("Daily/2026-12-19.md")!.includes("# Notes\n"));
});

test("totals go into the front matter by line, only when the desk is the totals writer", async () => {
	const v = vault({ [SHARED_PATH]: DESK_WRITES });
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c);
	await s.loadShared();
	await s.start("School/Math");
	c.set("2026-12-19 10:00");
	const e = await s.stop();
	await s.edit("2026-12-19", e!.id, { rating: 5 });
	const note = v.get("Daily/2026-12-19.md")!;
	assert.ok(note.startsWith("---\ntags:\n  - daily\nm_log:\nb_log:\ntime-total: 60\ntime-untracked: 0\ntime-good: 60\ntime-school: 60\ntime-rating: 5\n---\n"), note);
	// The phone as writer, and the phone has been seen: the desk writes no keys.
	const v2 = vault({ [SHARED_PATH]: "---\ntotals-writer: phone\ndevices: { phone: America/Edmonton, desk: America/Edmonton }\n---\n" });
	const s2 = makeStore(v2, new Clock("2026-12-19 09:00"));
	await s2.loadShared();
	await s2.start("A");
	assert.equal(readFrontmatter(v2.get("Daily/2026-12-19.md")!)["time-total"], undefined);
});

test("standalone: with no phone ever seen, this device writes the totals with zero setup", async () => {
	// No settings file at all: the default writer is "phone", but no device has been seen.
	const v = vault();
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c, "desk", { zone: "America/Edmonton" });
	await s.loadShared();
	assert.equal(s.shared.totalsWriter, "phone");
	assert.equal(s.isTotalsWriter(), true);
	await s.start("School/Math");
	c.set("2026-12-19 10:00");
	await s.stop();
	assert.equal(readFrontmatter(v.get("Daily/2026-12-19.md")!)["time-total"], "60");
	assert.equal(v.get(SHARED_PATH), undefined, "still no settings file");
	// A settings file made on this desk records only the desk: it stays the writer.
	await s.setSetting("rounding", 5);
	assert.deepEqual(s.shared.devices, { desk: "America/Edmonton" });
	assert.equal(s.shared.totalsWriter, "phone");
	assert.equal(s.totalsWriter(), "desk");
	assert.equal(s.isTotalsWriter(), true);
	// Two desktops, no phone: only the first by name writes.
	const fm = "---\ntotals-writer: phone\ndevices: { laptop: UTC, desk: UTC }\n---\n";
	const desk = makeStore(vault({ [SHARED_PATH]: fm }), c, "desk");
	const laptop = makeStore(vault({ [SHARED_PATH]: fm }), c, "laptop");
	await desk.loadShared();
	await laptop.loadShared();
	assert.deepEqual([desk.isTotalsWriter(), laptop.isTotalsWriter()], [true, false]);
	// Renaming the only desk keeps it the writer: its old name leaves `devices`.
	await s.renameDevice("Office");
	assert.deepEqual(s.shared.devices, { office: "America/Edmonton" });
	const office = makeStore(v, c, "office", { zone: "America/Edmonton" });
	await office.loadShared();
	assert.equal(office.isTotalsWriter(), true);
	// A writer picked by name follows the rename.
	const named = makeStore(vault({ [SHARED_PATH]: "---\ntotals-writer: desk\ndevices: { phone: UTC, desk: UTC }\n---\n" }), c, "desk", { zone: "UTC" });
	await named.loadShared();
	await named.renameDevice("laptop");
	assert.equal(named.shared.totalsWriter, "laptop");
	assert.deepEqual(named.shared.devices, { phone: "UTC", laptop: "UTC" });
	// Totals off: nobody writes.
	const off = makeStore(vault({ [SHARED_PATH]: "---\ntotals: false\n---\n" }), c, "desk");
	await off.loadShared();
	assert.equal(off.isTotalsWriter(), false);
});

test("with a phone seen, only the chosen writer writes the totals", async () => {
	const c = new Clock("2026-12-19 09:00");
	const both = (writer: string) => `---\ntotals-writer: ${writer}\ndevices: { phone: UTC, desk: UTC }\n---\n`;
	const writers = async (writer: string) => {
		const out: string[] = [];
		for (const dev of ["phone", "desk", "laptop"]) {
			const s = makeStore(vault({ [SHARED_PATH]: both(writer) }), c, dev);
			await s.loadShared();
			if (s.isTotalsWriter()) out.push(dev);
		}
		return out;
	};
	assert.deepEqual(await writers("phone"), ["phone"], "the default: the phone writes once it has been seen");
	assert.deepEqual(await writers("desk"), ["desk"]);
	assert.deepEqual(await writers("Desk"), ["desk"], "names compare cleaned");
	assert.deepEqual(await writers("laptop"), ["desk"], "a writer never seen: the first seen device by name");
	assert.deepEqual(await writers("auto"), ["desk"]);
	// The desk is not the writer: tracking on it puts no totals in the note.
	const v = vault({ [SHARED_PATH]: both("phone") });
	const s = makeStore(v, c, "desk");
	await s.loadShared();
	await s.start("A");
	c.set("2026-12-19 10:00");
	await s.stop();
	assert.equal(readFrontmatter(v.get("Daily/2026-12-19.md")!)["time-total"], undefined);
});

test("totals: renamed paths drop their stale key; the person's own keys stay", async () => {
	const note = "---\ntime-zone: Paris\ntime-school: 99\ntime-total: 99\n---\n# Time\n%% hours desk %%\n- 08:00 – 09:00 **Body** ^a\n%% /hours desk %%\n";
	const v = vault({ [SHARED_PATH]: DESK_WRITES + "| Path | Colour | Goal | Keywords | Old names |\n| --- | --- | --- | --- | --- |\n| School | | | | |\n", "Daily/2026-12-19.md": note });
	const s = makeStore(v, new Clock("2026-12-19 12:00"));
	await s.loadShared();
	await s.updateTotals(["2026-12-19"]);
	const fm = readFrontmatter(v.get("Daily/2026-12-19.md")!);
	assert.equal(fm["time-zone"], "Paris");
	assert.equal(fm["time-school"], undefined);
	assert.equal(fm["time-body"], "60");
	assert.equal(fm["time-total"], "60");
	const writes = v.writes.get("Daily/2026-12-19.md");
	await s.updateTotals(["2026-12-19"]);
	assert.equal(v.writes.get("Daily/2026-12-19.md"), writes, "unchanged totals write nothing");
});

test("totals: with month storage the daily note gets none, and its old ones go", async () => {
	const note = "---\ntime-zone: Paris\ntime-school: 99\ntime-total: 99\n---\n# Today\n";
	const v = vault({ [SHARED_PATH]: "---\ntotals-writer: desk\nstorage: month\n---\n| Path | Colour | Goal | Keywords | Old names |\n| --- | --- | --- | --- | --- |\n| School | | | | |\n", "Daily/2026-12-19.md": note });
	const s = makeStore(v, new Clock("2026-12-19 12:00"));
	await s.loadShared();
	await s.updateTotals(["2026-12-19"]);
	const fm = readFrontmatter(v.get("Daily/2026-12-19.md")!);
	assert.equal(fm["time-zone"], "Paris");
	assert.equal(fm["time-school"], undefined);
	assert.equal(fm["time-total"], undefined);
});

test("create-daily off: entries wait in Waiting.md, then move in when the note exists", async () => {
	const v = vault({ [SHARED_PATH]: "---\ncreate-daily: false\ntotals: false\n---\n" });
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c);
	await s.loadShared();
	const a = await s.start("Read");
	assert.equal(v.get("Daily/2026-12-19.md"), undefined);
	assert.ok(v.get(WAITING_PATH)!.includes(`## 2026-12-19\n- 09:00 – **Read** ^${a.entry.id}`));
	assert.equal((await s.running())!.id, a.entry.id, "a waiting entry still runs");
	c.set("2026-12-19 09:30");
	await s.stop();
	v.put("Daily/2026-12-19.md", "# My day\n");
	assert.equal(await s.flushWaiting(), 1);
	assert.equal(v.get("Daily/2026-12-19.md"), `# My day\n\n# Time\n%% hours desk %%\n- 09:00 – 09:30 **Read** ^${a.entry.id}\n%% /hours desk %%\n`);
	assert.equal(parseDoc(v.get(WAITING_PATH)!).entries.length, 0);
});

test("month and year files: one file, day headings, our region only", async () => {
	for (const [mode, file] of [["month", "Obsi/ObsiTime/2026-12.md"], ["year", "Obsi/ObsiTime/2026.md"]] as const) {
		const v = vault({ [SHARED_PATH]: `---\nstorage: ${mode}\n---\n` });
		const c = new Clock("2026-12-19 09:00");
		const s = makeStore(v, c);
		await s.loadShared();
		await s.start("A");
		c.set("2026-12-20 08:00");
		await s.start("B");
		const t = v.get(file)!;
		assert.ok(t.startsWith(`---\ntags: [hours-log]\n${mode}: ${mode === "month" ? "2026-12" : "2026"}\n---\n`), t);
		assert.ok(/%% hours desk %%\n## 2026-12-19\n- 09:00 – 08:00\+1 \*\*A\*\* \^t\w+\n## 2026-12-20\n- 08:00 – \*\*B\*\* \^t\w+\n%% \/hours desk %%\n$/.test(t), t);
		assert.equal(v.get("Daily/2026-12-19.md"), undefined, "no daily note made");
		const d = await s.day("2026-12-19");
		assert.equal(d.total, 23 * 60);
	}
});

test("moving entries between modes: copies, checks, removes, and keeps the notes' own text", async () => {
	const v = vault({
		"Daily/2026-12-18.md": "# Day\nmine\n\n# Time\n%% hours phone %%\n- 08:00 – 09:00 **A** ^a\n%% /hours phone %%\n\n%% hours desk %%\n- 10:00 – 11:00 **B** ★4 note ^b\n%% /hours desk %%\n",
		"Daily/2026-12-19.md": "# Time\n%% hours desk %%\n- 12:00 – 13:00 **C** ^c\n%% /hours desk %%\n",
		"Daily/2027-01-02.md": "# Time\n%% hours desk %%\n- 12:00 – 13:00 **D** ^d\n%% /hours desk %%\n",
	});
	const s = makeStore(v, new Clock("2027-01-03 12:00"));
	await s.loadShared();
	assert.equal(await s.countIn("daily-note"), 4);
	await s.setSetting("storage", "month");
	const r = await s.moveEntries("daily-note");
	assert.deepEqual(r, { moved: 4, kept: 0 });
	assert.equal(v.get("Daily/2026-12-18.md"), "# Day\nmine\n\n# Time\n");
	const dec = parseDoc(v.get("Obsi/ObsiTime/2026-12.md")!).entries;
	assert.deepEqual(dec.map((e) => [e.device, e.date, e.id, e.note]), [["phone", "2026-12-18", "a", ""], ["desk", "2026-12-18", "b", "note"], ["desk", "2026-12-19", "c", ""]]);
	assert.equal(parseDoc(v.get("Obsi/ObsiTime/2027-01.md")!).entries.length, 1);
	assert.equal(await s.countIn("month"), 4);
	// And back again.
	await s.setSetting("storage", "daily-note");
	assert.deepEqual(await s.moveEntries("month"), { moved: 4, kept: 0 });
	assert.equal(parseDoc(v.get("Daily/2026-12-18.md")!, "2026-12-18").entries.length, 2);
});

test("renaming a path records an alias; old entries count under the new name", async () => {
	const v = vault({ "Daily/2026-12-19.md": "# Time\n%% hours phone %%\n- 08:00 – 09:00 **Mix eating ect** ^a\n- 09:00 – 09:30 **Mix eating ect/Snack** ^b\n%% /hours phone %%\n" });
	const s = makeStore(v, new Clock("2026-12-19 12:00"));
	await s.loadShared();
	await s.saveRow({ path: "Mix eating ect", colour: "#2fa36b", goal: "", keywords: ["food"], aliases: [], archived: false });
	await s.rename("Mix eating ect", "Body/Eating");
	const d = await s.day("2026-12-19");
	assert.equal(d.rolled.get("body/eating"), 90);
	assert.equal(d.names.get("body/eating/snack"), "Body/Eating/Snack");
	assert.ok(v.get("Daily/2026-12-19.md")!.includes("**Mix eating ect**"), "old text is not changed");
	const row = s.row("Body/Eating");
	assert.deepEqual(row.aliases, ["Mix eating ect"]);
	assert.equal(row.colour, "#2fa36b");
	assert.deepEqual(row.keywords, ["food"]);
	// Merge onto a path that exists.
	await s.rename("Body/Eating", "Food");
	assert.equal((await s.day("2026-12-19")).rolled.get("food"), 90);
	assert.deepEqual(s.row("Food").aliases.sort(), ["Body/Eating", "Mix eating ect"]);
	assert.equal(s.knownPaths().includes("Mix eating ect"), false);
});

test("archived paths leave the picker and recents but keep their history", async () => {
	const v = vault({ "Daily/2026-12-19.md": "# Time\n%% hours desk %%\n- 08:00 – 09:00 **Old** ^a\n- 09:00 – 10:00 **New** ^b\n%% /hours desk %%\n" });
	const s = makeStore(v, new Clock("2026-12-19 12:00"));
	await s.loadShared();
	await s.saveRow({ path: "Old", colour: "", goal: "", keywords: [], aliases: [], archived: true });
	assert.deepEqual(await s.recents(), ["New"]);
	assert.equal(s.knownPaths().includes("Old"), false);
	assert.equal((await s.day("2026-12-19")).rolled.get("old"), 60);
});

test("recents: the paths started near this hour come first", async () => {
	const lines = (d: string) => `# Time\n%% hours desk %%\n- 07:00 – 08:00 **Gym** ^g${d}\n- 13:00 – 14:00 **Lunch** ^l${d}\n- 20:00 – 21:00 **Read** ^r${d}\n%% /hours desk %%\n`;
	const v = vault({ "Daily/2026-12-17.md": lines("1"), "Daily/2026-12-18.md": lines("2") });
	const c = new Clock("2026-12-19 13:15");
	const s = makeStore(v, c);
	await s.loadShared();
	assert.equal((await s.recents())[0], "Lunch");
	c.set("2026-12-19 07:30");
	assert.equal((await s.recents())[0], "Gym");
	assert.equal((await s.recents(2)).length, 2);
});

test("Syncthing conflict copies: union by id, the newer file's line wins", async () => {
	const orig = "# Time\n%% hours desk %%\n- 08:00 – 09:00 **A** ^a\n%% /hours desk %%\n\n%% hours phone %%\n- 10:00 – 11:00 **B** ^b\n%% /hours phone %%\n";
	const copy = "# Time\n%% hours desk %%\n- 08:00 – 09:00 **A** ^a\n%% /hours desk %%\n\n%% hours phone %%\n- 10:00 – 11:00 **B** ★5 good ^b\n- 12:00 – 13:00 **C** ^c\n%% /hours phone %%\n";
	const v = vault({ "Daily/2026-12-19.md": orig, "Daily/2026-12-19.sync-conflict-20261219-101010-ABCDEFG.md": copy });
	const s = makeStore(v, new Clock("2026-12-19 14:00"));
	await s.loadShared();
	const found = s.conflictCopies();
	assert.deepEqual(found, [{ copy: "Daily/2026-12-19.sync-conflict-20261219-101010-ABCDEFG.md", original: "Daily/2026-12-19.md" }]);
	assert.equal(await s.mergeCopy(found[0].copy, found[0].original), 2);
	const es = parseDoc(v.get("Daily/2026-12-19.md")!, "2026-12-19").entries;
	assert.deepEqual(es.map((e) => [e.device, e.id, e.rating]), [["desk", "a", null], ["phone", "b", 5], ["phone", "c", null]]);
	assert.equal(await s.mergeCopy(found[0].copy, found[0].original), 0, "a second merge changes nothing");
});

test("days off and the template section", async () => {
	const v = vault();
	const s = makeStore(v, new Clock("2026-12-19 12:00"), "desk", { zone: "America/Edmonton" });
	await s.loadShared();
	await s.setDayOff("2026-12-25", true);
	await s.setDayOff("2026-12-24", true);
	assert.deepEqual(s.shared.daysOff, ["2026-12-24", "2026-12-25"]);
	assert.deepEqual(s.shared.devices, { desk: "America/Edmonton" }, "the new settings file records this device's zone");
	await s.setDayOff("2026-12-24", false);
	assert.deepEqual(s.shared.daysOff, ["2026-12-25"]);
	assert.equal(s.templateSection(TEMPLATE), null, "the template already has # Time");
	v.put("Templates/Daily Note Template.md", "# {{title}}\n\n");
	assert.equal(await s.addSectionToTemplate(), "Templates/Daily Note Template.md");
	assert.equal(v.get("Templates/Daily Note Template.md"), "# {{title}}\n\n# Time\n```hours\n```\n\n");
});

test("unreadable lines are counted per day", async () => {
	const v = vault({ "Daily/2026-12-19.md": "# Time\n%% hours desk %%\n- 08:00 – 09:00 broken ^x\n- 09:00 – 10:00 **B** ^b\n%% /hours desk %%\n" });
	const s = makeStore(v, new Clock("2026-12-19 12:00"));
	await s.loadShared();
	assert.equal((await s.day("2026-12-19")).bad, 1);
	await s.start("C");
	assert.ok(v.get("Daily/2026-12-19.md")!.includes("- 08:00 – 09:00 broken ^x\n"));
});

test("two quick actions in a row never interleave", async () => {
	const v = vault();
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c);
	await s.loadShared();
	const p1 = s.start("A");
	c.set("2026-12-19 09:10");
	const p2 = s.start("B");
	await Promise.all([p1, p2]);
	const d = await s.day("2026-12-19");
	assert.deepEqual(d.entries.map((e) => [e.path, e.end]), [["A", 550], ["B", null]]);
});

test("Periodic Notes folders and formats are used when it is on", async () => {
	const v = new MemVault({
		".obsidian/community-plugins.json": '["periodic-notes"]',
		".obsidian/plugins/periodic-notes/data.json": JSON.stringify({ daily: { enabled: true, folder: "Journal", format: "YYYY/MM-DD", template: "" } }),
	});
	const s = makeStore(v, new Clock("2026-12-19 09:00"));
	await s.loadShared();
	await s.start("A");
	assert.ok(v.get("Journal/2026/12-19.md")!.includes("\n# Time\n%% hours desk %%\n- 09:00 – **A**"));
	assert.equal(s.dateOf("Journal/2026/12-19.md"), "2026-12-19");
});

test("CRLF daily notes keep CRLF through every write", async () => {
	const v = vault({ "Daily/2026-12-19.md": "---\r\ntags: [daily]\r\n---\r\n# Day\r\nText\r\n", [SHARED_PATH]: DESK_WRITES });
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c);
	await s.loadShared();
	await s.start("A");
	c.set("2026-12-19 10:00");
	await s.stop();
	const t = v.get("Daily/2026-12-19.md")!;
	assert.equal(t.replace(/\r\n/g, "").includes("\n"), false, JSON.stringify(t));
	assert.ok(t.startsWith("---\r\ntags: [daily]\r\ntime-total: 60\r\n"));
});

test("undo of a switch removes the new entry and lets the old one run again", async () => {
	const v = vault();
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c);
	await s.loadShared();
	const a = await s.start("Read");
	c.set("2026-12-19 09:30");
	const b = await s.start("Phone");
	assert.equal(b.ended!.id, a.entry.id);
	await s.undoStart(b);
	const d = await s.day("2026-12-19");
	assert.deepEqual(d.entries.map((e) => [e.path, e.start, e.end]), [["Read", 540, null]]);
	const run = await s.running();
	assert.equal(run!.id, a.entry.id, "the old entry runs again");
	// Undo of a start from nothing running: only the new entry goes.
	await s.stop();
	c.set("2026-12-19 10:00");
	const solo = await s.start("Walk");
	assert.equal(solo.ended, null);
	await s.undoStart(solo);
	assert.equal(await s.running(), null);
	assert.deepEqual((await s.day("2026-12-19")).entries.map((e) => e.path), ["Read"]);
});

test("restore puts a deleted entry back with its id and device", async () => {
	const v = vault();
	const c = new Clock("2026-12-19 09:00");
	const s = makeStore(v, c);
	await s.loadShared();
	await s.start("Read");
	c.set("2026-12-19 09:40");
	await s.stop();
	const before = v.get("Daily/2026-12-19.md")!;
	const [e] = (await s.day("2026-12-19")).entries;
	await s.remove(e.date, e.id);
	assert.equal((await s.day("2026-12-19")).entries.length, 0);
	await s.restore(e);
	assert.equal(v.get("Daily/2026-12-19.md"), before, "the note is as it was");
	await s.restore(e);
	assert.equal((await s.day("2026-12-19")).entries.length, 1, "twice adds nothing");
});

test("usualNow names a path started near this hour on 3 or more days", async () => {
	const lines = (path: string, at: string) => `# Time\n%% hours desk %%\n- ${at} – 18:00 **${path}** ^t${at.replace(":", "")}\n%% /hours desk %%\n`;
	const v = vault({
		"Daily/2026-12-15.md": lines("Gym", "17:10"),
		"Daily/2026-12-16.md": lines("Gym", "16:40"),
		"Daily/2026-12-17.md": lines("Read", "17:00"),
	});
	const c = new Clock("2026-12-19 17:00");
	const s = makeStore(v, c);
	await s.loadShared();
	assert.equal(await s.usualNow(), null, "two days is not a habit");
	v.put("Daily/2026-12-18.md", lines("Gym", "17:30"));
	assert.equal(await s.usualNow(), "Gym");
	c.set("2026-12-19 08:00");
	assert.equal(await s.usualNow(), null, "nothing near 8:00");
});

test("a month file is parsed once for all its dates", async () => {
	const month = "---\ntags: [hours-log]\n---\n%% hours desk %%\n## 2026-12-01\n- 09:00 – 10:00 **Read** ^tm1\n## 2026-12-02\n- 09:00 – 09:30 **Gym** ^tm2\n%% /hours desk %%\n";
	const v = vault({ [SHARED_PATH]: "---\nstorage: month\n---\n", "Obsi/ObsiTime/2026-12.md": month });
	const s = makeStore(v, new Clock("2026-12-19 14:10"));
	await s.loadShared();
	const days = await s.days("2026-12-01", "2026-12-31");
	assert.equal(days[0].total, 60);
	assert.equal(days[1].total, 30);
	assert.equal(v.reads.get("Obsi/ObsiTime/2026-12.md"), 1, "one read for a month of dates");
	v.put("Obsi/ObsiTime/2026-12.md", month.replace("^tm2", "^tm2\n- 11:00 – 11:15 **Walk** ^tm3"));
	assert.equal((await s.day("2026-12-02")).total, 45, "a change outside is read again");
});
