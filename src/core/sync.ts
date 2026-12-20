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
/** A stop then a start (a switch) lands well inside this, so it makes one sync. */
export const SYNC_DELAY_MS = 5000;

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
	) {}

	/** A timer started, stopped or switched. */
	kick() {
		if (!this.check()) return;
		this.timers.clear(this.timer);
		this.timer = this.timers.set(() => {
			this.timer = 0;
			this.fire();
		}, this.delay);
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

	/** Checks again: Obsidian Git may have been turned off in the 5 seconds. */
	private fire() {
		if (!this.check()) return;
		try {
			this.host.run(GIT_SYNC_COMMAND);
		} catch {
			// Obsidian Git shows its own errors; a failed sync must never break a timer.
		}
	}
}
