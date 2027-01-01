import { moment, normalizePath, TFile, TFolder, type App } from "obsidian";
import type { DateFormatter } from "./core/dateFormat";
import { dailyConfig, type DailyConfig } from "./core/daily";
import { checkWrite, UnsafeWriteError } from "./core/safety";
import { RecentWrites } from "./core/ask";
import { SHARED_PATH } from "./core/shared";
import type { Before } from "./core/conflict";
import type { Io, Memo } from "./core/store";

/**
 * The vault as the store sees it. Writes go through Vault.process, so they are fresh and atomic (no re-read
 * loop is needed, as core's folder access has). Every change is checked inside it before it is written: a note
 * that is not plain UTF-8, or a change that would drop or alter a line that is not ours, throws and nothing is
 * written (the settings file, ours alone, gets the encoding check only).
 */
export class VaultIo implements Io {
	/** Paths written here in the last few seconds, to tell our own changes from outside ones. */
	readonly recent = new RecentWrites();

	/** `onWrite` runs after each write that went through (a sync waits for it). */
	constructor(
		private app: App,
		private onWrite?: (path: string) => void,
	) {}

	/** True when Hours itself wrote this path a moment ago. */
	wroteLately(path: string): boolean {
		return this.recent.ours(normalizePath(path), Date.now());
	}

	private wrote(path: string): void {
		this.recent.mark(path, Date.now());
		try {
			this.onWrite?.(path);
		} catch {
			// A sync that could not be asked for never breaks a write.
		}
	}

	private file(path: string): TFile | null {
		return this.app.vault.getFileByPath(normalizePath(path));
	}

	async read(path: string): Promise<string | null> {
		const f = this.file(path);
		return f ? this.app.vault.cachedRead(f) : null;
	}

	/** `allowed` (old, new): the caller's own check for this kind of change, in place of the keep-their-text one. */
	async process(path: string, fn: (text: string) => string, allowed?: (old: string, next: string) => boolean): Promise<void> {
		const f = this.file(path);
		if (!f) throw new Error(`Missing ${path}`);
		const p = f.path;
		let changed = false;
		// Marked before the write lands, so the change event it fires is known as ours.
		this.recent.mark(p, Date.now());
		await this.app.vault.process(f, (t) => {
			const next = fn(t);
			if (allowed && next !== t) {
				checkWrite(p, t, next, null);
				if (!allowed(t, next)) throw new UnsafeWriteError(`Hours did not change ${p}: the change would have touched your own text.`);
			} else checkWrite(p, t, next, p === SHARED_PATH ? null : undefined);
			changed = next !== t;
			return next;
		});
		if (changed) this.wrote(p);
	}

	async create(path: string, text: string): Promise<void> {
		const p = normalizePath(path);
		const parts = p.split("/").slice(0, -1);
		for (let i = 1; i <= parts.length; i++) {
			const dir = parts.slice(0, i).join("/");
			const at = this.app.vault.getAbstractFileByPath(dir);
			if (!at) await this.app.vault.createFolder(dir);
			else if (!(at instanceof TFolder)) throw new Error(`${dir} is a file`);
		}
		this.recent.mark(p, Date.now());
		await this.app.vault.create(p, text);
		this.wrote(p);
	}

	async readHidden(path: string): Promise<string | null> {
		const p = normalizePath(path);
		return (await this.app.vault.adapter.exists(p)) ? await this.app.vault.adapter.read(p) : null;
	}

	async createHidden(path: string, text: string): Promise<void> {
		const p = normalizePath(path);
		const dir = p.split("/").slice(0, -1).join("/");
		if (dir && !(await this.app.vault.adapter.exists(dir))) await this.app.vault.adapter.mkdir(dir);
		await this.app.vault.adapter.write(p, text);
	}

	async writeHidden(path: string, text: string): Promise<void> {
		await this.app.vault.adapter.write(normalizePath(path), text);
	}

	list(folder: string): string[] {
		const pre = folder ? normalizePath(folder) + "/" : "";
		return this.app.vault
			.getMarkdownFiles()
			.map((f) => f.path)
			.filter((p) => p.startsWith(pre));
	}

	mtime(path: string): number {
		return this.file(path)?.stat.mtime ?? 0;
	}

	size(path: string): number {
		return this.file(path)?.stat.size ?? -1;
	}

	async delete(path: string): Promise<boolean> {
		const f = this.file(path);
		if (f) {
			this.recent.mark(f.path, Date.now());
			await this.app.fileManager.trashFile(f);
			this.wrote(f.path);
		}
		return true;
	}
}

/** Obsidian's own moment, so formats match the daily notes plugin exactly. */
export const momentFormatter: DateFormatter = {
	format(date, fmt) {
		return moment(date, "YYYY-MM-DD").format(fmt);
	},
	parse(text, fmt) {
		const m = moment(text, fmt, true);
		return m.isValid() ? m.format("YYYY-MM-DD") : null;
	},
};

/** Reads the daily notes settings files (core Daily notes, Periodic Notes) and core Templates' formats. */
export async function readDailyFiles(app: App): Promise<{ daily: DailyConfig; dateFormat: string; timeFormat: string }> {
	const dir = app.vault.configDir;
	const read = async (p: string) => {
		try {
			return (await app.vault.adapter.exists(p)) ? await app.vault.adapter.read(p) : null;
		} catch {
			return null;
		}
	};
	const [dailyNotes, periodicNotes, communityPlugins, templates] = await Promise.all([
		read(`${dir}/daily-notes.json`),
		read(`${dir}/plugins/periodic-notes/data.json`),
		read(`${dir}/community-plugins.json`),
		read(`${dir}/templates.json`),
	]);
	let dateFormat = "", timeFormat = "";
	try {
		const t: unknown = templates ? JSON.parse(templates) : null;
		if (t && typeof t === "object") {
			const o = t as Record<string, unknown>;
			if (typeof o["dateFormat"] === "string") dateFormat = o["dateFormat"];
			if (typeof o["timeFormat"] === "string") timeFormat = o["timeFormat"];
		}
	} catch {
		/* a broken templates.json: use the defaults */
	}
	return { daily: dailyConfig({ dailyNotes, periodicNotes, communityPlugins }), dateFormat, timeFormat };
}

/**
 * The store's memo of each time file before a merge (see Before in core/conflict.ts), kept in this device's
 * local storage (per vault, never synced), so a pull right after Obsidian opens is still settled against what
 * was there before it. The most recently used files only; saved a moment after the last change.
 */
export class LocalMemo implements Memo {
	static readonly KEY = "hours-merge-memo";
	static readonly MAX = 40;
	private map = new Map<string, Before>();
	private timer = 0;

	constructor(private app: App) {
		try {
			const raw: unknown = app.loadLocalStorage(LocalMemo.KEY);
			const list: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
			if (Array.isArray(list))
				for (const x of list as unknown[]) {
					if (!Array.isArray(x) || x.length !== 3) continue;
					const [p, base, mine] = x as unknown[];
					if (typeof p === "string" && typeof base === "string" && typeof mine === "string") this.map.set(p, { base, mine });
				}
		} catch {
			/* a broken memo is no memo: the next look starts it again */
		}
	}

	get(path: string): Before | undefined {
		return this.map.get(path);
	}

	set(path: string, b: Before): void {
		this.map.delete(path);
		this.map.set(path, b);
		while (this.map.size > LocalMemo.MAX) this.map.delete(this.map.keys().next().value!);
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => this.save(), 2000);
	}

	/** Writes it now (on unload). */
	save(): void {
		window.clearTimeout(this.timer);
		this.timer = 0;
		try {
			this.app.saveLocalStorage(LocalMemo.KEY, JSON.stringify([...this.map].map(([p, b]) => [p, b.base, b.mine])));
		} catch {
			/* full or refused: kept in memory for this session */
		}
	}
}
