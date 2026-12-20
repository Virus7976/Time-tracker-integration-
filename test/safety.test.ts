// Hours never drops or changes the person's own text: the guard, and every write path that leans on it.
// (Mirrors core's TimeSafetyTest.kt.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemVault, Clock, makeStore, DAILY_JSON } from "./helpers";
import { Lines } from "../src/core/text";
import { fmRange, setKey } from "../src/core/frontmatter";
import { parseDoc, putEntry, type Place } from "../src/core/doc";
import { parseLine, type Entry } from "../src/core/line";
import { ChangedWhileWritingError, checkWrite, keepsTheirText, roundTrips, UnsafeWriteError } from "../src/core/safety";
import { SHARED_PATH } from "../src/core/shared";
import { WAITING_PATH } from "../src/core/store";

const DAILY: Place = { heading: "Time", dayHeadings: false, hidden: false };
const TEMPLATE = "---\ntags:\n  - daily\nm_log:\n---\n# {{date:dddd}}\n\n# Time\n```hours\n```\n\n# Notes\n";
const line = (t: string): Entry => parseLine(t)!;

function vault(extra: Record<string, string> = {}) {
	return new FlakyVault({ ".obsidian/daily-notes.json": DAILY_JSON, "Templates/Daily Note Template.md": TEMPLATE, ...extra });
}

/** A vault that runs every change twice (as a write does when the note changed under it), or fails one path. */
class FlakyVault extends MemVault {
	twice = false;
	failPath: string | null = null;
	async process(path: string, fn: (t: string) => string) {
		if (path === this.failPath) throw new ChangedWhileWritingError(path);
		const t = this.files.get(path);
		if (this.twice && t !== undefined) fn(t);
		await super.process(path, fn);
	}
}

// ------------------------------------------------------------ The guard

test("our lines may change; theirs may not", () => {
	const old = "---\ntags: [daily]\ntime-total: 30\n---\n# Day\nMy words\n\n# Time\n%% hours desk %%\n- 09:00 – 09:30 **A** ^a\n%% /hours desk %%\n";
	// Entry changed, totals changed, a region added: all ours.
	const ok = old.replace("time-total: 30", "time-total: 45").replace("- 09:00 – 09:30 **A** ^a", "- 09:00 – 09:45 **A** ^a") + "\n%% hours phone %%\n- 10:00 – **B** ^b\n%% /hours phone %%\n";
	assert.ok(keepsTheirText(old, ok));
	assert.ok(!keepsTheirText(old, old.replace("My words\n", "")), "their line gone");
	assert.ok(!keepsTheirText(old, old.replace("My words", "My word")), "their line changed");
	assert.ok(!keepsTheirText(old, old.replace("tags: [daily]", "tags: []")), "their key changed");
	assert.ok(!keepsTheirText(old, ""), "the whole note emptied");
	// The region taken out (entries moved elsewhere): fine.
	assert.ok(keepsTheirText(old, "---\ntags: [daily]\n---\n# Day\nMy words\n\n# Time\n"));
});

test("a line in our region we cannot read is theirs", () => {
	const old = "# Time\n%% hours desk %%\n- 09:00 – 09:30 **A** ^a\nremember to call\n%% /hours desk %%\n";
	assert.ok(!keepsTheirText(old, "# Time\n"));
	assert.ok(keepsTheirText(old, "# Time\n%% hours desk %%\nremember to call\n%% /hours desk %%\n"));
});

test("keys with words or lists are theirs", () => {
	const old = "---\ntime-total: lots\ntime-school:\n  - a\nrating: 4\n---\n";
	assert.ok(!keepsTheirText(old, "---\ntime-total: 5\ntime-school:\n  - a\nrating: 4\n---\n"));
	assert.ok(!keepsTheirText(old, "---\ntime-total: lots\ntime-school: 5\nrating: 4\n---\n"));
	// A number under a key without our prefix is theirs when the prefix is given.
	assert.ok(!keepsTheirText(old, "---\ntime-total: lots\ntime-school:\n  - a\n---\n", (k) => k.startsWith("time-")));
});

test("CRLF and BOM notes are compared by line; front matter goes after the BOM", () => {
	const old = "\uFEFF# Day\r\nMy words\r\n";
	const l = new Lines(old);
	setKey(l, "time-total", "5");
	assert.equal(l.toString(), "\uFEFF---\r\ntime-total: 5\r\n---\r\n# Day\r\nMy words\r\n");
	assert.ok(keepsTheirText(old, l.toString()));
	assert.ok(fmRange(new Lines(l.toString())));
});

test("only plain UTF-8 is written", () => {
	assert.ok(roundTrips("héllo \uFEFF"));
	// "é" saved as Windows-1252 and read as UTF-8.
	assert.ok(!roundTrips("h\uFFFDl"));
	assert.throws(() => checkWrite("a.md", "h\uFFFDl", "h\uFFFDl\nmore"), UnsafeWriteError);
	// The settings file (ours alone) skips the text check but not the encoding check.
	assert.doesNotThrow(() => checkWrite("s.md", "a\nb\n", "c\n", null));
	assert.throws(() => checkWrite("s.md", "\uFFFD\n", "c\n", null), UnsafeWriteError);
	assert.doesNotThrow(() => checkWrite("a.md", "h\uFFFDl", "h\uFFFDl"), "no change, no write, no check");
});

// ------------------------------------------------------------ Regions

test("an unclosed region never swallows their text", () => {
	const l = new Lines("# Time\n%% hours desk %%\n- 01:00 – 02:00 **A** ^a\n\nI typed this under it.\nAnd this.\n");
	putEntry(l, "desk", "d", line("- 03:00 – 04:00 **B** ^b"), DAILY);
	assert.equal(l.toString(), "# Time\n%% hours desk %%\n- 01:00 – 02:00 **A** ^a\n- 03:00 – 04:00 **B** ^b\n%% /hours desk %%\n\nI typed this under it.\nAnd this.\n");
	const p = parseDoc(l, "d");
	assert.equal(p.bad.length, 0);
	assert.equal(p.entries.length, 2);
});

test("duplicate markers keep every line", () => {
	const text = "# Time\n%% hours desk %%\n- 01:00 – 02:00 **A** ^a\nnote to self\n%% hours desk %%\n- 05:00 – 06:00 **C** ^c\n%% /hours desk %%\n";
	const l = new Lines(text);
	putEntry(l, "desk", "d", line("- 03:00 – 04:00 **B** ^b"), DAILY);
	assert.ok(keepsTheirText(text, l.toString()));
	assert.equal(parseDoc(l, "d").entries.length, 3);
});

// ------------------------------------------------------------ The store

test("totals never overwrite a key of theirs; the entry is still saved", async () => {
	const v = vault({ "Daily/2026-12-19.md": "---\ntime-total: lots of time\n---\n# Day\n" });
	const s = makeStore(v, new Clock("2026-12-19 09:00"));
	await s.loadShared();
	const r = await s.start("Read");
	const t = v.get("Daily/2026-12-19.md")!;
	assert.ok(t.includes("time-total: lots of time\n"));
	assert.ok(t.includes(`^${r.entry.id}`), "the entry is still saved");
});

test("a note that cannot be written sends the entry to Waiting; it moves in later", async () => {
	const v = vault({ "Daily/2026-12-19.md": "# Day\n" });
	v.failPath = "Daily/2026-12-19.md";
	const s = makeStore(v, new Clock("2026-12-19 09:00"));
	await s.loadShared();
	const r = await s.start("Read");
	assert.equal(v.get("Daily/2026-12-19.md"), "# Day\n");
	assert.ok(v.get(WAITING_PATH)!.includes(`^${r.entry.id}`));
	assert.equal((await s.running())!.id, r.entry.id);
	// Once the note can be written, the entry moves in.
	v.failPath = null;
	assert.equal(await s.flushWaiting(), 1);
	assert.ok(v.get("Daily/2026-12-19.md")!.includes(`^${r.entry.id}`));
	assert.ok(!v.get(WAITING_PATH)!.includes(`^${r.entry.id}`));
});

test("counts stay right when a change runs twice", async () => {
	const v = vault();
	const s = makeStore(v, new Clock("2026-12-19 09:00"));
	await s.loadShared();
	await s.add("2026-12-19", { start: 540, end: 600, path: "A", rating: null, note: "" });
	await s.add("2026-12-19", { start: 600, end: 660, path: "B", rating: null, note: "" });
	v.put(SHARED_PATH, "---\nstorage: month\n---\n");
	await s.loadShared();
	v.twice = true;
	assert.deepEqual(await s.moveEntries("daily-note"), { moved: 2, kept: 0 });
});
