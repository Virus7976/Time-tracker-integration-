import { test } from "node:test";
import assert from "node:assert/strict";
import { askWaits, faceFinishes, RecentWrites, worthAsking } from "../src/core/ask";

test("a run under a minute is never asked about, whatever the setting", () => {
	assert.equal(worthAsking(1, 0, 40000), false, "started here 40 seconds ago: a mis-tap");
	assert.equal(worthAsking(1, 0, 61000), true);
	assert.equal(worthAsking(1, 0, null), true, "no exact time: the minutes decide");
	assert.equal(worthAsking(0, 0, null), false);
});

test("the setting's minutes and never are kept", () => {
	assert.equal(worthAsking(9, 10, null), false);
	assert.equal(worthAsking(10, 10, null), true);
	assert.equal(worthAsking(500, Infinity, null), false);
});

test("a face ends the question unless something is being typed", () => {
	assert.equal(faceFinishes("", false), true);
	assert.equal(faceFinishes("   ", false), true, "spaces are nothing typed");
	assert.equal(faceFinishes("read ch. 3", false), false);
	assert.equal(faceFinishes("", true), false, "the tag box is open");
});

test("the time-out waits for the pointer, the tag box and typing", () => {
	assert.equal(askWaits({ hovered: false, picking: false, typing: false }), false);
	assert.equal(askWaits({ hovered: true, picking: false, typing: false }), true);
	assert.equal(askWaits({ hovered: false, picking: true, typing: false }), true);
	assert.equal(askWaits({ hovered: false, picking: false, typing: true }), true);
});

test("our own writes are told apart from outside changes for a few seconds", () => {
	const w = new RecentWrites(3000);
	w.mark("Daily/2026-12-22.md", 1000);
	assert.equal(w.ours("Daily/2026-12-22.md", 1500), true);
	assert.equal(w.ours("Daily/2026-12-22.md", 4000), true);
	assert.equal(w.ours("Daily/2026-12-22.md", 4001), false, "after the window it is an outside change");
	assert.equal(w.ours("Daily/2026-12-21.md", 1500), false, "another path");
	w.mark("Daily/2026-12-22.md", 10000);
	assert.equal(w.ours("Daily/2026-12-22.md", 10500), true, "a new write starts the window again");
});
