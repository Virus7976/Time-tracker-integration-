import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDays, sumDays } from "../src/core/day";
import { nextPing } from "../src/core/goals";
import { hasOffTag, isOffPath, offerable, switchFor } from "../src/core/offClock";
import { pathMenuItems } from "../src/core/pathMenu";
import { planScore } from "../src/core/plan";
import { emptyRow, readRows, setRow } from "../src/core/shared";
import { Lines } from "../src/core/text";
import type { PathRow } from "../src/core/paths";
import type { DocEntry } from "../src/core/doc";

const D = "2026-12-30";
const e = (id: string, start: number, end: number | null, path: string, rating: number | null = null, note = ""): DocEntry =>
	({ id, start, end, path, rating, note, hasId: true, device: "desk", date: D, line: -1 }) as DocEntry;
const rows = (...r: [string, boolean | null][]) => new Map(r.map(([p, v]) => [p.toLowerCase(), { ...emptyRow(p), offClock: v } as PathRow]));
const none = new Map<string, PathRow>();

test("Sleep and Nap are off the clock by default, at any level; a switch beats the parent and the default", () => {
	assert.ok(isOffPath("Sleep", none));
	assert.ok(isOffPath("Life/NAP", none));
	assert.ok(isOffPath("Sleep/Deep", none));
	assert.ok(!isOffPath("Sleepy podcast", none));
	const r = rows(["Sleep", false], ["Rest", true], ["Rest/Walk", false]);
	assert.ok(!isOffPath("Sleep/Deep", r));
	assert.ok(isOffPath("Rest/Couch", r));
	assert.ok(!isOffPath("Rest/Walk", r));
	assert.ok(hasOffTag("lie down #off"));
	assert.ok(!hasOffTag("#offline"));
});

test("an off-the-clock day keeps its entries and gaps but not its totals; a goal on Sleep still sees Sleep", () => {
	const es = [e("s", 0, 420, "Life/Sleep", 5), e("w", 480, 600, "Life/Work", 4), e("t", 600, 660, "School", null, "#off")];
	const [raw] = buildDays([D], { entries: es });
	const [d] = buildDays([D], { entries: es, offPath: (p) => isOffPath(p, none) });
	assert.equal(d.entries.length, 3);
	assert.deepEqual(d.gaps, raw.gaps);
	assert.equal(d.untracked, raw.untracked);
	assert.equal(d.total, 120);
	assert.equal(d.rating, 4);
	assert.equal(d.rolled.get("life"), 120);
	assert.equal(d.rolled.get("life/sleep"), 420);
	assert.equal(d.rolled.get("school"), undefined);
	// Lists of where time went leave Sleep out.
	const s = sumDays([d]);
	assert.equal(s.rolled.get("life/sleep"), undefined);
	assert.equal(s.total, 120);
	assert.equal(s.rated, 120);
	// Without offPath (the front matter totals): everything counts, as the phone writes them.
	assert.equal(raw.total, 600);
});

test("the column: read, written, kept by an old writer, CRLF kept", () => {
	const l = new Lines("| Path | Colour |\r\n| --- | --- |\r\n| Rest |  |\r\n");
	setRow(l, { ...emptyRow("Rest"), offClock: true });
	assert.equal(l.toString(), "| Path | Colour | Off the clock |\r\n| --- | --- | --- |\r\n| Rest |  | yes |\r\n");
	// A row written by code that does not know the column (offClock undefined) keeps the cell.
	setRow(l, { ...emptyRow("Rest"), colour: "#112233" });
	setRow(l, emptyRow("Gym"));
	const r = readRows(l);
	assert.equal(r.find((x) => x.path === "Rest")!.offClock, true);
	assert.equal(r.find((x) => x.path === "Gym")!.offClock, null);
	// What the phone writes ("no") reads as counting.
	assert.equal(readRows("| Path | Off the clock |\n| --- | --- |\n| Sleep | no |\n")[0].offClock, false);
	// Back to following the parent: an empty cell.
	setRow(l, { ...readRows(l)[0], offClock: null });
	assert.equal(readRows(l)[0].offClock, null);
});

test("switchFor writes only real choices", () => {
	assert.equal(switchFor("Sleep", true, none), null);
	assert.equal(switchFor("Sleep", false, none), false);
	assert.equal(switchFor("Rest", true, none), true);
	assert.equal(switchFor("Rest/Couch", true, rows(["Rest", true])), null);
});

test("no goal notice while Sleep runs; a parent goal does not count a nap under it; plan kept leaves Sleep out", () => {
	const [d] = buildDays([D], { entries: [e("s", 1320, null, "Sleep")], now: { date: D, minute: 1325 }, offPath: (p) => isOffPath(p, none) });
	const goal = new Map([["sleep", { ...emptyRow("Sleep"), goal: "8h day" }]]);
	assert.equal(nextPing(d.entries[0], goal, d), null);
	const [d2] = buildDays([D], { entries: [e("n", 780, 840, "Life/Nap"), e("r", 900, null, "Life/Read")], now: { date: D, minute: 900 }, offPath: (p) => isOffPath(p, none) });
	const life = new Map([["life", { ...emptyRow("Life"), goal: "2h day" }]]);
	assert.equal(nextPing(d2.entries.find((x) => x.running)!, life, d2)!.at, 900 + 120);
	const plan = [{ start: 0, end: 420, path: "Sleep", critical: false, done: false }, { start: 900, end: 960, path: "Life/Read", critical: false, done: false }];
	assert.equal(planScore(plan, d2, (p) => isOffPath(p, none)).planned, 60);
});

test("Sleep is offered only near the night; the path menu ends with the switch", () => {
	assert.ok(!offerable("Sleep", 720, none, "06:30-22:30"));
	assert.ok(offerable("Sleep", 1320, none, "06:30-22:30"));
	assert.ok(offerable("School", 720, none, "06:30-22:30"));
	assert.ok(offerable("Sleep", 180, none, "10:00-02:00"));
	const items = pathMenuItems({ start: true, inReview: false, hasGoal: false, archived: false, offClock: true });
	assert.deepEqual(items.at(-1), { id: "offClock", title: "Off the clock", icon: "bed", checked: true });
});
