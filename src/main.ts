import { Events, Menu, Notice, Platform, Plugin, TFile, type Editor, type MarkdownFileInfo, type MarkdownView, type WorkspaceLeaf } from "obsidian";
import { worthAsking } from "./core/ask";
import type { DailyConfig } from "./core/daily";
import type { Day, DayEntry } from "./core/day";
import { cleanDevice, type DocEntry } from "./core/doc";
import type { Edge } from "./core/drag";
import { formatGoal, goalFor, goalWords, nextPing, parseGoal, pingText } from "./core/goals";
import { joinOf, keepTrims, type Trim } from "./core/overlaps";
import { summaryMarkdown } from "./core/summary";
import { askAfter, SHARED_PATH } from "./core/shared";
import { GIT_PLUGIN, hoursLines, SyncKicker } from "./core/sync";
import { addTag, tagsOf } from "./core/tags";
import { TimeStore, WAITING_PATH, type Started } from "./core/store";
import { addDays, clock, DAY, duration, hhmm, minuteOf, monthStartOf, weekStartOf, ymd } from "./core/time";
import { HoursApi } from "./api";
import { HoursBlock } from "./block";
import { EntryModal } from "./edit";
import { momentFormatter, readDailyFiles, VaultIo } from "./io";
import { PathPicker } from "./picker";
import { Reflection } from "./reflect";
import { REVIEW_VIEW, ReviewView } from "./review";
import { paintPath } from "./render";
import { HoursSettingTab } from "./settingsTab";
import { TagPicker } from "./tags";
import { TODAY_VIEW, TodayView } from "./today";
import { refreshSwitcher } from "./winSwitcher";
import { askText, confirm } from "./ui";
import { rangeText } from "./render";

export interface Prefs {
	/** This device's region name. */
	device: string;
	statusBar: boolean;
	/** Seconds the rating box stays when ignored. */
	reflectSeconds: number;
	/** 0 Sunday, 1 Monday. */
	weekStart: number;
	/** Commit and push with Obsidian Git after every change Hours makes. Does nothing without Obsidian Git. */
	syncAfterTimer: boolean;
	/** Where the Windows task switcher was last saved, so it can be kept up to date ("" = never saved). */
	switcherPath: string;
}

export const DEFAULT_PREFS: Prefs = { device: "desk", statusBar: true, reflectSeconds: 30, weekStart: 1, syncAfterTimer: true, switcherPath: "" };

function fitPrefs(raw: unknown): Prefs {
	const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	return {
		device: typeof o["device"] === "string" ? cleanDevice(o["device"]) : DEFAULT_PREFS.device,
		statusBar: typeof o["statusBar"] === "boolean" ? o["statusBar"] : DEFAULT_PREFS.statusBar,
		reflectSeconds: typeof o["reflectSeconds"] === "number" && [15, 30, 60, 120].includes(o["reflectSeconds"]) ? o["reflectSeconds"] : DEFAULT_PREFS.reflectSeconds,
		weekStart: o["weekStart"] === 0 ? 0 : 1,
		syncAfterTimer: typeof o["syncAfterTimer"] === "boolean" ? o["syncAfterTimer"] : DEFAULT_PREFS.syncAfterTimer,
		switcherPath: typeof o["switcherPath"] === "string" ? o["switcherPath"] : DEFAULT_PREFS.switcherPath,
	};
}

export default class HoursPlugin extends Plugin {
	prefs: Prefs = { ...DEFAULT_PREFS };
	store!: TimeStore;
	api!: HoursApi;
	reflection!: Reflection;
	/** A stopped entry Today is asking "How was it?" about, in the side panel. */
	reflecting: DayEntry | null = null;
	/** The question follows a Stop (not a switch): it ends with picking what is next. */
	reflectingStop = false;
	/** What runs now (any device), as of the last refresh. */
	running: DayEntry | null = null;
	/** Fires "change" after any change to entries or settings, "tick" each second and "minute" each minute while running. */
	events = new Events();
	daily: DailyConfig = { folder: "", format: "YYYY-MM-DD", template: "", source: "default" };
	private formats = { dateFormat: "", timeFormat: "" };
	private statusEl!: HTMLElement;
	private ticker = 0;
	private lastMinute = -1;
	private today = "";
	private refreshTimer = 0;
	/** Fires at the next midnight, so an idle Today turns the page too. */
	private midnightTimer = 0;
	/** The daily notes settings files as last read (times and sizes), so they are read again only when they change. */
	private configStamp = "";
	/** The exact start of an entry started here, for a timer that starts at 0:00. */
	private startedAt: { id: string; ms: number } | null = null;
	private ready = false;
	private settingTab!: HoursSettingTab;
	private sync!: SyncKicker;
	private io!: VaultIo;
	/** Hours' own lines of each note as last seen, to tell a change to entries from a person typing. */
	private seenLines = new Map<string, string>();
	/** File events waiting out their quiet time, by path: a burst of saves is handled once. */
	private pendingFiles = new Map<string, number>();
	/** Goals already announced, "date|path". */
	private pinged = new Set<string>();
	/** When the ticker last ran: a jump of many minutes means the computer slept. */
	private lastTick = 0;

	/** A store on this vault. Every write it makes asks for a sync (after the usual quiet wait). */
	private makeStore(): TimeStore {
		this.io = new VaultIo(this.app, () => this.sync?.kick());
		return new TimeStore({
			io: this.io,
			fmt: momentFormatter,
			device: this.prefs.device,
			daily: () => this.daily,
			templateFormats: () => this.formats,
			zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			onConflictMerged: (path, n) => mergedNotice(path, n),
		});
	}

	async onload() {
		this.prefs = fitPrefs(await this.loadData());
		this.store = this.makeStore();
		this.api = new HoursApi(this);
		this.reflection = new Reflection(this);
		this.sync = new SyncKicker(
			{
				// Internal APIs, not in obsidian.d.ts: the set of plugins turned on here, and running a command by id.
				enabledPlugins: () => (this.app as unknown as { plugins?: { enabledPlugins?: Set<string> } }).plugins?.enabledPlugins,
				run: (id) => (this.app as unknown as { commands?: { executeCommandById?: (id: string) => boolean } }).commands?.executeCommandById?.(id) ?? false,
			},
			() => this.prefs.syncAfterTimer,
			{ set: (fn, ms) => window.setTimeout(fn, ms), clear: (id) => window.clearTimeout(id) },
			undefined,
			() => this.busy(),
		);

		this.registerView(TODAY_VIEW, (leaf) => new TodayView(leaf, this));
		this.registerView(REVIEW_VIEW, (leaf) => new ReviewView(leaf, this));
		this.registerMarkdownCodeBlockProcessor("hours", (source, el, ctx) => {
			ctx.addChild(new HoursBlock(el, this, source, ctx.sourcePath));
		});

		this.statusEl = this.addStatusBarItem();
		this.statusEl.addClass("hours-status", "mod-clickable");
		this.statusEl.setAttr("aria-label", "Switch…");
		this.statusEl.setAttr("data-tooltip-position", "top");
		this.statusEl.hide();
		this.registerDomEvent(this.statusEl, "click", () => this.pick());
		// Right-click: what you do to what runs, without opening anything first.
		this.registerDomEvent(this.statusEl, "contextmenu", (ev) => {
			ev.preventDefault();
			this.runningMenu().showAtMouseEvent(ev);
		});

		this.addRibbonIcon("timer", "Open today", () => void this.openToday());
		this.addCommands();
		this.settingTab = new HoursSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		this.register(() => {
			for (const t of this.pendingFiles.values()) window.clearTimeout(t);
			window.clearInterval(this.ticker);
			window.clearTimeout(this.refreshTimer);
			window.clearTimeout(this.midnightTimer);
			this.reflection.close();
			this.sync.cancel();
		});

		// Nothing heavy while Obsidian opens: after the layout, when the app is idle.
		this.app.workspace.onLayoutReady(() => whenIdle(() => void this.start()));
	}

	private async start() {
		await this.reloadConfig();
		await this.store.loadShared();
		this.ready = true;
		const handle = (path: string) => {
			this.pendingFiles.delete(path);
			if (path === SHARED_PATH || this.store.isOurs(path)) void this.noteChanged(path);
			if (path === SHARED_PATH)
				void this.store.loadShared().then(() => {
					this.settingTab.update();
					this.refreshSoon();
					void refreshSwitcher(this);
				});
			else if (this.store.isOurs(path)) {
				// A pull by git may leave a conflict in our lines: it is merged now (once; the merge's own write
				// finds nothing left to do).
				void this.store.resolveFile(path).catch(() => -1);
				this.refreshSoon();
			}
		};
		// The parse is forgotten at once (cheap); reading the file again waits until it is quiet for a moment.
		const onFile = (path: string) => {
			this.store.forget(path);
			if (path !== SHARED_PATH && !this.store.isOurs(path)) return;
			window.clearTimeout(this.pendingFiles.get(path));
			this.pendingFiles.set(path, window.setTimeout(() => handle(path), FILE_QUIET_MS));
		};
		this.registerEvent(this.app.vault.on("modify", (f) => f instanceof TFile && onFile(f.path)));
		this.registerEvent(this.app.vault.on("delete", (f) => f instanceof TFile && onFile(f.path)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => {
			if (f instanceof TFile) {
				onFile(f.path);
				onFile(old);
			}
		}));
		this.registerEvent(this.app.vault.on("create", (f) => {
			if (!(f instanceof TFile)) return;
			onFile(f.path);
			// A daily note made in Obsidian: entries waiting for it move in.
			if (this.store.dateOf(f.path) && this.app.vault.getFileByPath(WAITING_PATH)) window.setTimeout(() => void this.store.flushWaiting().then((n) => n && this.changed()), 1500);
		}));
		await this.store.noteZone();
		await this.store.resolveRecent().catch(() => undefined);
		if (this.app.vault.getFileByPath(WAITING_PATH)) await this.store.flushWaiting();
		await this.refresh();
		this.armMidnight();
		this.checkClosedWhileRunning();
		this.settingTab.update();
		await this.noteRecentLines().catch(() => undefined);
		// A saved Windows switcher from an older version (or older settings) is brought up to date.
		void refreshSwitcher(this);
	}

	/**
	 * A note Hours keeps entries in changed. A change to its entries that Hours did not make (the Windows
	 * switcher, a pull) goes to the phone too, with the usual wait. A person typing in the note does not.
	 */
	private async noteChanged(path: string) {
		const ours = this.io.wroteLately(path);
		if (path === SHARED_PATH || path === WAITING_PATH) {
			if (!ours) this.sync.kick();
			return;
		}
		const f = this.app.vault.getFileByPath(path);
		const lines = f ? hoursLines(await this.app.vault.cachedRead(f)) : "";
		const was = this.seenLines.get(path);
		this.seenLines.set(path, lines);
		if (!ours && lines !== (was ?? "")) {
			this.sync.kick();
			// Entries changed outside Hours (the phone, the Windows switcher, a pull): the totals follow.
			const date = this.store.dateOf(path);
			if (date && this.store.isTotalsWriter()) void this.store.updateTotals([date]).catch(() => undefined);
		}
	}

	/** Notes the entry lines of the last few days, so the first outside change to them is seen as one. */
	private async noteRecentLines() {
		const today = this.store.nowPoint().date;
		for (const date of [addDays(today, -1), today]) {
			const path = this.store.sourceFor(date).path;
			const f = this.app.vault.getFileByPath(path);
			if (f && !this.seenLines.has(path)) this.seenLines.set(path, hoursLines(await this.app.vault.cachedRead(f)));
		}
	}

	/** Re-reads Obsidian's daily notes settings (they can change at any time). */
	async reloadConfig() {
		const stamp = await this.configFilesStamp();
		if (stamp !== null && stamp === this.configStamp) return;
		const r = await readDailyFiles(this.app);
		this.configStamp = stamp ?? "";
		this.daily = r.daily;
		this.formats = { dateFormat: r.dateFormat, timeFormat: r.timeFormat };
	}

	/** The times and sizes of the settings files readDailyFiles reads; null when they cannot be checked. */
	private async configFilesStamp(): Promise<string | null> {
		const dir = this.app.vault.configDir;
		const files = ["daily-notes.json", "plugins/periodic-notes/data.json", "community-plugins.json", "templates.json"];
		try {
			const stats = await Promise.all(files.map((f) => this.app.vault.adapter.stat(`${dir}/${f}`)));
			return stats.map((st) => (st ? `${st.mtime}:${st.size}` : "-")).join("|");
		} catch {
			return null;
		}
	}

	async savePrefs() {
		await this.saveData(this.prefs);
	}

	/** Device name changed in settings. */
	async setDevice(name: string) {
		await this.store.renameDevice(name);
		this.prefs.device = cleanDevice(name);
		await this.savePrefs();
		this.store = this.makeStore();
		await this.store.loadShared();
		this.changed();
		void refreshSwitcher(this);
	}

	// ------------------------------------------------------------ State

	refreshSoon() {
		window.clearTimeout(this.refreshTimer);
		this.refreshTimer = window.setTimeout(() => void this.refresh(), 400);
	}

	/** After our own change: refresh now. */
	changed() {
		window.clearTimeout(this.refreshTimer);
		void this.refresh();
	}

	async refresh() {
		if (!this.ready) return;
		await this.reloadConfig();
		try {
			this.running = await this.store.running();
		} catch {
			this.running = null;
		}
		this.updateTicker();
		this.drawStatus();
		this.events.trigger("change");
	}

	/** Milliseconds the running entry has run. */
	elapsed(e: DayEntry | null = this.running): number {
		if (!e) return 0;
		if (this.startedAt && this.startedAt.id === e.id) return Date.now() - this.startedAt.ms;
		const [y, m, d] = e.date.split("-").map(Number);
		return Date.now() - new Date(y, m - 1, d, Math.floor(e.start / 60), e.start % 60).getTime();
	}

	/** One timeout to the next midnight, armed again each time: crossing it changes what "today" means, idle or not. */
	private armMidnight() {
		window.clearTimeout(this.midnightTimer);
		const now = new Date();
		const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
		this.midnightTimer = window.setTimeout(() => {
			this.today = ymd(new Date());
			void this.refresh();
			this.armMidnight();
		}, next.getTime() - now.getTime());
	}

	/** One interval, only while something runs. Nothing at all when idle. */
	private updateTicker() {
		const want = !!this.running;
		if (want && !this.ticker) {
			this.lastTick = Date.now();
			this.ticker = window.setInterval(() => this.tick(), 1000);
			this.registerInterval(this.ticker);
		} else if (!want && this.ticker) {
			window.clearInterval(this.ticker);
			this.ticker = 0;
			this.lastTick = 0;
		}
	}

	private tick() {
		const nowMs = Date.now();
		if (this.lastTick && nowMs - this.lastTick > AWAY_MS) this.cameBack(this.lastTick, nowMs, "Away");
		this.lastTick = nowMs;
		this.drawStatusTime();
		this.events.trigger("tick");
		const m = Math.floor(Date.now() / 60000);
		if (m !== this.lastMinute) {
			if (this.lastMinute >= 0) {
				this.events.trigger("minute");
				const ring = this.statusEl.querySelector<HTMLElement>(".hours-status-dot");
				if (ring) void this.drawDayRing(ring);
				void this.drawStatusTip();
				void this.checkGoal();
			}
			this.app.saveLocalStorage(ALIVE_KEY, String(Date.now()));
			this.lastMinute = m;
			// Crossing midnight changes what "today" means everywhere.
			const today = ymd(new Date());
			if (this.today && today !== this.today) this.refreshSoon();
			this.today = today;
		}
	}

	private drawStatus() {
		const r = this.running;
		if (!r || !this.prefs.statusBar) {
			this.statusEl.hide();
			return;
		}
		this.statusEl.empty();
		this.statusEl.show();
		const d = this.statusEl.createSpan({ cls: "hours-dot hours-status-dot" });
		paintPath(d, r.shown, this.store.rowMap());
		void this.drawDayRing(d);
		this.statusEl.createSpan({ cls: "hours-status-path", text: r.shown });
		this.statusEl.createSpan({ cls: "hours-status-time" });
		this.drawStatusTime();
		void this.drawStatusTip();
		void this.checkGoal();
	}

	/** The status bar's tooltip: what runs, since when, today's total and its goal. Once a minute. */
	private async drawStatusTip() {
		const r = this.running;
		if (!r || !this.prefs.statusBar) return;
		const day = await this.store.day(this.store.nowPoint().date).catch(() => null);
		const lines = [r.shown, `Since ${hhmm(r.start)}${day ? ` · today ${duration(day.total)}` : ""}`];
		const g = goalFor(r.shown, this.store.rowMap());
		if (g && day && g.goal.per === "day") lines.push(`${g.path}: ${duration(day.rolled.get(g.path.toLowerCase()) ?? 0)} of ${goalWords(g.goal)}`);
		if (r.device !== this.store.device) lines.push(`On ${r.device}`);
		lines.push("Click to switch. Right-click for more.");
		if (this.running?.id === r.id) this.statusEl.setAttr("aria-label", lines.join("\n"));
	}

	/** Once, when what runs reaches today's goal or limit (the same moment the phone pings). */
	private async checkGoal() {
		const run = this.running;
		if (!run) return;
		const day = await this.store.day(run.date).catch(() => null);
		if (!day) return;
		const ping = nextPing(run, this.store.rowMap(), day);
		if (!ping) return;
		const key = `${day.date}|${ping.path.toLowerCase()}`;
		const now = this.store.nowPoint();
		if (this.pinged.has(key) || now.date !== day.date || now.minute < ping.at) return;
		this.pinged.add(key);
		// Long past (Obsidian opened later): no news.
		if (now.minute - ping.at > 5) return;
		new Notice(pingText(ping), 10000);
	}

	/**
	 * The computer slept, or Obsidian was closed, while a timer started here ran. Asks once, in a Notice that
	 * stays: stop it where you left, or keep it. Desktop only: a phone in a pocket pauses apps all the time.
	 */
	private cameBack(fromMs: number, toMs: number, what: "Away" | "Closed") {
		const run = this.running;
		if (!run || run.device !== this.store.device || !Platform.isDesktop) return;
		const startMs = Date.now() - this.elapsed(run);
		if (fromMs <= startMs + 60000) return;
		const from = new Date(fromMs);
		const frag = createFragment();
		frag.createSpan({ text: `${what === "Away" ? "Away" : "Obsidian was closed"} ${duration((toMs - fromMs) / 60000)} while ${run.shown} ran.` });
		const stop = frag.createEl("button", { cls: "hours-notice-undo", text: `Stop at ${hhmm(minuteOf(from))}` });
		const keep = frag.createEl("button", { cls: "hours-notice-undo", text: "Keep" });
		const n = new Notice(frag, 0);
		keep.addEventListener("click", (ev) => {
			ev.stopPropagation();
			n.hide();
		});
		stop.addEventListener("click", (ev) => {
			ev.stopPropagation();
			n.hide();
			if (this.running?.id !== run.id) return;
			void this.stopNow(from);
		});
	}

	/** At start: a timer of this device ran on while Obsidian was closed for a while. */
	private checkClosedWhileRunning() {
		const raw = this.app.loadLocalStorage(ALIVE_KEY) as string | null;
		const alive = raw ? Number(raw) : 0;
		if (alive > 0 && Date.now() - alive > AWAY_MS) this.cameBack(alive, Date.now(), "Closed");
	}

	private drawStatusTime() {
		const t = this.statusEl.querySelector(".hours-status-time");
		if (t) t.setText(clock(this.elapsed()));
	}

	// ------------------------------------------------------------ Actions

	/**
	 * The path picker. `onPick` runs when something is chosen, before it happens. A path starts (with Undo);
	 * "math 13:00-14:10" adds that block; the Stop row stops.
	 */
	pick(onPick?: () => void) {
		new PathPicker(this.app, this, (r) => {
			onPick?.();
			if (r.stop) void this.stopNow();
			else if (r.range) void this.addBlock(r.path, r.range.start, r.range.end);
			else void this.startPath(r.path, r.ago, { undo: true });
		}).open();
	}

	/**
	 * Starts a path, ending what runs. `undo`: a Notice offers to take it back for a few seconds.
	 */
	async startPath(path: string, ago = 0, o: { undo?: boolean } = {}) {
		const before = this.startedAt;
		this.reflecting = null;
		const at = ago > 0 ? new Date(Date.now() - ago * 60000) : new Date();
		try {
			const r = await this.store.start(path, at);
			this.startedAt = ago > 0 ? null : { id: r.entry.id, ms: at.getTime() };
			if (r.ended) this.maybeReflect(r.ended, before);
			if (o.undo) this.undoNotice(r.ended ? `Switched to ${r.entry.path}.` : `Started ${r.entry.path}.`, () => this.undoSwitch(r, before));
		} catch (e) {
			new Notice(`Could not start: ${e instanceof Error ? e.message : String(e)}`);
		}
		this.changed();
	}

	/**
	 * "Switched to School/Math. Undo" for a few seconds. `more` adds a second button (like Edit) before Undo.
	 */
	undoNotice(text: string, undo: () => Promise<void>, more?: { label: string; go: () => void }) {
		const frag = createFragment();
		frag.createSpan({ text });
		const extra = more ? frag.createEl("button", { cls: "hours-notice-undo", text: more.label }) : null;
		const btn = frag.createEl("button", { cls: "hours-notice-undo", text: "Undo" });
		const n = new Notice(frag, 8000);
		extra?.addEventListener("click", (ev) => {
			ev.stopPropagation();
			n.hide();
			more!.go();
		});
		btn.addEventListener("click", (ev) => {
			ev.stopPropagation();
			n.hide();
			void undo().catch((e) => new Notice(`Could not undo: ${e instanceof Error ? e.message : String(e)}`)).finally(() => this.changed());
		});
	}

	/** Takes back a switch: the new entry goes, the one before runs again. */
	private async undoSwitch(r: Started, before: { id: string; ms: number } | null) {
		if (r.ended) {
			if (this.reflecting?.id === r.ended.id) this.reflecting = null;
			this.reflection.dismiss(r.ended.id);
		}
		await this.store.undoStart(r);
		this.startedAt = before;
	}

	async stopNow(at?: Date) {
		const before = this.startedAt;
		try {
			const ended = await this.store.stop(at);
			if (ended) {
				this.maybeReflect(ended, before, true);
				this.undoNotice(`Stopped ${ended.shown} · ${duration(ended.min)}.`, async () => {
					if (this.reflecting?.id === ended.id) this.reflecting = null;
					this.reflection.dismiss(ended.id);
					await this.store.edit(ended.date, ended.id, { end: null });
					this.startedAt = before;
				});
			}
		} catch (e) {
			new Notice(`Could not stop: ${e instanceof Error ? e.message : String(e)}`);
		}
		this.changed();
	}

	/** Deletes an entry after one question, then offers Undo. The same from every menu and the edit box. */
	async deleteEntry(e: DayEntry): Promise<boolean> {
		const ok = await confirm(this.app, { title: "Delete entry?", body: `${e.shown} · ${rangeText(e)} · ${duration(e.min)}`, ok: "Delete", warning: true });
		if (ok !== "ok") return false;
		try {
			await this.store.remove(e.date, e.id);
		} catch (x) {
			new Notice(`Could not delete: ${x instanceof Error ? x.message : String(x)}`);
			return false;
		}
		this.changed();
		this.undoNotice(`Deleted ${e.shown}.`, () => this.store.restore(e));
		return true;
	}

	/**
	 * Adds a finished block, like "math 13:00-14:10" typed in the picker: today, or yesterday when that time
	 * has not come yet today. A Notice offers Edit and Undo.
	 */
	async addBlock(path: string, start: number, end: number, date?: string) {
		const now = this.store.nowPoint();
		const day = date ?? (start > now.minute ? addDays(now.date, -1) : now.date);
		if (day === now.date && end > now.minute) {
			new Notice(`${hhmm(end % DAY)} has not come yet. Add a block that is over.`);
			return;
		}
		const run = this.running;
		if (run && run.date === day && start >= run.start) {
			new Notice(`That would end ${run.shown} at ${hhmm(start)}. Stop it first, or pick an earlier time.`);
			return;
		}
		try {
			const added = await this.store.add(day, { start, end, path, rating: null, note: "" });
			this.changed();
			const when = day === now.date ? "" : day === addDays(now.date, -1) ? " yesterday" : ` on ${day}`;
			this.undoNotice(`Added ${added.path} ${hhmm(start)} – ${hhmm(end % DAY)}${when}.`, () => this.store.remove(day, added.id), { label: "Edit", go: () => void this.editById(day, added.id) });
		} catch (e) {
			new Notice(`Could not add: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	/** Opens the edit box on an entry by its id. */
	async editById(date: string, id: string) {
		const e = (await this.store.day(date)).entries.find((x) => x.id === id);
		if (e) new EntryModal(this.app, this, e).open();
	}

	/**
	 * The Add entry box for a block you forgot. Today: the last half hour. Another day: half an hour after
	 * its last entry.
	 */
	async addEntry(date?: string) {
		const now = this.store.nowPoint();
		const d = date ?? now.date;
		let start: number, end: number;
		const run = this.running;
		if (d === now.date && run && run.date === d) {
			end = run.start;
			start = Math.max(0, end - 30);
		} else if (d === now.date) {
			end = now.minute;
			start = Math.max(0, end - 30);
		} else {
			const day: Day = await this.store.day(d);
			const last = day.entries.reduce((m, e) => Math.max(m, e.until), -1);
			start = last >= 0 && last < DAY - 30 ? last : 9 * 60;
			end = start + 30;
		}
		new EntryModal(this.app, this, null, { date: d, start, end, path: "", rating: null, note: "" }).open();
	}

	/** Opens the note a date's entries are in (its daily note, or the month or year file). */
	async openDayNote(date: string = this.store.nowPoint().date) {
		const path = this.store.sourceFor(date).path;
		let file = this.app.vault.getFileByPath(path);
		if (!file && this.store.shared.storage === "daily-note") {
			const made = await this.store.ensureDaily(date).catch(() => null);
			file = made ? this.app.vault.getFileByPath(made) : null;
		}
		if (!file) {
			new Notice(`No note for ${date} yet.`);
			return;
		}
		await this.app.workspace.getLeaf(false).openFile(file, { active: true });
	}

	/** The entry that ended last, in the last week: what Resume starts again. */
	async lastEntry(): Promise<DayEntry | null> {
		const today = this.store.nowPoint().date;
		const days = await this.store.days(addDays(today, -6), today);
		for (const d of [...days].reverse()) {
			const done = d.entries.filter((e) => !e.running).sort((a, b) => b.until - a.until);
			if (done.length) return done[0];
		}
		return null;
	}

	/** Starts the last path again, with Undo. */
	async resumeLast() {
		const last = await this.lastEntry();
		if (!last) {
			new Notice("Nothing to resume in the last week.");
			return;
		}
		await this.startPath(last.shown, 0, { undo: true });
	}

	/**
	 * Puts entries back the way they were: each one there is changed back, each one gone comes back, and
	 * entries a fix added go. The Undo of every fix that touches more than one entry.
	 */
	private async putBack(before: DayEntry[], added: DocEntry[] = []) {
		for (const a of added) await this.store.remove(a.date, a.id);
		for (const e of before) {
			const there = (await this.store.day(e.date)).entries.some((x) => x.id === e.id);
			if (there) await this.store.edit(e.date, e.id, { start: e.start, end: e.end, path: e.path, rating: e.rating, note: e.note });
			else await this.store.restore(e);
		}
	}

	private async applyTrim(t: Trim): Promise<DocEntry | null> {
		const o = t.other;
		switch (t.kind) {
			case "end": await this.store.edit(o.date, o.id, { end: t.end }); return null;
			case "start": await this.store.edit(o.date, o.id, { start: t.start }); return null;
			case "remove": await this.store.remove(o.date, o.id); return null;
			case "cut":
				await this.store.edit(o.date, o.id, { end: t.cutFrom });
				return this.store.add(o.date, { start: t.cutTo, end: o.end ?? o.until, path: o.path, rating: o.rating, note: o.note });
		}
	}

	/** An overlap fixed by keeping one entry whole: the other gives way. With Undo. */
	async keepOverlap(keep: DayEntry, other: DayEntry) {
		const trims = keepTrims(keep, other);
		if (!trims.length) return;
		const added: DocEntry[] = [];
		try {
			for (const t of trims) {
				const a = await this.applyTrim(t);
				if (a) added.push(a);
			}
		} catch (e) {
			new Notice(`Could not fix: ${e instanceof Error ? e.message : String(e)}`);
		}
		this.changed();
		this.undoNotice(`Kept ${keep.shown} whole.`, () => this.putBack([other], added));
	}

	/** Two overlapping entries made one: the earlier keeps its id. With Undo. */
	async joinOverlap(a: DayEntry, b: DayEntry) {
		const j = joinOf(a, b);
		try {
			await this.store.edit(j.first.date, j.first.id, { start: j.start, end: j.end, rating: j.rating, note: j.note });
			await this.store.remove(j.second.date, j.second.id);
		} catch (e) {
			new Notice(`Could not join: ${e instanceof Error ? e.message : String(e)}`);
		}
		this.changed();
		this.undoNotice(`Joined into ${j.first.shown}.`, () => this.putBack([j.first, j.second]));
	}

	/** An edge dragged on the day bar. A shared edge moves the neighbour too. With Undo. */
	async dragEdge(e: DayEntry, edge: Edge, minute: number, partner: DayEntry | null) {
		try {
			if (edge === "start") {
				if (partner) await this.store.edit(partner.date, partner.id, { end: minute });
				await this.store.edit(e.date, e.id, { start: minute });
			} else {
				await this.store.edit(e.date, e.id, { end: minute });
				if (partner) await this.store.edit(partner.date, partner.id, { start: minute });
			}
		} catch (x) {
			new Notice(`Could not change: ${x instanceof Error ? x.message : String(x)}`);
		}
		if (this.startedAt?.id === e.id && edge === "start") this.startedAt = null;
		this.changed();
		const s = edge === "start" ? minute : e.start, t = edge === "end" ? minute : e.until;
		this.undoNotice(`${e.shown} ${hhmm(s)} – ${e.running && edge === "start" ? "now" : hhmm(t % DAY)}.`, () => this.putBack(partner ? [e, partner] : [e]));
	}

	/** Sets a path's goal or limit, in the settings file's Goal column (the phone reads the same cell). */
	async setGoal(path: string) {
		const row = { ...this.store.row(path) };
		const text = await askText(this.app, { title: `Goal for ${path}`, value: row.goal, placeholder: "4h day, ≤ 1h day, 10h week, 3h day Mon-Fri", ok: "Save" });
		if (text === null) return;
		const g = text.trim() ? parseGoal(text) : null;
		if (text.trim() && !g) {
			new Notice("Could not read that goal. Try 4h day, ≤ 1h day or 10h week.");
			return;
		}
		row.path = row.path || path;
		row.goal = g ? formatGoal(g) : "";
		await this.store.saveRow(row);
		new Notice(g ? `Goal for ${path}: ${goalWords(g)}.` : `No goal for ${path}.`);
		this.changed();
	}

	/** Writes "Tracked today" (or this week, this month) as plain markdown where the cursor is. */
	async insertSummary(editor: Editor, ctx: MarkdownView | MarkdownFileInfo, span: "day" | "week" | "month") {
		const today = this.store.nowPoint().date;
		const anchor = (ctx.file && this.store.dateOf(ctx.file.path)) || today;
		const from = span === "day" ? anchor : span === "week" ? weekStartOf(anchor, this.prefs.weekStart) : monthStartOf(anchor);
		const to = span === "day" ? anchor : span === "week" ? addDays(from, 6) : addDays(monthStartOf(addDays(from, 32)), -1);
		const days = await this.store.days(from, to);
		const title = span === "day" ? (anchor === today ? "Tracked today" : `Tracked ${anchor}`) : span === "week" ? `Tracked the week of ${from}` : `Tracked in ${from.slice(0, 7)}`;
		editor.replaceSelection(summaryMarkdown(days, { title, ratings: this.store.shared.rating !== "off" }));
	}

	/** The menu of what runs: on the status bar's right-click. */
	runningMenu(): Menu {
		const m = new Menu();
		const run = this.running;
		if (run) {
			m.addItem((i) => i.setTitle("Stop").setIcon("square").onClick(() => void this.stopNow()));
			m.addItem((i) => i.setTitle("Add note").setIcon("pencil").onClick(() => void this.noteRunning()));
			m.addItem((i) => i.setTitle("Add tag").setIcon("tag").onClick(() => void this.tagRunning()));
			m.addSeparator();
		}
		m.addItem((i) => i.setTitle("Open today").setIcon("timer").onClick(() => void this.openToday()));
		return m;
	}

	/**
	 * The status bar dot, as a tiny clock of today: each tracked stretch in its path's colour around a 24-hour
	 * ring, the dot of what runs in the middle.
	 */
	private async drawDayRing(dot: HTMLElement) {
		const day = await this.store.day(this.store.nowPoint().date).catch(() => null);
		if (!day || !dot.isConnected || !day.entries.length) return;
		const rows = this.store.rowMap();
		const probe = createSpan();
		const stops: string[] = [];
		const sorted = [...day.entries].sort((a, b) => a.start - b.start);
		let at = 0;
		const pct = (m: number) => `${((Math.min(DAY, Math.max(0, m)) / DAY) * 100).toFixed(2)}%`;
		for (const e of sorted) {
			const s = Math.max(e.start, at), t = Math.min(DAY, e.until);
			if (t <= s) continue;
			paintPath(probe, e.shown, rows);
			const c = probe.style.getPropertyValue("--hours-c") || "var(--text-faint)";
			if (s > at) stops.push(`transparent ${pct(at)} ${pct(s)}`);
			stops.push(`${c} ${pct(s)} ${pct(t)}`);
			at = t;
		}
		if (at < DAY) stops.push(`transparent ${pct(at)} 100%`);
		dot.addClass("has-ring");
		dot.setCssProps({ "--hours-ring": `conic-gradient(${stops.join(", ")})` });
		dot.setAttr("aria-hidden", "true");
	}

	/**
	 * Still doing something in Hours: "How was it?" is open, or the keyboard is in one of its boxes (a note,
	 * a tag, the edit box). The sync waits for it, so one sync carries everything at the end.
	 */
	busy(): boolean {
		if (this.reflection.isOpen) return true;
		if (this.reflecting) {
			if (this.todayAsking()) return true;
			// Asked about where nobody can see it any more: it is over, and holds nothing.
			this.reflecting = null;
		}
		const a = activeDocument.activeElement as HTMLElement | null;
		if (!a || !(a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable)) return false;
		return !!a.closest(".hours-today, .hours-edit, .hours-tags-modal, .hours-reflect, .hours-block");
	}

	/** A Today panel shows "How was it?" now. */
	private todayAsking(): boolean {
		return this.app.workspace.getLeavesOfType(TODAY_VIEW).some((l) => l.view instanceof TodayView && l.view.asking);
	}

	/** Obsidian Git is on in this vault, on this device. */
	hasGit(): boolean {
		return !!(this.app as unknown as { plugins?: { enabledPlugins?: Set<string> } }).plugins?.enabledPlugins?.has(GIT_PLUGIN);
	}

	/**
	 * Asks "How was it?" when the settings want it for an entry this long. Never for a run under a minute.
	 * `started` is the exact start of the entry when this device started it.
	 */
	maybeReflect(e: DayEntry, started: { id: string; ms: number } | null = this.startedAt, stopped = false) {
		const ran = started && started.id === e.id ? Date.now() - started.ms : null;
		if (!worthAsking(e.min, askAfter(this.store.shared.ask), ran)) return;
		// With Today in view, it asks there, under what runs; the floating box is for when it is out of sight.
		if (this.todayShown()) {
			this.reflection.close();
			this.reflecting = e;
			this.reflectingStop = stopped;
		} else this.reflection.show(e, stopped);
	}

	/** "How was it?" in Today about this entry is over. */
	endReflect(e: DayEntry) {
		if (this.reflecting?.id !== e.id) return;
		this.reflecting = null;
		this.changed();
	}

	/** The Today panel when it can be seen now: its side bar open and its tab the one showing. */
	todayShown(): TodayView | null {
		for (const leaf of this.app.workspace.getLeavesOfType(TODAY_VIEW)) if (leaf.view instanceof TodayView && this.leafShown(leaf)) return leaf.view;
		return null;
	}

	/** A leaf can be seen now: its side bar open and its tab the one showing. */
	leafShown(leaf: WorkspaceLeaf): boolean {
		const ws = this.app.workspace;
		const root = leaf.getRoot();
		if ((root === ws.rightSplit && ws.rightSplit.collapsed) || (root === ws.leftSplit && ws.leftSplit.collapsed)) return false;
		return leaf.view.containerEl.isShown();
	}

	async rate(e: DayEntry, rating: number | null) {
		await this.store.edit(e.date, e.id, { rating });
		this.changed();
	}

	async setNote(e: DayEntry, note: string) {
		await this.store.edit(e.date, e.id, { note });
		this.changed();
	}

	async noteRunning() {
		const r = this.running ?? (await this.store.running());
		if (!r) return;
		const note = await askText(this.app, { title: r.shown, value: r.note, placeholder: "What are you doing?", ok: "Save" });
		if (note === null) return;
		await this.setNote(r, note.trim());
	}

	async tagRunning() {
		const r = this.running ?? (await this.store.running());
		if (!r) return;
		new TagPicker(this.app, this, tagsOf(r.note), (tag) => void this.setNote(r, addTag(r.note, tag))).open();
	}

	async toggleDayOff() {
		const today = this.store.nowPoint().date;
		const off = !this.store.shared.daysOff.includes(today);
		await this.store.setDayOff(today, off);
		new Notice(off ? "Today is a day off. ObsiTime on your phone sends no reminders today." : "Today is a normal day again.");
		this.changed();
	}

	/**
	 * Days off only quiet the reminders of the ObsiTime phone app; the plugin sends none. So the command shows
	 * only once another device uses this vault, or to undo a day off set before.
	 */
	canDayOff(): boolean {
		const s = this.store.shared;
		return Object.keys(s.devices).some((d) => cleanDevice(d) !== this.store.device) || s.daysOff.includes(this.store.nowPoint().date);
	}

	async mergeCopies() {
		const list = this.store.conflictCopies();
		if (!list.length) {
			new Notice("No conflict copies found.");
			return;
		}
		const ok = await confirm(this.app, {
			title: list.length === 1 ? "Merge 1 conflict copy" : `Merge ${list.length} conflict copies`,
			body: ["Entries in these copies go into their notes. Then the copies go to the trash.", ...list.map((c) => `${c.copy} → ${c.original}`)],
			ok: "Merge",
		});
		if (ok !== "ok") return;
		let n = 0;
		for (const c of list) {
			n += await this.store.mergeCopy(c.copy, c.original);
			const f = this.app.vault.getFileByPath(c.copy);
			if (f) await this.app.fileManager.trashFile(f);
		}
		new Notice(n === 1 ? "1 entry merged." : `${n} entries merged.`);
		this.changed();
	}

	async openToday() {
		const leaf = this.app.workspace.getLeavesOfType(TODAY_VIEW)[0] ?? this.app.workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: TODAY_VIEW, active: true });
		await this.app.workspace.revealLeaf(leaf);
		if (leaf.view instanceof TodayView) leaf.view.showTab();
	}

	async openReview() {
		let leaf: WorkspaceLeaf | undefined = this.app.workspace.getLeavesOfType(REVIEW_VIEW)[0];
		if (!leaf) {
			leaf = this.app.workspace.getLeaf("tab");
			await leaf.setViewState({ type: REVIEW_VIEW, active: true });
		}
		await this.app.workspace.revealLeaf(leaf);
	}

	private addCommands() {
		// Offered only while something runs: no "nothing is running" messages.
		const whileRunning = (go: () => void) => (checking: boolean) => {
			if (!this.running) return false;
			if (!checking) go();
			return true;
		};
		this.addCommand({ id: "switch", name: "Switch…", callback: () => this.pick() });
		this.addCommand({ id: "stop", name: "Stop", checkCallback: whileRunning(() => void this.stopNow()) });
		this.addCommand({ id: "note", name: "Add note", checkCallback: whileRunning(() => void this.noteRunning()) });
		this.addCommand({ id: "tag", name: "Add tag", checkCallback: whileRunning(() => void this.tagRunning()) });
		this.addCommand({ id: "resume", name: "Resume last", checkCallback: (checking) => {
			if (!this.ready || this.running) return false;
			if (!checking) void this.resumeLast();
			return true;
		} });
		this.addCommand({ id: "open-today", name: "Open today", callback: () => void this.openToday() });
		this.addCommand({ id: "open-review", name: "Open review", callback: () => void this.openReview() });
		this.addCommand({ id: "add-entry", name: "Add entry…", checkCallback: (checking) => {
			if (!this.ready) return false;
			if (!checking) void this.addEntry();
			return true;
		} });
		this.addCommand({ id: "open-todays-note", name: "Open today's note", checkCallback: (checking) => {
			if (!this.ready) return false;
			if (!checking) void this.openDayNote();
			return true;
		} });
		this.addCommand({
			id: "day-off",
			name: "Day off today: no phone reminders",
			checkCallback: (checking) => {
				if (!this.ready || !this.canDayOff()) return false;
				if (!checking) void this.toggleDayOff();
				return true;
			},
		});
		// Written into the note, so it reads anywhere (the hours block is the live view).
		for (const span of ["day", "week", "month"] as const)
			this.addCommand({ id: `insert-${span}-summary`, name: `Insert ${span} summary`, editorCheckCallback: (checking, editor, ctx) => {
				if (!this.ready) return false;
				if (!checking) void this.insertSummary(editor, ctx, span);
				return true;
			} });
		this.addCommand({ id: "insert-block", name: "Insert report block", editorCallback: (editor) => editor.replaceSelection("```hours\n```\n") });
		// Only when there is something to merge.
		this.addCommand({
			id: "merge-copies",
			name: "Merge entries from conflict copies",
			checkCallback: (checking) => {
				if (!this.ready || !this.store.conflictCopies().length) return false;
				if (!checking) void this.mergeCopies();
				return true;
			},
		});
	}
}

/** A file event waits this long for the next one before it is read. */
const FILE_QUIET_MS = 500;
/** A gap this long between two ticks of the clock means the computer slept. */
const AWAY_MS = 10 * 60000;
/** When this device's timer was last seen running, for a restart after Obsidian was closed. */
const ALIVE_KEY = "hours-alive";

/** Runs `fn` when the app is idle (or soon, where idle callbacks are missing). */
function whenIdle(fn: () => void): void {
	const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
	if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout: 2000 });
	else window.setTimeout(fn, 200);
}

/** "Merged a sync conflict in 2026-12-21: 2 entries kept from both sides." Once per merge, no dialog. */
function mergedNotice(path: string, n: number): void {
	const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");
	if (n <= 0) new Notice(`Merged a sync conflict in ${name}.`);
	else new Notice(`Merged a sync conflict in ${name}: ${n === 1 ? "1 entry" : `${n} entries`} kept from both sides.`);
}
