// A port of ObsiTime's DayStartTest (the day parts) and RhythmTest's break reminder parts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarPoint, cleanDayStart, dayStartWords, logicalDays, logicalPoint } from "../src/core/dayStart";
import { breakDueAt, longestStretch, stretchStart, type Span } from "../src/core/breakNudge";
import { shownTime } from "../src/core/time";
import { day, days, e, hm } from "./fixtures";
import { Clock, DAILY_JSON, makeStore, MemVault } from "./helpers";
import { SHARED_PATH } from "../src/core/shared";

const d1 = "2027-03-13", d2 = "2027-03-14", d3 = "2027-03-15";
const four = 4 * 60;

test("day start: small hours belong to the day before", () => {
	assert.deepEqual(logicalPoint({ date: d2, minute: 90 }, four), { date: d1, minute: 1530 });
	assert.deepEqual(logicalPoint({ date: d2, minute: 300 }, four), { date: d2, minute: 300 });
	assert.deepEqual(logicalPoint({ date: d2, minute: 90 }, 0), { date: d2, minute: 90 });
	assert.deepEqual(calendarPoint(d1, 1530), { date: d2, minute: 90 });
	assert.deepEqual(calendarPoint(d1, 600), { date: d1, minute: 600 });
});

test("day start: midnight gives the calendar days back", () => {
	const cal = days([d1, d2], [e(d1, "a", hm(9), hm(10), "Work"), e(d2, "b", hm(1), hm(2), "Read")]);
	assert.deepEqual(logicalDays(cal, d1, d2, 0), cal);
});

test("day start: an evening past midnight is one day", () => {
	const entries = [
		e(d1, "early", hm(2), hm(3), "Party"), // the night of the 12th
		e(d1, "w", hm(9), hm(17), "Work"),
		e(d1, "n", hm(23), hm(24) + hm(2), "Gaming"), // 23:00 to 02:00, in the 13th's note
		e(d2, "r", hm(2, 30), hm(3), "Read"), // 02:30 on the 14th: still the 13th
		e(d2, "m", hm(9), hm(10), "Work"),
	];
	const cal = days(["2027-03-12", d1, d2, d3], entries);
	const [a, b] = logicalDays(cal, d1, d2, four);
	assert.deepEqual(a.entries.map((x) => x.id), ["w", "n", "r"]);
	assert.equal(a.total, 8 * 60 + 3 * 60 + 30);
	assert.deepEqual(b.entries.map((x) => x.id), ["m"]);
	assert.ok(!a.entries.some((x) => x.id === "early"), "the 13th's small-hours party belongs to the 12th");
	const last = a.entries[a.entries.length - 1];
	assert.deepEqual([last.date, last.start], [d2, hm(2, 30)], "entries keep their own note's date and start");
	assert.deepEqual(a.gaps.map((g) => [g.start, g.end]), [[1020, 1380], [1560, 1590]]);
});

test("day start: a night's sleep spills into the next day", () => {
	const cal = days([d1, d2, d3], [e(d2, "s", hm(2), hm(9), "Sleep"), e(d2, "w", hm(9), hm(10), "Work")]);
	const [b] = logicalDays(cal, d2, d2, four);
	assert.deepEqual(b.spill.map((x) => x.id), ["s"]);
	assert.deepEqual(b.entries.map((x) => x.id), ["w"]);
});

test("day start: typed times and words", () => {
	assert.equal(cleanDayStart("4:30"), "04:30");
	assert.equal(cleanDayStart("5"), "05:00");
	assert.equal(cleanDayStart("00:00"), "00:00");
	assert.equal(cleanDayStart("13:00"), null);
	assert.equal(cleanDayStart("25"), null);
	assert.equal(cleanDayStart("soon"), null);
	assert.equal(dayStartWords(0), "Midnight");
	assert.equal(dayStartWords(240), "04:00");
	assert.equal(dayStartWords(240, (m) => shownTime(m, false)), "4:00 AM");
});

test("12-hour times on screen", () => {
	assert.equal(shownTime(850, true), "14:10");
	assert.equal(shownTime(850, false), "2:10 PM");
	assert.equal(shownTime(0, false), "12:00 AM");
	assert.equal(shownTime(750, false), "12:30 PM");
	assert.equal(shownTime(719, false), "11:59 AM");
	assert.equal(shownTime(1500, false), "1:00 AM", "wraps past a day");
	assert.equal(shownTime(425, true), "07:05");
});

// ------------------------------------------------------------ Break reminders

const span = (a: number, b: number, path = "Work", off = false, alongside = false): Span => ({ start: a, end: b, path, off, alongside });

test("break: a stretch runs back through switches and stops at a gap", () => {
	const spans = [span(0, 50), span(60, 120, "Email"), span(121, 200, "Math"), span(200, 300, "Reading")];
	assert.equal(stretchStart(spans, 300), 60);
	assert.equal(stretchStart(spans, 310), null, "nothing runs");
});

test("break: sleep, a Break path and alongside paths", () => {
	assert.equal(stretchStart([span(0, 100, "Sleep", true), span(100, 200)], 200), 100);
	assert.equal(stretchStart([span(0, 120), span(120, 130, "Break"), span(130, 200)], 200), 130);
	assert.equal(stretchStart([span(0, 200, "Body/Rest")], 200), null);
	assert.equal(stretchStart([span(0, 92), span(50, 100, "Podcast", false, true), span(90, 200)], 200), 0);
	assert.equal(stretchStart([span(0, 60), span(55, 95, "Podcast", false, true), span(90, 200)], 200), 90);
	assert.equal(breakDueAt(100, 90), 190);
	assert.equal(breakDueAt(100, null), null);
	assert.equal(breakDueAt(null, 90), null);
});

test("break: the longest stretch of a day", () => {
	const d = "2027-01-31";
	assert.equal(longestStretch(day(d, [e(d, "a", hm(9), hm(10), "Work"), e(d, "b", hm(10), hm(11, 30), "Email")]), () => false, () => false), 150);
});

test("day start: the store's today and days follow day-starts; notes keep calendar dates", async () => {
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, "Templates/Daily Note Template.md": "# Time\n", [SHARED_PATH]: '---\ntotals-writer: desk\nday-starts: "04:00"\n---\n' });
	const c = new Clock("2027-03-13 23:00");
	const s = makeStore(v, c);
	await s.loadShared();
	await s.start("Gaming");
	c.set("2027-03-14 01:30");
	assert.equal(s.today(), "2027-03-13");
	assert.deepEqual(s.todayPoint(), { date: "2027-03-13", minute: 1530 });
	await s.start("Read");
	assert.ok(v.get("Daily/2027-03-14.md")!.includes("**Read**"), "the entry is in the note of the date it started");
	const [d] = await s.days("2027-03-13", "2027-03-13");
	assert.deepEqual(d.entries.map((x) => x.path), ["Gaming", "Read"]);
	assert.equal((await s.calendarDay("2027-03-14")).entries.length, 1);
	c.set("2027-03-14 04:10");
	assert.equal(s.today(), "2027-03-14");
});

test("day start: a goal ping and the plan after midnight use the logical day", async () => {
	const { inOwnMinutes, liftPlan, logicalEntry } = await import("../src/core/dayStart");
	const { nextPing } = await import("../src/core/goals");
	// Read 23:00-00:00 on the 13th, then Read again from 00:30 on the 14th, still running: one logical day, the 13th.
	const cal = days([d1, d2], [e(d1, "a", hm(23), hm(24), "Read"), e(d2, "b", hm(0, 30), null, "Read")], { date: d2, minute: hm(0, 40) });
	const [lday] = logicalDays(cal, d1, d1, four, { date: d2, minute: hm(0, 40) });
	const run = lday.entries.find((x) => x.running)!;
	assert.equal(run.date, d2, "the entry keeps its own date for edits");
	const lrun = logicalEntry(run, four);
	assert.deepEqual([lrun.date, lrun.start], [d1, 1440 + 30]);
	const rows = new Map([["read", { path: "Read", colour: "", goal: "2h day", keywords: [], aliases: [], archived: false }]]);
	const ping = nextPing(lrun, rows, lday)!;
	// An hour done before midnight, an hour left from 00:30: 01:30, which is 1530 of the 13th.
	assert.equal(ping.at, 1440 + 90);
	assert.equal(logicalPoint({ date: d2, minute: 90 }, four).minute, ping.at);
	// Without the lift the run is in the wrong day and never pings.
	assert.equal(nextPing(run, rows, lday), null);
	// A block written "00:30-01:30" in the 13th's plan is the small hours after it.
	const plan = liftPlan([{ start: hm(0, 30), end: hm(1, 30), path: "Read" }, { start: hm(9), end: hm(10), path: "Work" }], four);
	assert.deepEqual(plan.map((p) => p.start), [1470, hm(9)]);
	const own = inOwnMinutes(lday, four);
	assert.equal(own.entries.find((x) => x.id === "b")!.start, 1470, "lines up with the lifted block");
	assert.deepEqual(liftPlan(plan, 0), plan);
	assert.equal(logicalEntry(run, 0), run);
});
