// A port of ObsiTime's WeekRulesTest and CountsForTest (plan parts): the shared week start, days off pausing goals
// and streaks, ranges of days off, and "Counts for" filling plan blocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc } from "../src/core/doc";
import { buildDays, type Day } from "../src/core/day";
import { goalHits, goalsProgress, goalStreak, hitsWords, parseGoal } from "../src/core/goals";
import { addRange, offUntil, offWords, weekTarget, weekEnd } from "../src/core/weekRules";
import { DEFAULT_SHARED, emptyRow, isDayOff, readShared, setDayOff, weekStartDay } from "../src/core/shared";
import { doneMinutes, planScore, type PlanItem } from "../src/core/plan";
import { keyOf, type PathRow } from "../src/core/paths";
import { addDays } from "../src/core/time";

const off = (...daysOff: string[]) => (d: string) => isDayOff({ daysOff }, d);
const dates = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));
/** Days from `from`, with 9:00-10:00 (or the given window) on "Read" on each date listed. */
function days(all: string[], read: string[], from = "09:00", to = "10:00"): Day[] {
	const entries = read.flatMap((d) => parseDoc(`%% hours desk %%\n- ${from} – ${to} **Read** ^${d.replace(/-/g, "")}\n%% /hours desk %%\n`, d).entries);
	return buildDays(all, { entries });
}

test("week rules: the week start comes from the shared key", () => {
	assert.equal(weekStartDay(readShared("---\nweek-start: sun\n---\n")), 0);
	assert.equal(weekStartDay(readShared("---\nweek-start: sat\n---\n")), 6);
	assert.equal(weekStartDay(readShared("---\nrating: faces\n---\n")), 1);
	assert.equal(weekEnd("2026-12-31", 1), "2027-01-03");
	assert.equal(weekEnd("2026-12-31", 0), "2027-01-02");
	assert.equal(weekEnd("2026-12-31", 6), "2027-01-01");
});

test("week rules: a range counts every day in it", () => {
	const r = off("2026-12-25", "2027-01-02..2027-01-05");
	assert.ok(r("2026-12-25"));
	assert.ok(r("2027-01-02"));
	assert.ok(r("2027-01-04"));
	assert.ok(r("2027-01-05"));
	assert.ok(!r("2027-01-06"));
	assert.ok(!r("2026-12-26"));
	assert.ok(!r("garbage"));
});

test("week rules: a day off neither adds nor breaks a daily run", () => {
	const g = parseGoal("1h day")!;
	// Mon 21 to Thu 24 Dec: 1h each day but Wed 23, which is a day off.
	const ds = dates("2026-12-21", 4);
	const h = days(ds, ds.filter((d) => d !== "2026-12-23"));
	assert.equal(goalStreak(g, "Read", h, "2026-12-24", 1), 1);
	assert.equal(goalStreak(g, "Read", h, "2026-12-24", 1, off("2026-12-23")), 3);
	assert.equal(goalStreak(g, "Read", h, "2026-12-24", 1, off("2026-12-22..2026-12-23")), 2, "a range pauses every day in it");
});

test("week rules: a daily goal does not show on a day off", () => {
	const g = "1h day";
	const rows = new Map<string, PathRow>([["read", { ...emptyRow("Read"), goal: g }]]);
	const [d] = days(["2026-12-23"], []);
	assert.equal(goalsProgress(rows, d, [d], [d], { off: off("2026-12-23") }).length, 0);
	const p = goalsProgress(rows, d, [d], [d]);
	assert.deepEqual([p[0].done, p[0].target], [0, 60]);
});

test("week rules: a week with days off asks for less", () => {
	const g = parseGoal("7h week")!;
	assert.equal(weekTarget(g, "2026-12-21", () => false), 420);
	assert.equal(weekTarget(g, "2026-12-21", off("2026-12-26..2026-12-27")), 300);
	assert.equal(weekTarget(g, "2026-12-21", off("2026-12-21..2026-12-27")), null);
	// A limit stays as it is.
	assert.equal(weekTarget(parseGoal("under 7h week")!, "2026-12-21", off("2026-12-26")), 420);
	// Today's goal list uses the smaller target.
	const rows = new Map<string, PathRow>([["read", { ...emptyRow("Read"), goal: "≥ 7h week" }]]);
	const week = days(dates("2026-12-21", 3), []);
	assert.equal(goalsProgress(rows, week[2], week, week, { off: off("2026-12-26..2026-12-27"), weekStart: 1 })[0].target, 300);
	assert.equal(goalsProgress(rows, week[2], week, week, { off: off("2026-12-21..2026-12-27"), weekStart: 1 }).length, 0, "a whole week off shows no goal");
});

test("week rules: a week streak skips a whole week off", () => {
	const g = parseGoal("2h week")!;
	const ds = dates("2026-11-30", 31);
	const h = days(ds, ["2026-11-30", "2026-12-07", "2026-12-21", "2026-12-28"], "08:00", "10:00");
	assert.equal(goalStreak(g, "Read", h, "2026-12-30", 1, off("2026-12-14..2026-12-20")), 4);
	assert.equal(goalStreak(g, "Read", h, "2026-12-30", 1), 2);
});

test("week rules: hits leave days off out", () => {
	const g = parseGoal("1h day")!;
	const ds = dates("2026-12-21", 5);
	const h = days(ds, ds.slice(0, 3));
	assert.equal(hitsWords(goalHits(g, "Read", h, "2026-12-26", 1)!), "Hit 3 of 5 days");
	assert.equal(hitsWords(goalHits(g, "Read", h, "2026-12-26", 1, off("2026-12-24..2026-12-25"))!), "Hit 3 of 3 days");
});

test("week rules: addRange writes one range and swallows what is inside", () => {
	assert.deepEqual(addRange([], "2027-01-02", "2027-01-05"), ["2027-01-02..2027-01-05"]);
	assert.deepEqual(addRange(["2026-12-25", "2027-01-03"], "2027-01-05", "2027-01-02"), ["2026-12-25", "2027-01-02..2027-01-05"]);
	// Touching ranges join.
	assert.deepEqual(addRange(["2027-01-01..2027-01-03", "2027-01-08..2027-01-09"], "2027-01-04", "2027-01-07"), ["2027-01-01..2027-01-09"]);
	assert.deepEqual(addRange([], "2027-01-02", "2027-01-02"), ["2027-01-02"]);
	assert.deepEqual(addRange(["x"], "bad", "2027-01-02"), ["x"]);
});

test("week rules: turning one day back on splits the range", () => {
	const r = addRange([], "2027-01-02", "2027-01-09");
	assert.deepEqual(setDayOff(r, "2027-01-05", false), ["2027-01-02..2027-01-04", "2027-01-06..2027-01-09"]);
	assert.deepEqual(setDayOff(r, "2027-01-02", false), ["2027-01-03..2027-01-09"]);
});

test("week rules: words for how long the days off run", () => {
	const r = off("2026-12-31..2027-01-03");
	assert.equal(offUntil("2026-12-31", r), "2027-01-03");
	assert.equal(offWords("2026-12-31", r), "Off until Sun");
	assert.equal(offWords("2027-01-03", r), "No reminders today");
	assert.equal(offWords("2027-01-04", r), null);
	// Touching entries read as one run; far off says the date.
	assert.equal(offWords("2026-12-31", off("2026-12-31", "2027-01-01..2027-01-20")), "Off until 20 Jan");
	assert.ok(isDayOff(DEFAULT_SHARED, "2026-12-31") === false);
});

// ------------------------------------------------------------ Counts for fills plan blocks

const hm = (h: number, m = 0) => h * 60 + m;
const item = (a: number, b: number, path: string): PlanItem => ({ start: a, end: b, path, critical: false, done: false });
const d = "2026-12-31";
const rows = (...r: PathRow[]) => new Map(r.map((x) => [keyOf(x.path), x]));
const cleaningCounts = rows({ ...emptyRow("Home/Cleaning"), countsFor: ["Daily tasks"] });
const block = item(hm(10), hm(11), "Daily tasks");
const cleaningDay = buildDays([d], { entries: parseDoc("%% hours desk %%\n- 10:00 – 10:50 **Home/Cleaning** ^a\n%% /hours desk %%\n", d).entries })[0];

test("counts for: cleaning fills Daily tasks only when it counts", () => {
	assert.equal(doneMinutes(block, cleaningDay, new Map()), 0);
	assert.equal(doneMinutes(block, cleaningDay, cleaningCounts), 50);
	const s = planScore([block], cleaningDay, undefined, cleaningCounts);
	assert.equal(Math.round((s.done / s.planned) * 100), 83);
	// A block under the listed path counts too ("Daily tasks/Morning").
	assert.equal(doneMinutes(item(hm(10), hm(11), "Daily tasks/Morning"), cleaningDay, cleaningCounts), 50);
	// A path under the block still fills it, with no rows at all.
	assert.equal(doneMinutes(item(hm(10), hm(11), "Home"), cleaningDay), 50);
});
