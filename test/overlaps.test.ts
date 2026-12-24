import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc } from "../src/core/doc";
import { buildDays } from "../src/core/day";
import { doubled, findOverlaps, joinOf, joinRefusal, keepTrims, overlapDevices, overlapWords, trimWords } from "../src/core/overlaps";

const day = (text: string, minute = 23 * 60) => buildDays(["2026-12-21"], { entries: parseDoc(text, "2026-12-21").entries, now: { date: "2026-12-21", minute } })[0];
const TWO = "%% hours desk %%\n- 09:00 – 10:00 **School/Math** #a ^d1\n%% /hours desk %%\n%% hours phone %%\n- 09:30 – 10:30 **Reading** ★5 ^p1\n%% /hours phone %%\n";

test("an overlap between the desk and the phone is found, with words for it", () => {
	const d = day(TWO);
	const list = findOverlaps(d);
	assert.equal(list.length, 1);
	assert.equal(list[0].from, 570);
	assert.equal(list[0].to, 600);
	assert.equal(doubled(list), 30);
	assert.equal(overlapWords(list[0]), "Math and Reading, 09:30 to 10:00");
	assert.equal(overlapDevices(list[0]), "desk and phone");
});

test("a minute shared is not an overlap", () => {
	const d = day("%% hours desk %%\n- 09:00 – 10:01 **A** ^a\n- 10:00 – 11:00 **B** ^b\n%% /hours desk %%\n");
	assert.equal(findOverlaps(d).length, 0);
});

test("keep trims the other: end earlier, start later, goes, or is cut round it", () => {
	const d = day(TWO);
	const [a, b] = [d.entries.find((e) => e.id === "d1")!, d.entries.find((e) => e.id === "p1")!];
	assert.deepEqual(keepTrims(a, b).map(trimWords), ["Reading starts at 10:00"]);
	assert.deepEqual(keepTrims(b, a).map(trimWords), ["Math ends at 09:30"]);
	const inner = day("%% hours desk %%\n- 09:00 – 12:00 **A** ^a\n- 10:00 – 11:00 **B** ^b\n%% /hours desk %%\n");
	const [x, y] = inner.entries;
	assert.deepEqual(keepTrims(x, y).map((t) => t.kind), ["remove"]);
	const cut = keepTrims(y, x)[0];
	assert.equal(cut.kind, "cut");
	if (cut.kind === "cut") assert.deepEqual([cut.cutFrom, cut.cutTo], [600, 660]);
});

test("join keeps the earlier id, the later end, both notes once and the first rating", () => {
	const d = day(TWO);
	const j = joinOf(d.entries[1], d.entries[0]);
	assert.equal(j.first.id, "d1");
	assert.equal(j.start, 540);
	assert.equal(j.end, 630);
	assert.equal(j.rating, 5);
	assert.equal(j.note, "#a");
});

test("a running entry joined stays running", () => {
	const d = day("%% hours desk %%\n- 09:00 – 10:00 **A** ^a\n%% /hours desk %%\n%% hours phone %%\n- 09:30 – **A** ^b\n%% /hours phone %%\n", 11 * 60);
	const [o] = findOverlaps(d);
	assert.equal(overlapWords(o), "A twice, 09:30 to 10:00");
	assert.equal(joinOf(o.a, o.b).end, null);
	// Keeping the finished one cuts the running one's start, never removes it.
	assert.deepEqual(keepTrims(o.a, o.b).map((t) => t.kind), ["start"]);
});

import { MemVault, Clock, makeStore, DAILY_JSON } from "./helpers";
import { trimsFor } from "../src/core/overlaps";

test("a cut fix on the phone's entry leaves one line per entry and no overlap", async () => {
	const note = "# Time\n%% hours phone %%\n- 09:00 – 12:00 **Reading** ★4 #book ^p1\n%% /hours phone %%\n%% hours desk %%\n- 10:00 – 11:00 **School** ^d1\n%% /hours desk %%\n";
	const v = new MemVault({ ".obsidian/daily-notes.json": DAILY_JSON, "Daily/2026-12-21.md": note });
	const s = makeStore(v, new Clock("2026-12-21 13:00"));
	await s.loadShared();
	const d = await s.day("2026-12-21");
	const keep = d.entries.find((e) => e.id === "d1")!, other = d.entries.find((e) => e.id === "p1")!;
	const [t] = trimsFor([other], keep.id, keep.start, keep.until);
	assert.equal(t.kind, "cut");
	if (t.kind !== "cut") return;
	// What the plugin does for a cut: end the other at the kept start, and a copy from the kept end.
	await s.edit(other.date, other.id, { end: t.cutFrom });
	await s.add(other.date, { start: t.cutTo, end: other.end ?? other.until, path: other.path, rating: other.rating, note: other.note });
	const after = await s.day("2026-12-21");
	assert.equal(findOverlaps(after).length, 0);
	assert.equal(after.total, 180);
	const text = v.get("Daily/2026-12-21.md")!;
	assert.match(text, /- 09:00 – 10:00 \*\*Reading\*\* ★4 #book \^p1\n/);
	assert.match(text, /- 11:00 – 12:00 \*\*Reading\*\* ★4 #book \^t\w{6}\n/);
});

test("joining into a running later entry keeps it running from the earlier start", () => {
	const d = day("%% hours desk %%\n- 09:00 – 10:00 **A** ★4 ^a\n%% /hours desk %%\n%% hours phone %%\n- 09:30 – **A** ^b\n%% /hours phone %%\n", 11 * 60);
	const [a, b] = d.entries;
	const j = joinOf(a, b, d.entries);
	assert.equal(j.keep.id, "b", "the running line stays, so the timer goes on");
	assert.equal(j.drop.id, "a");
	assert.equal(j.start, 540);
	assert.equal(j.end, null);
	assert.equal(j.rating, 4);
	assert.equal(j.blocker, null);
	assert.equal(joinRefusal(j), null);
});

test("a join is refused when another entry starts inside the stretch", () => {
	const d = day("%% hours desk %%\n- 09:00 – 10:00 **A** ^a\n- 09:20 – 09:25 **Tea** ^t\n%% /hours desk %%\n%% hours phone %%\n- 09:30 – **A** ^b\n%% /hours phone %%\n", 11 * 60);
	const a = d.entries.find((e) => e.id === "a")!, b = d.entries.find((e) => e.id === "b")!;
	const j = joinOf(a, b, d.entries);
	assert.equal(j.blocker?.id, "t");
	assert.ok(b.running);
	assert.match(joinRefusal(j)!, /Tea starts at 09:20/);
});
