import { test } from "node:test";
import assert from "node:assert/strict";
import { Lines } from "../src/core/text";
import { parseDoc, findRegions, ensureRegion, putEntry, removeEntry, replaceEntry, removeRegion, cleanDevice, type Place } from "../src/core/doc";
import { parseLine, type Entry } from "../src/core/line";
import { DESIGN_NOTE } from "./notes";

const DAILY: Place = { heading: "Time", dayHeadings: false, hidden: false };
const LOG: Place = { heading: "", dayHeadings: true, hidden: false };
const e = (line: string): Entry => parseLine(line)!;



test("the design's daily note: two regions, every entry, nothing unreadable", () => {
	const p = parseDoc(DESIGN_NOTE, "2026-12-19");
	assert.deepEqual(p.regions.map((r) => r.device), ["phone", "desk"]);
	assert.equal(p.entries.length, 6);
	assert.equal(p.bad.length, 0);
	assert.deepEqual(p.entries.map((x) => x.device), ["phone", "phone", "phone", "phone", "phone", "desk"]);
	assert.ok(p.entries.every((x) => x.date === "2026-12-19"));
	assert.equal(p.entries[4].end, null);
	assert.equal(p.entries[5].note, "Wrote the storage part [[time-design]]");
});

test("writing into our region changes only lines inside it", () => {
	const l = new Lines(DESIGN_NOTE);
	putEntry(l, "desk", "2026-12-19", e("- 20:15 – 21:00 **Read** ^tnew001"), DAILY);
	const after = l.toString();
	const before = DESIGN_NOTE.split("\n");
	const now = after.split("\n");
	assert.equal(now.length, before.length + 1);
	assert.equal(now[22], "- 20:15 – 21:00 **Read** ^tnew001");
	assert.deepEqual(now.slice(0, 22), before.slice(0, 22));
	assert.deepEqual(now.slice(23), before.slice(22));
});

test("entries go in start order, and the same id replaces its line", () => {
	const l = new Lines("# Time\n%% hours desk %%\n- 08:00 – 09:00 **A** ^a\n- 12:00 – 13:00 **C** ^c\n%% /hours desk %%\n");
	putEntry(l, "desk", "d", e("- 10:00 – 11:00 **B** ^b"), DAILY);
	putEntry(l, "desk", "d", e("- 06:00 – 07:00 **Z** ^z"), DAILY);
	putEntry(l, "desk", "d", e("- 10:00 – 11:30 **B** ★5 ^b"), DAILY);
	assert.equal(l.toString(), "# Time\n%% hours desk %%\n- 06:00 – 07:00 **Z** ^z\n- 08:00 – 09:00 **A** ^a\n- 10:00 – 11:30 **B** ★5 ^b\n- 12:00 – 13:00 **C** ^c\n%% /hours desk %%\n");
});

test("a new region goes under the heading, after the hours block", () => {
	const l = new Lines("# Plan\nx\n\n# Time\n```hours\n```\n\n# Notes\ny\n");
	ensureRegion(l, "desk", DAILY);
	assert.equal(l.toString(), "# Plan\nx\n\n# Time\n```hours\n```\n%% hours desk %%\n%% /hours desk %%\n\n# Notes\ny\n");
});

test("a second device's region goes after the first, with a blank line between", () => {
	const l = new Lines("# Time\n%% hours phone %%\n- 08:00 – 09:00 **A** ^a\n%% /hours phone %%\n# Next\n");
	ensureRegion(l, "desk", DAILY);
	assert.equal(l.toString(), "# Time\n%% hours phone %%\n- 08:00 – 09:00 **A** ^a\n%% /hours phone %%\n\n%% hours desk %%\n%% /hours desk %%\n\n# Next\n");
});

test("no heading: it is added at the end, before the note's trailing blank lines", () => {
	const l = new Lines("---\na: 1\n---\n# Day\ntext\n\n\n");
	ensureRegion(l, "desk", DAILY);
	assert.equal(l.toString(), "---\na: 1\n---\n# Day\ntext\n\n# Time\n%% hours desk %%\n%% /hours desk %%\n\n\n");
	const m = new Lines("text");
	ensureRegion(m, "desk", DAILY);
	assert.equal(m.toString(), "text\n\n# Time\n%% hours desk %%\n%% /hours desk %%");
	const empty = new Lines("");
	ensureRegion(empty, "desk", DAILY);
	assert.equal(empty.toString(), "# Time\n%% hours desk %%\n%% /hours desk %%\n");
});

test("the heading is found at any level and in any case; a heading inside code is not", () => {
	const l = new Lines("```\n# Time\n```\n## time\n");
	ensureRegion(l, "desk", DAILY);
	assert.equal(l.toString(), "```\n# Time\n```\n## time\n%% hours desk %%\n%% /hours desk %%\n");
});

test("a region the user moved elsewhere is used where it is", () => {
	const l = new Lines("%% hours desk %%\n%% /hours desk %%\n# Time\n");
	putEntry(l, "desk", "d", e("- 01:00 – 02:00 **A** ^a"), DAILY);
	assert.equal(l.toString(), "%% hours desk %%\n- 01:00 – 02:00 **A** ^a\n%% /hours desk %%\n# Time\n");
});

test("user edits around and inside our region are kept", () => {
	const text = "# Time\nMy own line above\n%% hours desk %%\n- 08:00 – 09:00 **A** my edit ^a\nsomething I typed\n- 10:00 – 11:00 **B** ^b\n%% /hours desk %%\nMy own line below\n";
	const l = new Lines(text);
	const p = parseDoc(l, "d");
	assert.equal(p.entries.length, 2);
	assert.equal(p.bad.length, 1);
	assert.equal(p.bad[0].text, "something I typed");
	putEntry(l, "desk", "d", e("- 08:00 – 09:30 **A** my edit ^a"), DAILY);
	assert.equal(l.toString(), text.replace("09:00 **A**", "09:30 **A**"));
});

test("malformed lines are kept as they are and counted", () => {
	const l = new Lines("%% hours desk %%\n- 08:00 – 09:00 no path ^x\n- 99:00 – **A** ^y\n- 10:00 – 11:00 **B** ^b\n%% /hours desk %%\n");
	const p = parseDoc(l, "d");
	assert.equal(p.entries.length, 1);
	assert.equal(p.bad.length, 2);
	putEntry(l, "desk", "d", e("- 12:00 – 13:00 **C** ^c"), DAILY);
	assert.ok(l.toString().includes("- 08:00 – 09:00 no path ^x\n- 99:00 – **A** ^y\n"));
});

test("CRLF notes stay CRLF, new lines too", () => {
	const l = new Lines("# Time\r\n%% hours desk %%\r\n%% /hours desk %%\r\n");
	putEntry(l, "desk", "d", e("- 01:00 – 02:00 **A** ^a"), DAILY);
	assert.equal(l.toString(), "# Time\r\n%% hours desk %%\r\n- 01:00 – 02:00 **A** ^a\r\n%% /hours desk %%\r\n");
});

test("an unclosed region runs to the next heading; writing closes it", () => {
	const l = new Lines("# Time\n%% hours desk %%\n- 01:00 – 02:00 **A** ^a\n\n# Next\n");
	const r = findRegions(l);
	assert.equal(r[0].close, -1);
	assert.equal(r[0].end, 2);
	putEntry(l, "desk", "d", e("- 03:00 – 04:00 **B** ^b"), DAILY);
	assert.equal(l.toString(), "# Time\n%% hours desk %%\n- 01:00 – 02:00 **A** ^a\n- 03:00 – 04:00 **B** ^b\n%% /hours desk %%\n\n# Next\n");
});

test("markers inside a code block are not regions", () => {
	const p = parseDoc("```\n%% hours desk %%\n- 01:00 – 02:00 **A** ^a\n%% /hours desk %%\n```\n", "d");
	assert.equal(p.regions.length, 0);
	assert.equal(p.entries.length, 0);
});

test("month file: day headings inside each region, added in date order", () => {
	const text = "---\ntags: [hours-log]\nmonth: 2026-12\n---\n%% hours phone %%\n## 2026-12-19\n- 07:05 – 09:03 **School/Math/Homework** ★5 Finished the 1.8 worksheet ^t7k2m3\n- 09:03 – 09:25 **Phone** ★1 ^t7k2m4\n## 2026-12-20\n- 08:00 – **School/Physics** ^t7k3a0\n%% /hours phone %%\n\n%% hours desk %%\n## 2026-12-19\n- 19:30 – 20:15 **Projects/ObsiTime** ★4 ^t8a1c4\n%% /hours desk %%\n";
	const p = parseDoc(text);
	assert.deepEqual(p.entries.map((x) => [x.device, x.date, x.id]), [
		["phone", "2026-12-19", "t7k2m3"],
		["phone", "2026-12-19", "t7k2m4"],
		["phone", "2026-12-20", "t7k3a0"],
		["desk", "2026-12-19", "t8a1c4"],
	]);
	const l = new Lines(text);
	putEntry(l, "desk", "2026-12-21", e("- 09:00 – 10:00 **A** ^a"), LOG);
	putEntry(l, "desk", "2026-12-18", e("- 09:00 – 10:00 **Z** ^z"), LOG);
	putEntry(l, "desk", "2026-12-19", e("- 08:00 – 09:00 **B** ^b"), LOG);
	assert.ok(l.toString().endsWith("%% hours desk %%\n## 2026-12-18\n- 09:00 – 10:00 **Z** ^z\n## 2026-12-19\n- 08:00 – 09:00 **B** ^b\n- 19:30 – 20:15 **Projects/ObsiTime** ★4 ^t8a1c4\n## 2026-12-21\n- 09:00 – 10:00 **A** ^a\n%% /hours desk %%\n"));
	assert.ok(l.toString().startsWith(text.slice(0, text.indexOf("%% hours desk %%"))), "the phone's region is untouched");
});

test("month file: a new region goes at the end", () => {
	const l = new Lines("---\nmonth: 2026-12\n---\n");
	putEntry(l, "desk", "2026-12-19", e("- 09:00 – 10:00 **A** ^a"), LOG);
	assert.equal(l.toString(), "---\nmonth: 2026-12\n---\n\n%% hours desk %%\n## 2026-12-19\n- 09:00 – 10:00 **A** ^a\n%% /hours desk %%\n");
});

test("removing the last entry of a day removes its heading", () => {
	const l = new Lines("%% hours desk %%\n## 2026-12-19\n- 09:00 – 10:00 **A** ^a\n## 2026-12-20\n- 09:00 – 10:00 **B** ^b\n%% /hours desk %%\n");
	assert.equal(removeEntry(l, "a"), true);
	assert.equal(l.toString(), "%% hours desk %%\n## 2026-12-20\n- 09:00 – 10:00 **B** ^b\n%% /hours desk %%\n");
	assert.equal(removeEntry(l, "nope"), false);
	removeEntry(l, "b");
	assert.equal(l.toString(), "%% hours desk %%\n%% /hours desk %%\n");
});

test("replaceEntry edits another device's line in place (an edit the person made)", () => {
	const l = new Lines(DESIGN_NOTE);
	const ok = replaceEntry(l, { ...e("- 14:10 – 15:00 **School/Physics** ^t7k2m9"), device: "phone" }, false, "2026-12-19");
	assert.equal(ok, true);
	assert.ok(l.toString().includes("- 14:10 – 15:00 **School/Physics** ^t7k2m9\n%% /hours phone %%"));
});

test("hidden regions (list entries off) read the same, and switching form rewrites only the markers", () => {
	const text = "# Time\n%% hours desk\n- 08:00 – 09:00 **A** ^a\n/hours desk %%\n";
	const p = parseDoc(text, "d");
	assert.equal(p.entries.length, 1);
	assert.equal(p.regions[0].hidden, true);
	const l = new Lines(text);
	putEntry(l, "desk", "d", e("- 10:00 – 11:00 **B** ^b"), DAILY);
	assert.equal(l.toString(), "# Time\n%% hours desk %%\n- 08:00 – 09:00 **A** ^a\n- 10:00 – 11:00 **B** ^b\n%% /hours desk %%\n");
	const m = new Lines(l.toString());
	ensureRegion(m, "desk", { ...DAILY, hidden: true });
	assert.equal(m.toString(), text.replace("^a\n", "^a\n- 10:00 – 11:00 **B** ^b\n"));
});

test("removeRegion takes the region and one blank line", () => {
	const l = new Lines(DESIGN_NOTE);
	removeRegion(l, "desk");
	assert.ok(l.toString().endsWith("%% /hours phone %%\n"));
	assert.equal(removeRegion(l, "nope"), false);
});

test("device names are one word", () => {
	assert.equal(cleanDevice("My Laptop"), "my-laptop");
	assert.equal(cleanDevice("  "), "desk");
	assert.equal(cleanDevice("Desk_2"), "desk_2");
});

test("a line with no id gets a stable id from its start and path", () => {
	const a = parseDoc("%% hours desk %%\n- 08:00 – 09:00 **A**\n%% /hours desk %%\n", "d").entries[0];
	const b = parseDoc("%% hours desk %%\n- 08:00 – 09:00 **A**\n%% /hours desk %%\n", "d").entries[0];
	assert.equal(a.id, b.id);
	assert.equal(a.hasId, false);
});

test("removeRegion right under text keeps the blank line before the next heading", () => {
	const l = new Lines("# Time\n```hours\n```\n%% hours desk %%\n- 08:00 – 09:00 **A** ^a\n%% /hours desk %%\n\n# Notes\n");
	removeRegion(l, "desk");
	assert.equal(l.toString(), "# Time\n```hours\n```\n\n# Notes\n");
});
