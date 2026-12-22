/**
 * Sync after a timer change: asks the Obsidian Git plugin to commit and push, so a phone pulling on open
 * (ObsiTime asks GitSync to pull) already has the new entry.
 *
 * Obsidian Git (id "obsidian-git") registers its commands in src/commands.ts:
 *   id "push"  = "Commit-and-sync" (commit, pull, push; per its own settings)
 *   id "push2" = "Push" (push only)
 * https://github.com/Vinzent03/obsidian-git/blob/d4e6d34fe15dcde2c8b02a99a0712603b52c26c4/src/commands.ts
 * Obsidian prefixes a plugin's command ids with "<plugin-id>:", so the full id is "obsidian-git:push".
 */

export const GIT_PLUGIN = "obsidian-git";
export const GIT_SYNC_COMMAND = `${GIT_PLUGIN}:push`;
/**
 * Quiet time after the last change before a sync. A switch, its "How was it?", a tag and a note all land
 * well inside this, so they make one sync at the end instead of one each.
 */
export const SYNC_DELAY_MS = 20000;
/** While the person is still busy in Hours (typing, rating), look again this often. */
export const BUSY_RETRY_MS = 5000;
/** Never wait longer than this for "busy" to end, so a box left open still syncs. */
export const BUSY_MAX_MS = 120000;

/** The parts of Obsidian's app this needs. Both are internal APIs, so each may be missing. */
export interface GitHost {
	enabledPlugins(): Iterable<string> | null | undefined;
	run(commandId: string): boolean;
}

/** True when the person wants it and Obsidian Git is on in this vault, on this device. */
export function shouldSync(wanted: boolean, enabled: Iterable<string> | null | undefined): boolean {
	if (!wanted || !enabled) return false;
	for (const id of enabled) if (id === GIT_PLUGIN) return true;
	return false;
}

interface Timers {
	set(fn: () => void, ms: number): number;
	clear(id: number): void;
}

/** Waits SYNC_DELAY_MS after the last kick, then runs one sync. Never throws. */
export class SyncKicker {
	private timer = 0;

	constructor(
		private host: GitHost,
		private wanted: () => boolean,
		private timers: Timers,
		private delay = SYNC_DELAY_MS,
		/** True while the person is still doing something in Hours (a box open, typing). */
		private busy: () => boolean = () => false,
	) {}

	private waited = 0;

	/** Something changed: a timer, a rating, a tag or a note. The sync waits for quiet. */
	kick() {
		if (!this.check()) return;
		this.waited = 0;
		this.arm(this.delay);
	}

	private arm(ms: number) {
		this.timers.clear(this.timer);
		this.timer = this.timers.set(() => {
			this.timer = 0;
			let busy = false;
			try {
				busy = this.busy();
			} catch {
				busy = false;
			}
			if (busy && this.waited < BUSY_MAX_MS) {
				this.waited += BUSY_RETRY_MS;
				this.arm(BUSY_RETRY_MS);
				return;
			}
			this.fire();
		}, ms);
	}

	/** True while a sync waits to run. */
	get pending(): boolean {
		return this.timer !== 0;
	}

	cancel() {
		this.timers.clear(this.timer);
		this.timer = 0;
	}

	private check(): boolean {
		try {
			return shouldSync(this.wanted(), this.host.enabledPlugins());
		} catch {
			return false;
		}
	}

	/** Checks again: Obsidian Git may have been turned off while it waited. */
	private fire() {
		if (!this.check()) return;
		try {
			this.host.run(GIT_SYNC_COMMAND);
		} catch {
			// Obsidian Git shows its own errors; a failed sync must never break a timer.
		}
	}
}

const ENTRY_LINE = /^\s*[-*+]\s+\d{1,2}:\d{2}\s*[\u2013\u2014-]/;
const REGION_LINE = /^\s*(%%)?\s*\/?hours\s+[\w-]+\s*(%%)?\s*$/;
const TOTAL_LINE = /^time-[a-z]+:/;

/**
 * The lines of a note that are Hours' own (entries, region markers, the time totals), as one string. A change
 * made outside Hours (the Windows switcher, a pull) is worth a sync only when this changes; a person typing
 * in their daily note is not.
 */
export function hoursLines(text: string): string {
	return text
		.split(/\r?\n/)
		.filter((l) => ENTRY_LINE.test(l) || REGION_LINE.test(l) || TOTAL_LINE.test(l))
		.join("\n");
}
