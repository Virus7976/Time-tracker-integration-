import { type Editor, Events, type MarkdownFileInfo, type MarkdownView, Menu, moment, Notice, Platform, Plugin, TFile, type WorkspaceLeaf } from "obsidian";
import { worthAsking } from "./core/ask";
import type { DailyConfig } from "./core/daily";
import { buildDays, type Day, type DayEntry } from "./core/day";
import { cleanDevice, type DocEntry } from "./core/doc";
import type { Edge } from "./core/drag";
import { formatGoal, goalFor, goalsProgress, goalWords, nextPing, parseGoal, pingText } from "./core/goals";
import { findOverlaps, joinOf, joinRefusal, keepTrims, samePath, type Joined, type Overlap, type Trim } from "./core/overlaps";
import { shiftEdit, shiftWords } from "./core/bulk";
import { dueSlot, learnUsual, lengthWords, longAfter, usualEnd, usualLength, usualWhy, WEEKS, type UsualLength } from "./core/usual";
import type { Edit } from "./core/store";
import { summaryMarkdown } from "./core/summary";
import { filterDay } from "./core/blockOptions";
import { blockSource, dayLines, keepFor, spanOf, summaryTitle, withDays, type InsertPick } from "./core/insert";
import { FindPicker, InsertPicker, putBlock } from "./insert";
import { type AlongDone, type AlongRun, findRun, isAlongside, runMinutes, stopRun, writable } from "./core/alongside";
import { askAfter, breakAfterMinutes, declineOffer, hasDeclined, isAwakeAt, isDayOff, minKeep, rateMinute, type Shared, rateOf, rateText, SHARED_PATH, weekStartDay } from "./core/shared";
import { breakDueAt, spansOf, stretchStart } from "./core/breakNudge";
import { offDayWords, weekdayName, weekEnd } from "./core/weekRules";
import { inOwnMinutes, liftPlan, logicalEntry, startMinute } from "./core/dayStart";
import { rateWords, roundStep } from "./core/money";
import { askAtStop, detailsModeOf } from "./core/details";
import { pyramidEvidence, taskFor } from "./core/pyramidOffers";
import { addDailyTask, askOneThing, moveTask, oneThingOn, pickPathForAim } from "./pyramid";
import { removeTask, setTask } from "./core/dailyTasks";
import { acceptSetting, ALONGSIDE_KIND, DAILY_TASK_KIND, FLOOR_KIND, answer, ASK_KIND, candidates, canUndoFresh, COUNTS_FOR, DAYS_OFF, EMPTY_MEMORY, firstUse, GOAL_KIND, MIN_ENTRY_SHORT, NO, OFF_CLOCK_KIND, pick, READ_DAYS, REMOVED, shift, shownElsewhere, trackedDays, YES, memoryOf, type LearnedMemory, type MissedBlock, type SetupOffer } from "./core/learned";
import { isOffEntry, isOffPath, switchFor } from "./core/offClock";
import { GIT_PLUGIN, hoursLines, SyncKicker } from "./core/sync";
import { mayHaveConflict } from "./core/conflict";
import { addTag, tagsOf } from "./core/tags";
import { TimeStore, WAITING_PATH, type Started, type Was } from "./core/store";
import { addDays, clock, DAY, dayName, duration, hhmm, isYmd, setH24, shownTime, minuteOf, monthStartOf, weekStartOf, ymd } from "./core/time";
import { DEFAULT_REVIEW, fitReview, type ReviewRange, type ReviewTab } from "./core/remember";
import { HoursApi } from "./api";
import { HoursBlock } from "./block";
import { EntryModal } from "./edit";
import { LocalMemo, momentFormatter, readDailyFiles, VaultIo } from "./io";
import { PathPicker } from "./picker";
import { Notes } from "./notices";
import { Reflection } from "./reflect";
import { REVIEW_VIEW, ReviewView } from "./review";
import { Selection } from "./select";
import { paintPath } from "./render";
import { HoursSettingTab } from "./settingsTab";
import { TagPicker } from "./tags";
import { TODAY_VIEW, TodayView } from "./today";
import { refreshSwitcher } from "./winSwitcher";
import { askText, confirm, pickOne, type Choice } from "./ui";
import { ancestors, cleanPath, keyOf, leafOf } from "./core/paths";
import { rangeText } from "./render";
import { countKey, countTarget, doneMinutes, onlyPlanChanged, parseCount, parsePlan, planAt, planScore, writePlan, type PlanItem } from "./core/plan";
import { RateModal, type DayRating } from "./rateModal";
import { CountPicker, PlanModal } from "./planModal";
import { DEFAULT_NUDGE, fitNudge, nudgeDue, NUDGE_SHOWS_MS, pickPhrase, pickSuggestion, remember, soundDue, type NudgeFacts, type NudgePrefs, type Suggestion } from "./core/nudge";
import { playChime } from "./chime";

/** A change to several entries under way, for its one Undo: each entry as it was, what it added, what it stopped. */
interface Fix {
	was: Was[];
	added: DocEntry[];
	/** "date|id" of running entries this change stopped: Undo may run those again, no others. */
	closed: Set<string>;
}

export interface Prefs extends NudgePrefs {
	/** This device's region name. */
	device: string;
	statusBar: boolean;
	/** Seconds the rating box stays when ignored. */
	reflectSeconds: number;
	/** Plan today opens with the keyboard on the list (vim keys, gi to search) or in the search box. */
	planOpensIn: "list" | "search";
	/** Old phone-free setting, 0 Sunday, 1 Monday: moved once into the shared `week-start` (see moveWeekStart). */
	weekStart: number;
	/** The old weekStart has been moved into the shared settings. */
	weekStartMoved: boolean;
	/** Alongside paths running on this device (a podcast while you work): written when they stop. */
	alongRuns: AlongRun[];
	/** Finished alongside runs waiting for the running entry that started before them to end. */
	alongDone: AlongDone[];
	/** "date|id" of entries skipped in Add details (today's and yesterday's only). */
	detailsSkipped: string[];
	/** Setup tips: one offer now and then, in Rate the day, to set up what your days already show. */
	setupTips: boolean;
	/** The offer engine's memory (learned.ts). */
	learned: LearnedMemory;
	/** Dates of very short entries deleted by hand (the min-entry offer). */
	shortGone: string[];
	/** When Fresh start was set (ms), and the learn-from it replaced: it can be undone for a day. */
	freshSetAt: number;
	freshWas: string;
	/** Commit and push with Obsidian Git after every change Hours makes. Does nothing without Obsidian Git. */
	syncAfterTimer: boolean;
	/** Where the Windows task switcher was last saved, so it can be kept up to date ("" = never saved). */
	switcherPath: string;
	/** The Review view and range last picked: a new Review opens on them. */
	reviewTab: ReviewTab;
	reviewRange: ReviewRange;
}

export const DEFAULT_PREFS: Prefs = { device: "desk", statusBar: true, reflectSeconds: 30, planOpensIn: "list", weekStart: 1, weekStartMoved: false, alongRuns: [], alongDone: [], detailsSkipped: [], setupTips: true, learned: EMPTY_MEMORY, shortGone: [], freshSetAt: 0, freshWas: "", syncAfterTimer: true, switcherPath: "", ...DEFAULT_REVIEW, ...DEFAULT_NUDGE };

function fitPrefs(raw: unknown): Prefs {
	const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	return {
		device: typeof o["device"] === "string" ? cleanDevice(o["device"]) : DEFAULT_PREFS.device,
		statusBar: typeof o["statusBar"] === "boolean" ? o["statusBar"] : DEFAULT_PREFS.statusBar,
		reflectSeconds: typeof o["reflectSeconds"] === "number" && [15, 30, 60, 120].includes(o["reflectSeconds"]) ? o["reflectSeconds"] : DEFAULT_PREFS.reflectSeconds,
		planOpensIn: o["planOpensIn"] === "search" ? "search" : "list",
		weekStart: o["weekStart"] === 0 ? 0 : 1,
		weekStartMoved: o["weekStartMoved"] === true,
		alongRuns: Array.isArray(o["alongRuns"]) ? (o["alongRuns"] as AlongRun[]).filter((r) => r && typeof r.path === "string" && isYmd(String(r.date)) && Number.isFinite(r.start)) : [],
		setupTips: o["setupTips"] !== false,
		learned: memoryOf(o["learned"]),
		shortGone: Array.isArray(o["shortGone"]) ? (o["shortGone"] as unknown[]).filter((d): d is string => typeof d === "string" && isYmd(d)).slice(-60) : [],
		freshSetAt: typeof o["freshSetAt"] === "number" ? o["freshSetAt"] : 0,
		freshWas: typeof o["freshWas"] === "string" ? o["freshWas"] : "",
		detailsSkipped: Array.isArray(o["detailsSkipped"]) ? (o["detailsSkipped"] as unknown[]).filter((k): k is string => typeof k === "string") : [],
		alongDone: Array.isArray(o["alongDone"]) ? (o["alongDone"] as AlongDone[]).filter((r) => r && typeof r.path === "string" && isYmd(String(r.date)) && r.end > r.start) : [],
		syncAfterTimer: typeof o["syncAfterTimer"] === "boolean" ? o["syncAfterTimer"] : DEFAULT_PREFS.syncAfterTimer,
		switcherPath: typeof o["switcherPath"] === "string" ? o["switcherPath"] : DEFAULT_PREFS.switcherPath,
		...fitReview(o),
		...fitNudge(o),
	};
}

export default class HoursPlugin extends Plugin {
	prefs: Prefs = { ...DEFAULT_PREFS };
	store!: TimeStore;
	api!: HoursApi;
	reflection!: Reflection;
	notes!: Notes;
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
	/** Every day in the log as last built, with the stamp of the files it came from (see allDays). */
	private allDaysCache: { key: string; days: Day[] } | null = null;
	/** What each time file looked like before a pull, so a merge keeps the changed lines (see Before). */
	private memo: LocalMemo | null = null;
	/** Hours' own lines of each note as last seen, to tell a change to entries from a person typing. */
	private seenLines = new Map<string, string>();
	/** File events waiting out their quiet time, by path: a burst of saves is handled once. */
	private pendingFiles = new Map<string, number>();
	/** Goals already announced, "date|path". */
	private pinged = new Set<string>();
	/** When the ticker last ran: a jump of many minutes means the computer slept. */
	private lastTick = 0;
	/** Entries picked in a pane, to change many at once. */
	selection = new Selection(this);
	/** The weeks before today, read once in a while for the usual times and lengths (they change rarely). */
	private past: { key: string; at: number; days: Day[] } | null = null;
	/** How long what runs usually runs, by run id and path. */
	private usualRun: { key: string; u: UsualLength | null } | null = null;
	/** What runs has gone on longer than it ever does: the status bar and Today show it. */
	runLong = false;
	/** Runs already asked "Still on …?" about. */
	private longAsked = new Set<string>();
	/** Today's overlaps, as of the last refresh, for the command that joins them. */
	todayOverlaps: Overlap[] = [];
	/** The last key, click, scroll or focus in any Obsidian window: "at the computer". */
	private lastActive = Date.now();
	/** Since when nothing has run here: Obsidian opening, the last stop seen, or waking from sleep. */
	private idleFrom = Date.now();
	/** When the "Nothing tracked" check last ran: a long gap means the computer slept. */
	private nudgeLastCheck = 0;
	private nudgeBusy = false;
	/** The "Nothing tracked" notice on screen: when it showed, and whether its one sound has played. */
	private nudgeLive: { notice: Notice; at: number; played: boolean } | null = null;
	/** The last "Nothing tracked" notice (ms), answered or not. */
	private nudgeLast = 0;

	/** A store on this vault. Every write it makes asks for a sync (after the usual quiet wait). */
	private makeStore(): TimeStore {
		this.io = new VaultIo(this.app, () => this.sync?.kick());
		this.memo ??= new LocalMemo(this.app);
		return new TimeStore({
			io: this.io,
			fmt: momentFormatter,
			device: this.prefs.device,
			daily: () => this.daily,
			templateFormats: () => this.formats,
			zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			onConflictMerged: (path, n) => mergedNotice(path, n),
			memo: this.memo,
		});
	}

	async onload() {
		this.prefs = fitPrefs(await this.loadData());
		this.store = this.makeStore();
		this.api = new HoursApi(this);
		this.reflection = new Reflection(this);
		this.notes = new Notes(this.app);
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
		// Today's plan: a note when a block starts, kept blocks ticked in the note, and "Rate the day" at its end.
		this.registerInterval(window.setInterval(() => void this.watchPlan(), 30000));
		this.app.workspace.onLayoutReady(() => window.setTimeout(() => void this.watchPlan(), 5000));
		this.settingTab = new HoursSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		// "Nothing tracked": input in any Obsidian window counts as being at the computer. Checked every half minute.
		this.watchActivity(activeDocument);
		this.registerEvent(this.app.workspace.on("window-open", (w) => this.watchActivity(w.doc)));
		this.registerInterval(window.setInterval(() => void this.checkNudge(), 30000));
		this.register(() => {
			for (const t of this.pendingFiles.values()) window.clearTimeout(t);
			window.clearInterval(this.ticker);
			window.clearTimeout(this.refreshTimer);
			window.clearTimeout(this.midnightTimer);
			this.reflection.close();
			this.sync.cancel();
			this.memo?.save();
		});

		// Nothing heavy while Obsidian opens: after the layout, when the app is idle.
		this.app.workspace.onLayoutReady(() => whenIdle(() => void this.start()));
	}

	private async start() {
		await this.reloadConfig();
		await this.store.loadShared();
		await this.moveWeekStart();
		// 12 or 24-hour times on screen, as Obsidian's language writes them (notes keep 24-hour times).
		setH24(!/h/.test(moment.localeData().longDateFormat("LT")));
		this.ready = true;
		const handle = async (path: string) => {
			this.pendingFiles.delete(path);
			if (path === SHARED_PATH) {
				void this.noteChanged(path, null);
				void this.store.loadShared().then(() => {
					this.settingTab.update();
					this.refreshSoon();
					void refreshSwitcher(this);
				});
				return;
			}
			if (!this.store.isOurs(path)) return;
			const f = this.app.vault.getFileByPath(path);
			const text = f ? await this.app.vault.cachedRead(f) : "";
			const lines = hoursLines(text);
			// A daily note saving itself while the person types: none of our lines changed and there is nothing to
			// merge, so nothing is read again or drawn again.
			if (this.seenLines.get(path) === lines && !mayHaveConflict(text)) return;
			// A pull by git may leave a conflict in our lines: it is merged now (once; the merge's own write
			// finds nothing left to do). Whose change it was is read first: the merge writes too.
			const ours = this.io.wroteLately(path);
			await this.store.resolveFile(path).catch(() => -1);
			void this.noteChanged(path, lines, ours);
			this.refreshSoon();
		};
		// The parse is forgotten at once (cheap); reading the file again waits until it is quiet for a moment.
		const onFile = (path: string) => {
			this.store.forget(path);
			if (path !== SHARED_PATH && !this.store.isOurs(path)) return;
			// Typed here by hand: a change on this device, not one from the other side (see Before).
			const f = this.app.vault.getFileByPath(path);
			if (f && path !== SHARED_PATH && this.typingIn(path) && !this.io.wroteLately(path)) void this.app.vault.cachedRead(f).then((t) => this.store.noteLocal(path, t));
			window.clearTimeout(this.pendingFiles.get(path));
			this.pendingFiles.set(path, window.setTimeout(() => void handle(path), FILE_QUIET_MS));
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
	private async noteChanged(path: string, lines: string | null, ours = this.io.wroteLately(path)) {
		if (path === SHARED_PATH || path === WAITING_PATH || lines === null) {
			if (path === WAITING_PATH && lines !== null) this.seenLines.set(path, lines);
			if (!ours) this.sync.kick();
			return;
		}
		const was = this.seenLines.get(path);
		this.seenLines.set(path, lines);
		if (!ours && lines !== (was ?? "")) {
			this.sync.kick();
			// Entries changed outside Hours (the phone, the Windows switcher, a pull): the totals follow.
			const date = this.store.dateOf(path);
			if (date && this.store.isTotalsWriter()) void this.store.updateTotals([date]).catch(() => undefined);
		}
	}

	/** The person is typing in this note now: it is the active editor's file and the editor has focus. */
	private typingIn(path: string): boolean {
		const ed = this.app.workspace.activeEditor;
		return ed?.file?.path === path && !!activeDocument.activeElement?.closest(".cm-editor");
	}

	/** Notes the entry lines of the last few days, so the first outside change to them is seen as one. */
	private async noteRecentLines() {
		const today = this.store.today();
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

	/** The first day of the week, as weekStartOf takes it (0 Sunday, 1 Monday, 6 Saturday): the shared `week-start`. */
	weekStart(): number {
		return weekStartDay(this.store.shared);
	}

	/** True when a date is a day off (single or inside a range of the shared `days-off`). */
	isDayOff = (date: string): boolean => isDayOff(this.store.shared, date);

	/**
	 * Once: a desktop that had "Weeks start on Sunday" while the shared file still says Monday (the default) writes
	 * `week-start: sun`, so the phone follows. Kept when the file says Sunday or Saturday already.
	 */
	private async moveWeekStart() {
		if (this.prefs.weekStartMoved) return;
		if (!this.store.sharedExists) return;
		if (this.prefs.weekStart === 0 && this.store.shared.weekStart === "mon") await this.store.setSetting("weekStart", "sun");
		this.prefs.weekStartMoved = true;
		await this.savePrefs();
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
		const was = this.running;
		try {
			this.running = await this.store.running();
		} catch {
			this.running = null;
		}
		// A stop on any device starts the "Nothing tracked" wait again; a start takes its notice away.
		if (was && !this.running) this.idleFrom = Date.now();
		if (this.running) this.endNudge();
		this.todayOverlaps = await this.store.day(this.store.today()).then(findOverlaps).catch(() => []);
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
		// The next day start (`day-starts`, midnight by default).
		const start = startMinute(this.store.shared.dayStarts);
		let next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Math.floor(start / 60), start % 60, 1);
		if (next.getTime() <= now.getTime()) next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, Math.floor(start / 60), start % 60, 1);
		this.midnightTimer = window.setTimeout(() => {
			this.today = this.store.today();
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
				void this.checkLong();
			}
			this.app.saveLocalStorage(ALIVE_KEY, String(Date.now()));
			this.lastMinute = m;
			// Crossing the day start changes what "today" means everywhere.
			const today = this.store.today();
			if (this.today && today !== this.today) this.refreshSoon();
			this.today = today;
		}
	}

	private drawStatus() {
		const r = this.running;
		const along = this.prefs.alongRuns;
		if ((!r && !along.length) || !this.prefs.statusBar) {
			this.statusEl.hide();
			return;
		}
		this.statusEl.empty();
		this.statusEl.show();
		if (!r) {
			// Only alongside paths run: their names, and the right-click stops them.
			this.statusEl.createSpan({ cls: "hours-status-path", text: along.map((a) => a.path).join(", ") });
			this.statusEl.setAttr("aria-label", `${along.map((a) => a.path).join(", ")} alongside\nRight-click to stop.`);
			return;
		}
		const d = this.statusEl.createSpan({ cls: "hours-dot hours-status-dot" });
		paintPath(d, r.shown, this.store.rowMap());
		void this.drawDayRing(d);
		this.statusEl.createSpan({ cls: "hours-status-path", text: along.length ? `${r.shown} + ${along.map((a) => a.path).join(", ")}` : r.shown });
		this.statusEl.createSpan({ cls: "hours-status-time" });
		this.drawStatusTime();
		this.statusEl.toggleClass("is-long", this.runLong);
		void this.drawStatusTip();
		void this.checkGoal();
		void this.checkLong();
	}

	/** "2h without a break" when a stretch has run past `break-after`, in awake hours; else null. */
	breakLine(day: Day): string | null {
		const s = this.store.shared;
		const after = breakAfterMinutes(s);
		if (!after) return null;
		const rows = this.store.rowMap();
		const now = this.store.todayPoint();
		if (now.date !== day.date) return null;
		const cal = this.store.nowPoint();
		if (!isAwakeAt(s, cal.date, cal.minute)) return null;
		const from = stretchStart(spansOf(day, (e) => isOffEntry(e, rows), (p) => isAlongside(p, rows)), now.minute);
		const due = breakDueAt(from, after);
		if (from === null || due === null || now.minute < due) return null;
		return `${duration(now.minute - from)} without a break`;
	}

	/** The status bar's tooltip: what runs, since when, today's total and its goal. Once a minute. */
	private async drawStatusTip() {
		const r = this.running;
		if (!r || !this.prefs.statusBar) return;
		const day = await this.store.day(this.store.today()).catch(() => null);
		const u = this.usualRun?.key === `${r.id}|${r.shown}` ? this.usualRun.u : null;
		const lines = [r.shown, `Since ${shownTime(r.start)}${u ? ` · ${lengthWords(u)}` : ""}${day ? ` · today ${duration(day.total)}` : ""}`];
		if (this.runLong) lines.push("Longer than usual");
		const cal = this.store.nowPoint();
		for (const a of this.prefs.alongRuns) lines.push(`${a.path} alongside · ${duration(runMinutes(a, cal.date, cal.minute))}`);
		// Break reminder: after `break-after` minutes tracking with no gap, in awake hours.
		const brk = day ? this.breakLine(day) : null;
		this.statusEl.querySelector(".hours-status-break")?.remove();
		if (brk) {
			lines.push(brk);
			this.statusEl.createSpan({ cls: "hours-status-break", text: brk });
		}
		const g = goalFor(r.shown, this.store.rowMap());
		if (g && day && g.goal.per === "day") lines.push(`${g.path}: ${duration(day.rolled.get(g.path.toLowerCase()) ?? 0)} of ${goalWords(g.goal)}`);
		if (r.device !== this.store.device) lines.push(`On ${r.device}`);
		lines.push("Click to switch. Right-click for more.");
		if (this.running?.id === r.id) this.statusEl.setAttr("aria-label", lines.join("\n"));
	}

	/** Once, when what runs reaches today's goal or limit (the same moment the phone pings). */
	private async checkGoal() {
		const running = this.running;
		if (!running) return;
		// With a day start (04:00), a run begun at 00:30 belongs to the day before: its goal, its minutes and now all
		// count from that day's midnight, as on the phone.
		const run = logicalEntry(running, startMinute(this.store.shared.dayStarts));
		const day = await this.store.day(run.date).catch(() => null);
		if (!day) return;
		const ping = nextPing(run, this.store.rowMap(), day);
		if (!ping) return;
		const key = `${day.date}|${ping.path.toLowerCase()}`;
		const now = this.store.todayPoint();
		if (this.pinged.has(key) || now.date !== day.date || now.minute < ping.at) return;
		this.pinged.add(key);
		// Long past (Obsidian opened later): no news.
		if (now.minute - ping.at > 5) return;
		new Notice(pingText(ping), 10000);
	}

	/** The days before today (six weeks), read again at most every five minutes. */
	async pastDays(): Promise<Day[]> {
		const today = this.store.today();
		const key = today;
		if (this.past?.key === key && Date.now() - this.past.at < 5 * 60000) return this.past.days;
		const days = await this.store.days(addDays(today, -WEEKS * 7), addDays(today, -1));
		this.past = { key, at: Date.now(), days };
		return days;
	}

	/** What you usually start around now, learned as the phone learns it; the older one-hour habit when that finds none. */
	async usualNow(): Promise<{ path: string; why: string } | null> {
		const lp = await this.planNow();
		const now = this.store.nowPoint();
		// Today's plan comes first: the block that holds now, or one starting in the next 15 minutes.
		const planned = planAt(lp.plan, lp.now.minute);
		if (planned && !planned.item.done && (planned.now || planned.item.start - lp.now.minute <= 15) && planned.item.path.toLowerCase() !== this.running?.shown.toLowerCase())
			return { path: planned.item.path, why: `Planned ${hhmm(planned.item.start)}${planned.item.critical ? ", critical" : ""}` };
		const [past, today] = await Promise.all([this.pastDays(), this.store.day(now.date)]);
		const slot = dueSlot(learnUsual(past, now.date, this.store.rowMap()), now.minute, today, this.running?.shown ?? null);
		if (slot) return { path: slot.path, why: usualWhy(slot, now.date) };
		const old = await this.store.usualNow();
		return old ? { path: old, why: "" } : null;
	}

	// ------------------------------------------------------------ The plan

	/**
	 * Today's plan as the day start sees it: the logical day's note, now in that day's minutes (01:30 is 1530 with a
	 * 04:00 start) and blocks written before the start moved past midnight, as ObsiTime's DayStart.minuteOf.
	 */
	async planNow(): Promise<{ now: { date: string; minute: number }; plan: PlanItem[] }> {
		const now = this.store.todayPoint();
		const plan = await this.readPlan(now.date).catch(() => [] as PlanItem[]);
		return { now, plan: liftPlan(plan, startMinute(this.store.shared.dayStarts)) };
	}

	/** Today's plan (or another date's) from its daily note. Empty when there is no note or no plan. */
	async readPlan(date: string): Promise<PlanItem[]> {
		const text = await this.io.read(this.store.dailyPathFor(date));
		return text ? parsePlan(text) : [];
	}

	/** Writes a date's plan into its daily note (made from the template when missing). Only plan lines change. */
	async savePlan(date: string, plan: PlanItem[]): Promise<void> {
		try {
			let path = this.store.dailyPathFor(date);
			let f = this.app.vault.getFileByPath(path);
			if (!f) {
				if (!plan.length) return;
				path = (await this.store.ensureDaily(date)) ?? path;
				f = this.app.vault.getFileByPath(path);
				if (!f) {
					await this.io.create(path, writePlan("", plan));
					this.events.trigger("change");
					return;
				}
			}
			await this.app.vault.process(f, (t) => {
				const next = writePlan(t, plan);
				if (!onlyPlanChanged(t, next)) throw new Error("The plan would have changed other lines.");
				return next;
			});
			this.events.trigger("change");
		} catch (e) {
			new Notice(`Plan not saved: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	/** Plan today. `at`: open on the day side, on the block at that minute. */
	openPlan(at: number | null = null, date: string | null = null) {
		new PlanModal(this, at, date).open();
	}

	openRate(date = this.store.today()) {
		new RateModal(this, date).open();
	}

	/** A day's rating from its daily note's properties, or null when it is not rated. */
	async dayRating(date: string): Promise<DayRating | null> {
		const f = this.app.vault.getFileByPath(this.store.dailyPathFor(date));
		const fm = f ? this.app.metadataCache.getFileCache(f)?.frontmatter : undefined;
		const r = Number(fm?.["day-rating"]);
		if (!fm || fm["day-rating"] === undefined || fm["day-rating"] === null || !Number.isFinite(r)) return null;
		const imp: unknown = fm["improve"];
		const improve = (Array.isArray(imp) ? (imp as unknown[]) : typeof imp === "string" ? [imp] : []).filter((x): x is string => typeof x === "string" && !!x.trim());
		return { rating: r, improve };
	}

	/** Writes the rating, and how the plan went, into the day's note properties. */
	async saveDayRating(date: string, r: DayRating, how: { planKept: number | null; critical: number | null }): Promise<boolean> {
		const path = (await this.store.ensureDaily(date)) ?? this.store.dailyPathFor(date);
		const f = this.app.vault.getFileByPath(path);
		if (!f) {
			new Notice("Turn on Make the daily note in settings, or make the day's note first.");
			return false;
		}
		try {
			await this.app.fileManager.processFrontMatter(f, (fm: Record<string, unknown>) => {
				fm["day-rating"] = r.rating;
				if (how.planKept !== null) fm["plan-kept"] = how.planKept;
				if (how.critical !== null) fm["critical-minutes"] = how.critical;
				if (r.improve.length) fm["improve"] = r.improve;
				else delete fm["improve"];
			});
		} catch (e) {
			new Notice(`Rating not saved: ${e instanceof Error ? e.message : String(e)}`);
			return false;
		}
		window.setTimeout(() => this.events.trigger("change"), 150);
		return true;
	}

	private planTold = new Set<string>();
	private planTicked = new Set<string>();

	/** Every half minute: a block that starts now, blocks kept, the end of the plan. Reads only today's note. */
	private async watchPlan() {
		const { now, plan } = await this.planNow();
		if (!plan.length) return;
		const run = this.running?.shown.toLowerCase() ?? null;
		for (const p of plan) {
			const key = `${now.date}|${p.start}|${p.path}`;
			if (p.done || this.planTold.has(key)) continue;
			if (now.minute < p.start || now.minute - p.start > 5) continue;
			this.planTold.add(key);
			if (run !== p.path.toLowerCase()) this.tellPlanned(p);
		}
		// A block that is over, with at least half of it tracked, is ticked in the note. Once: untick it and it stays.
		const cal = await this.store.day(now.date).catch(() => null);
		const day = cal && inOwnMinutes(cal, startMinute(this.store.shared.dayStarts));
		let ticked = false;
		const next = plan.map((p) => {
			const key = `${now.date}|${p.start}|${p.path}`;
			if (p.done || p.end > now.minute || this.planTicked.has(key)) return p;
			this.planTicked.add(key);
			if (doneMinutes(p, day, this.store.rowMap()) * 2 < p.end - p.start) return p;
			ticked = true;
			return { ...p, done: true };
		});
		if (ticked) await this.savePlan(now.date, next);
		// "Rate the day" comes at the time set in Settings, not when the last block ends.
		const rkey = `${now.date}|rate`;
		const rateAt = rateMinute(this.store.shared);
		if (now.minute >= rateAt && now.minute - rateAt <= 10 && !this.planTold.has(rkey)) {
			this.planTold.add(rkey);
			if ((await this.dayRating(now.date)) === null) this.tellPlanDone(plan, day);
		}
	}

	private tellPlanned(p: PlanItem) {
		this.notes.show(
			`Planned now: ${p.path} · ${hhmm(p.start)} – ${hhmm(p.end % DAY)}${p.critical ? " · critical" : ""}`,
			[{ label: "Start", run: () => void this.startPath(p.path, 0, { undo: true }) }, { label: "Not now", run: () => undefined }],
			5 * 60000,
		);
	}

	private tellPlanDone(plan: PlanItem[], day: Day | null) {
		const s = planScore(plan, day, (p) => isOffPath(p, this.store.rowMap()), this.store.rowMap());
		const pct = s.planned ? Math.round((s.done / s.planned) * 100) : 0;
		this.notes.show(
			s.planned ? `Time to rate the day: ${duration(s.done)} of ${duration(s.planned)} of the plan kept (${pct}%).` : "Time to rate the day.",
			[{ label: "Rate the day", run: () => this.openRate() }, { label: "Later", run: () => undefined }],
			60000, // Never a note that waits forever: Today keeps "Rate the day" for later.
		);
	}

	async pickCount() {
		new CountPicker(this, await this.counts()).open();
	}

	/** Count goals ("5 times a day +1 a week") with today's count from the daily note's front matter. */
	async counts(date = this.store.today()): Promise<{ path: string; key: string; done: number; target: number }[]> {
		const out: { path: string; key: string; done: number; target: number }[] = [];
		const f = this.app.vault.getFileByPath(this.store.dailyPathFor(date));
		const fm = f ? (this.app.metadataCache.getFileCache(f)?.frontmatter ?? {}) : {};
		for (const row of this.store.rowMap().values()) {
			if (row.archived) continue;
			const g = parseCount(row.goal);
			if (!g) continue;
			const key = countKey(row.path);
			const v = Number((fm as Record<string, unknown>)[key]);
			out.push({ path: row.path, key, done: Number.isFinite(v) ? v : 0, target: countTarget(g, date) });
		}
		return out;
	}

	/** Adds `by` (1 or -1) to a count in today's daily note. */
	async addCount(key: string, by: number): Promise<void> {
		const date = this.store.today();
		const path = (await this.store.ensureDaily(date)) ?? this.store.dailyPathFor(date);
		const f = this.app.vault.getFileByPath(path);
		if (!f) {
			new Notice("Turn on Make the daily note in settings, or make today's note first.");
			return;
		}
		await this.app.fileManager.processFrontMatter(f, (fm: Record<string, unknown>) => {
			const v = Number(fm[key]);
			fm[key] = Math.max(0, (Number.isFinite(v) ? v : 0) + by);
		});
		window.setTimeout(() => this.events.trigger("change"), 150);
	}

	/** Starts what you usually start around now, with Undo. */
	async startUsual() {
		const u = await this.usualNow();
		if (!u) {
			new Notice("Nothing you usually start around now.");
			return;
		}
		await this.startPath(u.path, 0, { undo: true });
	}

	/** How long what runs usually runs (that exact path, the last six weeks). */
	private async runUsual(run: DayEntry): Promise<UsualLength | null> {
		const key = `${run.id}|${run.shown}`;
		if (this.usualRun?.key === key) return this.usualRun.u;
		const [past, today] = await Promise.all([this.pastDays().catch(() => [] as Day[]), this.store.day(run.date).catch(() => null)]);
		const u = usualLength(today ? [...past, today] : past, run.shown);
		this.usualRun = { key, u };
		return u;
	}

	/** The moment what runs would end if it ran its usual length, when that has passed. */
	usualStop(): Date | null {
		const run = this.running;
		if (!run || this.usualRun?.key !== `${run.id}|${run.shown}`) return null;
		const m = usualEnd(this.usualRun.u, this.elapsed(run) / 60000);
		if (m === null) return null;
		const [y, mo, d] = run.date.split("-").map(Number);
		return new Date(y, mo - 1, d, 0, run.start + m);
	}

	/**
	 * Each minute: has what runs gone on longer than it ever does? The status bar dot shows it. For a run started
	 * here, once, a notice asks the phone's "Still on …?": stop it where it usually ends, or keep it.
	 */
	private async checkLong() {
		const run = this.running;
		if (!run) {
			this.runLong = false;
			return;
		}
		const u = await this.runUsual(run);
		const ran = this.elapsed(run) / 60000;
		// Off the clock (Sleep): a long night is the point, so never "Still on Sleep?".
		const long = !!u && ran >= longAfter(u) && !isOffEntry(run, this.store.rowMap());
		if (long !== this.runLong) {
			this.runLong = long;
			this.statusEl.toggleClass("is-long", long);
			this.events.trigger("long");
		}
		if (!long || !u || run.device !== this.store.device || this.longAsked.has(run.id) || ran - longAfter(u) > 10) return;
		this.longAsked.add(run.id);
		const at = this.usualStop();
		const same = (fn: () => void) => () => { if (this.running?.id === run.id) fn(); };
		this.notes.show(
			`Still on ${run.shown}? It ${lengthWords(u)}.`,
			[
				...(at ? [{ label: `Stop at ${hhmm(minuteOf(at))}`, run: same(() => void this.stopNow(at)) }] : []),
				{ label: "Stop now", run: same(() => void this.stopNow()) },
				{ label: "Keep", run: () => undefined },
			],
			10 * 60000,
		);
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
		this.notes.show(
			`${what === "Away" ? "Away" : "Obsidian was closed"} ${duration((toMs - fromMs) / 60000)} while ${run.shown} ran.`,
			[
				{ label: `Stop at ${hhmm(minuteOf(from))}`, run: () => { if (this.running?.id === run.id) void this.stopNow(from); } },
				{ label: "Keep", run: () => undefined },
			],
			10 * 60000,
		);
	}

	/** At start: a timer of this device ran on while Obsidian was closed for a while. */
	private checkClosedWhileRunning() {
		const raw = this.app.loadLocalStorage(ALIVE_KEY) as string | null;
		const alive = raw ? Number(raw) : 0;
		if (alive > 0 && Date.now() - alive > AWAY_MS) this.cameBack(alive, Date.now(), "Closed");
	}

	// ------------------------------------------------------------ Nothing tracked

	/** Key, click, scroll, touch and focus in a window's document mark the person as here. Cheap: a time only. */
	private watchActivity(doc: Document) {
		const seen = () => {
			this.lastActive = Date.now();
		};
		this.registerDomEvent(doc, "keydown", seen, { capture: true, passive: true });
		this.registerDomEvent(doc, "pointerdown", seen, { capture: true, passive: true });
		this.registerDomEvent(doc, "wheel", seen, { capture: true, passive: true });
		this.registerDomEvent(doc, "touchstart", seen, { capture: true, passive: true });
		this.registerDomEvent(doc, "focusin", seen, { capture: true, passive: true });
		// A moving mouse counts too, at most every 15 seconds.
		this.registerDomEvent(doc, "pointermove", () => { if (Date.now() - this.lastActive > 15000) seen(); }, { passive: true });
		const win = doc.defaultView;
		if (win) this.registerDomEvent(win, "focus", seen);
	}

	private endNudge() {
		if (!this.nudgeLive) return;
		this.nudgeLive.notice.hide();
		this.nudgeLive = null;
	}

	/**
	 * Every half minute: may "Nothing tracked since 14:10." show? Cheap facts first (no file read); only when they
	 * all say yes are today's note (written by the phone too) and the past weeks read. Never throws.
	 */
	private async checkNudge() {
		const now = Date.now();
		// The check itself missed many minutes: the computer slept. That is away, not untracked time.
		if (this.nudgeLastCheck && now - this.nudgeLastCheck > AWAY_MS) {
			this.lastActive = 0;
			this.idleFrom = now;
		}
		this.nudgeLastCheck = now;
		if (!this.ready || this.nudgeBusy || Platform.isMobile) return;
		this.nudgeBusy = true;
		try {
			await this.chimeIfIgnored(now);
			const date = this.store.nowPoint().date;
			const minute = this.store.nowPoint().minute;
			const facts: NudgeFacts = {
				now,
				mode: this.prefs.nudge,
				after: this.prefs.nudgeAfter,
				running: !!this.running,
				everTracked: true,
				lastActive: this.lastActive,
				idleSince: this.idleFrom,
				lastShown: this.nudgeLast,
				snoozeUntil: this.prefs.nudgeSnooze,
				dayOff: this.isDayOff(date),
				awake: isAwakeAt(this.store.shared, date, minute),
				otherNotice: !!this.notes.current() || !!this.nudgeLive,
			};
			if (nudgeDue(facts) !== "show") return;
			// Now the truth from the vault: a timer started on the phone, the last entry's end, ever tracked at all.
			const running = await this.store.running().catch(() => null);
			if (running) {
				this.running = running;
				this.refreshSoon();
				return;
			}
			const day = await this.store.day(date).catch(() => null);
			const past = await this.pastDays().catch(() => [] as Day[]);
			const entries = day?.entries ?? [];
			const lastEnd = entries.reduce((m, e) => Math.max(m, e.until), -1);
			const [y, mo, d] = date.split("-").map(Number);
			const lastEndMs = lastEnd >= 0 ? new Date(y, mo - 1, d, 0, Math.min(lastEnd, DAY)).getTime() : 0;
			const full: NudgeFacts = { ...facts, everTracked: entries.length > 0 || past.some((x) => x.entries.length > 0), idleSince: Math.max(this.idleFrom, lastEndMs) };
			if (nudgeDue(full) !== "show") return;
			const suggestion = day ? await this.nudgeSuggestion(day, past).catch(() => null) : null;
			const sinceMs = lastEndMs > 0 ? lastEndMs : this.idleFrom;
			const phrase = pickPhrase({ since: minuteOf(new Date(sinceMs)), idle: (now - full.idleSince) / 60000, today: day?.total ?? 0, suggestion }, this.prefs.nudgeRecent, this.prefs.nudgePlain);
			this.showNudge(phrase.text, suggestion);
			this.prefs.nudgeRecent = remember(this.prefs.nudgeRecent, phrase.index);
			await this.savePrefs();
		} catch {
			// A vault read failed: no reminder this time, never an error.
		} finally {
			this.nudgeBusy = false;
		}
	}

	/** What the Start button offers: the plan block now, then a day goal still open, then the usual habit now. */
	private async nudgeSuggestion(day: Day, past: Day[]): Promise<Suggestion | null> {
		const now = this.store.nowPoint();
		const rows = this.store.rowMap();
		const today = await this.planNow();
		const at = planAt(today.plan, today.now.minute);
		const planned = at && !at.item.done && (at.now || at.item.start - today.now.minute <= 15) ? { path: at.item.path, start: at.item.start } : null;
		const wk = weekStartOf(now.date, this.weekStart()), mo = monthStartOf(now.date);
		const goals = goalsProgress(rows, day, [...past.filter((x) => x.date >= wk), day], [...past.filter((x) => x.date >= mo), day], { off: this.isDayOff, weekStart: this.weekStart() })
			.filter((g) => g.goal.atLeast && g.goal.per === "day" && !g.reached && !rows.get(g.path.toLowerCase())?.archived)
			.map((g) => ({ path: g.path, left: g.target - g.done }));
		const slot = dueSlot(learnUsual(past, now.date, rows), now.minute, day, null);
		const usual = slot ? { path: slot.path, why: `usually ${hhmm(slot.minute)}` } : null;
		return pickSuggestion({ planned, goals, usual });
	}

	private showNudge(text: string, s: Suggestion | null) {
		const off = async () => {
			const was = this.prefs.nudge;
			this.prefs.nudge = "off";
			await this.savePrefs();
			this.settingTab.update();
			this.notes.show("Reminders off. Settings › Hours › Reminders turns them on again.", [{ label: "Undo", run: () => void this.setNudgeMode(was) }], 8000);
		};
		const notice = this.notes.show(
			text,
			[
				...(s ? [{ label: `Start ${s.path}`, run: () => void this.startPath(s.path, 0, { undo: true }) }] : []),
				{ label: "Switch…", run: () => this.pick() },
				{ label: "Not now (1h)", run: () => void this.snoozeNudge(60) },
				{ label: "Turn off", run: () => void off() },
			],
			NUDGE_SHOWS_MS,
		);
		this.nudgeLive = { notice, at: Date.now(), played: false };
		this.nudgeLast = Date.now();
	}

	async setNudgeMode(mode: NudgePrefs["nudge"]) {
		this.prefs.nudge = mode;
		await this.savePrefs();
		this.settingTab.update();
	}

	private async snoozeNudge(minutes: number) {
		this.prefs.nudgeSnooze = Date.now() + minutes * 60000;
		await this.savePrefs();
	}

	/** The one soft sound, when the notice has been left alone long enough. Then it is done: no loop. */
	private async chimeIfIgnored(now: number) {
		const live = this.nudgeLive;
		if (!live) return;
		const stillShowing = this.notes.current()?.notice === live.notice;
		if (!stillShowing) {
			this.nudgeLive = null;
			return;
		}
		if (!soundDue({ now, mode: this.prefs.nudge, shownAt: live.at, soundAfter: this.prefs.nudgeSoundAfter, stillShowing, played: live.played, running: !!this.running })) return;
		// Last look at the vault: the phone may have started a timer since.
		if (await this.store.running().catch(() => null)) return this.endNudge();
		live.played = true;
		playChime(this.prefs.nudgeVolume);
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
		// Alongside: it runs with what runs, kept on this device until it stops.
		if (isAlongside(path, this.store.rowMap())) return this.startAlongside(path, ago, o);
		const before = this.startedAt;
		this.reflecting = null;
		const at = ago > 0 ? new Date(Date.now() - ago * 60000) : new Date();
		try {
			const r = await this.store.start(path, at);
			this.startedAt = ago > 0 ? null : { id: r.entry.id, ms: at.getTime() };
			if (r.ended) this.maybeReflect(r.ended, before);
			void this.flushAlongside();
			if (o.undo) this.undoNotice(r.ended ? `Switched to ${r.entry.path}.` : `Started ${r.entry.path}.`, () => this.undoSwitch(r, before));
		} catch (e) {
			new Notice(`Could not start: ${e instanceof Error ? e.message : String(e)}`);
		}
		this.changed();
	}

	/**
	 * "Switched to School/Math. Undo" for a few seconds. `more` adds a second button (like Edit) before Undo.
	 */
	undoNotice(text: string, undo: () => Promise<unknown>, more?: { label: string; go: () => void }) {
		const back = () => void undo().catch((e) => new Notice(`Could not undo: ${e instanceof Error ? e.message : String(e)}`)).finally(() => this.changed());
		this.notes.show(text, [...(more ? [{ label: more.label, run: more.go }] : []), { label: "Undo", run: back }], 8000);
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

	/** Starts an alongside path: what runs keeps running. */
	async startAlongside(path: string, ago = 0, o: { undo?: boolean } = {}) {
		const clean = cleanPath(path);
		if (findRun(this.prefs.alongRuns, clean)) {
			new Notice(`${clean} runs already.`);
			return;
		}
		const at = new Date(Date.now() - Math.max(0, ago) * 60000);
		const run: AlongRun = { path: clean, date: ymd(at), start: minuteOf(at) };
		this.prefs.alongRuns = [...this.prefs.alongRuns, run];
		await this.savePrefs();
		this.changed();
		if (o.undo)
			this.undoNotice(`Started ${clean} alongside.`, async () => {
				this.prefs.alongRuns = this.prefs.alongRuns.filter((r) => r !== run && keyOf(r.path) !== keyOf(clean));
				await this.savePrefs();
			});
	}

	/** Stops one alongside path: its entry is written with its own end (or waits for the run before it). */
	async stopAlongside(path: string) {
		const run = findRun(this.prefs.alongRuns, path);
		if (!run) return;
		const now = this.store.nowPoint();
		this.prefs.alongRuns = this.prefs.alongRuns.filter((r) => r !== run);
		const done = stopRun(run, now.date, now.minute, minKeep(this.store.shared));
		if (done) this.prefs.alongDone = [...this.prefs.alongDone, done];
		await this.savePrefs();
		await this.flushAlongside();
		new Notice(done ? `Stopped ${run.path} · ${duration(done.end - done.start)}.` : `Stopped ${run.path}. Too short to keep.`);
		this.changed();
	}

	/** Writes finished alongside runs that may go in the notes now. */
	async flushAlongside() {
		if (!this.prefs.alongDone.length) return;
		const run = await this.store.running().catch(() => null);
		const left: AlongDone[] = [];
		for (const d of this.prefs.alongDone) {
			if (!writable(d, run?.date ?? null, run?.start ?? null)) {
				left.push(d);
				continue;
			}
			try {
				await this.store.add(d.date, { start: d.start, end: d.end, path: d.path, rating: null, note: "" });
			} catch {
				left.push(d);
			}
		}
		if (left.length === this.prefs.alongDone.length) return;
		this.prefs.alongDone = left;
		await this.savePrefs();
	}

	// ------------------------------------------------------------ Learned setup

	/**
	 * The one setup offer for today, or null, by every rule of learned.ts. Shown in Rate the day. `day` is the day
	 * being rated, `missed` its plan blocks that were missed (for Counts for). Keeps the memory and writes the shared
	 * `offer-shown`, so the phone shows none the same day.
	 */
	async setupOffer(day: Day | null, missed: MissedBlock[]): Promise<SetupOffer | null> {
		const store = this.store;
		const s = store.shared;
		const today = store.today();
		const rows = store.rowMap();
		const history = await store.calendarDays(addDays(today, -READ_DAYS), today).catch(() => [] as Day[]);
		// The floor offer looks at the paths with daily tasks and the one thing's path (the phone: the path page open).
		const focus = (await oneThingOn(this, today).catch(() => null))?.path || null;
		const clock = { isOff: (p: string) => isOffPath(p, rows), isSet: (p: string) => typeof rows.get(keyOf(p))?.offClock === "boolean" };
		const off = (p: string) => clock.isOff(p);
		const cands = candidates({ today, days: history, s, rows, clock, shortGone: this.prefs.shortGone, missed, reviewDay: day, weekStart: weekStartDay(s), alongside: (p) => isAlongside(p, rows), extra: pyramidEvidence({ today, tasks: store.tasks, rows, weekStart: weekStartDay(s), offClock: off, declined: (id) => hasDeclined(s, id), focus }) });
		const pk = pick(this.prefs.learned, cands, {
			date: today,
			trackedDays: trackedDays(history, s, today, off),
			firstUse: firstUse(history, today),
			tipsOn: this.prefs.setupTips,
			learnFrom: s.learnFrom,
			shift: shift(history, s, today, off),
			elsewhere: shownElsewhere(s, this.prefs.learned, today),
			lowDay: false,
		}, (id) => hasDeclined(s, id));
		this.prefs.learned = pk.memory;
		await this.savePrefs();
		let declined = s.declinedOffers;
		for (const d of pk.decline) declined = declineOffer(declined, d);
		if (declined !== s.declinedOffers) await store.setSetting("declinedOffers", declined);
		if (pk.offer && s.offerShown !== today) await store.setSetting("offerShown", today);
		return pk.offer;
	}

	/** The answer to a setup offer. Yes sets it and hands back its Undo (an Undo then is a strong No); Not now is a No, here and on the phone. */
	async answerOffer(o: SetupOffer, yes: boolean): Promise<(() => Promise<void>) | null> {
		const store = this.store;
		const today = store.today();
		if (!yes) {
			this.prefs.learned = answer(this.prefs.learned, o.id, NO, today);
			await this.savePrefs();
			await store.setSetting("declinedOffers", declineOffer(store.shared.declinedOffers, o.id));
			return null;
		}
		this.prefs.learned = answer(this.prefs.learned, o.id, YES, today);
		await this.savePrefs();
		const path = o.path ?? "";
		const before = path ? { ...store.row(path), path: store.row(path).path || path } : null;
		const shared = { ...store.shared, awakeDays: { ...store.shared.awakeDays }, daysOff: [...store.shared.daysOff] };
		switch (o.kind) {
			case OFF_CLOCK_KIND:
				await store.saveRow({ ...before!, offClock: true });
				break;
			case ASK_KIND:
				await store.saveRow({ ...before!, ask: true });
				break;
			case GOAL_KIND:
				await store.saveRow({ ...before!, goal: o.value ?? "" });
				break;
			case ALONGSIDE_KIND:
				await store.saveRow({ ...before!, alongside: true });
				break;
			case COUNTS_FOR:
				await store.saveRow({ ...before!, countsFor: [...(before!.countsFor ?? []), o.target ?? ""].filter(Boolean) });
				break;
			case DAYS_OFF:
				await store.addDaysOff(addDays(today, 1), o.target ?? today);
				break;
			case DAILY_TASK_KIND:
				await store.editSharedText((t) => setTask(t, taskFor(o)));
				break;
			case FLOOR_KIND:
				await store.saveRow({ ...before!, goal: o.target ?? "" });
				break;
			default: {
				const set = acceptSetting(o, store.shared);
				for (const [k, v] of Object.entries(set ?? {})) await store.setSetting(k as keyof Shared, v as never);
			}
		}
		this.changed();
		return async () => {
			this.prefs.learned = answer(this.prefs.learned, o.id, REMOVED, today);
			await this.savePrefs();
			if (o.kind === DAILY_TASK_KIND) await store.editSharedText((t) => removeTask(t, taskFor(o).name));
			else if (before) await store.saveRow(before);
			else
				for (const k of ["awake", "awakeDays", "minEntry", "breakAfter", "dayStarts", "learnFrom", "daysOff"] as const)
					if (JSON.stringify(store.shared[k]) !== JSON.stringify(shared[k])) await store.setSetting(k, shared[k] as never);
			await store.setSetting("declinedOffers", declineOffer(store.shared.declinedOffers, o.id));
			this.changed();
		};
	}

	/** Fresh start: learning starts over from today (the time log is never touched). Undo for a day. */
	async freshStart() {
		const s = this.store.shared;
		this.prefs.freshWas = s.learnFrom;
		this.prefs.freshSetAt = Date.now();
		await this.savePrefs();
		await this.store.setSetting("learnFrom", this.store.today());
		this.changed();
	}

	async undoFreshStart() {
		if (!canUndoFresh(this.prefs.freshSetAt, Date.now())) return;
		await this.store.setSetting("learnFrom", this.prefs.freshWas);
		this.prefs.freshSetAt = 0;
		await this.savePrefs();
		this.changed();
	}

	/** Stop for alongside paths: the one running, or a picker when there are more. */
	async pickStopAlongside() {
		const runs = this.prefs.alongRuns;
		if (runs.length === 1) return this.stopAlongside(runs[0].path);
		const now = this.store.nowPoint();
		const path = await pickOne(this.app, { placeholder: "Stop which one?", enter: "stop it", choices: runs.map((r) => ({ label: r.path, detail: duration(runMinutes(r, now.date, now.minute)), value: r.path })) });
		if (path) await this.stopAlongside(path);
	}

	async stopNow(at?: Date) {
		const before = this.startedAt;
		try {
			const ended = await this.store.stop(at);
			void this.flushAlongside();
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
		// Which day it is on, unless today: from Review or a block it could be any day.
		const today = this.store.today();
		const on = e.date === today ? "" : ` · ${dayName(e.date, today)}`;
		const ok = await confirm(this.app, { title: "Delete entry?", body: `${e.shown} · ${rangeText(e)} · ${duration(e.min)}${on}`, ok: "Delete", warning: true });
		if (ok !== "ok") return false;
		try {
			const was = await this.store.remove(e.date, e.id);
			// A very short entry deleted by hand: evidence for "Keep 2 min and up?".
			if (!e.running && e.min < MIN_ENTRY_SHORT) {
				this.prefs.shortGone = [...this.prefs.shortGone, e.date].slice(-60);
				void this.savePrefs();
			}
			this.changed();
			// The exact line back, in the file it was in (an archive entry back in its "Imported from" file).
			const day = dayName(e.date, today);
			this.undoNotice(`Deleted ${e.shown} ${rangeText(e)}${!on ? "" : day === "yesterday" ? " yesterday" : ` on ${day}`}.`, () => (was ? this.store.undo(was) : this.store.restore(e)));
		} catch (x) {
			new Notice(`Could not delete: ${x instanceof Error ? x.message : String(x)}`);
			return false;
		}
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
		const e = (await this.store.calendarDay(date)).entries.find((x) => x.id === id);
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
	async openDayNote(date: string = this.store.today()) {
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
		const today = this.store.today();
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

	/** A fix under way: what its one Undo needs (see putBack). */
	private fix(): Fix {
		return { was: [], added: [], closed: new Set() };
	}

	/** An edit inside a fix, kept for its Undo. An end set on a running entry: this fix stopped it. */
	private async fixEdit(f: Fix, date: string, id: string, change: Edit) {
		const w = await this.store.edit(date, id, change);
		const k = `${date}|${id}`;
		if (!f.was.some((x) => `${x.date}|${x.id}` === k)) f.was.push(w);
		if (w.entry.end === null && change.end !== undefined && change.end !== null) f.closed.add(k);
	}

	/** A removal inside a fix, kept for its Undo. */
	private async fixRemove(f: Fix, date: string, id: string) {
		const w = await this.store.remove(date, id);
		const k = `${date}|${id}`;
		if (w && !f.was.some((x) => `${x.date}|${x.id}` === k)) f.was.push(w);
	}

	/**
	 * Puts entries back the way they were before a fix: each one's own line, byte for byte, in the file it was
	 * in; entries the fix added go. An entry that ran before the fix and has stopped since runs again only when
	 * the fix itself stopped it (as the phone's revertMany with reopen): Undo never restarts a timer you stopped
	 * after. The Undo of every change that touches more than one entry.
	 */
	private async putBack(f: Fix) {
		for (const a of f.added) await this.store.remove(a.date, a.id);
		for (const w of f.was) {
			const k = `${w.date}|${w.id}`;
			let end: number | null | undefined;
			if (w.entry.end === null && !f.closed.has(k)) {
				const now = (await this.store.calendarDay(w.date)).entries.find((x) => x.id === w.id);
				if (now && now.end !== null) end = now.end;
			}
			await this.store.undo(w, end !== undefined ? { end } : {});
		}
	}

	/** The entry as it is in the vault now (a picked or shown copy may be old), or null when it is gone. */
	private async fresh(e: DayEntry): Promise<DayEntry | null> {
		return (await this.store.calendarDay(e.date)).entries.find((x) => x.id === e.id) ?? null;
	}

	private async applyTrim(f: Fix, t: Trim): Promise<void> {
		const o = t.other;
		switch (t.kind) {
			case "end": await this.fixEdit(f, o.date, o.id, { end: t.end }); return;
			case "start": await this.fixEdit(f, o.date, o.id, { start: t.start }); return;
			case "remove": await this.fixRemove(f, o.date, o.id); return;
			case "cut":
				await this.fixEdit(f, o.date, o.id, { end: t.cutFrom });
				f.added.push(await this.store.add(o.date, { start: t.cutTo, end: o.end ?? o.until, path: o.path, rating: o.rating, note: o.note }));
		}
	}

	/** An overlap fixed by keeping one entry whole: the other gives way. With Undo. */
	async keepOverlap(keep: DayEntry, other: DayEntry) {
		const trims = keepTrims(keep, other);
		if (!trims.length) return;
		const f = this.fix();
		try {
			for (const t of trims) await this.applyTrim(f, t);
		} catch (e) {
			new Notice(`Could not fix: ${e instanceof Error ? e.message : String(e)}`);
		}
		this.changed();
		this.undoNotice(`Kept ${keep.shown} whole.`, () => this.putBack(f));
	}

	/** Joins two entries as joinOf says, inside a fix. False (and nothing changed) when it is refused. */
	private async applyJoin(f: Fix, j: Joined): Promise<boolean> {
		if (j.blocker) return false;
		const change: Edit = { start: j.start, rating: j.rating, note: j.note };
		// The running one stays running: no end is written on it.
		if (j.end !== null) change.end = j.end;
		await this.fixEdit(f, j.keep.date, j.keep.id, change);
		await this.fixRemove(f, j.drop.date, j.drop.id);
		return true;
	}

	/** Two overlapping entries made one (see joinOf): the running one stays, else the earlier. With Undo. */
	async joinOverlap(a: DayEntry, b: DayEntry) {
		const [fa, fb] = [await this.fresh(a), await this.fresh(b)];
		if (!fa || !fb) {
			new Notice("Not joined: one of them is gone.");
			return;
		}
		const j = joinOf(fa, fb, (await this.store.calendarDay(fa.date)).entries);
		const no = joinRefusal(j);
		if (no) {
			new Notice(no);
			return;
		}
		const f = this.fix();
		try {
			await this.applyJoin(f, j);
		} catch (e) {
			new Notice(`Could not join: ${e instanceof Error ? e.message : String(e)}`);
		}
		this.changed();
		this.undoNotice(`Joined into ${j.keep.shown}.`, () => this.putBack(f));
	}

	/** An edge dragged on the day bar. A shared edge moves the neighbour too. With Undo. */
	async dragEdge(e: DayEntry, edge: Edge, minute: number, partner: DayEntry | null) {
		const f = this.fix();
		try {
			if (edge === "start") {
				if (partner) await this.fixEdit(f, partner.date, partner.id, { end: minute });
				await this.fixEdit(f, e.date, e.id, { start: minute });
			} else {
				await this.fixEdit(f, e.date, e.id, { end: minute });
				if (partner) await this.fixEdit(f, partner.date, partner.id, { start: minute });
			}
		} catch (x) {
			new Notice(`Could not change: ${x instanceof Error ? x.message : String(x)}`);
		}
		if (this.startedAt?.id === e.id && edge === "start") this.startedAt = null;
		this.changed();
		const s = edge === "start" ? minute : e.start, t = edge === "end" ? minute : e.until;
		this.undoNotice(`${e.shown} ${hhmm(s)} – ${e.running && edge === "start" ? "now" : hhmm(t % DAY)}.`, () => this.putBack(f));
	}

	/**
	 * Moves many entries by the same minutes ("Move earlier or later"), as the phone's bulk shift: each keeps its
	 * length, none leaves its day, none goes past now. Each entry is read fresh just before its move (a pick
	 * may be old). One Undo puts them all back.
	 */
	async shiftMany(list: DayEntry[], by: number) {
		const now = this.store.nowPoint();
		const f = this.fix();
		let skipped = 0;
		try {
			for (const picked of list) {
				const e = await this.fresh(picked);
				const c = e ? shiftEdit(e, by, now.date, now.minute) : null;
				if (!e || !c) {
					skipped++;
					continue;
				}
				await this.fixEdit(f, e.date, e.id, c);
				if (this.startedAt?.id === e.id) this.startedAt = null;
			}
		} catch (x) {
			new Notice(`Could not move: ${x instanceof Error ? x.message : String(x)}`);
		}
		this.changed();
		if (f.was.length) this.undoNotice(`${shiftWords(f.was.length, by, skipped)}.`, () => this.putBack(f));
		else new Notice(`${shiftWords(0, by, skipped)}: it would leave the day or pass now.`);
	}

	/** One change to many entries (path, rating, a tag), with one Undo. Each is read fresh before its change. */
	async changeMany(list: DayEntry[], change: (e: DayEntry) => Edit, words: string) {
		const f = this.fix();
		try {
			for (const picked of list) {
				const e = await this.fresh(picked);
				if (e) await this.fixEdit(f, e.date, e.id, change(e));
			}
		} catch (x) {
			new Notice(`Could not change: ${x instanceof Error ? x.message : String(x)}`);
		}
		this.changed();
		if (f.was.length) this.undoNotice(words, () => this.putBack(f));
	}

	/** Deletes many entries (asked once before), with one Undo that brings them all back. */
	async deleteMany(list: DayEntry[]) {
		const f = this.fix();
		try {
			for (const e of list) await this.fixRemove(f, e.date, e.id);
		} catch (x) {
			new Notice(`Could not delete: ${x instanceof Error ? x.message : String(x)}`);
		}
		this.selection.clear();
		this.changed();
		const n = f.was.length;
		if (n) this.undoNotice(n === 1 ? `Deleted ${list.find((e) => e.id === f.was[0].id)?.shown ?? "1 entry"}.` : `Deleted ${n} entries.`, () => this.putBack(f));
	}

	/** Joins every pair of entries that is one stretch tracked twice, with one Undo. */
	async joinAll(list: Overlap[]) {
		const f = this.fix();
		const seen = new Set<string>();
		let n = 0, refused = 0;
		try {
			for (const o of list.filter(samePath)) {
				// An entry already joined into another this round is left for the next look.
				if (seen.has(o.a.id) || seen.has(o.b.id)) continue;
				const [a, b] = [await this.fresh(o.a), await this.fresh(o.b)];
				if (!a || !b) continue;
				if (!(await this.applyJoin(f, joinOf(a, b, (await this.store.calendarDay(a.date)).entries)))) {
					refused++;
					continue;
				}
				seen.add(o.a.id);
				seen.add(o.b.id);
				n++;
			}
		} catch (x) {
			new Notice(`Could not join: ${x instanceof Error ? x.message : String(x)}`);
		}
		this.changed();
		const left = refused ? ` ${refused} left: another entry starts inside.` : "";
		if (n) this.undoNotice((n === 1 ? "Joined 1 pair tracked twice." : `Joined ${n} pairs tracked twice.`) + left, () => this.putBack(f));
		else if (refused) new Notice(`Nothing joined: another entry starts inside${refused === 1 ? " that stretch" : " each stretch"}.`);
	}

	/** The Review in front, for its commands. */
	activeReview(): ReviewView | null {
		const v = this.app.workspace.getActiveViewOfType(ReviewView);
		return v ?? null;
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
		const anchor = this.anchorOf(ctx);
		await this.insertPick(editor, ctx, { kind: span, label: span, aux: "", date: anchor }, false);
	}

	/** The note's date when it is a daily note, else today. */
	anchorOf(ctx: MarkdownView | MarkdownFileInfo | null): string {
		return (ctx?.file && this.store.dateOf(ctx.file.path)) || this.store.today();
	}

	/**
	 * Writes what "Insert hours…" picked where the cursor is: a live ```hours``` block, or the plain summary (with
	 * the days it was done on, each linked, for a path, a tag or a search).
	 */
	async insertPick(editor: Editor, ctx: MarkdownView | MarkdownFileInfo, p: InsertPick, live: boolean) {
		if (live) {
			putBlock(editor, blockSource(p));
			return;
		}
		const today = this.store.today();
		const ws = this.weekStart();
		const span = spanOf(p, today, ws);
		let days = span ? await this.store.days(span[0], span[1]) : await this.allDays();
		const keep = keepFor(p, today);
		if (keep) days = days.map((d) => filterDay(d, keep)).filter((d) => d.entries.length);
		const month = p.kind === "month";
		const goals = keep ? [] : this.store.rows.filter((r) => !r.archived).flatMap((r) => {
			const g = parseGoal(r.goal);
			return g && (g.per !== "month" || month) ? [{ path: r.path, goal: g }] : [];
		});
		let text = summaryMarkdown(days, { title: summaryTitle(p, today, ws), ratings: this.store.shared.rating !== "off", goals, today, weekStart: ws, off: this.isDayOff, step: roundStep(this.store.shared, "export"), rows: this.store.rowMap() });
		if (keep) text = withDays(text, dayLines(days, (d) => this.dayLink(d, ctx.file?.path ?? "")));
		putBlock(editor, text);
	}

	/** A link to a date's daily note, in the vault's own link style when the note is there. */
	dayLink(date: string, from: string): string {
		const path = this.store.dailyPathFor(date);
		const file = this.app.vault.getFileByPath(path);
		if (file) return this.app.fileManager.generateMarkdownLink(file, from);
		return `[[${path.replace(/\.md$/, "")}|${date}]]`;
	}

	/** Every tracked day, for searches over all time. */
	async allDays(): Promise<Day[]> {
		const store = this.store;
		const now = store.nowPoint();
		// Kept while no file changed and the minute is the same (what runs counts up to now).
		const key = `${store.logStamp()}\n${now.date} ${now.minute}\n${store.rows.length}\n${store.rows.map((r) => r.offClock ?? "").join()}`;
		if (this.allDaysCache?.key === key) return [...this.allDaysCache.days];
		// Archives too, each entry once; every file parsed once while it stays the same (see everyEntry).
		const entries = await store.everyEntry();
		const dates = [...new Set(entries.map((e) => e.date))].sort();
		const rows = store.rowMap();
		const days = buildDays(dates, { entries, aliases: store.aliases, now, offPath: (p) => isOffPath(p, rows) });
		this.allDaysCache = { key, days };
		return [...days];
	}

	/** Opens Review on one path's entries, for the range it shows. */
	async reviewPath(path: string) {
		await this.openReview();
		const v = this.app.workspace.getLeavesOfType(REVIEW_VIEW)[0]?.view;
		if (v instanceof ReviewView) v.showPath(path);
	}

	/** Archive hides a path from the picker and keeps its history; Undo puts it back. */
	async archivePath(path: string, archived: boolean) {
		const before = this.store.row(path);
		await this.store.saveRow({ ...before, archived });
		this.changed();
		this.undoNotice(archived ? `Archived ${path}. It is out of the picker.` : `${path} is in the picker again.`, async () => {
			await this.store.saveRow({ ...this.store.row(path), archived: before.archived });
			// Settings' Paths list shows the archive state too: redraw it, or its button stays on the undone state.
			this.settingTab.update();
		});
	}

	/** Sets a path Off the clock (fills the day, never counts) or back to counting, with Undo. */
	/** "Counts for": plan blocks this path also fills. An omni picker of paths; choosing one adds or removes it. */
	async setCountsFor(path: string) {
		const row = this.store.row(path);
		const have = row.countsFor ?? [];
		const others = this.store.knownPaths().filter((p) => keyOf(p) !== keyOf(path));
		const choices: Choice<string>[] = [
			...have.map((p) => ({ label: p, detail: "Counts now. Choose to stop", value: p })),
			...others.filter((p) => !have.some((h) => keyOf(h) === keyOf(p))).map((p) => ({ label: p, value: p })),
		];
		const to = await pickOne(this.app, { placeholder: `${path} counts for which plan block?`, choices, enter: "add or remove", typed: (q) => (cleanPath(q) && !choices.some((c) => keyOf(c.value) === keyOf(q)) ? { label: cleanPath(q), detail: "New", value: cleanPath(q) } : null) });
		if (!to) return;
		const on = !have.some((h) => keyOf(h) === keyOf(to));
		const next = on ? [...have, cleanPath(to)] : have.filter((h) => keyOf(h) !== keyOf(to));
		await this.store.saveRow({ ...row, path: row.path || path, countsFor: next });
		this.changed();
		this.undoNotice(on ? `${leafOf(path)} counts for ${to} now.` : `${leafOf(path)} no longer counts for ${to}.`, async () => {
			await this.store.saveRow({ ...this.store.row(path), countsFor: have });
			this.changed();
		});
	}

	/** "Rate": money per hour for a path (and the paths under it that have none). Money shows only where a rate is set. */
	async setRate(path: string) {
		const row = this.store.row(path);
		const text = await askText(this.app, { title: `Rate for ${path}`, value: rateText(row.rate ?? null), placeholder: "25 an hour. Empty: no rate", ok: "Save" });
		if (text === null) return;
		const rate = text.trim() ? rateOf(text) : null;
		if (text.trim() && rate === null) {
			new Notice("Could not read that rate. Try 25 or 12.5.");
			return;
		}
		await this.store.saveRow({ ...row, path: row.path || path, rate });
		new Notice(rate !== null ? `${path}: ${rateWords(rate)}.` : `No rate for ${path}.`);
		this.changed();
	}

	/** Alongside (runs with others, not an overlap) or Ask (details at stop) on a path's row. */
	async setRowFlag(path: string, flag: "alongside" | "ask", on: boolean) {
		const row = this.store.row(path);
		await this.store.saveRow({ ...row, path: row.path || path, [flag]: on });
		this.changed();
		const words = flag === "alongside" ? (on ? `${leafOf(path)} runs alongside others now: starting it ends nothing.` : `${leafOf(path)} ends what runs again.`) : on ? `${leafOf(path)} asks for details when it stops.` : `${leafOf(path)} asks for details as set in Settings.`;
		this.undoNotice(words, async () => {
			await this.store.saveRow({ ...this.store.row(path), [flag]: !on });
			this.changed();
		});
	}

	async setOffClock(path: string, off: boolean) {
		const before = this.store.row(path);
		await this.store.saveRow({ ...before, offClock: switchFor(path, off, this.store.rowMap()) });
		this.changed();
		this.undoNotice(off ? `${path} is off the clock: it fills the day but never counts.` : `${path} counts again.`, async () => {
			await this.store.saveRow({ ...this.store.row(path), offClock: before.offClock ?? null });
			this.settingTab.update();
		});
	}

	/** Opens Review on one day. */
	async reviewDay(date: string) {
		await this.openReview();
		const v = this.app.workspace.getLeavesOfType(REVIEW_VIEW)[0]?.view;
		if (v instanceof ReviewView) v.showDay(date);
	}

	/** The menu of what runs: on the status bar's right-click. */
	runningMenu(): Menu {
		const m = new Menu();
		const run = this.running;
		if (run) {
			m.addItem((i) => i.setTitle("Stop").setIcon("square").onClick(() => void this.stopNow()));
			const at = this.usualStop();
			if (at) m.addItem((i) => i.setTitle(`Stop at ${hhmm(minuteOf(at))}, its usual end`).setIcon("square-dashed").onClick(() => void this.stopNow(at)));
			m.addItem((i) => i.setTitle("Add note").setIcon("pencil").onClick(() => void this.noteRunning()));
			m.addItem((i) => i.setTitle("Add tag").setIcon("tag").onClick(() => void this.tagRunning()));
			m.addSeparator();
		}
		// Alongside paths: each has its own Stop.
		for (const a of this.prefs.alongRuns) m.addItem((i) => i.setTitle(`Stop ${a.path}`).setIcon("square").onClick(() => void this.stopAlongside(a.path)));
		if (this.prefs.alongRuns.length) m.addSeparator();
		m.addItem((i) => i.setTitle("Open today").setIcon("timer").onClick(() => void this.openToday()));
		return m;
	}

	/**
	 * The status bar dot, as a tiny clock of today: each tracked stretch in its path's colour around a 24-hour
	 * ring, the dot of what runs in the middle.
	 */
	private async drawDayRing(dot: HTMLElement) {
		const day = await this.store.day(this.store.today()).catch(() => null);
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
		const rows = this.store.rowMap();
		// Off the clock (Sleep): no "How was it?" when it ends.
		if (isOffEntry(e, rows)) return;
		// Details (ask-details: stop, or the path's Ask column) ask for a note even when ratings do not.
		const details = askAtStop(detailsModeOf(this.store.shared.askDetails), this.pathAsks(e.shown), false, e.note, e.min) && (ran === null || ran >= 60000);
		if (!details && !worthAsking(e.min, askAfter(this.store.shared.ask), ran)) return;
		// With Today in view, it asks there, under what runs; the floating box is for when it is out of sight.
		const today = this.todayShown();
		if (today) {
			this.reflection.close();
			this.reflecting = e;
			this.reflectingStop = stopped;
			// Your own stop: the keyboard goes to the question, wherever you pressed the key.
			if (stopped) today.askNext();
		} else this.reflection.show(e, stopped);
	}

	/** True when the path, or one above it, has Ask on: it always asks for details when it stops. */
	pathAsks(path: string): boolean {
		const rows = this.store.rowMap();
		return ancestors(path).some((a) => rows.get(keyOf(a))?.ask === true);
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
		const today = this.store.today();
		const off = !this.isDayOff(today);
		await this.store.setDayOff(today, off);
		new Notice(off ? "Today is a day off: no reminders today, here or on your phone." : "Today is a normal day again.");
		this.changed();
	}

	/** Days off from today to a day picked: one range in the shared `days-off`, as the phone's "Until". */
	async daysOffUntil() {
		const today = this.store.today();
		const end = weekEnd(today, this.weekStart());
		const choices: Choice<string>[] = [];
		for (let d = addDays(today, 1); d <= end; d = addDays(d, 1)) choices.push({ label: `Until ${weekdayName(d)}`, detail: d, value: d });
		const next = addDays(end, 7);
		choices.push({ label: "Until the end of next week", detail: next, value: next });
		const to = await pickOne(this.app, {
			placeholder: "Days off until… (or type a date, 2027-01-09)",
			choices,
			enter: "set days off",
			typed: (q) => (isYmd(q) && q >= today ? { label: `Until ${offDayWords(today, q)}`, detail: q, value: q } : null),
		});
		if (!to) return;
		await this.store.addDaysOff(today, to);
		new Notice(`Days off until ${offDayWords(today, to)}: no reminders, here or on your phone.`);
		this.changed();
	}

	/**
	 * Days off quiet reminders: the phone's, and "Nothing tracked" here. So the command shows once there is a
	 * reminder to quiet (another device, or this one's turned on), or to undo a day off set before.
	 */
	canDayOff(): boolean {
		const s = this.store.shared;
		return this.prefs.nudge !== "off" || Object.keys(s.devices).some((d) => cleanDevice(d) !== this.store.device) || this.isDayOff(this.store.today());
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
		if (leaf.view instanceof TodayView) {
			leaf.view.showTab();
			leaf.view.focusStart();
		}
	}

	async openReview() {
		let leaf: WorkspaceLeaf | undefined = this.app.workspace.getLeavesOfType(REVIEW_VIEW)[0];
		if (!leaf) {
			leaf = this.app.workspace.getLeaf("tab");
			await leaf.setViewState({ type: REVIEW_VIEW, active: true });
		}
		await this.app.workspace.revealLeaf(leaf);
		if (leaf.view instanceof ReviewView) leaf.view.focusStart();
	}

	private addCommands() {
		// A short palette: what you repeat or bind a key to. The rest is a button, a menu (Menu key) or a row in Today,
		// Review and Plan today, which Sidebar Jump walks to.
		const whileRunning = (go: () => void) => (checking: boolean) => {
			if (!this.running) return false;
			if (!checking) go();
			return true;
		};
		const whenReady = (go: () => void) => (checking: boolean) => {
			if (!this.ready) return false;
			if (!checking) go();
			return true;
		};
		this.addCommand({ id: "switch", name: "Switch…", callback: () => this.pick() });
		this.addCommand({ id: "stop", name: "Stop", checkCallback: whileRunning(() => void this.stopNow()) });
		this.addCommand({ id: "one-thing", name: "Set the one thing", callback: () => void askOneThing(this, this.store.today()) });
		this.addCommand({ id: "add-daily-task", name: "Add daily task", callback: () => void addDailyTask(this) });
		this.addCommand({ id: "move-path-to-aim", name: "Move a path to an aim", callback: () => void pickPathForAim(this) });
		this.addCommand({
			id: "move-task-to-path",
			name: "Move a daily task to a path",
			checkCallback: (checking) => {
				if (!this.store.tasks.length) return false;
				if (!checking) void moveTask(this);
				return true;
			},
		});
		this.addCommand({
			id: "stop-alongside",
			name: "Stop a path that runs alongside",
			checkCallback: (checking) => {
				if (!this.prefs.alongRuns.length) return false;
				if (!checking) void this.pickStopAlongside();
				return true;
			},
		});
		this.addCommand({ id: "note", name: "Add note", checkCallback: whileRunning(() => void this.noteRunning()) });
		this.addCommand({ id: "tag", name: "Add tag", checkCallback: whileRunning(() => void this.tagRunning()) });
		this.addCommand({ id: "resume", name: "Resume last", checkCallback: (checking) => {
			if (!this.ready || this.running) return false;
			if (!checking) void this.resumeLast();
			return true;
		} });
		this.addCommand({ id: "open-today", name: "Open today", callback: () => void this.openToday() });
		this.addCommand({ id: "open-review", name: "Open review", callback: () => void this.openReview() });
		this.addCommand({ id: "plan-today", name: "Plan today…", callback: () => this.openPlan() });
		this.addCommand({ id: "plan-tomorrow", name: "Plan tomorrow…", callback: () => this.openPlan(null, addDays(this.store.today(), 1)) });
		this.addCommand({ id: "rate-day", name: "Rate the day…", callback: () => this.openRate() });
		// One picker for a day, week or month summary, a path, a tag or a search, as text or a live block.
		this.addCommand({ id: "insert", name: "Insert tracked time…", editorCheckCallback: (checking, editor, ctx) => {
			if (!this.ready) return false;
			if (!checking) new InsertPicker(this.app, this, editor, ctx).open();
			return true;
		} });
		this.addCommand({ id: "find", name: "Find when…", checkCallback: whenReady(() => new FindPicker(this.app, this).open()) });
		// Offered only when they apply, and nothing else reaches them.
		this.addCommand({
			id: "day-off",
			name: "Toggle reminders for today",
			checkCallback: (checking) => {
				if (!this.ready || !this.canDayOff()) return false;
				if (!checking) void this.toggleDayOff();
				return true;
			},
		});
		this.addCommand({
			id: "days-off-until",
			name: "Days off until…",
			checkCallback: (checking) => {
				if (!this.ready || !this.canDayOff()) return false;
				if (!checking) void this.daysOffUntil();
				return true;
			},
		});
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
