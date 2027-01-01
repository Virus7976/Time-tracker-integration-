/**
 * Storage: where entries live (daily note, month file or year file), and every change made to them.
 * Pure apart from the Io it is given, so the whole thing runs in tests on an in-memory vault.
 *
 * Every write is a fresh read of the file and a line-level change inside our region (or our keys), done
 * through Io.process, so nothing else in the note changes, ever. Each change is checked before it is written
 * (safety.ts): one that would drop or alter the person's text is refused, and nothing is written.
 */
import { attributesUpdate, GIT_ATTRIBUTES, isConflictMarker, mayHaveConflict, resolveConflicts, timeLines, type Before } from "./conflict";
import { type DateFormatter } from "./dateFormat";
import { dailyPath, dateOfDaily, fillTemplate, templatePath, type DailyConfig } from "./daily";
import { buildDays, keyValues, resolveEnds, staleKeys, type Day, type DayEntry, type Now } from "./day";
import { cleanDevice, parseDoc, putEntry, removeEntry, removeRegion, replaceEntry, type DocEntry, type Place } from "./doc";
import { fmRange, keysOf, readFrontmatter, removeKey, setKey, yamlText } from "./frontmatter";
import { type Entry, formatLine, newId } from "./line";
import { Aliases, cleanPath, isUnder, keyOf, normColour, type PathRow } from "./paths";
import { DEFAULT_SHARED, SHARED_PATH, awakeOn, emptyRow, logicalDate, minKeep, newSharedFile, readRows, readShared, removeRow, roundingIn, setDayOff, setRow, setShared, totalsWriterOf, type Shared, type StorageMode } from "./shared";
import { isOffPath, offerable } from "./offClock";
import { addRange } from "./weekRules";
import { logicalDays, logicalPoint, startMinute } from "./dayStart";
import { checkWrite, isRefusal, UnsafeWriteError } from "./safety";
import { Lines } from "./text";
import { parse as parseTasks, type DailyTask } from "./dailyTasks";
import { parse as parseAims, type Aim } from "./aims";
import { addDays, DAY, daysBetween, minuteOf, ymd } from "./time";

export interface Io {
	/** The text of a file, or null when it does not exist. */
	read(path: string): Promise<string | null>;
	/** Changes an existing file from a fresh read. `allowed` (old, new), when given, is the check in place of keep-their-text. */
	process(path: string, fn: (text: string) => string, allowed?: (old: string, next: string) => boolean): Promise<void>;
	/** Makes a file (and its folders). */
	create(path: string, text: string): Promise<void>;
	/** Markdown files at or under a folder ("" = the whole vault). */
	list(folder: string): string[];
	/** Last change time in ms, or 0. */
	mtime(path: string): number;
	/** Size in bytes, or -1 when not known. With mtime it tells that a file read before has not changed. */
	size?(path: string): number;
	/** Deletes a file. True when it is gone. */
	delete?(path: string): Promise<boolean>;
	/** A file the vault does not list (a dot file such as .gitattributes), or null. Falls back to read. */
	readHidden?(path: string): Promise<string | null>;
	/** Makes such a file. Falls back to create. */
	createHidden?(path: string, text: string): Promise<void>;
	/** Writes over such a file. Falls back to process. */
	writeHidden?(path: string, text: string): Promise<void>;
}

export interface StoreEnv {
	io: Io;
	fmt: DateFormatter;
	device: string;
	/** The daily notes settings from Obsidian (before the shared overrides). */
	daily: () => DailyConfig;
	/** Core Templates' date and time formats. */
	templateFormats?: () => { dateFormat?: string; timeFormat?: string };
	clock?: () => Date;
	rand?: () => number;
	zone?: string;
	/** A git conflict of ours was merged in this file (see conflict.ts); `entries` it held, each kept once. */
	onConflictMerged?: (path: string, entries: number) => void;
	/** Where the store keeps what it knew of each time file before a merge (see Before). In memory when not given. */
	memo?: Memo;
}

/** What the store knew of each time file before a git merge, by path (see Before in conflict.ts). */
export interface Memo {
	get(path: string): Before | undefined;
	set(path: string, b: Before): void;
}

/** A Memo kept in memory: forgotten when the app closes. */
export class MapMemo implements Memo {
	private map = new Map<string, Before>();
	get(path: string): Before | undefined {
		return this.map.get(path);
	}
	set(path: string, b: Before): void {
		this.map.set(path, b);
	}
}

export const WAITING_PATH = "Obsi/ObsiTime/Waiting.md";
/** Archive files are "<folder>/Imported from <Source>.md": read for every date, never written by tracking. */
export const ARCHIVE_PREFIX = "Imported from ";
/** The region an import goes in. */
export const IMPORT_DEVICE = "import";

/** One file with day headings (Waiting, an archive), read once: its entries and unreadable lines by date. */
interface FileIndex {
	path: string;
	mtime: number;
	size: number;
	byDate: Map<string, DocEntry[]>;
	bad: Map<string, number>;
	/** A daily note, parsed for this one date (its lines carry no day headings). */
	date?: string;
}

/** What every date reads besides its own file: Waiting (daily-note mode) and the archive files. */
interface Extra {
	waiting: FileIndex | null;
	arch: FileIndex[];
}

export interface Source {
	path: string;
	/** Day headings inside regions (month, year and Waiting files). */
	dayHeadings: boolean;
}

export interface Started {
	entry: DocEntry;
	/** The entry this start ended, if it was ours to end. */
	ended: DayEntry | null;
}

/**
 * An entry as it was before a change: its exact line and the file it was in. Undo writes that line back, byte
 * for byte, in that file (an archived entry back into its "Imported from" file). See TimeStore.undo.
 */
export interface Was {
	date: string;
	id: string;
	device: string;
	path: string;
	dayHeadings: boolean;
	/** The line as it was in the file. */
	raw: string;
	entry: DocEntry;
}

export interface Edit {
	path?: string;
	start?: number;
	end?: number | null;
	rating?: number | null;
	note?: string;
}

function wasOf(loc: { src: Source; entry: DocEntry; raw: string }, date: string): Was {
	return { date, id: loc.entry.id, device: loc.entry.device, path: loc.src.path, dayHeadings: loc.src.dayHeadings, raw: loc.raw, entry: { ...loc.entry } };
}

export class TimeStore {
	shared: Shared = { ...DEFAULT_SHARED };
	rows: PathRow[] = [];
	aliases = new Aliases();
	/** Paths seen in entries this session, by key. */
	seen = new Map<string, string>();
	private queue: Promise<unknown> = Promise.resolve();
	/** Parsed files (Waiting, archives, month and year files, daily notes), by path; good while the file's time and size stay the same. */
	private files = new Map<string, FileIndex>();
	/** Parses under way, so dates read together share one. */
	private loading = new Map<string, Promise<FileIndex | null>>();
	/** Entries in the git conflicts the last write merged, or -1 (see resolved). */
	private lastMerge = -1;
	/**
	 * The vault, through which every write also forgets that file's parse, and is checked: a change that would
	 * drop or alter a line that is not ours is not made (keepsTheirText; the settings file is ours alone, so only
	 * its encoding is checked). Front matter keys count as ours only with our prefix. A refused write is logged
	 * (no Notice: the caller decides what the person sees) and throws, with the file as it was.
	 */
	/** The vault, with every write checked; process may take its own check in place of the keep-their-text one. */
	private io: Required<Omit<Io, "readHidden" | "createHidden" | "writeHidden">>;
	private memo: Memo;

	constructor(private env: StoreEnv) {
		const io = env.io, files = this.files;
		this.memo = env.memo ?? new MapMemo();
		this.io = {
			read: async (path) => {
				const t = await io.read(path);
				if (t !== null) this.noteRead(path, t);
				return t;
			},
			process: async (path, fn, allowed?: (old: string, next: string) => boolean) => {
				let merged = -1;
				let memo: Before | null = null;
				try {
					await io.process(path, (t) => {
						// A git conflict of ours is merged first, so no write keeps or copies its markers.
						const r = this.resolved(path, t);
						merged = r ? r.entries : -1;
						this.lastMerge = merged;
						const next = fn(r ? r.text : t);
						// A write with its own check (a task tick, the one thing's keys) may change only what that check allows.
						if (allowed && next !== t) {
							checkWrite(path, t, next, null);
							if (!allowed(t, next)) throw new UnsafeWriteError(`Hours did not change ${path}: the change would have touched your own text.`);
						} else checkWrite(path, t, next, path === SHARED_PATH ? null : (k) => this.ownKey(k));
						if (this.tracked(path)) {
							// A change from outside since the last look (a pull) is now taken in: the merged lines are
							// what both devices share. Our own change moves only `mine`.
							const m = this.memo.get(path);
							const outside = !m || timeLines(t) !== m.mine;
							memo = { base: outside || !m ? timeLines(r ? r.text : t) : m.base, mine: timeLines(next) };
						}
						return next;
					}, allowed);
					if (memo) this.memo.set(path, memo);
					if (merged >= 0) this.env.onConflictMerged?.(path, merged);
				} catch (e) {
					if (isRefusal(e)) console.warn("[hours]", e instanceof Error ? e.message : String(e));
					throw e;
				} finally {
					files.delete(path);
				}
			},
			create: async (path, text) => {
				try {
					await io.create(path, text);
				} finally {
					files.delete(path);
				}
			},
			list: (folder) => io.list(folder),
			mtime: (path) => io.mtime(path),
			size: (path) => (io.size ? io.size(path) : -1),
			delete: async (path) => {
				try {
					return io.delete ? await io.delete(path) : false;
				} finally {
					files.delete(path);
				}
			},
		};
	}

	get device(): string {
		return cleanDevice(this.env.device);
	}

	/** A front matter key the totals may write: one with our prefix (any key when the prefix is empty). */
	private ownKey(key: string): boolean {
		return !this.shared.keyPrefix || key.startsWith(this.shared.keyPrefix);
	}

	now(): Date {
		return this.env.clock ? this.env.clock() : new Date();
	}

	nowPoint(): Now {
		const d = this.now();
		return { date: ymd(d), minute: minuteOf(d) };
	}

	/** Today as the person sees it: with `day-starts` at 04:00, 01:30 is still yesterday. */
	today(): string {
		const n = this.nowPoint();
		return logicalDate(this.shared, n.date, n.minute);
	}

	/** Now as a moment of today as the person sees it: 01:30 is yesterday at 1530 with a 04:00 start. */
	todayPoint(): Now {
		return logicalPoint(this.nowPoint(), startMinute(this.shared.dayStarts));
	}

	/** Runs writes one after another, never two at once. */
	private serial<T>(fn: () => Promise<T>): Promise<T> {
		const run = this.queue.then(fn, fn);
		this.queue = run.catch(() => undefined);
		return run;
	}

	// ------------------------------------------------------------ Settings file

	async loadShared(): Promise<void> {
		const text = await this.io.read(SHARED_PATH);
		this.sharedExists = text !== null;
		this.shared = text === null ? { ...DEFAULT_SHARED } : readShared(text);
		this.rows = text === null ? [] : readRows(text);
		this.sharedText = text ?? "";
		this.tasks = text === null ? [] : parseTasks(text);
		this.aims = text === null ? [] : parseAims(text);
		this.aliases = new Aliases(this.rows);
		// Once a session, when the vault is set up: the file that lets git merge time files by itself.
		if (text !== null && !this.attributesChecked) {
			this.attributesChecked = true;
			await this.ensureGitAttributes();
		}
	}

	private attributesChecked = false;
	/** The settings note as last read, its `## Daily tasks` and its `## Aims`. */
	sharedText = "";
	tasks: DailyTask[] = [];
	aims: Aim[] = [];

	/** Changes the settings note as text (its tasks and aims sections); made when missing. */
	async editSharedText(fn: (text: string) => string): Promise<void> {
		await this.editShared((l) => {
			const next = fn(l.toString());
			const n = new Lines(next);
			l.lines = n.lines;
			l.ends = n.ends;
		});
	}

	/** The daily note of a date as text, or null when there is none. */
	async noteText(date: string): Promise<string | null> {
		return this.io.read(this.dailyPathFor(date));
	}

	/**
	 * Changes a date's daily note as text, making it from the template when missing. False when it cannot be made.
	 * `allowed` (old, new) is the check for this kind of change (onlyTaskLinesChanged, onlyKeysChanged), as the phone's
	 * NoteEdit; without it only Hours' own lines and number keys may change.
	 */
	async editNote(date: string, fn: (text: string) => string, allowed?: (old: string, next: string) => boolean): Promise<boolean> {
		const path = await this.ensureDaily(date);
		if (!path) return false;
		await this.serial(() => this.io.process(path, fn, allowed));
		return true;
	}
	/** The settings file was there at the last read. */
	sharedExists = false;

	/**
	 * Puts GIT_ATTRIBUTES in the folder when no .gitattributes is there, so git merges two devices' changes to a
	 * time file by itself. The one older versions made ("*.md", every note in the folder) is brought up to date
	 * when it is exactly as they made it; any other is left as it is. True when written.
	 */
	async ensureGitAttributes(): Promise<boolean> {
		const path = this.shared.folder.replace(/\/+$/, "") + "/.gitattributes";
		try {
			const io = this.env.io;
			const had = io.readHidden ? await io.readHidden(path) : await io.read(path);
			if (had !== null) {
				const next = attributesUpdate(had);
				if (next === null) return false;
				if (io.writeHidden) await io.writeHidden(path, next);
				else await io.process(path, (t) => (t === had ? next : t));
				return true;
			}
			await (io.createHidden ? io.createHidden(path, GIT_ATTRIBUTES) : io.create(path, GIT_ATTRIBUTES));
			return true;
		} catch {
			return false;
		}
	}

	/** Changes the settings file by line (made when missing). */
	async editShared(fn: (l: Lines) => void): Promise<void> {
		await this.serial(async () => {
			const exists = (await this.io.read(SHARED_PATH)) !== null;
			if (!exists) {
				const base = { ...this.shared };
				if (this.env.zone) base.devices = { ...base.devices, [this.device]: this.env.zone };
				await this.io.create(SHARED_PATH, newSharedFile(base));
			}
			await this.io.process(SHARED_PATH, (t) => {
				const l = new Lines(t);
				fn(l);
				return l.toString();
			});
		});
		await this.loadShared();
	}

	async setSetting<K extends keyof Shared>(field: K, value: Shared[K]): Promise<void> {
		await this.editShared((l) => setShared(l, field, value));
	}

	/** Sets (or clears, with "") the colour of a tag, for every device. */
	async setTagColour(tag: string, colour: string): Promise<void> {
		const k = tag.trim().replace(/^#/, "").toLowerCase();
		if (!k) return;
		const next = { ...this.shared.tagColours };
		const hex = normColour(colour);
		if (hex) next[k] = hex;
		else delete next[k];
		await this.editShared((l) => setShared(l, "tagColours", next));
	}

	/** Records this device's time zone in the settings file once. */
	async noteZone(): Promise<void> {
		const z = this.env.zone;
		if (!z || this.shared.devices[this.device] === z) return;
		if ((await this.io.read(SHARED_PATH)) === null) return;
		await this.setSetting("devices", { ...this.shared.devices, [this.device]: z });
	}

	/**
	 * This device takes a new name: its place in `devices` moves to the new name, and so does the totals
	 * writer when it was this device. Else the old name would stay "seen" and could be picked to write the
	 * totals with no device left to write them. Nothing when there is no settings file.
	 */
	async renameDevice(to: string): Promise<void> {
		const from = this.device, next = cleanDevice(to);
		if (next === from || (await this.io.read(SHARED_PATH)) === null) return;
		const devices: Record<string, string> = {};
		for (const [k, v] of Object.entries(this.shared.devices)) if (cleanDevice(k) !== from) devices[k] = v;
		devices[next] = this.env.zone || this.shared.devices[from] || "";
		const writer = cleanDevice(this.shared.totalsWriter) === from;
		await this.editShared((l) => {
			setShared(l, "devices", devices);
			if (writer) setShared(l, "totalsWriter", next);
		});
	}

	rowMap(): Map<string, PathRow> {
		return new Map(this.rows.map((r) => [keyOf(r.path), r]));
	}

	row(path: string): PathRow {
		return this.rowMap().get(keyOf(path)) ?? emptyRow(path);
	}

	async saveRow(row: PathRow): Promise<void> {
		await this.editShared((l) => setRow(l, row));
	}

	/**
	 * Renames a path (or merges it into one that exists). The old name becomes an alias, so old entries
	 * count under the new name; their text is not changed. Rows under the old path move with it.
	 */
	async rename(from: string, to: string): Promise<void> {
		const a = cleanPath(from), b = cleanPath(to);
		if (!a || !b || a === b) return;
		// Only the capitals change ("CLaude" to "claude"): paths compare without case, so it is one path
		// already. Its row takes the new spelling, and every entry shows that way.
		if (keyOf(a) === keyOf(b)) {
			await this.editShared((l) => {
				const rows = readRows(l);
				const old = rows.find((r) => keyOf(r.path) === keyOf(a));
				setRow(l, { ...(old ?? emptyRow(b)), path: b });
				for (const r of rows) if (keyOf(r.path) !== keyOf(a) && isUnder(r.path, a)) setRow(l, { ...r, path: b + r.path.slice(a.length) });
			});
			return;
		}
		await this.editShared((l) => {
			const rows = readRows(l);
			const target = rows.find((r) => keyOf(r.path) === keyOf(b)) ?? emptyRow(b);
			const old = rows.find((r) => keyOf(r.path) === keyOf(a));
			const next: PathRow = {
				...target,
				colour: target.colour || old?.colour || "",
				keywords: [...new Set([...target.keywords, ...(old?.keywords ?? [])])],
				aliases: [...new Set([...target.aliases, ...(old?.aliases ?? []), a].filter((x) => keyOf(x) !== keyOf(b)))],
			};
			if (old) removeRow(l, a);
			setRow(l, next);
			// Children keep their colour and keywords under the new parent.
			for (const r of rows) {
				if (keyOf(r.path) === keyOf(a) || !isUnder(r.path, a)) continue;
				removeRow(l, r.path);
				setRow(l, { ...r, path: b + r.path.slice(a.length), aliases: r.aliases });
			}
		});
	}

	// ------------------------------------------------------------ Where things live

	dailyConfig(): DailyConfig {
		const s = this.shared;
		const d = this.env.daily();
		return {
			folder: s.dailyFolder || d.folder,
			format: s.dailyFormat || d.format || "YYYY-MM-DD",
			template: s.dailyTemplate || d.template,
			source: d.source,
		};
	}

	place(dayHeadings: boolean): Place {
		return { heading: dayHeadings ? "" : this.shared.dailyHeading, dayHeadings, hidden: !this.shared.listEntries };
	}

	sourceFor(date: string, mode: StorageMode = this.shared.storage): Source {
		const f = this.shared.folder.replace(/\/+$/, "");
		if (mode === "month") return { path: `${f}/${this.env.fmt.format(date, this.shared.monthName)}.md`, dayHeadings: true };
		if (mode === "year") return { path: `${f}/${this.env.fmt.format(date, this.shared.yearName)}.md`, dayHeadings: true };
		return { path: dailyPath(date, this.dailyConfig(), this.env.fmt), dayHeadings: false };
	}

	dailyPathFor(date: string): string {
		return dailyPath(date, this.dailyConfig(), this.env.fmt);
	}

	/** The date of a daily note path, or null. */
	dateOf(path: string): string | null {
		return dateOfDaily(path, this.dailyConfig(), this.env.fmt);
	}

	/** The archive file for imports from `source`: "Obsi/ObsiTime/Imported from WorkingHours.md". */
	archivePath(source: string): string {
		const name = source.replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim() || "another app";
		return this.shared.folder.replace(/\/+$/, "") + "/" + ARCHIVE_PREFIX + name + ".md";
	}

	/** True for an archive file: right in the settings folder, named "Imported from" something. */
	isArchive(path: string): boolean {
		const pre = this.shared.folder.replace(/\/+$/, "") + "/" + ARCHIVE_PREFIX;
		if (!path.startsWith(pre) || !path.endsWith(".md") || path.length <= pre.length + 3) return false;
		return !path.slice(pre.length).includes("/") && !/\.sync-conflict-[\w-]+\.md$/.test(path);
	}

	/** Forgets every parsed file, so the next read takes each from the vault again. */
	clearCache(): void {
		this.files.clear();
	}

	/** The files whose parse is kept now: for tests. */
	cachedPaths(): string[] {
		return [...this.files.keys()];
	}

	/**
	 * The note with its git conflicts of ours merged (conflict.ts), or null when it has none. Only for our own
	 * files; never the settings file.
	 */
	private resolved(path: string, text: string): { text: string; entries: number; zones: [number, number][] } | null {
		if (path === SHARED_PATH || !this.isOurs(path)) return null;
		const before = this.memo.get(path);
		if (!mayHaveConflict(text, before)) return null;
		return resolveConflicts(text, this.dateOf(path) ?? "", before);
	}

	/** A time file whose entry lines are kept in the memo (see Before). */
	private tracked(path: string): boolean {
		return path !== SHARED_PATH && this.isOurs(path);
	}

	/**
	 * A read of one of our files. The first look keeps its entry lines as both base and mine. A change from
	 * outside with nothing to merge is taken in at once; one with something to merge keeps the old memo until
	 * the merge is written (process), so the merge is settled against what was there before it.
	 */
	private noteRead(path: string, text: string): void {
		if (!this.tracked(path)) return;
		const lines = timeLines(text);
		const m = this.memo.get(path);
		if (!m) this.memo.set(path, { base: lines, mine: lines });
		else if (lines !== m.mine && !mayHaveConflict(text, m)) this.memo.set(path, { base: lines, mine: lines });
	}

	/**
	 * The person changed entry lines in this note by hand (typing in it here). That is a change on this device,
	 * not one from the other side, so only `mine` moves (see Before).
	 */
	noteLocal(path: string, text: string): void {
		if (!this.tracked(path)) return;
		const lines = timeLines(text);
		const m = this.memo.get(path);
		this.memo.set(path, { base: m ? m.base : lines, mine: lines });
	}

	/** The text to read entries from: with git conflicts of ours merged, as they will be once written. */
	private view(path: string, text: string): string {
		return this.resolved(path, text)?.text ?? text;
	}

	/**
	 * Merges the git conflicts of ours in a file and writes it. Done when a file changes and on start; also
	 * before every write to it. Returns how many entries the conflicts held, or -1 when there was nothing to do.
	 */
	resolveFile(path: string): Promise<number> {
		return this.serial(async () => {
			const text = await this.io.read(path);
			if (text === null || !this.resolved(path, text)) return -1;
			this.lastMerge = -1;
			try {
				await this.io.process(path, (t) => t);
			} catch (x) {
				if (!isRefusal(x)) throw x;
				return -1;
			}
			const n = this.lastMerge;
			const date = this.dateOf(path);
			if (n >= 0 && date) await this.totalsFor([date]);
			return n;
		});
	}

	/** Merges git conflicts in the files of the last days, Waiting and the archives. On start. */
	async resolveRecent(days = 7): Promise<void> {
		const today = this.nowPoint().date;
		const paths = new Set<string>();
		for (let i = -days; i <= 1; i++) paths.add(this.sourceFor(addDays(today, i)).path);
		paths.add(WAITING_PATH);
		for (const p of this.io.list(this.shared.folder.replace(/\/+$/, ""))) if (this.isArchive(p)) paths.add(p);
		for (const p of paths) if ((await this.io.read(p)) !== null) await this.resolveFile(p).catch(() => -1);
	}

	/** True when a change to this file may change what we show. */
	isOurs(path: string): boolean {
		if (path === SHARED_PATH || path === WAITING_PATH || this.isArchive(path)) return true;
		if (this.shared.storage !== "daily-note" && path.startsWith(this.shared.folder + "/")) return true;
		return this.dateOf(path) !== null;
	}

	// ------------------------------------------------------------ Reading

	/**
	 * A file with day headings (Waiting, an archive), parsed once and kept while its time and size stay the
	 * same. A file whose time is not known is read every time. Null when it is not there.
	 */
	private indexed(path: string, date?: string): Promise<FileIndex | null> {
		const m = this.io.mtime(path);
		const size = m !== 0 ? this.io.size(path) : -1;
		const had = this.files.get(path);
		if (m !== 0 && had && had.mtime === m && had.size === size && had.date === date) return Promise.resolve(had);
		// Many dates of one file read at once (a month in Review) share one read and parse.
		const key = `${path}\n${date ?? ""}\n${m}\n${size}`;
		const going = m !== 0 ? this.loading.get(key) : undefined;
		if (going) return going;
		const p = this.parseFile(path, m, size, date).finally(() => this.loading.delete(key));
		if (m !== 0) this.loading.set(key, p);
		return p;
	}

	private async parseFile(path: string, m: number, size: number, date?: string): Promise<FileIndex | null> {
		const text = await this.io.read(path);
		if (text === null) {
			this.files.delete(path);
			return null;
		}
		const l = new Lines(this.view(path, text));
		const byDate = new Map<string, DocEntry[]>();
		const bad = new Map<string, number>();
		if (date !== undefined) {
			// A daily note: every readable line is this date's, and every unreadable line counts for it.
			const p = parseDoc(l, date);
			byDate.set(date, p.entries.filter((e) => e.date === date));
			bad.set(date, p.bad.length);
		} else {
			const p = parseDoc(l);
			for (const e of p.entries) {
				const list = byDate.get(e.date);
				if (list) list.push(e);
				else byDate.set(e.date, [e]);
			}
			for (const b of p.bad) {
				const d = dayAbove(l, b.line);
				if (d) bad.set(d, (bad.get(d) ?? 0) + 1);
			}
		}
		const idx: FileIndex = { path, mtime: m, size, byDate, bad, ...(date !== undefined ? { date } : {}) };
		if (m !== 0) this.files.set(path, idx);
		else this.files.delete(path);
		return idx;
	}

	/** The archive files in the settings folder, each parsed once. Read for every date. */
	private async archives(): Promise<FileIndex[]> {
		const list = this.io.list(this.shared.folder.replace(/\/+$/, "")).filter((p) => this.isArchive(p)).sort();
		// A file gone from the vault is forgotten.
		for (const k of [...this.files.keys()]) if (this.isArchive(k) && !list.includes(k)) this.files.delete(k);
		const out: FileIndex[] = [];
		for (const p of list) {
			const idx = await this.indexed(p).catch(() => null);
			if (idx) out.push(idx);
		}
		return out;
	}

	/** Waiting and the archives, read once for many dates. */
	private async extra(): Promise<Extra> {
		const waiting = this.shared.storage === "daily-note" ? await this.indexed(WAITING_PATH) : null;
		return { waiting, arch: await this.archives() };
	}

	/**
	 * Entries of one date: its own file and the Waiting file, then the archive files. An archived entry with
	 * the same id as one in the date's own file is left out: the date's own file wins.
	 */
	async readDate(date: string, extra?: Extra): Promise<{ entries: DocEntry[]; bad: number }> {
		const x = extra ?? (await this.extra());
		const src = this.sourceFor(date);
		const out: DocEntry[] = [];
		const ids = new Set<string>();
		let bad = 0;
		// Parsed once per change of the file: a month or year file serves every date in it from one parse.
		const own = await this.indexed(src.path, src.dayHeadings ? undefined : date);
		if (own) {
			// Every line of the date's own file counts, even two with one id (one per device).
			for (const e of own.byDate.get(date) ?? []) {
				out.push(e);
				ids.add(e.id);
			}
			// Unreadable lines: in a daily note all count; in a shared file only the ones under this day.
			bad += own.bad.get(date) ?? 0;
		}
		if (x.waiting && this.shared.storage === "daily-note") {
			for (const e of x.waiting.byDate.get(date) ?? []) {
				out.push(e);
				ids.add(e.id);
			}
			bad += x.waiting.bad.get(date) ?? 0;
		}
		for (const a of x.arch) {
			for (const e of a.byDate.get(date) ?? [])
				if (!ids.has(e.id)) {
					out.push(e);
					ids.add(e.id);
				}
			bad += a.bad.get(date) ?? 0;
		}
		for (const e of out) if (!this.seen.has(keyOf(e.path))) this.seen.set(keyOf(e.path), e.path);
		return { entries: out, bad };
	}

	/**
	 * The lines of a date that could not be read, with where they are: its own file (only the part under the
	 * date in a file with day headings) and the Waiting file.
	 */
	async badLines(date: string): Promise<{ path: string; line: number; text: string; conflict: boolean }[]> {
		const out: { path: string; line: number; text: string; conflict: boolean }[] = [];
		const src = this.sourceFor(date);
		const paths = [src.path, ...(this.shared.storage === "daily-note" ? [WAITING_PATH] : [])];
		for (const path of paths) {
			const text = await this.io.read(path);
			if (text === null) continue;
			const l = new Lines(text);
			const whole = path === src.path && !src.dayHeadings;
			// Lines in a git conflict that merges by itself are not shown: they are gone at the next write.
			const merged = this.resolved(path, text)?.zones ?? [];
			for (const b of parseDoc(l, whole ? date : "").bad) {
				if (merged.some(([a, z]) => b.line >= a && b.line <= z)) continue;
				if (whole || dayAbove(l, b.line) === date) out.push({ path, line: b.line, text: b.text, conflict: isConflictMarker(b.text) });
			}
		}
		return out;
	}

	/**
	 * Builds days from..to (with the day before and after read too, for spill-over and open entries). Off-the-clock
	 * time (Sleep) is left out of their totals; [raw] keeps it in, for the daily note's front matter totals, which
	 * the phone writes the same way.
	 */
	async days(from: string, to: string, raw = false): Promise<Day[]> {
		// Day starts at: the days as the person sees them, from the calendar days around them.
		const start = startMinute(this.shared.dayStarts);
		if (start > 0 && !raw) return logicalDays(await this.calendarDays(addDays(from, -1), addDays(to, 1)), from, to, start, this.nowPoint());
		return this.calendarDays(from, to, raw);
	}

	/** Calendar days, as the notes hold them (the entries under each date). */
	async calendarDays(from: string, to: string, raw = false): Promise<Day[]> {
		const dates: string[] = [];
		for (let i = 0; i <= daysBetween(from, to); i++) dates.push(addDays(from, i));
		const all: DocEntry[] = [];
		const bad = new Map<string, number>();
		const read = [addDays(from, -1), ...dates, addDays(to, 1)];
		// Waiting and the archive files are checked once for the whole range, not once per date.
		const extra = await this.extra();
		const results = await Promise.all(read.map((d) => this.readDate(d, extra)));
		read.forEach((d, i) => {
			all.push(...results[i].entries);
			bad.set(d, results[i].bad);
		});
		const rows = this.rowMap();
		return buildDays(dates, { entries: all, aliases: this.aliases, now: this.nowPoint(), bad, ...(raw ? {} : { offPath: (p: string) => isOffPath(p, rows) }) });
	}

	async day(date: string): Promise<Day> {
		return (await this.days(date, date))[0];
	}

	/** One calendar day: every entry written under that date (to find an entry by its own date and id). */
	async calendarDay(date: string): Promise<Day> {
		return (await this.calendarDays(date, date))[0];
	}

	/** What is running now on any device: the newest entry with no end and nothing started after it. */
	/** Drops a file's parsed copy, so the next read parses it again. For changes made outside Hours. */
	forget(path: string) {
		this.files.delete(path);
	}

	async running(): Promise<DayEntry | null> {
		return (await this.recentEnds()).filter((e) => e.running).pop() ?? null;
	}

	/** The last three days' entries with their ends worked out. */
	private async recentEnds(): Promise<DayEntry[]> {
		const today = this.nowPoint().date;
		const dates = [addDays(today, -2), addDays(today, -1), today];
		const extra = await this.extra();
		const all = (await Promise.all(dates.map((d) => this.readDate(d, extra)))).flatMap((r) => r.entries);
		return resolveEnds({ entries: all, aliases: this.aliases, now: this.nowPoint() });
	}

	/** Paths for the picker: the settings rows and every path seen, not archived. */
	knownPaths(): string[] {
		const out = new Map<string, string>();
		for (const r of this.rows) if (!r.archived) out.set(keyOf(r.path), r.path);
		const rows = this.rowMap();
		for (const p of this.seen.values()) {
			const shown = this.aliases.resolve(p);
			if (!out.has(keyOf(shown)) && !rows.get(keyOf(shown))?.archived) out.set(keyOf(shown), shown);
		}
		return [...out.values()];
	}

	/**
	 * Recent paths, most likely first: how often each was started near this hour over the last 14 days,
	 * then how recently.
	 */
	async recents(limit = 8): Promise<string[]> {
		const now = this.nowPoint();
		const days = await this.days(addDays(now.date, -13), now.date);
		const score = new Map<string, { path: string; n: number; last: number }>();
		for (const d of days) {
			const age = daysBetween(d.date, now.date);
			for (const e of d.entries) {
				const k = keyOf(e.shown);
				if (this.rowMap().get(k)?.archived) continue;
				const near = Math.abs(e.start - now.minute) <= 90 || Math.abs(e.start - now.minute) >= DAY - 90;
				const s = score.get(k) ?? { path: e.shown, n: 0, last: 1e9 };
				s.n += near ? 3 : 1;
				s.last = Math.min(s.last, age * DAY + (DAY - e.start));
				score.set(k, s);
			}
		}
		// Off the clock (Sleep) only near the night: never the first chip at noon.
		const rows = this.rowMap();
		return [...score.values()].filter((s) => offerable(s.path, now.minute, rows, awakeOn(this.shared, now.date))).sort((a, b) => b.n - a.n || a.last - b.last).slice(0, limit).map((s) => s.path);
	}

	/**
	 * What you usually start around now: the path started within an hour of this time on the most of the
	 * last 14 days, when that is at least 3 days. Null when no habit stands out.
	 */
	async usualNow(): Promise<string | null> {
		const now = this.nowPoint();
		const days = await this.days(addDays(now.date, -14), addDays(now.date, -1));
		const hits = new Map<string, { path: string; days: number }>();
		for (const d of days) {
			const seenToday = new Set<string>();
			for (const e of d.entries) {
				const diff = Math.abs(e.start - now.minute);
				if (Math.min(diff, DAY - diff) > 60) continue;
				const k = keyOf(e.shown);
				if (seenToday.has(k) || this.rowMap().get(k)?.archived) continue;
				seenToday.add(k);
				const h = hits.get(k) ?? { path: e.shown, days: 0 };
				h.days++;
				hits.set(k, h);
			}
		}
		const best = [...hits.values()].sort((a, b) => b.days - a.days)[0];
		return best && best.days >= 3 ? best.path : null;
	}

	// ------------------------------------------------------------ Writing

	/** Makes the daily note from its template when it is missing (and the setting allows). */
	async ensureDaily(date: string): Promise<string | null> {
		const path = this.dailyPathFor(date);
		if ((await this.io.read(path)) !== null) return path;
		if (!this.shared.createDaily) return null;
		const c = this.dailyConfig();
		const tp = templatePath(c);
		const tpl = tp ? await this.io.read(tp) : "";
		const d = this.now();
		const title = path.slice(path.lastIndexOf("/") + 1, -3);
		const text = tpl ? fillTemplate(tpl, { date, title, time: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`, ...(this.env.templateFormats?.() ?? {}) }, this.env.fmt) : "";
		await this.io.create(path, text);
		return path;
	}

	/** Where our entries for a date are written now: the source, or the Waiting file. */
	private async writeTarget(date: string): Promise<Source> {
		const src = this.sourceFor(date);
		if (this.shared.storage !== "daily-note") {
			if ((await this.io.read(src.path)) === null) await this.io.create(src.path, this.newLogFile(date));
			return src;
		}
		const p = await this.ensureDaily(date);
		if (p) return src;
		if ((await this.io.read(WAITING_PATH)) === null) await this.io.create(WAITING_PATH, "---\ntags: [hours-log]\n---\n");
		return { path: WAITING_PATH, dayHeadings: true };
	}

	private newLogFile(date: string): string {
		if (this.shared.storage === "month") return `---\ntags: [hours-log]\nmonth: ${date.slice(0, 7)}\n---\n`;
		return `---\ntags: [hours-log]\nyear: ${date.slice(0, 4)}\n---\n`;
	}

	/** Finds an entry by id on a date: the file it is in and its line data. The date's own files come first. */
	private async locate(date: string, id: string): Promise<{ src: Source; entry: DocEntry; raw: string } | null> {
		const srcs: Source[] = [this.sourceFor(date)];
		if (this.shared.storage === "daily-note") srcs.push({ path: WAITING_PATH, dayHeadings: true });
		for (const a of await this.archives()) if (a.byDate.get(date)?.some((e) => e.id === id)) srcs.push({ path: a.path, dayHeadings: true });
		for (const src of srcs) {
			const text = await this.io.read(src.path);
			if (text === null) continue;
			const l = new Lines(text);
			const e = parseDoc(l, src.dayHeadings ? "" : date).entries.find((x) => x.id === id && x.date === date);
			if (e) return { src, entry: e, raw: l.lines[e.line] };
		}
		return null;
	}

	/**
	 * Puts an entry in `src`. When a daily note cannot be written safely (the change would touch the person's
	 * text, or the note kept changing), the entry goes to the Waiting file instead, so a tap is never lost;
	 * flushWaiting moves it in later. Returns where it went.
	 */
	private async write(src: Source, date: string, device: string, e: Entry): Promise<Source> {
		const put = (s: Source) =>
			this.io.process(s.path, (t) => {
				const l = new Lines(t);
				putEntry(l, device, date, e, this.place(s.dayHeadings));
				return l.toString();
			});
		try {
			await put(src);
			return src;
		} catch (x) {
			if (src.dayHeadings || src.path === WAITING_PATH || !isRefusal(x)) throw x;
			const w: Source = { path: WAITING_PATH, dayHeadings: true };
			if ((await this.io.read(WAITING_PATH)) === null) await this.io.create(WAITING_PATH, "---\ntags: [hours-log]\n---\n");
			await put(w);
			return w;
		}
	}

	/** Splits a Date into its day and minute. */
	private point(at?: Date): Now {
		const d = at ?? this.now();
		return { date: ymd(d), minute: minuteOf(d) };
	}

	/**
	 * Starts a path. Ends our own running entry at that moment; another device's running entry is closed by
	 * this start without touching its lines. A start before the running entry began is moved up to it.
	 */
	start(path: string, at?: Date): Promise<Started> {
		// The moment of the tap, not of the write: writes may wait for earlier ones.
		const tap = at ?? this.now();
		return this.serial(async () => {
			const p = cleanPath(path);
			if (!p) throw new Error("Empty path");
			let when = this.point(tap);
			const ends = await this.recentEnds();
			const run = ends.filter((e) => e.running).pop() ?? null;
			// Never before what came last: the end of the last entry, or the start of the running one
			// (another device's: a minute after it, so this start closes it).
			const rel = (date: string, min: number) => daysBetween(when.date, date) * DAY + min;
			const now = this.point();
			const nowRel = rel(now.date, now.minute);
			let floor = -Infinity;
			for (const e of ends) {
				if (e.running) floor = Math.max(floor, rel(e.date, e.start) + (e.device === this.device ? 0 : 1));
				else floor = Math.max(floor, Math.min(rel(e.date, e.until), nowRel));
			}
			if (when.minute < floor) when = { date: addDays(when.date, Math.floor(floor / DAY)), minute: ((floor % DAY) + DAY) % DAY };
			let ended: DayEntry | null = null;
			if (run && run.device === this.device) ended = await this.finish(run, when);
			const entry: Entry = { id: newId(this.env.rand), start: when.minute, end: null, path: p, rating: null, note: "", hasId: true };
			const src = await this.writeTarget(when.date);
			await this.write(src, when.date, this.device, entry);
			if (!this.seen.has(keyOf(p))) this.seen.set(keyOf(p), p);
			await this.totalsFor([when.date, ...(ended && ended.date !== when.date ? [ended.date] : [])]);
			return { entry: { ...entry, device: this.device, date: when.date, line: -1 }, ended };
		});
	}

	/**
	 * Writes the end on a running entry. A run shorter than `min-entry` minutes (at least one) is removed: a mis-tap,
	 * or a stretch too short to keep.
	 */
	private async finish(run: DayEntry, when: Now): Promise<DayEntry | null> {
		const end = daysBetween(run.date, when.date) * DAY + when.minute;
		const loc = await this.locate(run.date, run.id);
		if (!loc) return null;
		if (end - run.start < minKeep(this.shared)) {
			await this.io.process(loc.src.path, (t) => {
				const l = new Lines(t);
				removeEntry(l, run.id, run.device, loc.src.dayHeadings ? run.date : undefined);
				return l.toString();
			});
			return null;
		}
		const next: Entry = { ...loc.entry, end };
		await this.io.process(loc.src.path, (t) => {
			const l = new Lines(t);
			replaceEntry(l, { ...next, device: loc.entry.device }, loc.src.dayHeadings, run.date);
			return l.toString();
		});
		return { ...run, end, until: end, running: false, min: end - run.start };
	}

	/** Stops what is running (on any device). Returns the ended entry, or null. */
	stop(at?: Date): Promise<DayEntry | null> {
		const tap = at ?? this.now();
		return this.serial(async () => {
			const run = await this.running();
			if (!run) return null;
			const ended = await this.finish(run, this.point(tap));
			await this.totalsFor([run.date]);
			return ended;
		});
	}

	/**
	 * Takes back a start: the new entry goes, and the entry it ended runs again (its end is cleared).
	 * For "Undo" right after a one-click switch.
	 */
	async undoStart(started: Started): Promise<void> {
		const e = started.entry;
		await this.remove(e.date, e.id);
		const ended = started.ended;
		if (ended) await this.edit(ended.date, ended.id, { end: null });
	}

	/** Changes an entry (any device's: an edit the person asked for). Returns it as it was, for an Undo. */
	edit(date: string, id: string, change: Edit): Promise<Was> {
		return this.serial(async () => {
			const loc = await this.locate(date, id);
			if (!loc) throw new Error("Entry not found");
			const was = wasOf(loc, date);
			const e = loc.entry;
			const next: Entry = {
				id: e.id,
				start: change.start ?? e.start,
				end: change.end !== undefined ? change.end : e.end,
				path: change.path !== undefined ? cleanPath(change.path) || e.path : e.path,
				rating: change.rating !== undefined ? change.rating : e.rating,
				note: change.note ?? e.note,
				hasId: true,
			};
			if (next.end !== null && next.end < next.start) next.end += DAY;
			const archived = this.isArchive(loc.src.path);
			await this.io.process(loc.src.path, (t) => {
				const l = new Lines(t);
				// An archived entry is changed on its own line, in its file: nothing else there moves.
				if (next.start === e.start || archived) replaceEntry(l, { ...next, device: e.device }, loc.src.dayHeadings, date);
				else {
					// A new start time: take the line out and put it back in time order.
					removeEntry(l, e.id, e.device, loc.src.dayHeadings ? date : undefined);
					putEntry(l, e.device, date, next, this.place(loc.src.dayHeadings));
				}
				return l.toString();
			});
			// An archive stays apart from the daily notes: its edits write no totals into them.
			if (!archived) await this.totalsFor([date]);
			return was;
		});
	}

	/** Removes an entry. Returns it as it was (with the file it was in), for an Undo; null when it was not there. */
	remove(date: string, id: string): Promise<Was | null> {
		return this.serial(async () => {
			const loc = await this.locate(date, id);
			if (!loc) return null;
			await this.io.process(loc.src.path, (t) => {
				const l = new Lines(t);
				removeEntry(l, id, loc.entry.device, loc.src.dayHeadings ? date : undefined);
				return l.toString();
			});
			if (!this.isArchive(loc.src.path)) await this.totalsFor([date]);
			return wasOf(loc, date);
		});
	}

	/**
	 * Undo: puts an entry back exactly as it was before a change (see Was). Its own line, byte for byte, in the
	 * file it was in: in place when it is there, else back in its region in time order. When the entry has moved
	 * to another file since (Waiting into a daily note), it is put back there instead. `end`: an end to keep
	 * instead of the old one (an entry stopped since must not run again); that line is written anew.
	 */
	undo(w: Was, o: { end?: number | null } = {}): Promise<void> {
		return this.serial(async () => {
			const entry: Entry = { ...w.entry };
			let raw = w.raw;
			if (o.end !== undefined && o.end !== w.entry.end) {
				entry.end = o.end;
				raw = formatLine(entry);
			}
			const now = await this.locate(w.date, w.id);
			let src: Source = now ? now.src : { path: w.path, dayHeadings: w.dayHeadings };
			if (!now && (await this.io.read(src.path)) === null) src = await this.writeTarget(w.date);
			await this.io.process(src.path, (t) => {
				const l = new Lines(t);
				const day = src.dayHeadings ? "" : w.date;
				let at = parseDoc(l, day).entries.find((x) => x.id === w.id && x.date === w.date);
				// Not there, or with another start: put back in time order (a new start moved its line).
				if (!at || at.start !== entry.start) {
					if (at) removeEntry(l, w.id, at.device, src.dayHeadings ? w.date : undefined);
					putEntry(l, at?.device ?? (cleanDevice(w.device) || this.device), w.date, entry, this.place(src.dayHeadings));
					at = parseDoc(l, day).entries.find((x) => x.id === w.id && x.date === w.date);
				}
				if (at) l.lines[at.line] = raw;
				return l.toString();
			});
			if (!this.isArchive(src.path)) await this.totalsFor([w.date]);
		});
	}

	/** Adds a finished entry (filling a gap). */
	add(date: string, e: Omit<Entry, "id" | "hasId">): Promise<DocEntry> {
		return this.serial(async () => {
			const entry: Entry = { ...e, path: cleanPath(e.path), id: newId(this.env.rand), hasId: true };
			const src = await this.writeTarget(date);
			await this.write(src, date, this.device, entry);
			await this.totalsFor([date]);
			return { ...entry, device: this.device, date, line: -1 };
		});
	}

	/**
	 * Puts a removed entry back as it was: same id, same device, same times, in the date's file. Nothing happens
	 * when an entry with that id is there already. An Undo after a delete uses undo (the exact line, in the file
	 * it was in, an archive included); this is for an entry known only by its fields.
	 */
	restore(e: DocEntry): Promise<void> {
		return this.serial(async () => {
			if (await this.locate(e.date, e.id)) return;
			const entry: Entry = { id: e.id, start: e.start, end: e.end, path: e.path, rating: e.rating, note: e.note, hasId: true };
			const src = await this.writeTarget(e.date);
			await this.write(src, e.date, cleanDevice(e.device) || this.device, entry);
			await this.totalsFor([e.date]);
		});
	}

	// ------------------------------------------------------------ Totals in front matter

	/** The device that writes the front matter totals (see totalsWriterOf); this device when none is seen yet. */
	totalsWriter(): string {
		return totalsWriterOf(this.shared) || this.device;
	}

	/** True when this device writes the front matter totals. */
	isTotalsWriter(): boolean {
		return this.shared.totals && this.totalsWriter() === this.device;
	}

	/** Writes totals for these dates now (when this device is the totals writer). */
	updateTotals(dates: string[]): Promise<void> {
		return this.serial(() => this.totalsFor(dates));
	}

	private async totalsFor(dates: string[]): Promise<void> {
		if (!this.isTotalsWriter()) return;
		for (const d of [...new Set(dates)]) await this.writeTotals(d);
	}

	/**
	 * Writes the day's totals into its daily note's front matter, by line. Only when values change. Off-the-clock
	 * time (Sleep, a nap, `#off`) is left out of them, except on the off paths' own keys. `rounding` applies only when
	 * `rounding-scope` covers totals.
	 */
	async writeTotals(date: string): Promise<boolean> {
		const path = this.dailyPathFor(date);
		const text = await this.io.read(path);
		if (text === null) return false;
		const [day] = await this.calendarDays(date, date);
		const o = { prefix: this.shared.keyPrefix, keys: this.shared.keys, depth: this.shared.keyDepth, rounding: roundingIn(this.shared, "totals") };
		const values = keyValues(day, o);
		// Entries kept in a month or year file: the daily note gets no totals, and its old ones go.
		if (this.shared.storage !== "daily-note") for (const k of values.keys()) values.set(k, null);
		const known = [...this.rows.map((r) => r.path), ...this.rows.flatMap((r) => r.aliases), ...this.seen.values(), ...day.entries.map((e) => e.path)];
		let changed = false;
		const apply = (t: string) => {
			const l = new Lines(t);
			for (const [k, v] of values) {
				if (v === null) changed = removeKey(l, k) || changed;
				else changed = setKey(l, k, yamlText(v)) || changed;
			}
			for (const k of staleKeys(keysOf(l), values, known, o)) {
				const cur = readFrontmatter(l)[k];
				if (typeof cur === "string" && /^-?\d+(\.\d+)?$/.test(cur.trim())) changed = removeKey(l, k) || changed;
			}
			return l.toString();
		};
		// Try first, so a note whose keys are already right is not written at all.
		const next = apply(text);
		if (!changed || next === text) return false;
		try {
			await this.io.process(path, apply);
		} catch (x) {
			// A key of ours the person uses for words (or a list), or a note that kept changing: the totals wait,
			// the entry already saved stays saved.
			if (isRefusal(x)) return false;
			throw x;
		}
		return true;
	}

	// ------------------------------------------------------------ Waiting, moving, merging

	/** Moves this device's waiting entries into daily notes that exist now. Returns how many moved. */
	flushWaiting(): Promise<number> {
		return this.serial(async () => {
			if (this.shared.storage !== "daily-note") return 0;
			const text = await this.io.read(WAITING_PATH);
			if (text === null) return 0;
			const mine = parseDoc(text).entries.filter((e) => e.device === this.device);
			let moved = 0;
			for (const date of [...new Set(mine.map((e) => e.date))]) {
				const path = this.dailyPathFor(date);
				if ((await this.io.read(path)) === null) continue;
				const list = mine.filter((e) => e.date === date);
				try {
					await this.io.process(path, (t) => {
						const l = new Lines(t);
						for (const e of list) putEntry(l, this.device, date, e, this.place(false));
						return l.toString();
					});
				} catch (x) {
					// This day's note cannot take them safely now: they stay waiting, the other days still move.
					if (isRefusal(x)) continue;
					throw x;
				}
				const check = parseDoc((await this.io.read(path)) ?? "", date).entries;
				const ok = list.filter((e) => check.some((c) => c.id === e.id && c.device === this.device));
				await this.io.process(WAITING_PATH, (t) => {
					const l = new Lines(t);
					for (const e of ok) removeEntry(l, e.id, this.device, e.date);
					return l.toString();
				});
				moved += ok.length;
				await this.totalsFor([date]);
			}
			return moved;
		});
	}

	/** Every entry stored under a mode, with the file it is in. */
	async allEntries(mode: StorageMode): Promise<{ path: string; dayHeadings: boolean; entries: DocEntry[] }[]> {
		const out: { path: string; dayHeadings: boolean; entries: DocEntry[] }[] = [];
		for (const f of this.logFiles(mode)) {
			const text = await this.io.read(f.path);
			if (text === null) continue;
			// Read through its merge, as every other read: twins of a union merge count once.
			const p = parseDoc(this.view(f.path, text), f.date ?? "");
			if (p.entries.length) out.push({ path: f.path, dayHeadings: f.date === undefined, entries: p.entries });
		}
		return out;
	}

	/** The files a storage mode keeps dates in: daily notes (with their date), or month or year files. */
	private logFiles(mode: StorageMode): { path: string; date?: string }[] {
		const out: { path: string; date?: string }[] = [];
		if (mode === "daily-note") {
			const c = this.dailyConfig();
			for (const path of this.io.list(c.folder)) {
				const date = dateOfDaily(path, c, this.env.fmt);
				if (date) out.push({ path, date });
			}
			return out;
		}
		const name = mode === "month" ? this.shared.monthName : this.shared.yearName;
		const pre = this.shared.folder.replace(/\/+$/, "") + "/";
		for (const path of this.io.list(this.shared.folder)) {
			if (!path.startsWith(pre) || path.slice(pre.length).includes("/")) continue;
			const base = path.slice(pre.length, -3);
			if (!this.env.fmt.parse(base, name) && !this.env.fmt.parse(base + (mode === "year" ? "-01-01" : "-01"), name + (mode === "year" ? "-MM-DD" : "-DD"))) continue;
			out.push({ path });
		}
		return out;
	}

	/**
	 * Every entry in the log, for search and Review's all-time views: the date files of the storage in use,
	 * Waiting, then the archives (an archived entry whose id is already on its date is left out, as readDate
	 * does). Each file is read through its merge (twins once) and parsed once while its time and size stay the
	 * same, so asking again after a change reads only the file that changed.
	 */
	/** A stamp of every file everyEntry reads (path, time, size): the same stamp, the same entries. */
	logStamp(): string {
		const paths = this.logFiles(this.shared.storage).map((f) => f.path);
		if (this.shared.storage === "daily-note") paths.push(WAITING_PATH);
		paths.push(...this.io.list(this.shared.folder.replace(/\/+$/, "")).filter((p) => this.isArchive(p)), SHARED_PATH);
		return paths.map((p) => `${p}|${this.io.mtime(p)}|${this.io.size(p)}`).join("\n");
	}

	async everyEntry(): Promise<DocEntry[]> {
		const out: DocEntry[] = [];
		const ids = new Set<string>();
		const add = (idx: FileIndex | null, dedupe: boolean) => {
			if (!idx) return;
			for (const list of idx.byDate.values())
				for (const e of list) {
					const k = `${e.date}|${e.id}`;
					if (dedupe && ids.has(k)) continue;
					ids.add(k);
					out.push(e);
				}
		};
		for (const f of this.logFiles(this.shared.storage)) add(await this.indexed(f.path, f.date).catch(() => null), false);
		if (this.shared.storage === "daily-note") add(await this.indexed(WAITING_PATH).catch(() => null), false);
		for (const a of await this.archives()) add(a, true);
		for (const e of out) if (!this.seen.has(keyOf(e.path))) this.seen.set(keyOf(e.path), e.path);
		return out;
	}

	/** Every archive file with its entries (for export and backup). */
	async archiveEntries(): Promise<{ path: string; dayHeadings: boolean; entries: DocEntry[] }[]> {
		return (await this.archives()).map((a) => ({ path: a.path, dayHeadings: true, entries: [...a.byDate.values()].flat() }));
	}

	/** Entries waiting for their daily notes (every device's). */
	async waitingEntries(): Promise<DocEntry[]> {
		if (this.shared.storage !== "daily-note") return [];
		const t = await this.io.read(WAITING_PATH);
		return t === null ? [] : parseDoc(this.view(WAITING_PATH, t)).entries;
	}

	/** How many entries a move from one mode would carry. */
	async countIn(mode: StorageMode): Promise<number> {
		return (await this.allEntries(mode)).reduce((n, f) => n + f.entries.length, 0);
	}

	/**
	 * Moves every entry (every device's) from one mode to the current one: copies, checks that each is
	 * there, then removes the old lines. Old lines that did not copy stay where they were.
	 */
	moveEntries(from: StorageMode): Promise<{ moved: number; kept: number }> {
		return this.serial(async () => {
			const to = this.shared.storage;
			if (from === to) return { moved: 0, kept: 0 };
			const files = await this.allEntries(from);
			const byTarget = new Map<string, { src: Source; list: DocEntry[] }>();
			for (const f of files)
				for (const e of f.entries) {
					const src = await this.writeTarget(e.date);
					const k = src.path;
					if (!byTarget.has(k)) byTarget.set(k, { src, list: [] });
					byTarget.get(k)!.list.push(e);
				}
			for (const { src, list } of byTarget.values()) {
				await this.io.process(src.path, (t) => {
					const l = new Lines(t);
					for (const e of list) {
						const have = parseDoc(l, src.dayHeadings ? "" : e.date).entries.some((x) => x.id === e.id && x.device === e.device && x.date === e.date);
						if (!have) putEntry(l, e.device, e.date, e, this.place(src.dayHeadings));
					}
					return l.toString();
				});
			}
			// Check, then remove what made it across.
			const there = new Set<string>();
			for (const { src, list } of byTarget.values()) {
				const text = (await this.io.read(src.path)) ?? "";
				for (const e of list) {
					const date = src.dayHeadings ? "" : e.date;
					if (parseDoc(text, date).entries.some((x) => x.id === e.id && x.device === e.device && x.date === e.date)) there.add(`${e.device}|${e.date}|${e.id}`);
				}
			}
			let moved = 0, kept = 0;
			for (const f of files) {
				// Counted per file and added after: a write may run its change again on a fresher read.
				let fileMoved = 0, fileKept = 0;
				await this.io.process(f.path, (t) => {
					const l = new Lines(t);
					fileMoved = 0;
					fileKept = 0;
					for (const e of f.entries) {
						if (there.has(`${e.device}|${e.date}|${e.id}`)) {
							removeEntry(l, e.id, e.device, f.dayHeadings ? e.date : undefined);
							fileMoved++;
						} else fileKept++;
					}
					// Regions left empty go too.
					const p = parseDoc(l, "x");
					for (const r of p.regions) if (!p.entries.some((e) => e.device === r.device) && !p.bad.some((b) => b.device === r.device)) removeRegion(l, r.device);
					return l.toString();
				});
				moved += fileMoved;
				kept += fileKept;
			}
			return { moved, kept };
		});
	}

	/** Syncthing conflict copies of our files: "2026-12-19.sync-conflict-20261219-101010-ABCDEFG.md". */
	conflictCopies(): { copy: string; original: string }[] {
		const out: { copy: string; original: string }[] = [];
		const folders = [this.dailyConfig().folder, this.shared.folder];
		const seen = new Set<string>();
		for (const folder of folders)
			for (const p of this.io.list(folder)) {
				const m = /^(.*)\.sync-conflict-[\w-]+\.md$/.exec(p);
				if (!m || seen.has(p)) continue;
				seen.add(p);
				const original = m[1] + ".md";
				if (this.isOurs(original) || original === WAITING_PATH) out.push({ copy: p, original });
			}
		return out;
	}

	/**
	 * Takes the entries of a conflict copy into the original: a union by entry id per device; for an entry in
	 * both that differs, the newer file's line wins. Returns how many lines it added or changed.
	 */
	mergeCopy(copy: string, original: string): Promise<number> {
		return this.serial(async () => {
			const a = await this.io.read(original);
			const b = await this.io.read(copy);
			if (a === null || b === null) return 0;
			const date = this.dateOf(original);
			const dayHeadings = date === null;
			const theirs = parseDoc(b, date ?? "").entries;
			const copyNewer = this.io.mtime(copy) > this.io.mtime(original);
			let n = 0;
			await this.io.process(original, (t) => {
				const l = new Lines(t);
				n = 0;
				const mine = parseDoc(l, date ?? "").entries;
				for (const e of theirs) {
					const m = mine.find((x) => x.id === e.id && x.device === e.device && x.date === e.date);
					if (!m) {
						putEntry(l, e.device, e.date, e, this.place(dayHeadings));
						n++;
					} else if (copyNewer && (m.start !== e.start || m.end !== e.end || m.path !== e.path || m.rating !== e.rating || m.note !== e.note)) {
						replaceEntry(l, e, dayHeadings, e.date);
						n++;
					}
				}
				return l.toString();
			});
			if (date) await this.totalsFor([date]);
			return n;
		});
	}

	/** Adds or removes a date in the shared days off (a range around it is split, as the phone does). */
	async setDayOff(date: string, off: boolean): Promise<void> {
		await this.setSetting("daysOff", setDayOff(this.shared.daysOff, date, off));
	}

	/** Adds days off from `from` to `to`, both in, as one range ("Days off until"). */
	async addDaysOff(from: string, to: string): Promise<void> {
		await this.setSetting("daysOff", addRange(this.shared.daysOff, from, to));
	}

	/** The Time section lines to add to a daily template, or null when it has them already. */
	templateSection(text: string): string[] | null {
		const h = this.shared.dailyHeading.trim().toLowerCase();
		const has = new Lines(text).lines.some((x) => /^#{1,6}\s/.test(x) && x.replace(/^#+\s+/, "").trim().toLowerCase() === h);
		return has ? null : [`# ${this.shared.dailyHeading}`, "```hours", "```"];
	}

	/** Adds the Time section at the end of the daily template. */
	async addSectionToTemplate(): Promise<string | null> {
		const tp = templatePath(this.dailyConfig());
		if (!tp) return null;
		const text = await this.io.read(tp);
		if (text === null) return null;
		const add = this.templateSection(text);
		if (!add) return tp;
		await this.io.process(tp, (t) => {
			const l = new Lines(t);
			let n = l.length;
			while (n > 0 && l.lines[n - 1].trim() === "") n--;
			l.insert(n, ...(n > 0 && !(fmRange(l)?.[1] === n - 1) ? [""] : []), ...add);
			return l.toString();
		});
		return tp;
	}
}

/** The day heading above a line inside a region, or null when there is none before the region opens. */
function dayAbove(l: Lines, line: number): string | null {
	for (let i = line - 1; i >= 0; i--) {
		const m = /^#{1,6}\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(l.lines[i]);
		if (m) return m[1];
		if (/^\s*%%\s*hours\s/.test(l.lines[i])) return null;
	}
	return null;
}
