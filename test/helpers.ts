import type { Io, StoreEnv } from "../src/core/store";
import { TimeStore } from "../src/core/store";
import { plainFormatter } from "../src/core/dateFormat";
import { dailyConfig } from "../src/core/daily";

/** An in-memory vault. `writes` counts every write per path. */
export class MemVault implements Io {
	files = new Map<string, string>();
	times = new Map<string, number>();
	writes = new Map<string, number>();
	/** Every read per path. */
	reads = new Map<string, number>();
	private tick = 1;

	constructor(init: Record<string, string> = {}) {
		for (const [k, v] of Object.entries(init)) this.put(k, v);
	}

	put(path: string, text: string) {
		this.files.set(path, text);
		this.times.set(path, this.tick++);
	}

	async read(path: string) {
		this.reads.set(path, (this.reads.get(path) ?? 0) + 1);
		return this.files.has(path) ? this.files.get(path)! : null;
	}
	async process(path: string, fn: (t: string) => string) {
		const t = this.files.get(path);
		if (t === undefined) throw new Error("No file " + path);
		const next = fn(t);
		if (next !== t) {
			this.put(path, next);
			this.writes.set(path, (this.writes.get(path) ?? 0) + 1);
		}
	}
	async create(path: string, text: string) {
		if (this.files.has(path)) throw new Error("Exists " + path);
		this.put(path, text);
	}
	list(folder: string) {
		const pre = folder ? folder.replace(/\/+$/, "") + "/" : "";
		return [...this.files.keys()].filter((p) => p.endsWith(".md") && p.startsWith(pre)).sort();
	}
	mtime(path: string) {
		return this.times.get(path) ?? 0;
	}
	size(path: string) {
		return this.files.get(path)?.length ?? -1;
	}
	async delete(path: string) {
		this.files.delete(path);
		this.times.delete(path);
		return true;
	}
	get(path: string) {
		return this.files.get(path);
	}
}

/** A clock you can move: "2026-12-19 14:10". */
export class Clock {
	d: Date;
	constructor(s: string) {
		this.d = Clock.at(s);
	}
	static at(s: string): Date {
		const [date, time] = s.split(" ");
		const [y, m, d] = date.split("-").map(Number);
		const [h, mi] = (time ?? "00:00").split(":").map(Number);
		return new Date(y, m - 1, d, h, mi, 0, 0);
	}
	set(s: string) {
		this.d = Clock.at(s);
	}
	now = () => new Date(this.d.getTime());
}

let seed = 1;
/** A repeatable random source. */
export function rng(start = 7) {
	seed = start;
	return () => {
		seed = (seed * 16807) % 2147483647;
		return (seed - 1) / 2147483646;
	};
}

export const DAILY_JSON = JSON.stringify({ folder: "Daily", format: "YYYY-MM-DD", template: "Templates/Daily Note Template" });

export function makeStore(vault: MemVault, clock: Clock, device = "desk", extra: Partial<StoreEnv> = {}) {
	const store = new TimeStore({
		io: vault,
		fmt: plainFormatter,
		device,
		daily: () => dailyConfig({ dailyNotes: vault.get(".obsidian/daily-notes.json") ?? null, periodicNotes: vault.get(".obsidian/plugins/periodic-notes/data.json") ?? null, communityPlugins: vault.get(".obsidian/community-plugins.json") ?? null }),
		clock: clock.now,
		rand: rng(),
		...extra,
	});
	return store;
}

/** Shared settings with the desk as totals writer. */
export const DESK_WRITES = "---\ntotals-writer: desk\n---\n";
