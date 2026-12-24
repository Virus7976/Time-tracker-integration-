import { test } from "node:test";
import assert from "node:assert/strict";
import { MemVault, Clock, makeStore, DAILY_JSON } from "./helpers";
import { resolveConflicts, timeLines, type Before } from "../src/core/conflict";
import { keepsTheirText } from "../src/core/safety";

// Twins after git's union merge, settled against what the device knew before the merge (see Before).
const D = "2026-12-21";
const PATH = `Daily/${D}.md`;
const BASE = "- 09:00 – 10:00 **A** ★4 #x ^ta";
const NEXT = "- 10:00 – 11:00 **B** ^tb";
const NEW = "- 11:00 – 11:30 **C** ^tc";

const note = (...lines: string[]) => ["# Time", "%% hours desk %%", ...lines, "%% /hours desk %%", "", "# Notes", "mine", ""].join("\n");
const before = (base: string[], mine: string[]): Before => ({ base: base.join("\n"), mine: mine.join("\n") });
const linesOf = (text: string) => timeLines(text).split("\n");

/** The union of `changed` (one side) with BASE kept by the other side, which also appended NEW. */
function settled(changed: string, b: Before, baseFirst = false): string[] {
	const union = baseFirst ? note(BASE, changed, NEXT, NEW) : note(changed, BASE, NEXT, NEW);
	const r = resolveConflicts(union, D, b);
	assert.ok(r, "the twins are merged");
	assert.ok(keepsTheirText(union, r.text));
	assert.equal(resolveConflicts(r.text, D, b), null, "a second run finds nothing");
	return linesOf(r.text);
}

/** Each change checked from both devices: the one that made it, and the one that kept the base line. */
function both(changed: string) {
	const here = before([BASE, NEXT], [changed, NEXT]);
	const there = before([BASE, NEXT], [BASE, NEXT, NEW]);
	for (const b of [here, there])
		for (const first of [false, true]) {
			const got = settled(changed, b, first);
			assert.deepEqual(got, [changed, NEXT, NEW], `${b === here ? "this" : "the other"} device, base ${first ? "first" : "second"}`);
		}
}

test("a shortened end survives the union (fuller kept the stale 10:00)", () => both("- 09:00 – 09:40 **A** ★4 #x ^ta"));
test("a start moved earlier survives", () => both("- 08:30 – 10:00 **A** ★4 #x ^ta"));
test("a tag taken off stays off (fuller joined it back)", () => both("- 09:00 – 10:00 **A** ★4 ^ta"));
test("a rating taken off stays off (fuller filled it back)", () => both("- 09:00 – 10:00 **A** #x ^ta"));
test("a path change survives", () => both("- 09:00 – 10:00 **Z** ★4 #x ^ta"));

test("without a base, or when both sides changed the line, the fuller line wins as before", () => {
	const a = "- 09:00 – 09:40 **A** ★4 #x ^ta", b = "- 09:00 – 09:50 **A** ^ta";
	const union = note(a, b, NEXT);
	for (const bf of [undefined, before([BASE, NEXT], [a, NEXT])]) {
		const got = linesOf(resolveConflicts(union, D, bf)!.text);
		assert.deepEqual(got, ["- 09:00 – 09:50 **A** ★4 #x ^ta", NEXT]);
	}
});

test("a delete here stays a delete when the union puts the unchanged line back", () => {
	const union = note(BASE, NEXT, NEW);
	const r = resolveConflicts(union, D, before([BASE, NEXT], [NEXT]));
	assert.ok(r);
	assert.deepEqual(linesOf(r.text), [NEXT, NEW]);
	assert.equal(resolveConflicts(r.text, D, before([BASE, NEXT], [NEXT])), null);
	// The other side changed it meanwhile: a change beats a delete, the changed line stays.
	const changed = "- 09:00 – 10:30 **A** ★4 #x ^ta";
	assert.equal(resolveConflicts(note(changed, NEXT, NEW), D, before([BASE, NEXT], [NEXT])), null);
	// Nothing deleted here: nothing goes.
	assert.equal(resolveConflicts(union, D, before([BASE, NEXT], [BASE, NEXT])), null);
});

test("store: an end shortened here, then a pull with the union, keeps the shortened end", async () => {
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, [PATH]: note(BASE, NEXT) });
	const s = makeStore(v, new Clock(`${D} 12:00`));
	await s.loadShared();
	await s.day(D); // the first look: base and mine
	await s.edit(D, "ta", { end: 9 * 60 + 40 });
	const mine = v.get(PATH)!;
	const short = linesOf(mine)[0];
	assert.match(short, /09:40/);
	// The phone kept 10:00 and added a line: git's union keeps both copies of ^ta.
	v.put(PATH, mine.replace(short, `${short}\n${BASE}`).replace(NEXT, `${NEXT}\n${NEW}`));
	assert.ok((await s.resolveFile(PATH)) >= 0);
	assert.deepEqual(linesOf(v.get(PATH)!), [short, NEXT, NEW]);
});

test("store: the other device's shortened end wins over our untouched line", async () => {
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, [PATH]: note(BASE, NEXT, NEW) });
	const s = makeStore(v, new Clock(`${D} 12:00`));
	await s.loadShared();
	await s.day(D);
	const short = "- 09:00 – 09:40 **A** ★4 #x ^ta";
	v.put(PATH, note(BASE, short, NEXT, NEW));
	await s.resolveFile(PATH);
	assert.deepEqual(linesOf(v.get(PATH)!), [short, NEXT, NEW]);
});

test("store: an entry deleted here and put back by the union goes again", async () => {
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, [PATH]: note(BASE, NEXT) });
	const s = makeStore(v, new Clock(`${D} 12:00`));
	await s.loadShared();
	await s.day(D);
	await s.remove(D, "ta");
	v.put(PATH, note(BASE, NEXT, NEW));
	const day = await s.day(D);
	assert.deepEqual(day.entries.map((e) => e.id), ["tb", "tc"], "the read already leaves it out");
	await s.resolveFile(PATH);
	assert.deepEqual(linesOf(v.get(PATH)!), [NEXT, NEW]);
});

test("store: a hand edit here moves only mine", async () => {
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, [PATH]: note(BASE, NEXT) });
	const s = makeStore(v, new Clock(`${D} 12:00`));
	await s.loadShared();
	await s.day(D);
	const typed = "- 09:00 – 09:30 **A** ★4 #x ^ta";
	v.put(PATH, note(typed, NEXT));
	s.noteLocal(PATH, v.get(PATH)!);
	v.put(PATH, note(typed, BASE, NEXT, NEW));
	await s.resolveFile(PATH);
	assert.deepEqual(linesOf(v.get(PATH)!), [typed, NEXT, NEW]);
});

test("timeLines are the same as the phone's", () => {
	assert.equal(timeLines("# x\r\n  - 09:00 – 10:00 **A** ^ta  \r\nwords\n* 7:05 - **B** ^tb\n- not a time"), "- 09:00 – 10:00 **A** ^ta\n* 7:05 - **B** ^tb");
});
