// The pyramid's screen rules (a port of ObsiTime's Pyramid.kt): one-thing suggestions, moving a path under an aim,
// the step line and the Becoming line; the path menu's Steps item and the Counts column it writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aim, parse as parseAims, setAim } from "../src/core/aims";
import { becomingLine, changedAims, movePath, oneThingSuggestions, stepLine } from "../src/core/pyramidView";
import { oneThing } from "../src/core/oneThing";
import { pathMenuItems } from "../src/core/pathMenu";
import { readSteps, setSteps, splitSteps } from "../src/core/funnel";
import { Lines } from "../src/core/text";
import type { PlanItem } from "../src/core/plan";

const block = (start: number, path: string, critical = false): PlanItem => ({ start, end: start + 60, path, critical, done: false });

test("pyramid view: the one thing's suggestions, best first, at most three", () => {
	const aims = [aim("Later", { by: "2028-01-01", paths: ["Art"] }), aim("Engineering", { by: "2027-09-01", paths: ["School/Math", "School/Physics"] })];
	const week = new Map([["school/math", 300], ["school/physics", 60]]);
	const plan = [block(540, "Gym"), block(600, "School/Chem", true)];
	const yesterday = oneThing({ text: "Finish the lab", path: "School/Physics", done: "partly" });
	assert.deepEqual(oneThingSuggestions(plan, yesterday, aims, week), [
		{ text: "Chem", path: "School/Chem", why: "Critical in today's plan" },
		{ text: "Finish the lab", path: "School/Physics", why: "Yesterday's, not done" },
		{ text: "Physics", path: "School/Physics", why: "Least time this week for Engineering" },
	]);
	// Done yesterday: not offered again. No critical block: none from the plan. The nearest aim by date wins.
	assert.deepEqual(oneThingSuggestions([block(540, "Gym")], { ...yesterday, done: "yes" }, aims, week).map((o) => o.text), ["Physics"]);
	// The same words once.
	assert.deepEqual(oneThingSuggestions([block(600, "School/Physics", true)], oneThing({ text: "physics" }), aims, week).map((o) => o.text), ["Physics"]);
	assert.deepEqual(oneThingSuggestions([], oneThing(), [], new Map()), []);
});

test("pyramid view: a path moves to one aim and leaves the others; only changed aims are written", () => {
	const before = [aim("A", { paths: ["Math", "Art"] }), aim("B", { paths: ["Gym"] })];
	const after = movePath(before, "math", "B");
	assert.deepEqual(after.map((a) => a.paths), [["Art"], ["Gym", "math"]]);
	assert.deepEqual(changedAims(before, after).map((a) => a.name), ["A", "B"]);
	assert.deepEqual(movePath(before, "Math", null).map((a) => a.paths), [["Art"], ["Gym"]]);
	assert.deepEqual(changedAims(before, movePath(before, "Nope", null)), []);
	// Written into the note, the other lines stay as they were.
	let text = "## Aims\n\n### A\nBy: 2027-09-01\nPaths: Math, Art\n\n### B\nPaths: Gym\n";
	for (const a of changedAims(parseAims(text), movePath(parseAims(text), "Math", "B"))) text = setAim(text, a);
	assert.equal(text, "## Aims\n\n### A\nBy: 2027-09-01\nPaths: Art\n\n### B\nPaths: Gym, Math\n");
});

test("pyramid view: Step 2 of 3 and the Becoming line on a hard day", () => {
	const a = aim("Engineering", { steps: [{ text: "Math 30", done: true }, { text: "Apply", done: false }, { text: "Move", done: false }], becoming: "Someone who finishes" });
	assert.equal(stepLine(a), "Step 2 of 3: Apply");
	assert.equal(stepLine(aim("x")), null);
	assert.deepEqual(becomingLine([a], 2), { text: "Someone who finishes", aim: "Engineering" });
	assert.equal(becomingLine([a], 3), null);
	assert.equal(becomingLine([a], null), null);
	assert.equal(becomingLine([aim("none")], 1), null);
});

test("path menu: Steps edits the funnel, Add aim step only with an aim", () => {
	const base = { start: true, inReview: false, hasGoal: false, archived: false };
	const none = pathMenuItems({ ...base, aim: "" });
	assert.ok(none.some((i) => i.id === "funnel" && i.title === "Steps…"));
	assert.ok(!none.some((i) => i.id === "steps"));
	const set = pathMenuItems({ ...base, aim: "Job", funnel: ["Applied", "Interview", "Offer"] });
	assert.equal(set.find((i) => i.id === "funnel")?.title, "Steps: Applied › Interview › Offer…");
	assert.equal(set.find((i) => i.id === "steps")?.title, "Add aim step…");
	// "Applied, Interview, Offer" goes into the Counts column the way the phone writes it.
	const l = new Lines("| Path | Colour |\n| --- | --- |\n| Job hunt | blue |\n");
	assert.ok(setSteps(l, "job hunt", splitSteps("Applied, Interview, Offer")));
	assert.equal(l.toString(), "| Path | Colour | Counts |\n| --- | --- | ------ |\n| Job hunt | blue | Applied › Interview › Offer |\n");
	assert.deepEqual(readSteps(l.toString()).get("job hunt"), ["Applied", "Interview", "Offer"]);
	assert.ok(setSteps(l, "Job hunt", []), "empty takes them away");
	assert.equal(readSteps(l.toString()).size, 0);
});

test("pyramid view: a step's due date leaves its words; the aim line stays short", async () => {
	const { stepParts, aimFlair } = await import("../src/core/pyramidView");
	assert.deepEqual(stepParts("Apply to the U of A 📅 2027-02-01"), { text: "Apply to the U of A", due: "2027-02-01" });
	assert.deepEqual(stepParts("Apply [due:: 2027-02-01]"), { text: "Apply", due: "2027-02-01" });
	assert.deepEqual(stepParts("Visit campus"), { text: "Visit campus", due: null });
	const a = aim("Engineering", { by: "2027-09-01", steps: [{ text: "Math", done: true }, { text: "Apply 📅 2027-02-01", done: false }] });
	assert.equal(aimFlair(a), "By 2027-09-01 · Step 2 of 2");
	assert.equal(stepLine(a), "Step 2 of 2: Apply");
});
