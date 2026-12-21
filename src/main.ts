import { Events, Notice, Plugin, TFile, type WorkspaceLeaf } from "obsidian";
import { applyTagColours, removeTagColours } from "./colours";
import type { DailyConfig } from "./core/daily";
import type { DayEntry } from "./core/day";
import { cleanDevice } from "./core/doc";
import { askAfter, SHARED_PATH } from "./core/shared";
import { GIT_PLUGIN, SyncKicker } from "./core/sync";
import { addTag, tagsOf } from "./core/tags";
import { TimeStore, WAITING_PATH } from "./core/store";
import { clock, ymd } from "./core/time";
import { HoursApi } from "./api";
import { HoursBlock } from "./block";
import { momentFormatter, readDailyFiles, VaultIo } from "./io";
import { PathPicker } from "./picker";
import { Reflection } from "./reflect";
import { REVIEW_VIEW, ReviewView } from "./review";
import { paintPath } from "./render";
import { HoursSettingTab } from "./settingsTab";
import { TagPicker } from "./tags";
import { TODAY_VIEW, TodayView } from "./today";
import { askText, confirm } from "./ui";

export interface Prefs {
	/** This device's region name. */
	device: string;
	statusBar: boolean;
	/** Seconds the rating box stays when ignored. */
	reflectSeconds: number;
	/** 0 Sunday, 1 Monday. */
	weekStart: number;
	/** Commit and push with Obsidian Git right after a timer starts or stops. Does nothing without Obsidian Git. */
	syncAfterTimer: boolean;
}

export const DEFAULT_PREFS: Prefs = { device: "desk", statusBar: true, reflectSeconds: 30, weekStart: 1, syncAfterTimer: true };

function fitPrefs(raw: unknown): Prefs {
	const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	return {
		device: typeof o["device"] === "string" ? cleanDevice(o["device"]) : DEFAULT_PREFS.device,
		statusBar: typeof o["statusBar"] === "boolean" ? o["statusBar"] : DEFAULT_PREFS.statusBar,
		reflectSeconds: typeof o["reflectSeconds"] === "number" && [15, 30, 60, 120].includes(o["reflectSeconds"]) ? o["reflectSeconds"] : DEFAULT_PREFS.reflectSeconds,
		weekStart: o["weekStart"] === 0 ? 0 : 1,
		syncAfterTimer: typeof o["syncAfterTimer"] === "boolean" ? o["syncAfterTimer"] : DEFAULT_PREFS.syncAfterTimer,
	};
}

export default class HoursPlugin extends Plugin {
	prefs: Prefs = { ...DEFAULT_PREFS };
	store!: TimeStore;
	api!: HoursApi;
	reflection!: Reflection;
	/** A stopped entry Today is asking "How was it?" about, in the side panel. */
	reflecting: DayEntry | null = null;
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
	/** The exact start of an entry started here, for a timer that starts at 0:00. */
	private startedAt: { id: string; ms: number } | null = null;
	private ready = false;
	private settingTab!: HoursSettingTab;
	private sync!: SyncKicker;

	async onload() {
		this.prefs = fitPrefs(await this.loadData());
		this.store = new TimeStore({
			io: new VaultIo(this.app),
			fmt: momentFormatter,
			device: this.prefs.device,
			daily: () => this.daily,
			templateFormats: () => this.formats,
			zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			onConflictMerged: (path, n) => mergedNotice(path, n),
		});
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
		this.statusEl.setAttr("aria-label", "Switch");
		this.statusEl.setAttr("data-tooltip-position", "top");
		this.statusEl.hide();
		this.registerDomEvent(this.statusEl, "click", () => this.pick());

		this.addRibbonIcon("timer", "Open today", () => void this.openToday());
		this.addCommands();
		this.settingTab = new HoursSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		this.register(() => {
			window.clearInterval(this.ticker);
			window.clearTimeout(this.refreshTimer);
			this.reflection.close();
			this.sync.cancel();
			removeTagColours();
		});

		this.app.workspace.onLayoutReady(() => void this.start());
	}

	private async start() {
		await this.reloadConfig();
		await this.store.loadShared();
		this.ready = true;
		const onFile = (path: string) => {
			if (path === SHARED_PATH)
				void this.store.loadShared().then(() => {
					this.settingTab.update();
					this.refreshSoon();
				});
			else if (this.store.isOurs(path)) {
				// A pull by git may leave a conflict in our lines: it is merged now (once; the merge's own write
				// finds nothing left to do).
				void this.store.resolveFile(path).catch(() => -1);
				this.refreshSoon();
			}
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
		this.settingTab.update();
	}

	/** Re-reads Obsidian's daily notes settings (they can change at any time). */
	async reloadConfig() {
		const r = await readDailyFiles(this.app);
		this.daily = r.daily;
		this.formats = { dateFormat: r.dateFormat, timeFormat: r.timeFormat };
	}

	async savePrefs() {
		await this.saveData(this.prefs);
	}

	/** Device name changed in settings. */
	async setDevice(name: string) {
		await this.store.renameDevice(name);
		this.prefs.device = cleanDevice(name);
		await this.savePrefs();
		this.store = new TimeStore({
			io: new VaultIo(this.app),
			fmt: momentFormatter,
			device: this.prefs.device,
			daily: () => this.daily,
			templateFormats: () => this.formats,
			zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			onConflictMerged: (path, n) => mergedNotice(path, n),
		});
		await this.store.loadShared();
		this.changed();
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
		applyTagColours(this);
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

	/** One interval, only while something runs. Nothing at all when idle. */
	private updateTicker() {
		const want = !!this.running;
		if (want && !this.ticker) {
			this.ticker = window.setInterval(() => this.tick(), 1000);
			this.registerInterval(this.ticker);
		} else if (!want && this.ticker) {
			window.clearInterval(this.ticker);
			this.ticker = 0;
		}
	}

	private tick() {
		this.drawStatusTime();
		this.events.trigger("tick");
		const m = Math.floor(Date.now() / 60000);
		if (m !== this.lastMinute) {
			if (this.lastMinute >= 0) this.events.trigger("minute");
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
		const d = this.statusEl.createSpan({ cls: "hours-dot" });
		paintPath(d, r.shown, this.store.rowMap());
		this.statusEl.createSpan({ cls: "hours-status-path", text: r.shown });
		this.statusEl.createSpan({ cls: "hours-status-time" });
		this.drawStatusTime();
	}

	private drawStatusTime() {
		const t = this.statusEl.querySelector(".hours-status-time");
		if (t) t.setText(clock(this.elapsed()));
	}

	// ------------------------------------------------------------ Actions

	pick() {
		new PathPicker(this.app, this, (r) => void this.startPath(r.path, r.ago)).open();
	}

	async startPath(path: string, ago = 0) {
		this.reflecting = null;
		const at = ago > 0 ? new Date(Date.now() - ago * 60000) : new Date();
		try {
			const r = await this.store.start(path, at);
			this.startedAt = ago > 0 ? null : { id: r.entry.id, ms: at.getTime() };
			if (r.ended) this.maybeReflect(r.ended);
			this.sync.kick();
		} catch (e) {
			new Notice(`Could not start: ${e instanceof Error ? e.message : String(e)}`);
		}
		this.changed();
	}

	async stopNow() {
		try {
			const ended = await this.store.stop();
			if (ended) {
				this.maybeReflect(ended);
				this.sync.kick();
			} else if (!this.running) new Notice("Nothing is running.");
		} catch (e) {
			new Notice(`Could not stop: ${e instanceof Error ? e.message : String(e)}`);
		}
		this.changed();
	}

	/**
	 * Still doing something in Hours: "How was it?" is open, or the keyboard is in one of its boxes (a note,
	 * a tag, the edit box). The sync waits for it, so one sync carries everything at the end.
	 */
	busy(): boolean {
		if (this.reflecting || this.reflection.isOpen) return true;
		const a = activeDocument.activeElement as HTMLElement | null;
		if (!a || !(a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable)) return false;
		return !!a.closest(".hours-today, .hours-edit, .hours-tags-modal, .hours-reflect, .hours-block");
	}

	/** Obsidian Git is on in this vault, on this device. */
	hasGit(): boolean {
		return !!(this.app as unknown as { plugins?: { enabledPlugins?: Set<string> } }).plugins?.enabledPlugins?.has(GIT_PLUGIN);
	}

	/** Shows the rating box when the settings ask for it for an entry this long. */
	maybeReflect(e: DayEntry) {
		if (e.min < askAfter(this.store.shared.ask)) return;
		// With Today in view, it asks there, where Stop was; the floating box is for when it is out of sight.
		const view = this.todayShown();
		if (view) {
			this.reflection.close();
			view.focusAsk = view.containerEl.contains(activeDocument.activeElement);
			this.reflecting = e;
		} else this.reflection.show(e);
	}

	/** Done with "How was it?" in Today. */
	endReflect() {
		this.reflecting = null;
		this.changed();
	}

	/** The Today panel when it can be seen now: its side bar open and its tab the one showing. */
	todayShown(): TodayView | null {
		const ws = this.app.workspace;
		for (const leaf of ws.getLeavesOfType(TODAY_VIEW)) {
			const root = leaf.getRoot();
			if ((root === ws.rightSplit && ws.rightSplit.collapsed) || (root === ws.leftSplit && ws.leftSplit.collapsed)) continue;
			if (!(leaf.view instanceof TodayView) || !leaf.view.containerEl.isShown()) continue;
			return leaf.view;
		}
		return null;
	}

	async rate(e: DayEntry, rating: number | null) {
		await this.store.edit(e.date, e.id, { rating });
		this.changed();
		// "How was it?" goes to the phone too, with the same short wait as a timer change.
		this.sync.kick();
	}

	async setNote(e: DayEntry, note: string) {
		await this.store.edit(e.date, e.id, { note });
		this.changed();
		this.sync.kick();
	}

	async noteRunning() {
		const r = this.running ?? (await this.store.running());
		if (!r) {
			new Notice("Nothing is running.");
			return;
		}
		const note = await askText(this.app, { title: r.shown, value: r.note, placeholder: "What are you doing?", ok: "Save" });
		if (note === null) return;
		await this.setNote(r, note.trim());
	}

	async tagRunning() {
		const r = this.running ?? (await this.store.running());
		if (!r) {
			new Notice("Nothing is running.");
			return;
		}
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

	async updateTotals() {
		if (!this.store.isTotalsWriter()) {
			new Notice(this.store.shared.totals ? `Totals are written by ${this.store.totalsWriter()}. Change it in Settings → Hours.` : "Totals are off in Settings → Hours.");
			return;
		}
		await this.store.updateTotals([this.store.nowPoint().date]);
		new Notice("Totals updated.");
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
		this.addCommand({ id: "switch", name: "Switch…", callback: () => this.pick() });
		this.addCommand({ id: "stop", name: "Stop", callback: () => void this.stopNow() });
		this.addCommand({ id: "note", name: "Add a note to the running entry", callback: () => void this.noteRunning() });
		this.addCommand({ id: "tag", name: "Tag the running entry", callback: () => void this.tagRunning() });
		this.addCommand({ id: "open-today", name: "Open today", callback: () => void this.openToday() });
		this.addCommand({ id: "open-review", name: "Open review", callback: () => void this.openReview() });
		this.addCommand({
			id: "day-off",
			name: "Day off today: no phone reminders",
			checkCallback: (checking) => {
				if (!this.ready || !this.canDayOff()) return false;
				if (!checking) void this.toggleDayOff();
				return true;
			},
		});
		this.addCommand({ id: "merge-copies", name: "Merge entries from conflict copies", callback: () => void this.mergeCopies() });
		this.addCommand({ id: "update-totals", name: "Update today's totals", callback: () => void this.updateTotals() });
	}
}

/** "Merged a sync conflict in 2026-12-21: 2 entries kept from both sides." Once per merge, no dialog. */
function mergedNotice(path: string, n: number): void {
	const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");
	if (n <= 0) new Notice(`Merged a sync conflict in ${name}.`);
	else new Notice(`Merged a sync conflict in ${name}: ${n === 1 ? "1 entry" : `${n} entries`} kept from both sides.`);
}
