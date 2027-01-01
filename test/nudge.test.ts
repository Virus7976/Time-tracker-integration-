import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIVE_MS, DEFAULT_NUDGE, fitNudge, isAwake, nudgeDue, PHRASES, pickPhrase, pickSuggestion, remember, RECENT_KEEP, soundDue, type NudgeFacts, type PhraseFacts } from "../src/core/nudge";

const MIN = 60000;
const T = 1_800_000_000_000;
const base = (o: Partial<NudgeFacts> = {}): NudgeFacts => ({
	now: T,
	mode: "notice",
	after: 20,
	running: false,
	everTracked: true,
	lastActive: T - MIN,
	idleSince: T - 25 * MIN,
	lastShown: 0,
	snoozeUntil: 0,
	dayOff: false,
	awake: true,
	otherNotice: false,
	...o,
});

test("shows after the set minutes with nothing running while you are here", () => {
	assert.equal(nudgeDue(base()), "show");
	assert.equal(nudgeDue(base({ idleSince: T - 19 * MIN })), "wait");
	assert.equal(nudgeDue(base({ idleSince: T - 20 * MIN })), "show");
});

test("never while a timer runs on any device", () => {
	assert.equal(nudgeDue(base({ running: true })), "wait");
	assert.equal(nudgeDue(base({ running: true, idleSince: 0, lastActive: T })), "wait");
});

test("never when off, away, snoozed, on a day off, asleep, or over another notice", () => {
	assert.equal(nudgeDue(base({ mode: "off" })), "wait");
	assert.equal(nudgeDue(base({ lastActive: T - ACTIVE_MS - 1 })), "wait");
	assert.equal(nudgeDue(base({ snoozeUntil: T + MIN })), "wait");
	assert.equal(nudgeDue(base({ snoozeUntil: T - 1 })), "show");
	assert.equal(nudgeDue(base({ dayOff: true })), "wait");
	assert.equal(nudgeDue(base({ awake: false })), "wait");
	assert.equal(nudgeDue(base({ otherNotice: true })), "wait");
});

test("never nags someone who has never started a timer", () => {
	assert.equal(nudgeDue(base({ everTracked: false })), "wait");
});

test("an ignored notice is followed by the next only a full gap later", () => {
	assert.equal(nudgeDue(base({ lastShown: T - 10 * MIN })), "wait");
	assert.equal(nudgeDue(base({ lastShown: T - 20 * MIN })), "show");
});

test("the sound plays once, only in sound mode, only while the notice shows and nothing runs", () => {
	const o = { now: T, mode: "sound" as const, shownAt: T - 5 * MIN, soundAfter: 5, stillShowing: true, played: false, running: false };
	assert.equal(soundDue(o), true);
	assert.equal(soundDue({ ...o, shownAt: T - 4 * MIN }), false);
	assert.equal(soundDue({ ...o, played: true }), false);
	assert.equal(soundDue({ ...o, mode: "notice" }), false);
	assert.equal(soundDue({ ...o, stillShowing: false }), false);
	assert.equal(soundDue({ ...o, running: true }), false);
});

test("awake hours: inside, outside, past midnight, unreadable", () => {
	assert.equal(isAwake("06:30-22:30", 7 * 60), true);
	assert.equal(isAwake("06:30-22:30", 23 * 60), false);
	assert.equal(isAwake("06:30-22:30", 6 * 60), false);
	assert.equal(isAwake("20:00-02:00", 60), true);
	assert.equal(isAwake("20:00-02:00", 12 * 60), false);
	assert.equal(isAwake("", 3 * 60), true);
	assert.equal(isAwake("whenever", 3 * 60), true);
});

test("the suggestion: plan block now, then an open goal, then the usual habit", () => {
	const usual = { path: "Reading", why: "usually 14:05" };
	const goals = [{ path: "Done", left: 0 }, { path: "Math", left: 80 }];
	assert.deepEqual(pickSuggestion({ planned: { path: "Write", start: 840 }, goals, usual }), { path: "Write", kind: "planned", why: "planned 14:00" });
	assert.deepEqual(pickSuggestion({ planned: null, goals, usual }), { path: "Math", kind: "goal", why: "1h 20m left today" });
	assert.equal(pickSuggestion({ planned: null, goals: [{ path: "Done", left: 0 }], usual })?.path, "Reading");
	assert.equal(pickSuggestion({ planned: null, goals: [], usual: null }), null);
});

const facts: PhraseFacts = { since: 850, idle: 25, today: 190, suggestion: { path: "Math", kind: "goal", why: "1h left today" } };

test("plain wording is always the same sentence", () => {
	assert.equal(pickPhrase(facts, [], true, 0.7).text, "Nothing tracked since 14:10.");
	assert.equal(pickPhrase(facts, [0, 1, 2], true, 0.1).index, 0);
});

test("the wording never repeats one of the last few", () => {
	let recent: number[] = [];
	for (let i = 0; i < 60; i++) {
		const p = pickPhrase(facts, recent, false, (i * 0.37) % 1);
		assert.ok(!recent.includes(p.index), `repeated ${p.index} after ${recent.join()}`);
		recent = remember(recent, p.index);
		assert.ok(recent.length <= RECENT_KEEP);
	}
});

test("phrases that need a missing fact are skipped, and every phrase reads without an em-dash", () => {
	const bare: PhraseFacts = { since: 600, idle: 30, today: 0, suggestion: null };
	for (let r = 0; r < 1; r += 0.05) {
		const p = pickPhrase(bare, [], false, r);
		assert.ok(!/planned|usually|left today|tracked today/i.test(p.text), p.text);
	}
	for (const ph of PHRASES) {
		const t = ph(facts) ?? ph({ ...facts, suggestion: { path: "X", kind: "planned", why: "" } }) ?? ph({ ...facts, suggestion: { path: "X", kind: "usual", why: "" } });
		assert.ok(t && !t.includes("—"), String(t));
	}
});

test("with every usable phrase shown lately, the oldest one comes back", () => {
	const bare: PhraseFacts = { since: 600, idle: 30, today: 0, suggestion: null };
	const usable = PHRASES.map((p, i) => (p(bare) ? i : -1)).filter((i) => i >= 0);
	const order = [...usable].reverse();
	assert.equal(pickPhrase(bare, order, false, 0.5).index, order[0]);
});

test("old plugin data keeps working: missing or odd values fall back, off by default", () => {
	assert.deepEqual(fitNudge({}), DEFAULT_NUDGE);
	assert.equal(DEFAULT_NUDGE.nudge, "off");
	const f = fitNudge({ nudge: "loud", nudgeAfter: 7, nudgeSoundAfter: "5", nudgeVolume: 400, nudgePlain: "yes", nudgeRecent: [1, "x", 2.5, 3, 4, 5, 6], nudgeSnooze: -4 });
	assert.deepEqual(f, { ...DEFAULT_NUDGE, nudgeRecent: [3, 4, 5, 6].slice(-RECENT_KEEP) });
	assert.equal(fitNudge({ nudge: "sound", nudgeAfter: 45 }).nudgeAfter, 45);
});
