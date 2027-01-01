import { goalWords, parseGoal } from "./core/goals";
import { Menu, Notice, Platform, PluginSettingTab, type App, type SettingDefinition, type SettingDefinitionItem } from "obsidian";
import type { KeyName } from "./core/day";
import { cleanDevice } from "./core/doc";
import { templatePath } from "./core/daily";
import { keyOf } from "./core/paths";
import { isOffPath } from "./core/offClock";
import { pathStats, statLine, type PathStat } from "./core/pathStats";
import { AWAKE_DAYS, awakeMinutes, SHARED_PATH, type Shared, type StorageMode, type Weekday } from "./core/shared";
import { cleanDayStart, DAY_START_CHOICES, dayStartWords, startMinute } from "./core/dayStart";
import { DETAILS_MODES, detailsModeOf } from "./core/details";
import { canUndoFresh, freshWords } from "./core/learned";
import { DAY, shownTime } from "./core/time";

const DAY_NAMES: Record<Weekday, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
import { WAITING_PATH } from "./core/store";
import { shownHex } from "./render";
import { addPathItems, renamePath } from "./rows";
import { askText, confirm } from "./ui";
import type HoursPlugin from "./main";
import { memberDesc, otherMembers } from "./obsiFamily";
import { saveSwitcher } from "./winSwitcher";
import { AFTER_CHOICES, SOUND_AFTER_CHOICES } from "./core/nudge";
import { playChime } from "./chime";

const MODES: Record<StorageMode, string> = { "daily-note": "Daily notes", month: "One file per month", year: "One file per year" };
const KEYS: [KeyName, string, string][] = [
	["total", "Total", "Minutes tracked."],
	["untracked", "Not tracked", "Minutes between entries."],
	["good", "Worth it", "Minutes rated Good."],
	["rating", "Rating", "Average rating, weighted by minutes."],
	["paths", "Per path", "Minutes per path, rolled up."],
];
/** Shared settings typed into a text box: written once typing stops. */
const TYPED: (keyof Shared)[] = ["dailyFolder", "dailyFormat", "dailyTemplate", "dailyHeading", "folder", "monthName", "yearName", "keyPrefix"];

export class HoursSettingTab extends PluginSettingTab {
	private timers = new Map<string, { id: number; fn: () => void }>();
	/** Each path's time and last day, read once per visit to Settings (null until read). */
	private stats: Map<string, PathStat> | null = null;
	private statsLoading = false;
	/** Bumped when Settings closes, so a read still running then does not fill the next visit with old numbers. */
	private statsVisit = 0;

	constructor(
		app: App,
		private plugin: HoursPlugin,
	) {
		super(app, plugin);
	}

	private get store() {
		return this.plugin.store;
	}

	/** Runs fn once typing stops. Closing Settings runs it at once, so nothing typed is lost. */
	private later(key: string, ms: number, fn: () => void) {
		window.clearTimeout(this.timers.get(key)?.id);
		const id = window.setTimeout(() => {
			this.timers.delete(key);
			fn();
		}, ms);
		this.timers.set(key, { id, fn });
	}

	private async set<K extends keyof Shared>(field: K, value: Shared[K]) {
		await this.store.setSetting(field, value);
		this.plugin.changed();
	}

	getControlValue(key: string): unknown {
		const s = this.store.shared, p = this.plugin.prefs;
		switch (key) {
			case "device": return p.device;
			case "statusBar": return p.statusBar;
			case "setupTips": return p.setupTips;
			case "syncAfterTimer": return p.syncAfterTimer;
			case "weekStart": return s.weekStart;
			case "reflectSeconds": return String(p.reflectSeconds);
			case "planOpensIn": return p.planOpensIn;
			case "nudge": return p.nudge;
			case "nudgeAfter": return String(p.nudgeAfter);
			case "nudgeSoundAfter": return String(p.nudgeSoundAfter);
			case "nudgeVolume": return p.nudgeVolume;
			case "nudgePlain": return p.nudgePlain;
			case "rateAt": return s.rateAt;
			case "askMode": return s.ask.startsWith("over-") ? "over" : s.ask;
			case "askMin": return Number(/\d+/.exec(s.ask)?.[0] ?? 10);
			case "keyDepth": return String(s.keyDepth);
			case "rounding": return String(s.rounding);
			case "dayStarts": return DAY_START_CHOICES.includes(s.dayStarts) ? s.dayStarts : "own";
			case "breakAfter": return String(s.breakAfter || "off");
			case "minEntry": return String(s.minEntry);
			case "askDetails": return detailsModeOf(s.askDetails);
		}
		if (key.startsWith("awake.")) return s.awakeDays[key.slice(6) as Weekday] ?? "";
		if (key.startsWith("key.")) return s.keys.includes(key.slice(4) as KeyName);
		return (s as unknown as Record<string, unknown>)[key];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const p = this.plugin.prefs;
		switch (key) {
			case "device":
				this.later(key, 900, () => {
					if (cleanDevice(String(value)) !== p.device) void this.plugin.setDevice(String(value)).then(() => this.update());
				});
				return;
			case "setupTips":
				p.setupTips = value === true;
				await this.plugin.savePrefs();
				return;
			case "statusBar":
				p.statusBar = value === true;
				await this.plugin.savePrefs();
				this.plugin.changed();
				return;
			case "syncAfterTimer":
				p.syncAfterTimer = value === true;
				await this.plugin.savePrefs();
				return;
			case "weekStart":
				await this.set("weekStart", value === "sun" || value === "sat" ? value : "mon");
				return;
			case "reflectSeconds":
				p.reflectSeconds = Number(value) || 30;
				await this.plugin.savePrefs();
				return;
			case "planOpensIn":
				p.planOpensIn = value === "search" ? "search" : "list";
				await this.plugin.savePrefs();
				return;
			case "rateAt":
				await this.set("rateAt", String(value));
				return;
			case "nudge":
				p.nudge = value === "notice" || value === "sound" ? value : "off";
				await this.plugin.savePrefs();
				this.refreshDomState();
				return;
			case "nudgeAfter":
				p.nudgeAfter = AFTER_CHOICES.includes(Number(value)) ? Number(value) : 20;
				await this.plugin.savePrefs();
				return;
			case "nudgeSoundAfter":
				p.nudgeSoundAfter = SOUND_AFTER_CHOICES.includes(Number(value)) ? Number(value) : 5;
				await this.plugin.savePrefs();
				return;
			case "nudgeVolume":
				p.nudgeVolume = Math.max(0, Math.min(100, Math.round(Number(value)) || 0));
				this.later(key, 400, () => {
					void this.plugin.savePrefs();
					playChime(p.nudgeVolume);
				});
				return;
			case "nudgePlain":
				p.nudgePlain = value === true;
				await this.plugin.savePrefs();
				return;
			case "storage":
				await this.changeMode(value as StorageMode);
				this.update();
				return;
			case "askMode":
				await this.set("ask", value === "over" ? "over-10-min" : String(value));
				this.refreshDomState();
				return;
			case "askMin": {
				const n = Math.max(1, Math.min(600, Math.round(Number(value)) || 10));
				this.later(key, 700, () => void this.set("ask", `over-${n}-min`));
				return;
			}
			case "keyDepth":
			case "rounding":
				await this.set(key, Number(value));
				this.refreshDomState();
				return;
			case "dayStarts": {
				if (value !== "other") {
					if (value !== "own") await this.set("dayStarts", String(value));
					return;
				}
				const typed = await askText(this.app, { title: "Day starts at", value: this.store.shared.dayStarts, placeholder: "04:30, before noon", ok: "Save" });
				const clean = typed === null ? null : cleanDayStart(typed);
				if (typed !== null && !clean) new Notice("Pick a time before noon, like 04:30.");
				if (clean) await this.set("dayStarts", clean);
				this.update();
				return;
			}
			case "breakAfter":
				await this.set("breakAfter", value === "off" ? 0 : Number(value));
				return;
			case "minEntry":
				await this.set("minEntry", Number(value));
				return;
			case "askDetails":
				await this.set("askDetails", detailsModeOf(String(value)));
				return;
			case "roundingScope":
				await this.set("roundingScope", value === "review" || value === "export" || value === "all" ? value : "totals");
				await this.store.updateTotals([this.store.today()]);
				return;
			case "awake": {
				this.later(key, 900, () => {
					const v = String(value).trim();
					if (awakeMinutes(v)[1] !== DAY || /^\s*\d/.test(v)) void this.set("awake", v || "06:30-22:30");
				});
				return;
			}
			case "totalsWriter":
				await this.set("totalsWriter", String(value));
				await this.store.updateTotals([this.store.today()]);
				this.update();
				return;
			case "rating":
				await this.set("rating", value as Shared["rating"]);
				this.refreshDomState();
				return;
			case "totals":
				await this.set(key, value === true);
				await this.store.updateTotals([this.store.today()]);
				this.refreshDomState();
				return;
			case "createDaily":
			case "listEntries":
				await this.set(key, value === true);
				this.refreshDomState();
				return;
		}
		if (key.startsWith("awake.")) {
			const day = key.slice(6) as Weekday;
			this.later(key, 900, () => {
				const v = String(value).trim();
				if (v && !/^\s*\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}\s*$/.test(v)) {
					new Notice("Write the hours like 08:00-23:30.");
					return;
				}
				void this.set("awakeDays", { ...this.store.shared.awakeDays, [day]: v });
			});
			return;
		}
		if (key.startsWith("key.")) {
			const k = key.slice(4) as KeyName;
			const next = KEYS.map(([x]) => x).filter((x) => (x === k ? value === true : this.store.shared.keys.includes(x)));
			await this.set("keys", next);
			return;
		}
		if ((TYPED as string[]).includes(key)) {
			const field = key as keyof Shared;
			this.later(key, 700, () => void this.set(field, String(value).trim() as never));
		}
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const s = () => this.store.shared;
		const d = () => this.plugin.daily;
		const from = () => (d().source === "periodic-notes" ? "Periodic Notes" : d().source === "daily-notes" ? "Daily notes" : "the defaults");
		const daily = () => s().storage === "daily-note";
		const tp = () => templatePath(this.store.dailyConfig());
		return [
			{
				type: "group",
				items: [
					{ name: "Device name", desc: "This device's entries are kept under this name. If you track on more than one device, give each its own name.", control: { type: "text", key: "device", placeholder: "desk" } },
					{ name: "Setup tips", desc: "Now and then, one question in Rate the day to set up what your days already show, like a goal you keep anyway. Never more than one a day, and it goes quiet if you say no.", control: { type: "toggle", key: "setupTips" } },
					{
						name: "Fresh start",
						desc: "Usual times, suggestions and setup tips learn only from today on. Your entries stay as they are. On the phone too.",
						render: (setting) => {
							const draw = () => {
								setting.setDesc(`Usual times, suggestions and setup tips learn only from today on. Your entries stay as they are. On the phone too. Now: ${freshWords(this.store.shared.learnFrom)}.`);
								// Start fresh becomes Undo in the same place: the keyboard stays on it, so Enter again undoes.
								const had = setting.controlEl.contains(activeDocument.activeElement);
								setting.controlEl.empty();
								if (canUndoFresh(this.plugin.prefs.freshSetAt, Date.now())) setting.addButton((b) => b.setButtonText("Undo").onClick(() => void this.plugin.undoFreshStart().then(draw)));
								else setting.addButton((b) => b.setButtonText("Start fresh").onClick(() => void this.plugin.freshStart().then(draw)));
								if (had && drawn) setting.controlEl.querySelector("button")?.focus();
								drawn = true;
							};
							let drawn = false;
							draw();
						},
					},
					{ name: "Timer in the status bar", desc: "Shows what runs and for how long. Click it to switch.", control: { type: "toggle", key: "statusBar" } },
					{ name: "Sync after changes", desc: "Pushes your vault with Obsidian Git once you are done: 20 seconds after your last change to an entry, a path or a setting, here or from the Windows switcher. Your phone then has it when you open ObsiTime.", visible: () => this.plugin.hasGit(), control: { type: "toggle", key: "syncAfterTimer" } },
					{ name: "Weeks start on", desc: "For Review's week view, week summaries, week goals and the hours block. On the phone too.", control: { type: "dropdown", key: "weekStart", options: { mon: "Monday", sun: "Sunday", sat: "Saturday" } } },
					{
						name: "Windows task switcher",
						desc: "A small always-on-top window to start, switch and stop timers from any app. Needs AutoHotkey v2. Hours keeps the saved file up to date.",
						visible: () => Platform.isWin && Platform.isDesktopApp,
						render: (setting) => {
							setting.addButton((b) => b.setButtonText("Save .ahk file").onClick(() => void saveSwitcher(this.plugin)));
						},
					},
				],
			},
			{
				type: "group",
				heading: "After a stop",
				items: [
					{ name: "Rating", desc: "How you rate what you did.", control: { type: "dropdown", key: "rating", options: { faces: "Bad · OK · Good", stars: "1 to 5 stars", off: "Off" } } },
					{ name: "When to ask", desc: "\"How was it?\" shows under what runs in Today, or in the corner when Today is out of sight. A face saves it, and it goes away by itself.", control: { type: "dropdown", key: "askMode", options: { "every-stop": "Every stop", over: "Entries over some minutes", "end-of-day": "Later, from a row's menu", never: "Never" } } },
					{ name: "Minutes", desc: "Ask only for entries at least this long.", visible: () => s().ask.startsWith("over-"), control: { type: "number", key: "askMin", min: 1, max: 600, step: 1 } },
					{ name: "Ask for a note and tags", desc: "When it stops, or in Rate the day for the longest entries with none. A path with Ask for details at stop, in its menu, always asks. On the phone too.", control: { type: "dropdown", key: "askDetails", options: Object.fromEntries(DETAILS_MODES) } },
					{ name: "Plan today opens in", desc: "The list: move with j and k, l goes to the day, gi or / to search. The search box: start typing a path at once.", control: { type: "dropdown", key: "planOpensIn", options: { list: "The list", search: "The search box" } } },
					{ name: "Rate the day from", desc: "\"Rate the day\" shows in Today, and a note asks, from this time. On the phone too. The command works at any time.", control: { type: "dropdown", key: "rateAt", options: Object.fromEntries([16, 17, 18, 19, 20, 21, 22, 23].map((h) => [`${h}:00`, `${h}:00`])) } },
					{ name: "Rating box stays for", desc: "In Today and in the corner. It waits while you type.", control: { type: "dropdown", key: "reflectSeconds", options: { "15": "15 seconds", "30": "30 seconds", "60": "1 minute", "120": "2 minutes" } } },
				],
			},
			{
				type: "group",
				heading: "Your day",
				items: [
					{
						name: "Day starts at",
						desc: "Time after midnight still counts as the day before until then, for Today, goals and reviews. Entries stay in the note of the date they started. On the phone too.",
						control: { type: "dropdown", key: "dayStarts", options: { ...Object.fromEntries(DAY_START_CHOICES.map((c) => [c, dayStartWords(startMinute(c), shownTime)])), ...(DAY_START_CHOICES.includes(s().dayStarts) ? {} : { own: dayStartWords(startMinute(s().dayStarts), shownTime) }), other: "Other time…" } },
					},
					{ name: "Awake hours", desc: "No reminders outside them, here or on the phone. Like 06:30-22:30; it may run past midnight.", control: { type: "text", key: "awake", placeholder: "06:30-22:30" } },
					...AWAKE_DAYS.map((d): SettingDefinition => ({ name: `Awake on ${DAY_NAMES[d]}`, desc: "Empty: the hours above.", control: { type: "text", key: `awake.${d}`, placeholder: s().awake } })),
					{ name: "Break reminder", desc: "After this long tracking with no 5-minute gap, the status bar says so. Only in awake hours. On the phone too.", control: { type: "dropdown", key: "breakAfter", options: { off: "Off", "60": "After 1h", "90": "After 1h 30m", "120": "After 2h" } } },
					{ name: "Shortest entry to keep", desc: "A stop sooner than this is a mis-tap, so it is not kept. On the phone too.", control: { type: "dropdown", key: "minEntry", options: { "1": "1 min", "2": "2 min", "5": "5 min" } } },
				],
			},
			{
				type: "group",
				heading: "Reminders",
				items: [
					{
						name: "When nothing is tracked",
						desc: "A notice while you use Obsidian and no timer runs, with what to start: the plan block now, a goal still open, or what you usually do at this hour. Never while a timer runs on any device, while you are away, on a day off, or outside the awake hours set on the phone.",
						control: { type: "dropdown", key: "nudge", options: { off: "Off", notice: "Notice", sound: "Notice, then a soft sound" } },
					},
					{ name: "After", desc: "Minutes with nothing running before it shows, and between notices.", visible: () => this.plugin.prefs.nudge !== "off", control: { type: "dropdown", key: "nudgeAfter", options: Object.fromEntries(AFTER_CHOICES.map((m) => [String(m), `${m} minutes`])) } },
					{ name: "Sound after", desc: "If the notice is left alone this long, one soft sound plays. Once, never a loop.", visible: () => this.plugin.prefs.nudge === "sound", control: { type: "dropdown", key: "nudgeSoundAfter", options: Object.fromEntries(SOUND_AFTER_CHOICES.map((m) => [String(m), `${m} minutes`])) } },
					{ name: "Volume", desc: "Plays the sound as you change it.", visible: () => this.plugin.prefs.nudge === "sound", control: { type: "slider", key: "nudgeVolume", min: 0, max: 100, step: 5 } },
					{ name: "Plain wording", desc: "Always \"Nothing tracked since 14:10.\" Off: the wording changes each time, so it still catches your eye.", visible: () => this.plugin.prefs.nudge !== "off", control: { type: "toggle", key: "nudgePlain" } },
				],
			},
			{
				type: "group",
				heading: "Storage",
				items: [
					{ name: "Where entries go", desc: `These settings and your paths are kept in ${SHARED_PATH}.`, control: { type: "dropdown", key: "storage", options: MODES } },
					{ name: "Daily note folder", desc: `Empty: from ${from()}${d().folder ? ` (${d().folder})` : ""}.`, visible: daily, control: { type: "text", key: "dailyFolder", placeholder: d().folder || "Vault root" } },
					{ name: "Daily note date format", desc: `Empty: from ${from()} (${d().format}).`, visible: daily, control: { type: "text", key: "dailyFormat", placeholder: d().format } },
					{ name: "Daily note template", desc: `Empty: from ${from()}${d().template ? ` (${d().template})` : ""}.`, visible: daily, control: { type: "text", key: "dailyTemplate", placeholder: d().template || "None" } },
					{ name: "Heading", desc: "Entries go under this heading. It is added at the end of the note when missing.", visible: daily, control: { type: "text", key: "dailyHeading", placeholder: "Time" } },
					{ name: "Make the daily note when missing", desc: `From your template. Off: entries wait in ${WAITING_PATH} and move in when you make the note.`, visible: daily, control: { type: "toggle", key: "createDaily" } },
					{
						name: "Add the Time section to my template",
						desc: tp() ? `Gives entries a fixed place in ${tp()}.` : "No daily note template is set.",
						visible: daily,
						render: (setting) => {
							setting.addButton((b) =>
								b
									.setButtonText("Add…")
									.setDisabled(!tp())
									.onClick(() => void this.addToTemplate()),
							);
						},
					},
					{ name: "Folder", desc: "Where the month or year files go. Made when missing.", visible: () => !daily(), control: { type: "text", key: "folder", placeholder: "Obsi/ObsiTime" } },
					{ name: "File name", desc: "A date format. 2026-12 for YYYY-MM.", visible: () => s().storage === "month", control: { type: "text", key: "monthName", placeholder: "YYYY-MM" } },
					{ name: "File name", id: "yearName", desc: "A date format. 2026 for YYYY.", visible: () => s().storage === "year", control: { type: "text", key: "yearName", placeholder: "YYYY" } },
					{ name: "Show entries in the note", desc: "Off: entries are kept in a hidden comment, so the note shows only the totals and the hours block.", control: { type: "toggle", key: "listEntries" } },
				],
			},
			{
				type: "group",
				heading: "Totals in the daily note",
				items: [
					{ name: "Write totals", desc: "Numbers in the daily note's properties, for Bases and Dataview. Only when entries are kept in daily notes.", visible: daily, control: { type: "toggle", key: "totals" } },
					{
						name: "Written by",
						desc: `One device writes them, counting every device's entries. Now: ${this.writerName()}.`,
						visible: () => daily() && s().totals,
						control: { type: "dropdown", key: "totalsWriter", options: this.writerOptions() },
					},
					{ name: "Key prefix", desc: "time-total, time-school and so on.", visible: () => daily() && s().totals, control: { type: "text", key: "keyPrefix", placeholder: "time-" } },
					...KEYS.map(([k, name, desc]): SettingDefinition => ({ name, desc, visible: () => daily() && s().totals, control: { type: "toggle", key: `key.${k}` } })),
					{ name: "Path depth", desc: "1: time-school. 2: also time-school-math.", visible: () => daily() && s().totals, control: { type: "dropdown", key: "keyDepth", options: { "1": "1", "2": "2", "3": "3", "4": "4" } } },
					{ name: "Round to", desc: "Entries always keep the exact minute.", control: { type: "dropdown", key: "rounding", options: { "1": "1 minute", "5": "5 minutes", "15": "15 minutes" } } },
					{ name: "Round in", desc: "Where the rounding applies. Reviews, the summaries you insert, the totals here, or all. On the phone too.", visible: () => s().rounding > 1, control: { type: "dropdown", key: "roundingScope", options: { totals: "Totals in the daily note", review: "Review", export: "Summaries and exports", all: "Everywhere" } } },
				],
			},
			{
				type: "list",
				heading: "Paths",
				emptyState: "Paths show here once you track something.",
				search: { placeholder: "Find a path", match: (def, q) => def.name.toLowerCase().includes(q.trim().toLowerCase()) },
				items: this.pathItems(),
			},
			{
				type: "group",
				heading: "Part of the Obsi family",
				items: otherMembers("hours").map((m): SettingDefinition => ({
					name: m.name,
					desc: memberDesc(m),
					aliases: ["Obsi"],
					render: (setting) => {
						setting.addButton((b) => b.setButtonText("Get it").onClick(() => window.open(m.url, "_blank")));
					},
				})),
			},
		];
	}

	private writerName(): string {
		const w = this.store.totalsWriter();
		return w === this.store.device ? "this device" : w;
	}

	/**
	 * Automatic, this device and every device seen in the vault. Automatic is any name no device has: then the
	 * first device seen writes (see totalsWriterOf). The default "phone" is Automatic in a vault with no phone.
	 */
	private writerOptions(): Record<string, string> {
		const s = this.store.shared, me = this.store.device;
		const devices = new Set<string>([me, ...Object.keys(s.devices).map(cleanDevice)]);
		const auto = devices.has(cleanDevice(s.totalsWriter)) ? "auto" : s.totalsWriter;
		const out: Record<string, string> = { [auto]: "Automatic" };
		for (const dev of devices) if (dev !== auto) out[dev] = dev === me ? `${dev} (this device)` : dev;
		return out;
	}

	/** Reads every path's history once, then redraws the list with it. */
	private loadStats() {
		if (this.stats || this.statsLoading) return;
		this.statsLoading = true;
		const visit = this.statsVisit;
		void this.plugin
			.allDays()
			.then((days) => {
				if (visit !== this.statsVisit) return;
				this.stats = pathStats(days);
				this.update();
			})
			.catch(() => {
				if (visit === this.statsVisit) this.stats = new Map();
			})
			.finally(() => {
				if (visit === this.statsVisit) this.statsLoading = false;
			});
	}

	private pathItems(): SettingDefinition[] {
		this.loadStats();
		const today = this.store.today();
		const all = new Map<string, string>();
		for (const r of this.store.rows) all.set(keyOf(r.path), r.path);
		for (const p of this.store.knownPaths()) if (!all.has(keyOf(p))) all.set(keyOf(p), p);
		return [...all.values()]
			.sort((a, b) => a.localeCompare(b))
			.map((path): SettingDefinition => {
				const row = this.store.row(path);
				const goal = parseGoal(row.goal);
				const stat = this.stats ? statLine(this.stats.get(keyOf(path)), today) : "";
				const desc = [stat, goal ? `Goal: ${goalWords(goal)}` : "", isOffPath(path, this.store.rowMap()) ? "Off the clock" : "", row.archived ? "Archived" : "", row.aliases.length ? `Was: ${row.aliases.join(", ")}` : ""].filter(Boolean).join(" · ");
				return {
					name: path,
					id: `path:${keyOf(path)}`,
					desc,
					render: (st) => {
						st.addColorPicker((c) =>
							c.setValue(row.colour || shownHex(path, this.store.rowMap())).onChange((v) => {
								this.later(`colour:${path}`, 400, () => void this.store.saveRow({ ...this.store.row(path), colour: v }).then(() => this.plugin.changed()));
							}),
						);
						if (row.colour)
							st.addExtraButton((b) =>
								b
									.setIcon("rotate-ccw")
									.setTooltip("Use the parent's colour")
									.onClick(async () => {
										await this.store.saveRow({ ...this.store.row(path), colour: "" });
										this.plugin.changed();
										this.update();
									}),
							);
						st.addExtraButton((b) =>
							b
								.setIcon("target")
								.setTooltip(goal ? "Change goal" : "Set a goal or limit")
								.onClick(() => void this.plugin.setGoal(path).then(() => this.update())),
						);
						st.addExtraButton((b) =>
							b
								.setIcon("pencil")
								.setTooltip("Rename or merge")
								.onClick(() => this.rename(path)),
						);
						st.addExtraButton((b) =>
							b
								.setIcon(row.archived ? "archive-restore" : "archive")
								.setTooltip(row.archived ? "Show in the picker again" : "Archive: hide from the picker, keep its history")
								.onClick(() => void this.plugin.archivePath(path, !row.archived).then(() => this.update())),
						);
						st.addExtraButton((b) =>
							b
								.setIcon("more-horizontal")
								.setTooltip("More: counts for, rate, alongside, ask")
								.onClick(() => {
									const m = new Menu();
									addPathItems(m, this.plugin, path, { x: 0, y: 0 });
									m.onHide(() => this.update());
									const r = b.extraSettingsEl.getBoundingClientRect();
									m.showAtPosition({ x: r.left, y: r.bottom });
								}),
						);
						st.addExtraButton((b) => {
							const off = isOffPath(path, this.store.rowMap());
							b.setIcon(off ? "bed" : "bed-single")
								.setTooltip(off ? "Off the clock: fills the day but never counts. Click to count it again" : "Off the clock: fills the day but never counts in totals, goals or reviews")
								.onClick(() => void this.plugin.setOffClock(path, !off).then(() => this.update()));
						});
					},
				};
			});
	}

	/** The same rename as a row's menu: a picker of your paths, then one question that says what changes. */
	private rename(path: string) {
		renamePath(this.plugin, path, () => this.update());
	}

	private async changeMode(to: StorageMode) {
		const from = this.store.shared.storage;
		if (to === from) return;
		const n = await this.store.countIn(from);
		await this.set("storage", to);
		if (!n) return;
		const r = await confirm(this.app, {
			title: "Move my entries?",
			body: [`${n === 1 ? "1 entry is" : `${n} entries are`} in ${MODES[from].toLowerCase()}. Move ${n === 1 ? "it" : "them"} to ${MODES[to].toLowerCase()}?`, "Each one is copied and checked before its old line is removed."],
			ok: "Move",
			extra: "Leave them",
		});
		if (r === null) {
			await this.set("storage", from);
			return;
		}
		if (r === "ok") {
			const res = await this.store.moveEntries(from);
			new Notice(res.kept ? `${res.moved} moved. ${res.kept} could not be moved and stayed where they were.` : res.moved === 1 ? "1 entry moved." : `${res.moved} entries moved.`);
			this.plugin.changed();
		}
	}

	private async addToTemplate() {
		const tp = templatePath(this.store.dailyConfig());
		const f = tp ? this.app.vault.getFileByPath(tp) : null;
		if (!f) {
			new Notice(tp ? `Could not find ${tp}.` : "No daily note template is set.");
			return;
		}
		const add = this.store.templateSection(await this.app.vault.read(f));
		if (!add) {
			new Notice(`${tp} has the ${this.store.shared.dailyHeading} section already.`);
			return;
		}
		const ok = await confirm(this.app, { title: "Add the Time section to your template?", body: [`These lines go at the end of ${tp}:`, ...add, "Move them where you like afterwards; entries follow the heading."], ok: "Add" });
		if (ok !== "ok") return;
		await this.store.addSectionToTemplate();
		new Notice(`Added to ${tp}.`);
	}

	hide(): void {
		const pending = [...this.timers.values()];
		this.timers.clear();
		this.stats = null;
		this.statsVisit++;
		this.statsLoading = false;
		for (const t of pending) {
			window.clearTimeout(t.id);
			t.fn();
		}
		super.hide();
	}
}
