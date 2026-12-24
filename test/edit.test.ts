import { test } from "node:test";
import assert from "node:assert/strict";
import { dayName, parseTimeText } from "../src/core/time";
import { Aliases, pathStatus, rankPaths, type PathPool, type PathRow } from "../src/core/paths";

test("times as people type them", () => {
	const cases: [string, number | null][] = [
		["5:20", 320],
		["05:20", 320],
		["520", 320],
		["0520", 320],
		["17:05", 1025],
		["1705", 1025],
		["5.20", 320],
		["17h05", 1025],
		["5", 300],
		["17", 1020],
		["0", 0],
		["0:00", 0],
		["23:59", 1439],
		["5:20 pm", 1040],
		["5:20pm", 1040],
		["5:20 PM", 1040],
		["5pm", 1020],
		["5 p", 1020],
		["5:20 am", 320],
		["5:20 a.m.", 320],
		["12am", 0],
		["12:30 am", 30],
		["12pm", 720],
		["12:15 pm", 735],
		["  7:05  ", 425],
	];
	for (const [s, want] of cases) assert.equal(parseTimeText(s), want, s);
});

test("text that is not a time", () => {
	for (const s of ["", " ", "24:00", "25", "5:60", "560", "13pm", "0am", "5:2", "abc", "5:20:00", "12345", "-5", "5::20", "1:2:3", "520 pmm"]) assert.equal(parseTimeText(s), null, JSON.stringify(s));
});

const row = (path: string, o: Partial<PathRow> = {}): PathRow => ({ path, colour: "", goal: "", keywords: [], aliases: [], archived: false, ...o });
function pool(rows: PathRow[], known: string[], recents: string[] = []): PathPool {
	return { recents, known, rows: new Map(rows.map((r) => [r.path.toLowerCase(), r])), aliases: new Aliases(rows) };
}

test("path status: known, new, archived, old name", () => {
	const p = pool([row("School/Math", { aliases: ["Maths"] }), row("Old", { archived: true })], ["School/Math", "Reading"]);
	assert.deepEqual(pathStatus("", p), { kind: "empty" });
	assert.deepEqual(pathStatus("  school / math ", p), { kind: "known", path: "School/Math" });
	assert.deepEqual(pathStatus("school", p), { kind: "known", path: "School" }, "a parent is known");
	assert.deepEqual(pathStatus("Readng", p), { kind: "new", path: "Readng" }, "a typo is new");
	assert.deepEqual(pathStatus("old", p), { kind: "archived", path: "old" });
	assert.deepEqual(pathStatus("Maths", p), { kind: "old", path: "Maths", to: "School/Math" });
	assert.deepEqual(pathStatus("Maths/Homework", p), { kind: "old", path: "Maths/Homework", to: "School/Math/Homework" });
});

test("ranking: recents first with no query, best match then recent when typing, new last", () => {
	const p = pool([row("Body/Eating", { keywords: ["lunch"] }), row("Old", { archived: true })], ["Reading", "School/Math", "Body/Eating", "Old"], ["School/Math", "Reading"]);
	const empty = rankPaths("", p).map((c) => c.path);
	assert.deepEqual(empty.slice(0, 2), ["School/Math", "Reading"]);
	assert.ok(!empty.includes("Old"), "archived paths are hidden");
	assert.ok(empty.includes("School") && empty.includes("Body"), "parents are offered");

	assert.equal(rankPaths("sch/ma", p)[0].path, "School/Math");
	assert.equal(rankPaths("lunch", p)[0].path, "Body/Eating", "keywords match");

	const typo = rankPaths("Readng", p);
	const last = typo[typo.length - 1];
	assert.deepEqual([last.path, last.isNew], ["Readng", true], "a new path comes last, marked new");
	assert.ok(rankPaths("reading", p).every((c) => !c.isNew), "a known path is not offered as new");

	const arch = rankPaths("old", p);
	assert.deepEqual(arch.map((c) => [c.path, c.isNew, c.archived]), [["old", false, true]], "an archived path typed in full can still be picked");
});

test("dayName: today, yesterday and tomorrow in words, other days with their weekday, the year only when it differs", () => {
	assert.equal(dayName("2026-12-23", "2026-12-23"), "today");
	assert.equal(dayName("2026-12-22", "2026-12-23"), "yesterday");
	assert.equal(dayName("2027-01-01", "2026-12-31"), "tomorrow");
	assert.equal(dayName("2026-12-31", "2027-01-01"), "yesterday", "across a new year");
	const far = dayName("2026-12-01", "2026-12-23");
	assert.ok(far.includes("1") && !far.includes("2026"), far);
	assert.ok(dayName("2025-12-01", "2026-12-23").includes("2025"), "another year says its year");
	assert.equal(dayName("not a date", "2026-12-23"), "not a date");
});
