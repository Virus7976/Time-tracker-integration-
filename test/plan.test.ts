import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc } from "../src/core/doc";
import { buildDays } from "../src/core/day";
import { parseDoc as parseEntries } from "../src/core/doc";
import { addToPlan, joinPlan, placeFree, usualBlocks, parsePlanLine, countKey, countTarget, doneMinutes, nextFree, onlyPlanChanged, parseCount, parsePlan, planAfter, planAt, planScore, writePlan, type PlanItem } from "../src/core/plan";

const item = (start: string, end: string, path: string, critical = false): PlanItem => {
	const m = (s: string) => +s.slice(0, 2) * 60 + +s.slice(3);
	return { start: m(start), end: m(end), path, critical, done: false };
};
const dayOf = (body: string, date: string, minute: number) => buildDays([date], { entries: parseDoc(`%% hours desk %%\n${body}\n%% /hours desk %%\n`, date).entries, now: { date, minute } })[0];

test("a plan is written between markers and read back", () => {
	const plan = [item("09:30", "11:00", "School/Math"), item("09:00", "09:30", "Business/Outreach", true)];
	const text = writePlan("---\ntags: daily\n---\n# Thursday\n\nSome words.\n", plan);
	assert.match(text, /Some words\.\n\n%% hours-plan %%\n- \[ \] 09:00 – 09:30 \*\*Business\/Outreach\*\* #critical\n- \[ \] 09:30 – 11:00 \*\*School\/Math\*\*\n%% \/hours-plan %%\n$/);
	assert.deepEqual(parsePlan(text), [plan[1], plan[0]]);
	assert.ok(onlyPlanChanged("---\ntags: daily\n---\n# Thursday\n\nSome words.\n", text));
});

test("plan lines never read as tracked entries", () => {
	const text = writePlan("", [item("09:00", "09:30", "Business/Outreach")]);
	assert.equal(parseEntries(text, "2026-12-31").entries.length, 0);
});

test("a Plan heading gets the plan under it, and rewriting keeps the rest", () => {
	const note = "# Day\n\n## Plan\n\n## Notes\nhello\n";
	const once = writePlan(note, [item("09:00", "10:00", "A")]);
	assert.match(once, /## Plan\n%% hours-plan %%\n- \[ \] 09:00 – 10:00 \*\*A\*\*\n%% \/hours-plan %%\n\n## Notes\nhello\n$/);
	const twice = writePlan(once, [item("10:00", "10:30", "B", true)]);
	assert.equal(parsePlan(twice).length, 1);
	assert.ok(twice.includes("## Notes\nhello"));
	assert.ok(onlyPlanChanged(once, twice));
	// An empty plan takes the markers away.
	assert.equal(writePlan(twice, []), "# Day\n\n## Plan\n\n## Notes\nhello\n");
});

test("CRLF notes stay CRLF and a ticked line stays ticked", () => {
	const t = writePlan("a\r\nb\r\n", [{ ...item("09:00", "09:30", "A"), done: true }]);
	assert.ok(!/[^\r]\n/.test(t));
	assert.equal(parsePlan(t)[0].done, true);
});

test("a change outside the plan is caught", () => {
	const a = writePlan("words\n", [item("09:00", "09:30", "A")]);
	assert.equal(onlyPlanChanged(a, a.replace("words", "other")), false);
});

test("adding grows a block of the same path and cuts what it covers", () => {
	let p = addToPlan([], "A", 540, 30, false);
	p = addToPlan(p, "A", 570, 30, false);
	assert.deepEqual(p.map((x) => [x.start, x.end, x.path]), [[540, 600, "A"]]);
	p = addToPlan(p, "B", 555, 15, true);
	assert.deepEqual(p.map((x) => [x.start, x.end, x.path]), [[540, 555, "A"], [555, 570, "B"], [570, 600, "A"]]);
	assert.equal(nextFree(p, 500), 600);
	assert.equal(nextFree([], 545), 570);
});

test("plan against what was tracked", () => {
	const plan = [item("09:00", "10:00", "Business/Outreach", true), item("10:00", "11:00", "School")];
	const day = dayOf("- 09:10 – 09:40 **Business/Outreach** ^t1\n- 10:00 – 12:00 **School/Math** ^t2", "2026-12-31", 13 * 60);
	assert.equal(doneMinutes(plan[0], day), 30);
	assert.equal(doneMinutes(plan[1], day), 60);
	assert.deepEqual(planScore(plan, day), { planned: 120, done: 90, critical: 60, criticalDone: 30 });
});

test("now and next", () => {
	const plan = [item("09:00", "10:00", "A"), item("10:00", "11:00", "B"), item("14:00", "15:00", "C")];
	assert.equal(planAt(plan, 570)?.item.path, "A");
	assert.equal(planAt(plan, 570)?.now, true);
	assert.equal(planAt(plan, 700)?.item.path, "C");
	assert.equal(planAt(plan, 700)?.now, false);
	assert.equal(planAt(plan, 900), null);
	assert.equal(planAfter(plan, 570, "A")?.path, "B");
	assert.equal(planAfter(plan, 660, null, 90), null);
});

test("count goals grow by a step each week", () => {
	const g = parseCount("5 times a day +1 a week from 2026-12-31")!;
	assert.deepEqual(g, { base: 5, step: 1, since: "2026-12-31" });
	assert.equal(countTarget(g, "2026-12-31"), 5);
	assert.equal(countTarget(g, "2027-01-06"), 5);
	assert.equal(countTarget(g, "2027-01-07"), 6);
	assert.equal(countTarget(g, "2027-01-21"), 8);
	assert.equal(parseCount("≥ 4h day"), null);
	assert.deepEqual(parseCount("3x day"), { base: 3, step: 0, since: null });
	assert.equal(countKey("Business/Cold Outreach"), "cold-outreach");
});

test("touching blocks of one path join into one", () => {
	const a = (start: number, end: number, path = "school", critical = false): PlanItem => ({ start, end, path, critical, done: false });
	assert.deepEqual(joinPlan([a(540, 570), a(480, 540)]).map((p) => [p.start, p.end]), [[480, 570]]);
	assert.equal(joinPlan([a(480, 540), a(540, 570, "School")]).length, 1);
	assert.equal(joinPlan([a(480, 540), a(540, 570, "school", true)]).length, 2);
	assert.equal(joinPlan([a(480, 540), a(570, 600)]).length, 2);
	assert.equal(addToPlan([a(480, 540)], "school", 540, 30, false).length, 1);
});

test("a plan typed by hand under ## Plan is read, and written back in its place", () => {
	const note = "# Thu\n\n## Plan\n- [ ] 9-10:30 School #critical\n- [x] 2pm gym\n- [ ] 14:30 Outreach\nJust a thought\n- 5 calls\n\n## Notes\n- [ ] 18:00 not plan\n";
	const p = parsePlan(note);
	assert.deepEqual(p.map((x) => [x.start, x.end, x.path, x.critical, x.done]), [
		[540, 630, "School", true, false],
		[840, 870, "gym", false, true],
		[870, 900, "Outreach", false, false],
	]);
	const next = writePlan(note, p);
	assert.ok(onlyPlanChanged(note, next), next);
	assert.ok(next.includes("## Plan\n%% hours-plan %%\n- [ ] 09:00 – 10:30 **School** #critical\n- [x] 14:00 – 14:30 **gym**\n- [ ] 14:30 – 15:00 **Outreach**\n%% /hours-plan %%\nJust a thought\n- 5 calls\n"), next);
	assert.ok(next.includes("## Notes\n- [ ] 18:00 not plan"));
	assert.deepEqual(parsePlan(next).map((x) => x.path), ["School", "gym", "Outreach"]);
});

test("a bare number is not a time; inside the markers loose lines count", () => {
	assert.equal(parsePlanLine("- [ ] 5 calls"), null);
	assert.equal(parsePlanLine("- [ ] 9 to 11 Deep work")?.end, 660);
	assert.equal(parsePlanLine("- [ ] 9:00 Deep work")?.end, -1);
	const p = parsePlan("%% hours-plan %%\n10:00 Math\n11:30 Lunch\n%% /hours-plan %%\n");
	assert.deepEqual(p.map((x) => [x.start, x.end]), [[600, 690], [690, 720]]);
});

test("usual day fills only free time from now on", () => {
	const a = (start: number, end: number, path: string): PlanItem => ({ start, end, path, critical: false, done: false });
	const blocks = usualBlocks([{ path: "School", minute: 485 }, { path: "Lunch", minute: 722 }, { path: "Gym", minute: 1050 }], (p) => (p === "School" ? 200 : 40));
	assert.deepEqual(blocks.map((b) => [b.start, b.end]), [[480, 660], [720, 750], [1050, 1080]]);
	const out = placeFree([a(690, 735, "Call")], blocks, 600);
	assert.deepEqual(out.map((b) => [b.start, b.end, b.path]), [[600, 660, "School"], [690, 735, "Call"], [1050, 1080, "Gym"]]);
});
