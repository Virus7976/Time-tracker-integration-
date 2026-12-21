import { test } from "node:test";
import assert from "node:assert/strict";
import { Lines } from "../src/core/text";
import { readShared, readRows, setRow, removeRow, setShared, newSharedFile, askAfter, DEFAULT_SHARED, emptyRow, totalsWriterOf } from "../src/core/shared";

export const DESIGN_SETTINGS = `---
storage: daily-note          # daily-note | month | year
folder: Obsi/ObsiTime        # for month/year files
daily-heading: Time
create-daily: true
totals: true
totals-writer: phone
key-prefix: time-
key-depth: 1
keys: [total, untracked, good, rating, paths]
rounding: 1                  # minutes: 1 | 5 | 15
list-entries: true           # false = no lines, totals only
rating: faces                # faces (3) | stars (5) | off
ask: over-10-min             # every-stop | over-10-min | end-of-day | never
mode: every-minute           # every-minute | normal
awake: "06:30-22:30"
days-off: [2026-12-25, 2026-12-26]
devices: { phone: America/Edmonton, desk: America/Edmonton }
tags: [hours-settings]
---
| Path | Colour | Goal | Keywords | Old names |
| ---- | ------ | ---- | -------- | --------- |
| School | #4C7BD9 | ≥ 4h day Mon-Fri | sch | |
| Body | #2FA36B | | | |
| Body/Eating | | | eat food | Mix eating ect |
| Body/Sleep | | ≥ 8h day | bed | |
| Phone | #D9534F | ≤ 1h day | yt | |
`;

test("the design's settings file reads in full", () => {
	const s = readShared(DESIGN_SETTINGS);
	assert.equal(s.storage, "daily-note");
	assert.equal(s.folder, "Obsi/ObsiTime");
	assert.equal(s.totalsWriter, "phone");
	assert.deepEqual(s.keys, ["total", "untracked", "good", "rating", "paths"]);
	assert.equal(s.rounding, 1);
	assert.equal(s.rating, "faces");
	assert.equal(s.ask, "over-10-min");
	assert.equal(s.awake, "06:30-22:30");
	assert.deepEqual(s.daysOff, ["2026-12-25", "2026-12-26"]);
	assert.deepEqual(s.devices, { phone: "America/Edmonton", desk: "America/Edmonton" });
	const rows = readRows(DESIGN_SETTINGS);
	assert.equal(rows.length, 5);
	assert.deepEqual(rows[0], { path: "School", colour: "#4c7bd9", goal: "≥ 4h day Mon-Fri", keywords: ["sch"], aliases: [], archived: false });
	assert.deepEqual(rows[2].aliases, ["Mix eating ect"]);
	assert.deepEqual(rows[2].keywords, ["eat", "food"]);
});

test("missing or wrong values fall back to defaults", () => {
	const s = readShared("---\nstorage: weekly\nrounding: 7\nkey-depth: 0\nrating: emoji\nask: sometimes\ncreate-daily: maybe\nkeys: [total, bogus]\n---\n");
	assert.equal(s.storage, "daily-note");
	assert.equal(s.rounding, 1);
	assert.equal(s.keyDepth, 1);
	assert.equal(s.rating, "faces");
	assert.equal(s.ask, "over-10-min");
	assert.equal(s.createDaily, true);
	assert.deepEqual(s.keys, ["total"]);
	assert.deepEqual(readShared(""), DEFAULT_SHARED);
	assert.deepEqual(readShared("---\nkeys: []\n---\n").keys, [], "an empty key list means no keys");
});

test("setting a value changes one line and keeps its comment", () => {
	const l = new Lines(DESIGN_SETTINGS);
	setShared(l, "storage", "month");
	setShared(l, "daysOff", ["2026-12-25"]);
	const out = l.toString();
	assert.ok(out.includes("storage: month # daily-note | month | year\n"));
	assert.ok(out.includes("days-off: [2026-12-25]\n"));
	assert.equal(out.split("\n").length, DESIGN_SETTINGS.split("\n").length);
});

test("rows: replace by path in any case, add at the end, archive adds a column once", () => {
	const l = new Lines(DESIGN_SETTINGS);
	setRow(l, { ...emptyRow("phone"), colour: "#000000", keywords: ["yt", "tiktok"] });
	setRow(l, { ...emptyRow("Projects/Hours"), colour: "#123456" });
	let rows = readRows(l);
	assert.equal(rows.find((r) => r.path === "phone")!.colour, "#000000");
	assert.equal(rows[rows.length - 1].path, "Projects/Hours");
	setRow(l, { ...rows.find((r) => r.path === "Body")!, archived: true });
	rows = readRows(l);
	assert.equal(rows.find((r) => r.path === "Body")!.archived, true);
	assert.equal(rows.find((r) => r.path === "School")!.goal, "≥ 4h day Mon-Fri", "other cells stay");
	assert.ok(l.toString().includes("| Path | Colour | Goal | Keywords | Old names | Archived |"));
	setRow(l, { ...rows.find((r) => r.path === "School")!, archived: true });
	assert.equal((l.toString().match(/Archived/g) ?? []).length, 1);
	assert.equal(removeRow(l, "projects/hours"), true);
	assert.equal(readRows(l).some((r) => r.path === "Projects/Hours"), false);
});

test("a pipe in a cell is escaped and read back", () => {
	const l = new Lines(newSharedFile());
	setRow(l, { ...emptyRow("A"), goal: "a | b" });
	assert.equal(readRows(l)[0].goal, "a | b");
});

test("a file with no table gets one", () => {
	const l = new Lines("---\nstorage: year\n---\n");
	setRow(l, emptyRow("Read"));
	assert.equal(l.toString(), "---\nstorage: year\n---\n| Path | Colour | Goal | Keywords | Old names |\n| ---- | ------ | ---- | -------- | --------- |\n| Read |  |  |  |  |\n");
});

test("a new settings file reads back as the defaults", () => {
	assert.deepEqual(readShared(newSharedFile()), DEFAULT_SHARED);
	assert.deepEqual(readRows(newSharedFile()), []);
});

test("when to ask", () => {
	assert.equal(askAfter("every-stop"), 0);
	assert.equal(askAfter("over-10-min"), 10);
	assert.equal(askAfter("over-25-min"), 25);
	assert.equal(askAfter("end-of-day"), Infinity);
	assert.equal(askAfter("never"), Infinity);
});

test("totalsWriterOf: the named writer once seen, else the first seen device, else anyone", () => {
	assert.equal(totalsWriterOf({ totalsWriter: "phone", devices: {} }), "", "nothing seen: whoever runs writes");
	assert.equal(totalsWriterOf({ totalsWriter: "phone", devices: { desk: "UTC" } }), "desk");
	assert.equal(totalsWriterOf({ totalsWriter: "phone", devices: { desk: "UTC", phone: "UTC" } }), "phone");
	assert.equal(totalsWriterOf({ totalsWriter: "phone", devices: { pixel: "UTC", desk: "UTC" } }), "desk", "a renamed phone: by name, desk before pixel");
	assert.equal(totalsWriterOf({ totalsWriter: "My Laptop", devices: { "my-laptop": "UTC", desk: "UTC" } }), "my-laptop");
	assert.equal(totalsWriterOf(readShared(DESIGN_SETTINGS)), "phone");
});

test("tag colours: read, written back, junk dropped", async () => {
	const { readShared, setShared, newSharedFile } = await import("../src/core/shared");
	const { Lines } = await import("../src/core/text");
	const s = readShared(`---\ntag-colours: { Physics: "#4C7BD9", math: "#abc", bad: nope, "#eat": "#123456" }\n---\n`);
	assert.deepEqual(s.tagColours, { physics: "#4c7bd9", math: "#aabbcc", eat: "#123456" });
	const l = new Lines(newSharedFile());
	setShared(l, "tagColours", { physics: "#4c7bd9", "school/math": "#112233" });
	const back = readShared(l.toString());
	assert.deepEqual(back.tagColours, { physics: "#4c7bd9", "school/math": "#112233" });
	assert.deepEqual(readShared("---\nstorage: month\n---\n").tagColours, {});
});
