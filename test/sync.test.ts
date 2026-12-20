import { test } from "node:test";
import assert from "node:assert/strict";
import { GIT_SYNC_COMMAND, shouldSync, SyncKicker, type GitHost } from "../src/core/sync";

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
