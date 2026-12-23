import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc } from "../src/core/doc";
import { buildDays } from "../src/core/day";
import { countsOn, formatGoal, goalFor, goalsProgress, goalWords, nextPing, parseGoal, pingText } from "../src/core/goals";
import type { PathRow } from "../src/core/paths";

const row = (path: string, goal: string, archived = false): PathRow => ({ path, colour: "", goal, keywords: [], aliases: [], archived });
const rowsOf = (...r: PathRow[]) => new Map(r.map((x) => [x.path.toLowerCase(), x]));
const dayOf = (body: string, date: string, minute: number) => buildDays([date], { entries: parseDoc(`%% hours desk %%\n${body}\n%% /hours desk %%\n`, date).entries, now: { date, minute } })[0];

test("goal cells read the same way the phone reads them", () => {
	assert.deepEqual(parseGoal("≥ 4h day Mon-Fri"), { atLeast: true, minutes: 240, per: "day", days: [1, 2, 3, 4, 5] });
	assert.deepEqual(parseGoal("≤ 1h day"), { atLeast: false, minutes: 60, per: "day", days: [] });
	assert.deepEqual(parseGoal("10h week"), { atLeast: true, minutes: 600, per: "week", days: [] });
	assert.deepEqual(parseGoal("under 1h 30m weekdays"), { atLeast: false, minutes: 90, per: "day", days: [1, 2, 3, 4, 5] });
	assert.deepEqual(parseGoal("2,5h monthly")?.minutes, 150);
	assert.equal(parseGoal("max 45min sat sun")?.days.join(), "6,0");
	assert.equal(parseGoal("fri-mon 1h")?.days.join(), "1,5,6,0");
	assert.equal(parseGoal(""), null);
	assert.equal(parseGoal("lots"), null);
});

test("goal words and the cell text go round", () => {
	const g = parseGoal("≥ 4h day Mon-Fri")!;
	assert.equal(goalWords(g), "4h a day, Mon to Fri");
	assert.equal(formatGoal(g), "≥ 4h day Mon-Fri");
	assert.deepEqual(parseGoal(formatGoal(g)), g);
	const l = parseGoal("≤ 1h 30m day sat sun")!;
	assert.equal(goalWords(l), "Under 1h 30m a day, Sat, Sun");
	assert.deepEqual(parseGoal(formatGoal(l)), l);
});

test("a weekday goal counts only on its days", () => {
	const g = parseGoal("4h day weekdays")!;
	assert.equal(countsOn(g, "2026-12-21"), true); // Monday
	assert.equal(countsOn(g, "2026-12-20"), false); // Sunday
	assert.equal(countsOn(parseGoal("4h week")!, "2026-12-20"), true);
});

test("a path finds its own goal or its nearest parent's", () => {
	const rows = rowsOf(row("School", "3h day"), row("School/Math", ""));
	assert.equal(goalFor("School/Math/Homework", rows)?.path, "School");
	assert.equal(goalFor("Gym", rows), null);
});

test("progress counts paths under the goal, skips archived rows and days that do not count", () => {
	const today = dayOf("- 08:00 – 09:00 **School/Math** ^a\n- 09:00 – 10:30 **Phone** ^b\n- 10:30 – 11:00 **School** ^c", "2026-12-21", 12 * 60);
	const rows = rowsOf(row("School", "≥ 2h day"), row("Phone", "≤ 1h day"), row("Gym", "3h week"), row("Old", "1h day", true), row("Sunday", "1h day sun"));
	const p = goalsProgress(rows, today, [today], [today]);
	assert.deepEqual(p.map((x) => x.path), ["School", "Gym", "Phone"]);
	assert.equal(p[0].done, 90);
	assert.equal(p[0].reached, false);
	assert.equal(p[2].over, true);
	assert.equal(p[1].done, 0);
});

test("the goal ping comes when the run reaches what is left of today's goal", () => {
	const today = dayOf("- 08:00 – 08:40 **Read** ^a\n- 10:00 – **Read/Book** ^b", "2026-12-21", 10 * 60 + 5);
	const run = today.entries.find((e) => e.running)!;
	const ping = nextPing(run, rowsOf(row("Read", "1h day")), today)!;
	assert.equal(ping.at, 10 * 60 + 20);
	assert.equal(ping.limit, false);
	assert.equal(pingText(ping), "Read: 1h today. Goal reached.");
	// Already reached before this run: nothing.
	assert.equal(nextPing(run, rowsOf(row("Read", "30m day")), today), null);
	// A limit says so.
	assert.match(pingText(nextPing(run, rowsOf(row("Read", "≤ 2h day")), today)!), /at your limit/);
});
