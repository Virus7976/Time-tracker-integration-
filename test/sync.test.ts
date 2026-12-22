import { test } from "node:test";
import assert from "node:assert/strict";
import { GIT_SYNC_COMMAND, hoursLines, shouldSync, SyncKicker, type GitHost } from "../src/core/sync";

/** A fake clock: timers run only when advanced. */
class FakeTimers {
	now = 0;
	private next = 1;
	private due = new Map<number, { at: number; fn: () => void }>();
	set = (fn: () => void, ms: number) => {
		const id = this.next++;
		this.due.set(id, { at: this.now + ms, fn });
		return id;
	};
	clear = (id: number) => void this.due.delete(id);
	advance(ms: number) {
		this.now += ms;
		for (const [id, t] of [...this.due]) if (t.at <= this.now) {
			this.due.delete(id);
			t.fn();
		}
	}
}

function setup(opts: { enabled?: Iterable<string> | null; wanted?: boolean; run?: (id: string) => boolean } = {}) {
	const ran: string[] = [];
	const state = { enabled: opts.enabled === undefined ? new Set(["obsidian-git"]) : opts.enabled, wanted: opts.wanted ?? true };
	const host: GitHost = {
		enabledPlugins: () => state.enabled,
		run: opts.run ?? ((id) => (ran.push(id), true)),
	};
	const timers = new FakeTimers();
	const k = new SyncKicker(host, () => state.wanted, timers, 5000);
	return { k, ran, timers, state };
}

test("shouldSync: only when wanted and Obsidian Git is on", () => {
	assert.equal(shouldSync(true, new Set(["obsidian-git"])), true);
	assert.equal(shouldSync(true, ["dataview", "obsidian-git"]), true);
	assert.equal(shouldSync(false, new Set(["obsidian-git"])), false);
	assert.equal(shouldSync(true, new Set(["dataview"])), false);
	assert.equal(shouldSync(true, new Set(["obsidian-git-extra"])), false);
	assert.equal(shouldSync(true, undefined), false);
	assert.equal(shouldSync(true, null), false);
});

test("one kick syncs once, 5 seconds later, with Commit-and-sync", () => {
	const { k, ran, timers } = setup();
	k.kick();
	assert.ok(k.pending);
	timers.advance(4999);
	assert.deepEqual(ran, []);
	timers.advance(1);
	assert.deepEqual(ran, [GIT_SYNC_COMMAND]);
	assert.equal(GIT_SYNC_COMMAND, "obsidian-git:push");
	assert.equal(k.pending, false);
});

test("a stop then a start (switch) makes one sync, after the last", () => {
	const { k, ran, timers } = setup();
	k.kick();
	timers.advance(3000);
	k.kick();
	timers.advance(3000);
	assert.deepEqual(ran, []);
	timers.advance(2000);
	assert.deepEqual(ran, [GIT_SYNC_COMMAND]);
	k.kick();
	timers.advance(5000);
	assert.equal(ran.length, 2);
});

test("no Obsidian Git, or setting off: nothing runs and nothing waits", () => {
	for (const s of [setup({ enabled: new Set(["dataview"]) }), setup({ enabled: null }), setup({ wanted: false })]) {
		s.k.kick();
		assert.equal(s.k.pending, false);
		s.timers.advance(10000);
		assert.deepEqual(s.ran, []);
	}
});

test("Obsidian Git turned off during the wait: no sync", () => {
	const { k, ran, timers, state } = setup();
	k.kick();
	state.enabled = new Set();
	timers.advance(5000);
	assert.deepEqual(ran, []);
});

test("cancel drops a waiting sync (plugin unloaded)", () => {
	const { k, ran, timers } = setup();
	k.kick();
	k.cancel();
	timers.advance(10000);
	assert.deepEqual(ran, []);
});

test("never throws: a broken host or a failing command", () => {
	const bad = setup({ run: () => { throw new Error("git failed"); } });
	bad.k.kick();
	assert.doesNotThrow(() => bad.timers.advance(5000));
	const timers = new FakeTimers();
	const k = new SyncKicker({ enabledPlugins: () => { throw new Error("no plugins"); }, run: () => true }, () => true, timers);
	assert.doesNotThrow(() => k.kick());
	assert.equal(k.pending, false);
});

test("the default wait is long enough for a switch, its rating and a tag", async () => {
	const { SYNC_DELAY_MS } = await import("../src/core/sync");
	assert.ok(SYNC_DELAY_MS >= 15000);
});

test("busy (a box open, typing) holds the sync until it ends, then syncs once", () => {
	const ran: string[] = [];
	const timers = new FakeTimers();
	let busy = true;
	const k = new SyncKicker({ enabledPlugins: () => new Set(["obsidian-git"]), run: (id) => (ran.push(id), true) }, () => true, timers, 5000, () => busy);
	k.kick();
	timers.advance(5000);
	assert.deepEqual(ran, []);
	assert.ok(k.pending);
	timers.advance(20000);
	assert.deepEqual(ran, []);
	busy = false;
	timers.advance(5000);
	assert.deepEqual(ran, [GIT_SYNC_COMMAND]);
	assert.equal(k.pending, false);
});

test("busy for ever still syncs after the longest wait", async () => {
	const { BUSY_MAX_MS, BUSY_RETRY_MS } = await import("../src/core/sync");
	const ran: string[] = [];
	const timers = new FakeTimers();
	const k = new SyncKicker({ enabledPlugins: () => new Set(["obsidian-git"]), run: (id) => (ran.push(id), true) }, () => true, timers, 5000, () => true);
	k.kick();
	timers.advance(5000);
	for (let t = 0; t < BUSY_MAX_MS; t += BUSY_RETRY_MS) timers.advance(BUSY_RETRY_MS);
	assert.deepEqual(ran, [GIT_SYNC_COMMAND]);
	timers.advance(BUSY_MAX_MS);
	assert.equal(ran.length, 1);
});

test("a busy check that throws does not stop the sync", () => {
	const ran: string[] = [];
	const timers = new FakeTimers();
	const k = new SyncKicker({ enabledPlugins: () => new Set(["obsidian-git"]), run: (id) => (ran.push(id), true) }, () => true, timers, 5000, () => {
		throw new Error("x");
	});
	k.kick();
	timers.advance(5000);
	assert.deepEqual(ran, [GIT_SYNC_COMMAND]);
});

test("hoursLines: only entries, region markers and totals count as Hours' own lines", () => {
	const note = "---\ntags: [daily]\ntime-total: 60\n---\n# Monday\nDear diary\n%% hours desk %%\n- 09:00 – 10:00 **Read** ^t1\n%% /hours desk %%\n- buy milk\n";
	assert.equal(hoursLines(note), "time-total: 60\n%% hours desk %%\n- 09:00 – 10:00 **Read** ^t1\n%% /hours desk %%");
	assert.equal(hoursLines(note.replace("Dear diary", "Dear diary, more words")), hoursLines(note), "typing in the note is not a change to sync");
	assert.notEqual(hoursLines(note.replace("- 09:00 – 10:00 **Read** ^t1", "- 09:00 – 10:00 **Read** ^t1\n- 10:00 – **Walk** ^t2")), hoursLines(note), "a new entry from the switcher is");
	assert.equal(hoursLines("a\r\n- 9:05 - **X**\r\n"), "- 9:05 - **X**", "Windows line endings and a plain hyphen");
});
