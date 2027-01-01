/**
 * Review: read your time back like a diary. Day, week or month; search across everything; how much was
 * worth it; where it went; what was not tracked.
 *
 * Built from Obsidian's own parts so it looks like it shipped with it: the top is a Bases view's (toolbar
 * of text-icon-buttons, a views menu, a result count, a borderless search row); days are core Search's
 * file groups (folding tree rows, a flair at the end); the list keeps to the note width when "Readable
 * line length" is on.
 */
import { alongsideLine, isAlongside } from "./core/alongside";
import { pathTagTotals, recentNotes } from "./core/details";
import { aimFlair, stepLine, stepParts } from "./core/pyramidView";
import { addStep, moveTask, setBecoming, toggleAimStep } from "./pyramid";
import { isUnder } from "./core/paths";
import { isOffEntry } from "./core/offClock";
import { AbstractInputSuggest, Component, ItemView, Menu, Notice, prepareFuzzySearch, setIcon, setTooltip, type App, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { filterDay } from "./core/blockOptions";
import { compareRanges, compareWords, priorName, priorOf, signed, type Range as Span } from "./core/compare";
import { newestFirst, sumDays, type Day, type DayEntry } from "./core/day";
import { goalHits, goalStreak, goalWords, hitsWords, parseGoal, progressOver, streakWords } from "./core/goals";
import { findOverlaps, overlapWords, samePath, type Overlap } from "./core/overlaps";
import { keyOf, segments } from "./core/paths";
import { roundTo } from "./core/time";
import { amount, byPath, formatMoney, moneyAny, roundStep } from "./core/money";
import { addDays, duration as exactDuration, shownTime, isYmd, monthEndOf, monthStartOf, parseYmd, weekStartOf } from "./core/time";

/** The rounding step Review shows times at, set at each draw. */
let reviewStep = 1;
const duration = (m: number) => exactDuration(roundTo(m, reviewStep));
import { FILTER_HINTS, isEmptySearch, matchesSearch, parseSearch, pathQuery, searchesAllTime, STATES } from "./core/query";
import { pathYear } from "./core/year";
import { openingReview, type ReviewRange, type ReviewTab } from "./core/remember";
import { heatmap } from "./heat";
import { PathPicker } from "./picker";
import { dot, paintPath, pathText, ratingMark, totalsTree, worthLine } from "./render";
import { addPathItems, clickable, dayMenu, entryTableRow, gapTableRow, onMenu, overlapMenu, rowKeys, tableCell } from "./rows";
import { recentTags } from "./tags";
import { tagsOf } from "./core/tags";
import { colourDot, tagColour } from "./colours";
import { tagMenu } from "./tags";
import type HoursPlugin from "./main";
type HoursPluginType = HoursPlugin;

export const REVIEW_VIEW = "hours-review";

type Range = ReviewRange;
export type Tab = ReviewTab;

export const TABS: [Tab, string, string][] = [
	["diary", "Diary", "notebook-text"],
	["worth", "Worth it", "smile"],
	["where", "Where it went", "pie-chart"],
	["gaps", "Gaps", "circle-dashed"],
	["goals", "Goals", "target"],
	["year", "Year", "grid-3x3"],
];
const RANGES: [Range, string, string][] = [
	["day", "Day", "calendar"],
	["week", "Week", "calendar-range"],
	["month", "Month", "calendar-days"],
];

/** Days the diary shows before "Show more". */
const DIARY_PAGE = 200;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "march", "mar 2026", "March 2025" → the first day of that month (the latest one not in the future). */
export function monthFromQuery(q: string, today: string): string | null {
	const m = /^([a-z]+)\.?(?:\s+(\d{4}))?$/i.exec(q.trim());
	if (!m || m[1].length < 3) return null;
	const i = MONTHS.findIndex((x) => x.startsWith(m[1].toLowerCase()));
	if (i < 0) return null;
	let y = m[2] ? +m[2] : +today.slice(0, 4);
	if (!m[2] && i + 1 > +today.slice(5, 7)) y--;
	return `${y}-${String(i + 1).padStart(2, "0")}-01`;
}

/** 14 – 20 Dec 2026, or 28 Dec 2026 – 3 Jan 2027 across years. */
function weekText(from: string, to: string): string {
	const a = parseYmd(from), b = parseYmd(to);
	if (!a || !b) return `${from} – ${to}`;
	const end = b.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
	if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return `${a.getDate()} – ${end}`;
	const sameYear = a.getFullYear() === b.getFullYear();
	return `${a.toLocaleDateString(undefined, sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" })} – ${end}`;
}

function longDate(date: string): string {
	const d = parseYmd(date);
	return d ? d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : date;
}

/** A Bases toolbar button: icon, label, and the up-down chevrons when it opens a menu. */
function toolbarButton(parent: HTMLElement, cls: string, o: { icon: string; label: string; menu?: boolean; tip?: string }, go: (el: HTMLElement) => void): { el: HTMLElement; icon: HTMLElement; label: HTMLElement } {
	const item = parent.createDiv({ cls: `bases-toolbar-item ${cls}` });
	const el = item.createDiv({ cls: "text-icon-button tappable", attr: { tabindex: "0", role: "button" } });
	const ic = el.createSpan({ cls: "text-button-icon" });
	setIcon(ic, o.icon);
	const label = el.createSpan({ cls: "text-button-label", text: o.label });
	if (o.menu) {
		el.setAttr("aria-haspopup", "menu");
		setIcon(el.createSpan({ cls: "text-button-icon mod-aux" }), "chevrons-up-down");
	}
	if (o.tip) setTooltip(el, o.tip);
	el.addEventListener("click", () => go(el));
	el.addEventListener("keydown", (ev) => {
		if (ev.key === "Enter" || ev.key === " ") {
			ev.preventDefault();
			go(el);
		}
	});
	return { el, icon: ic, label };
}

/** A menu under a toolbar button, the way Bases opens its views menu. */
function menuUnder(el: HTMLElement, m: Menu): void {
	const r = el.getBoundingClientRect();
	el.addClass("has-active-menu");
	m.onHide(() => el.removeClass("has-active-menu"));
	m.showAtPosition({ x: r.left, y: r.bottom + 4 });
}

export class ReviewView extends ItemView {
	private range: Range = "week";
	private tab: Tab = "diary";
	private anchor = "";
	private query = "";
	private scroller!: HTMLElement;
	private body!: HTMLElement;
	private tabBtn!: { el: HTMLElement; icon: HTMLElement; label: HTMLElement };
	private dateBtn!: { el: HTMLElement; icon: HTMLElement; label: HTMLElement };
	private countEl!: HTMLElement;
	private searchCount!: HTMLElement;
	private part = new Component();
	private searchTimer = 0;
	private drawGen = 0;
	private searchInput!: HTMLInputElement;
	/** Days and sections folded shut. */
	private collapsed = new Set<string>();
	/** Days the diary shows now, and what it showed them for (a new range or search starts over). */
	private diaryLimit = DIARY_PAGE;
	private diaryFor = "";
	/** The path the Year view shows ("" for everything tracked). */
	private yearPath = "";
	/** What the count says when nothing is selected, so it comes back after a selection. */
	private countText = "";

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: HoursPlugin,
	) {
		super(leaf);
		// A new Review opens on the view and range picked last; a restored tab's own state wins (setState).
		const p = openingReview(plugin.prefs, plugin.store.rows.some((r) => !r.archived && parseGoal(r.goal)));
		this.tab = p.reviewTab;
		this.range = p.reviewRange;
	}

	/** Keeps the view and range just picked for the next Review. */
	private remember() {
		const p = this.plugin.prefs;
		if (p.reviewTab === this.tab && p.reviewRange === this.range) return;
		p.reviewTab = this.tab;
		p.reviewRange = this.range;
		void this.plugin.savePrefs();
	}

	getViewType() {
		return REVIEW_VIEW;
	}
	getDisplayText() {
		return "Review";
	}
	getIcon() {
		return "calendar-range";
	}

	/** Range, view and date stay with the tab, as a note's scroll does, through a restart. */
	getState(): Record<string, unknown> {
		return { ...super.getState(), range: this.range, tab: this.tab, anchor: this.anchor, yearPath: this.yearPath };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const o = state && typeof state === "object" ? (state as Record<string, unknown>) : {};
		if (RANGES.some(([r]) => r === o["range"])) this.range = o["range"] as Range;
		if (TABS.some(([t]) => t === o["tab"])) this.tab = o["tab"] as Tab;
		if (typeof o["anchor"] === "string" && isYmd(o["anchor"])) this.anchor = o["anchor"];
		if (typeof o["yearPath"] === "string") this.yearPath = o["yearPath"];
		await super.setState(state, result);
		if (this.body) void this.draw();
	}

	/** The keyboard into Review: its first row, else the body. Used by "Open review". */
	focusStart() {
		this.app.workspace.setActiveLeaf(this.leaf, { focus: true });
		// Review draws after it opens: wait for its first row (a second at most), else the body.
		let tries = 0;
		const go = () => {
			const row = this.scroller?.querySelector<HTMLElement>("[data-sidebar-jump-row], [tabindex='0']");
			if (row || ++tries > 10) (row ?? this.scroller)?.focus({ preventScroll: true });
			else window.setTimeout(go, 100);
		};
		window.setTimeout(go, 0);
	}

	async onOpen() {
		if (!this.anchor) this.anchor = this.plugin.store.today();
		const root = this.contentEl;
		root.empty();
		root.addClass("hours-review");

		// The top of a Bases view: views menu and count on the left, the time on the right.
		const bar = root.createDiv({ cls: "bases-header hours-review-header" }).createDiv({ cls: "bases-toolbar" });
		this.tabBtn = toolbarButton(bar, "bases-toolbar-views-menu", { icon: "notebook-text", label: "Diary", menu: true }, (el) => {
			const m = new Menu();
			for (const [t, label, ic] of TABS.filter(([t]) => t !== "goals" || t === this.tab || this.hasGoals()))
				m.addItem((i) =>
					i
						.setTitle(label)
						.setIcon(ic)
						.setChecked(t === this.tab)
						.onClick(() => this.setTab(t)),
				);
			menuUnder(el, m);
		});
		const count = bar.createDiv({ cls: "bases-toolbar-item bases-toolbar-result-count hours-review-count" });
		this.countEl = count.createSpan({ cls: "text-button-label" });
		const nav = bar.createDiv({ cls: "bases-toolbar-item hours-review-nav" });
		const prev = nav.createDiv({ cls: "clickable-icon", attr: { "aria-label": "Earlier", role: "button", tabindex: "0" } });
		setIcon(prev, "chevron-left");
		this.dateBtn = toolbarButton(nav, "hours-review-date", { icon: "calendar-range", label: "", menu: true }, (el) => {
			const m = new Menu();
			for (const [r, label, ic] of RANGES)
				m.addItem((i) =>
					i
						.setTitle(label)
						.setIcon(ic)
						.setChecked(r === this.range && this.tab !== "year")
						.onClick(() => this.setRange(r)),
				);
			menuUnder(el, m);
		});
		const next = nav.createDiv({ cls: "clickable-icon", attr: { "aria-label": "Later", role: "button", tabindex: "0" } });
		setIcon(next, "chevron-right");
		for (const [b, step] of [[prev, -1], [next, 1]] as [HTMLElement, number][]) {
			b.addEventListener("click", () => this.move(step));
			b.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					this.move(step);
				}
			});
		}
		toolbarButton(bar, "hours-review-today", { icon: "calendar-check", label: "Today", tip: "Go to today" }, () => this.goToday());

		// Bases' search row: no box of its own, a count at the end.
		const search = root.createDiv({ cls: "bases-search-row hours-review-search" }).createDiv({ cls: "search-input-container document-search-input" });
		this.searchInput = search.createEl("input", { attr: { type: "search", placeholder: "Search notes and paths, or type a month", "aria-label": "Search", enterkeyhint: "search", spellcheck: "false" } });
		const clear = search.createDiv({ cls: "search-input-clear-button", attr: { "aria-label": "Clear search" } });
		this.searchCount = search.createDiv({ cls: "document-search-count" });
		new FilterSuggest(this.app, this.plugin, this.searchInput, (q) => this.setQuery(q));
		clear.addEventListener("click", () => {
			this.searchInput.value = "";
			this.setQuery("");
		});
		this.searchInput.addEventListener("input", () => {
			window.clearTimeout(this.searchTimer);
			this.searchTimer = window.setTimeout(() => this.searchInput.value.trim() !== this.query && this.setQuery(this.searchInput.value), 250);
		});
		// An empty box shows the list of filters when clicked into, as core Search does.
		this.searchInput.addEventListener("focus", () => !this.searchInput.value && this.searchInput.dispatchEvent(new Event("input")));
		this.searchInput.addEventListener("keydown", (ev) => {
			if (ev.key === "Escape" && this.searchInput.value) {
				ev.preventDefault();
				this.searchInput.value = "";
				this.setQuery("");
			}
		});

		// What a Bases table view renders under its toolbar: the scrolling .bases-view.
		this.scroller = root.createDiv({ cls: "bases-view hours-review-body", attr: { "data-view-type": "table", "data-sidebar-jump-scroll": "" } });
		this.body = this.scroller.createDiv({ cls: "hours-review-inner" });
		this.scroller.addEventListener("keydown", (ev) => rowKeys(this.scroller, ev));
		// "/" searches, "[" and "]" go earlier and later, whenever the keyboard is in Review and not in a box.
		root.addEventListener("keydown", (ev) => {
			const t = ev.target as HTMLElement;
			if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
			if (ev.key === "/") this.focusSearch();
			else if (ev.key === "[") this.move(-1);
			else if (ev.key === "]") this.move(1);
			else return;
			ev.preventDefault();
		});
		this.addChild(this.part);
		this.registerEvent(this.plugin.events.on("change", () => void this.draw()));
		this.registerEvent(this.plugin.events.on("selection", () => this.showCount()));
		this.register(() => window.clearTimeout(this.searchTimer));
		await this.draw();
	}

	/** A path has a goal: the Goals view is offered. */
	hasGoals(): boolean {
		return this.plugin.store.rows.some((r) => !r.archived && parseGoal(r.goal));
	}

	/** The count, or how many rows are selected while some are. */
	private showCount(text?: string) {
		if (text !== undefined) this.countText = text;
		const sel = this.plugin.selection;
		this.countEl.setText(sel.isIn(this.contentEl) ? sel.words() : this.countText);
	}

	focusSearch() {
		this.searchInput.focus();
		this.searchInput.select();
	}

	/** Entries picked here let go: another tab, range, day or search shows other rows. */
	private dropPicks() {
		if (this.plugin.selection.isIn(this.containerEl)) this.plugin.selection.clear();
	}

	setTab(t: Tab) {
		this.dropPicks();
		this.tab = t;
		this.remember();
		void this.draw();
	}

	setRange(r: Range) {
		this.dropPicks();
		if (this.tab === "year") this.tab = "diary";
		this.range = r;
		this.remember();
		void this.draw();
	}

	/** Opens one day in the diary, the search cleared: where "Find when…" lands. */
	showDay(date: string) {
		this.dropPicks();
		this.tab = "diary";
		this.range = "day";
		this.anchor = date;
		this.query = "";
		this.searchInput.value = "";
		void this.draw();
	}

	goToday() {
		this.dropPicks();
		this.anchor = this.plugin.store.today();
		void this.draw();
	}

	private setQuery(q: string) {
		this.dropPicks();
		const month = monthFromQuery(q, this.plugin.store.today());
		if (month) {
			// "march" opens March.
			this.range = "month";
			this.anchor = month;
			this.query = "";
			this.searchInput.value = "";
		} else this.query = q.trim();
		void this.draw();
	}

	move(step: number) {
		this.dropPicks();
		const a = this.anchor;
		if (this.tab === "year") this.anchor = `${+a.slice(0, 4) + step}${a.slice(4, 8)}01`;
		else if (this.range === "day") this.anchor = addDays(a, step);
		else if (this.range === "week") this.anchor = addDays(a, 7 * step);
		else {
			const d = parseYmd(monthStartOf(a))!;
			d.setMonth(d.getMonth() + step);
			this.anchor = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
		}
		void this.draw();
	}

	private span(): [string, string] {
		const a = this.anchor;
		if (this.tab === "year") return [`${a.slice(0, 4)}-01-01`, `${a.slice(0, 4)}-12-31`];
		if (this.range === "day") return [a, a];
		if (this.range === "week") {
			const s = weekStartOf(a, this.plugin.weekStart());
			return [s, addDays(s, 6)];
		}
		return [monthStartOf(a), monthEndOf(a)];
	}

	/** Every day with entries in the whole vault (for search). */
	private allDays(): Promise<Day[]> {
		return this.plugin.allDays();
	}

	/** Obsidian's "Readable line length" setting: the list keeps to the note width, like a note. */
	private readable(): boolean {
		const vault = this.app.vault as unknown as { getConfig?: (key: string) => unknown };
		return vault.getConfig?.("readableLineLength") !== false;
	}

	/** Shows one path's entries in the diary, for the range on screen. */
	showPath(path: string) {
		this.tab = "diary";
		const q = pathQuery(path);
		this.searchInput.value = q;
		this.setQuery(q);
	}

	/** A path's menu on right-click: the same items in the same order as in Today, with Show in diary. */
	private pathMenu(path: string, at: { x: number; y: number }) {
		const m = new Menu();
		addPathItems(m, this.plugin, path, at, { start: () => void this.plugin.startPath(path, 0, { undo: true }), show: () => this.showPath(path) });
		m.showAtPosition(at);
		return m;
	}

	async draw() {
		// Review rounds as "review" (`rounding-scope`); the notes keep every exact minute.
		reviewStep = roundStep(this.plugin.store.shared, "review");
		const gen = ++this.drawGen;
		this.app.workspace.requestSaveLayout();
		const [tab, tabLabel, tabIcon] = TABS.find(([t]) => t === this.tab)!;
		this.tabBtn.label.setText(tabLabel);
		setIcon(this.tabBtn.icon, tabIcon);
		this.tabBtn.el.setAttr("aria-label", `View: ${tabLabel}`);
		const [from, to] = this.span();
		const search = parseSearch(this.query);
		const filtering = !isEmptySearch(search);
		// Words, tags and dates look through all time; a path or a state alone keeps to the range on screen. The
		// Year and Goals views keep to their own dates and count only what the search lets in.
		const own = tab === "year" || tab === "goals";
		const searching = !own && searchesAllTime(search);
		const when = searching ? "All time" : tab === "year" ? from.slice(0, 4) : this.range === "day" ? longDate(from) : this.range === "week" ? weekText(from, to) : parseYmd(from)!.toLocaleDateString(undefined, { month: "long", year: "numeric" });
		this.dateBtn.label.setText(when);
		setIcon(this.dateBtn.icon, tab === "year" ? "grid-3x3" : RANGES.find(([r]) => r === this.range)![2]);
		this.dateBtn.el.setAttr("aria-label", tab === "year" ? `${when}. Pick day, week or month` : `${when} (${this.range}). Pick day, week or month`);
		// Tables use the pane's full width, as Bases does; the Where it went tree keeps to the note width.
		this.body.toggleClass("is-readable-line-width", this.tab === "where" && this.readable());
		this.scroller.toggleClass("is-grouped", this.tab === "diary" || this.tab === "gaps");
		let days: Day[];
		try {
			const today = this.plugin.store.today();
			days = searching ? await this.allDays() : await this.plugin.store.days(from, tab === "year" && to > today ? today : to);
		} catch (e) {
			this.body.empty();
			this.body.createDiv({ cls: "hours-bad", text: `Could not read: ${e instanceof Error ? e.message : String(e)}` });
			return;
		}
		if (gen !== this.drawGen) return;
		const words = search.words;
		const today = this.plugin.store.today();
		const fits = (e: DayEntry) => matchesSearch(e, search, tagsOf(e.note), today);
		// Totals are worked out again from what is left, so Where it went and Worth it count only what fits. Gaps
		// keep the day's own gaps (a filtered day has none).
		if (filtering) days = tab === "gaps" ? days.map((d) => ({ ...d, entries: d.entries.filter(fits) })).filter((d) => d.entries.length) : days.map((d) => filterDay(d, fits)).filter((d) => d.entries.length || own);
		// The row that had the keyboard keeps it through the redraw (a ticked step, a moved path), as in Today.
		const act = this.body.doc.activeElement;
		const had = act && this.body.contains(act) ? act.getAttribute("data-hours-focus") : null;
		this.body.empty();
		this.removeChild(this.part);
		this.part = this.addChild(new Component());
		this.showCount("");
		this.searchCount.setText("");
		if (tab === "diary") this.diary(days, words, filtering);
		else if (tab === "worth") this.worth(days, filtering);
		else if (tab === "where") this.where(days, from, to, filtering, gen);
		else if (tab === "gaps") this.gaps(days, filtering);
		else if (tab === "year") this.year(days, from);
		else await this.goals(days, gen);
		if (had && gen === this.drawGen) this.body.querySelector<HTMLElement>(`[data-hours-focus="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
	}

	/** An empty view: what is missing, and the one step that fills it when there is one. */
	private empty(text: string, action?: { label: string; go: () => void }) {
		const el = this.body.createDiv({ cls: "search-empty-state hours-empty" });
		el.createDiv({ text });
		if (action) el.createEl("button", { cls: "hours-empty-action", text: action.label }).addEventListener("click", action.go);
	}

	/**
	 * Nothing to show: with a search on, a way to clear it; in dates that are over or yet to come, a way back to
	 * today; in dates that hold today, Start….
	 */
	private nothing(filtering: boolean) {
		if (filtering) {
			this.empty("No entries match the search.", {
				label: "Clear search",
				go: () => {
					this.searchInput.value = "";
					this.setQuery("");
				},
			});
			return;
		}
		const [from, to] = this.span();
		const today = this.plugin.store.today();
		const text = this.range === "day" ? "Nothing tracked this day." : "Nothing tracked in these dates.";
		if (today < from || today > to) this.empty(text, { label: "Go to today", go: () => this.goToday() });
		else this.empty(text, { label: "Start…", go: () => this.plugin.pick() });
	}

	/** A Bases table header row: the column names with their icons. Sticks to the top as it scrolls. */
	private table(cols: string, heads: [string, string, string][]): HTMLElement {
		const wrap = this.body.createDiv({ cls: `hours-table hours-cols-${cols}` });
		const tr = wrap.createDiv({ cls: "bases-thead" }).createDiv({ cls: "bases-tr" });
		for (const [key, name, ic] of heads) {
			const label = tr.createDiv({ cls: "bases-td", attr: { "data-property": `hours.${key}` } }).createDiv({ cls: "bases-table-header" }).createDiv({ cls: "bases-table-header-label" });
			setIcon(label.createDiv({ cls: "bases-table-header-icon" }), ic);
			label.createDiv({ cls: "bases-table-header-name", text: name });
		}
		return wrap.createDiv({ cls: "bases-table-container" });
	}

	/**
	 * A group of a Bases table: the heading (value, then our count: a day's total and rating), the rows
	 * under it. Folds like Bases; it is also a tree item, so arrow keys and Sidebar Jump fold it too.
	 */
	private group(container: HTMLElement, key: string, value: string, count: string, date?: string): HTMLElement {
		const shut = this.collapsed.has(key);
		const item = container.createDiv({ cls: "bases-table tree-item hours-section" + (shut ? " is-collapsed" : ""), attr: { "data-sidebar-jump-group-box": "" } });
		const head = item.createDiv({ cls: "bases-group-heading mod-collapsible tree-item-self hours-section-title", attr: { role: "button", tabindex: "0", "aria-expanded": String(!shut), "data-hours-focus": `section-${key}`, "data-sidebar-jump-group": "", "data-sidebar-jump-row": "", "data-sidebar-jump-label": value } });
		head.createDiv({ cls: "bases-group-value", text: value });
		if (count) head.createDiv({ cls: "bases-group-property hours-group-count", text: count });
		const arrow = head.createDiv({ cls: "collapse-indicator collapse-icon" + (shut ? " is-collapsed" : "") });
		setIcon(arrow, "chevron-right");
		const body = item.createDiv({ cls: "bases-tbody tree-item-children" });
		body.toggle(!shut);
		const flip = () => {
			const nowShut = !this.collapsed.has(key);
			if (nowShut) this.collapsed.add(key);
			else this.collapsed.delete(key);
			item.toggleClass("is-collapsed", nowShut);
			arrow.toggleClass("is-collapsed", nowShut);
			head.setAttr("aria-expanded", String(!nowShut));
			body.toggle(!nowShut);
		};
		head.addEventListener("click", flip);
		head.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				flip();
			}
		});
		// A day's heading: right-click opens its note or adds a block.
		if (date) onMenu(head, (at) => dayMenu(this.plugin, date, at));
		return body;
	}

	private dayFlair(d: Day): string {
		const parts = [duration(d.total)];
		if (d.rating !== null && this.plugin.store.shared.rating !== "off") parts.push(`★${d.rating.toFixed(1)}`);
		return parts.join(" · ");
	}

	private diary(days: Day[], words: string[], filtering: boolean) {
		const shown = [...days].reverse().filter((d) => d.entries.length);
		const n = shown.reduce((k, d) => k + d.entries.length, 0);
		const total = shown.reduce((k, d) => k + d.total, 0);
		this.showCount(filtering ? `${n} ${n === 1 ? "entry" : "entries"} on ${shown.length} ${shown.length === 1 ? "day" : "days"}` : n ? `${n} ${n === 1 ? "entry" : "entries"} · ${duration(total)}` : "");
		if (filtering) this.searchCount.setText(n ? `${n} ${n === 1 ? "result" : "results"}` : "No results");
		if (!shown.length) {
			this.nothing(filtering);
			return;
		}
		// One path shown: its tags with their time, and what its last notes said.
		const one = /^path:(?:"([^"]+)"|(\S+))$/.exec(this.query.trim());
		if (one) {
			const path = one[1] ?? one[2];
			const rows = this.plugin.store.rowMap();
			const tags = pathTagTotals(days, path, (e) => isOffEntry(e, rows)).slice(0, 6);
			const notes = recentNotes(days, path);
			if (tags.length) this.body.createDiv({ cls: "setting-item-description hours-path-details", text: tags.map(([t, m]) => `#${t} ${duration(m)}`).join(" · ") });
			if (notes.length) this.body.createDiv({ cls: "setting-item-description hours-path-details", text: `Lately: ${notes.join(", ")}` });
		}
		const key = `${this.query}|${this.range}|${this.anchor}`;
		if (key !== this.diaryFor) {
			this.diaryFor = key;
			this.diaryLimit = DIARY_PAGE;
		}
		const table = this.table("diary", [
			["time", "Time", "clock"],
			["path", "Path", "folder-tree"],
			["note", "Note", "text"],
			["rating", "How it went", "smile"],
			["min", "Duration", "timer"],
		]);
		const md = { component: this.part, sourcePath: "" };
		for (const d of shown.slice(0, this.diaryLimit)) {
			const rows = this.group(table, `day-${d.date}`, longDate(d.date), filtering ? `${d.entries.length}` : this.dayFlair(d), d.date);
			for (const e of newestFirst(d.entries) as DayEntry[]) entryTableRow(rows, e, this.plugin, { markdown: md, mark: words });
		}
		// Older days wait behind one row, never cut off without a word.
		const left = shown.length - this.diaryLimit;
		if (left > 0) {
			const more = this.body.createDiv({ cls: "tree-item-self hours-show-more", attr: { "data-hours-focus": "show-more" } });
			more.createDiv({ cls: "tree-item-inner", text: "Show more" });
			more.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: `${left} ${left === 1 ? "day" : "days"}` });
			clickable(more, `Show ${Math.min(left, DIARY_PAGE)} more days`, () => {
				this.diaryLimit += DIARY_PAGE;
				void this.draw();
			});
		}
	}

	private worth(days: Day[], filtering: boolean) {
		const s = sumDays(days);
		const scale = this.plugin.store.shared.rating;
		if (scale === "off") {
			this.empty("Ratings are off.", {
				label: "Turn on ratings",
				go: () =>
					void this.plugin.store.setSetting("rating", "faces").then(
						() => this.plugin.changed(),
						(e: unknown) => new Notice(`Could not turn on ratings: ${e instanceof Error ? e.message : String(e)}`),
					),
			});
			return;
		}
		if (!s.total) {
			this.nothing(filtering);
			return;
		}
		if (!s.rated) {
			this.showCount(`${duration(s.total)} tracked`);
			this.empty("Nothing rated in these dates yet. Right-click an entry to rate it, or answer \"How was it?\" after a stop.");
			return;
		}
		this.showCount(`${duration(s.rated)} of ${duration(s.total)} rated`);
		worthLine(this.body, s.good, s.total, s.rating, scale);
		// Per day: Good time against tracked time. A day opens on its own.
		const shown = [...days].reverse().filter((d) => d.total);
		if (shown.length > 1) {
			const rows = this.group(this.table("days", [
				["day", "Day", "calendar"],
				["meter", "Worth it", "smile"],
				["good", "Good", "check"],
				["min", "Tracked", "timer"],
			]), "worth-days", "Each day", "");
			for (const d of shown) {
				const tr = rows.createDiv({ cls: "bases-tr tree-item-self hours-tr", attr: { "data-hours-focus": `worth-${d.date}` } });
				tableCell(tr, "day").setText(parseYmd(d.date)!.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }));
				const m = tableCell(tr, "meter").createDiv({ cls: "hours-meter" });
				m.createDiv({ cls: "hours-meter-fill is-good" }).setCssStyles({ width: `${Math.round((d.good / d.total) * 100)}%` });
				tableCell(tr, "good").setText(duration(d.good));
				tableCell(tr, "min").setText(duration(d.total));
				clickable(tr, `Open ${longDate(d.date)}`, () => {
					this.range = "day";
					this.anchor = d.date;
					void this.draw();
				});
			}
		}
		// Average rating per top path.
		const tops = [...s.ratings.entries()].filter(([k]) => !k.includes("/")).sort((a, b) => (s.rolled.get(b[0]) ?? 0) - (s.rolled.get(a[0]) ?? 0));
		if (tops.length) {
			const rows = this.group(this.table("paths", [
				["path", "Path", "folder-tree"],
				["rating", "How it went", "smile"],
				["stars", "Rating", "star"],
				["min", "Time", "timer"],
			]), "worth-paths", "Rating by path", "");
			const map = this.plugin.store.rowMap();
			for (const [k, r] of tops) {
				const name = s.names.get(k) ?? k;
				const top = segments(name)[0];
				const tr = rows.createDiv({ cls: "bases-tr tree-item-self hours-tr", attr: { "data-hours-focus": `worth-path-${k}` } });
				const path = tableCell(tr, "path");
				dot(path, name, map);
				path.createSpan({ text: top });
				clickable(tr, `Show ${top} in the diary`, () => this.showPath(top));
				const avg = Math.round((r.sum / r.min) * 10) / 10;
				ratingMark(tableCell(tr, "rating"), Math.round(avg), scale);
				tableCell(tr, "stars").setText(`★${avg.toFixed(1)}`);
				tableCell(tr, "min").setText(duration(s.rolled.get(k) ?? 0));
			}
		}
	}

	private where(days: Day[], from: string, to: string, filtering: boolean, gen: number) {
		const s = sumDays(days);
		if (!s.total) {
			this.nothing(filtering);
			return;
		}
		const rowsMap = this.plugin.store.rowMap();
		// Money only when some path has a Rate.
		const money = moneyAny(rowsMap.values()) ? amount(byPath(days, rowsMap), rowsMap, reviewStep) : 0;
		const along = alongsideLine(days, (p) => isAlongside(p, rowsMap));
		this.showCount(`${duration(s.total)} tracked${money > 0 ? ` · ${formatMoney(money)} earned` : ""}${along ? ` · ${along}` : ""}`);
		if (!filtering) void this.compare(days, from, to, s.total, gen);
		this.aimsTree(s.rolled);
		totalsTree(this.body, s.rolled, s.names, {
			step: reviewStep,
			rows: rowsMap,
			ratings: s.ratings,
			scale: this.plugin.store.shared.rating,
			open: 1,
			onRow: (p) => this.showPath(p),
			onMenu: (p, at) => this.pathMenu(p, at),
		});
		this.tagTotals(days);
	}

	/**
	 * The pyramid's top: each aim with when it is by, its next step and who it makes you (Becoming), its steps to
	 * tick, the paths under it with their time here, and the daily tasks on those paths. Every row is a tree row
	 * Sidebar Jump stops on: Enter opens a path in the diary or ticks a step; the menu key moves a path to another
	 * aim or a task to another path.
	 */
	private aimsTree(rolled: Map<string, number>) {
		const store = this.plugin.store;
		const aims = store.aims;
		if (!aims.length) return;
		const rows = store.rowMap();
		const box = this.body.createDiv({ cls: "hours-aims" });
		const menuAt = (el: HTMLElement) => {
			const r = el.getBoundingClientRect();
			return { x: r.left + 40, y: r.bottom };
		};
		for (const a of aims) {
			const head = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self hours-aim-head", attr: { "data-hours-focus": `aim-${a.name}`, "data-sidebar-jump-label": a.name } });
			const inner = head.createDiv({ cls: "tree-item-inner" });
			setIcon(inner.createSpan({ cls: "hours-focus-icon" }), "mountain");
			inner.createSpan({ cls: "hours-aim-name", text: a.name });
			const flair = aimFlair(a);
			if (flair) head.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: flair });
			const aimMenu = (at: { x: number; y: number }) => {
				const m = new Menu();
				m.addItem((i) => i.setTitle(a.becoming ? "Change Becoming…" : "Becoming…").setIcon("sprout").onClick(() => void setBecoming(this.plugin, a)));
				if (a.paths.length) m.addItem((i) => i.setTitle("Add step…").setIcon("milestone").onClick(() => void addStep(this.plugin, a.paths[0])));
				m.showAtPosition(at);
				return m;
			};
			const next = stepLine(a);
			clickable(head, `${a.name}${flair ? `, ${flair}` : ""}${next ? `. ${next}` : ""}. Enter for Becoming and steps.`, () => aimMenu(menuAt(head)));
			onMenu(head, aimMenu);
			const kids = box.createDiv({ cls: "tree-item-children" });
			if (a.becoming.trim()) {
				const b = kids.createDiv({ cls: "tree-item hours-aim-becoming" }).createDiv({ cls: "tree-item-self" });
				b.createDiv({ cls: "tree-item-inner", text: a.becoming.trim() });
			}
			a.steps.forEach((step, i) => {
				const sr = kids.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self hours-focus-row hours-aim-step" + (step.done ? " is-done" : ""), attr: { "data-hours-focus": `aim-step-${a.name}-${i}`, "data-sidebar-jump-label": step.text } });
				const si = sr.createDiv({ cls: "tree-item-inner" });
				const cb = si.createEl("input", { cls: "task-list-item-checkbox", attr: { type: "checkbox", tabindex: "-1", "aria-hidden": "true" } });
				cb.checked = step.done;
				cb.addEventListener("click", (ev) => ev.preventDefault());
				const sp = stepParts(step.text);
				si.createSpan({ text: sp.text });
				if (sp.due && !step.done) sr.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: `Due ${sp.due}` });
				clickable(sr, `Step ${i + 1} of ${a.steps.length}: ${sp.text}${sp.due ? `, due ${sp.due}` : ""}. ${step.done ? "Done. Enter undoes it." : "Enter ticks it."}`, () => void toggleAimStep(this.plugin, a, i));
			});
			for (const p of a.paths) {
				const tr = kids.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self", attr: { "data-hours-focus": `aim-path-${keyOf(p)}`, "data-sidebar-jump-label": p } });
				const pi = tr.createDiv({ cls: "tree-item-inner" });
				dot(pi, p, rows);
				pi.createSpan({ text: p });
				tr.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: duration(rolled.get(p.toLowerCase()) ?? 0) });
				clickable(tr, `Show ${p} in the diary`, () => this.showPath(p));
				onMenu(tr, (at) => this.pathMenu(p, at));
				for (const t of store.tasks.filter((x) => x.path && isUnder(x.path, p))) {
					const tt = kids.createDiv({ cls: "tree-item hours-aim-task" }).createDiv({ cls: "tree-item-self", attr: { "data-hours-focus": `aim-task-${t.name}`, "data-sidebar-jump-label": t.name } });
					const ti = tt.createDiv({ cls: "tree-item-inner" });
					setIcon(ti.createSpan({ cls: "hours-focus-icon" }), "list-checks");
					ti.createSpan({ text: t.name });
					const taskMenu = (at: { x: number; y: number }) => {
						const m = new Menu();
						m.addItem((i) => i.setTitle("Move to path…").setIcon("folder-input").onClick(() => void moveTask(this.plugin, t)));
						m.showAtPosition(at);
						return m;
					};
					clickable(tt, `Daily task ${t.name}, on ${t.path}. Enter moves it to another path.`, () => void moveTask(this.plugin, t));
					onMenu(tt, taskMenu);
				}
			}
		}
	}

	/** Time per tag, most first, with how it went. A row opens the diary searched for that tag. */
	private tagTotals(days: Day[]) {
		const per = new Map<string, { tag: string; min: number; sum: number; rated: number }>();
		for (const d of days)
			for (const e of d.entries)
				for (const t of tagsOf(e.note)) {
					const k = t.toLowerCase();
					const c = per.get(k) ?? { tag: t, min: 0, sum: 0, rated: 0 };
					c.min += e.min;
					if (e.rating !== null) {
						c.sum += e.rating * e.min;
						c.rated += e.min;
					}
					per.set(k, c);
				}
		if (!per.size) return;
		const scale = this.plugin.store.shared.rating;
		const rows = this.group(this.table("paths", [
			["tag", "Tag", "tag"],
			["rating", "How it went", "smile"],
			["stars", "Rating", "star"],
			["min", "Time", "timer"],
		]), "where-tags", "Tags", String(per.size));
		for (const c of [...per.values()].sort((a, b) => b.min - a.min || a.tag.localeCompare(b.tag))) {
			const tr = rows.createDiv({ cls: "bases-tr tree-item-self hours-tr", attr: { "data-hours-focus": `tag-${c.tag.toLowerCase()}`, "data-hours-tag": c.tag } });
			const cell = tableCell(tr, "tag");
			colourDot(cell, tagColour(this.plugin, c.tag));
			cell.createSpan({ text: `#${c.tag}` });
			const avg = c.rated ? Math.round((c.sum / c.rated) * 10) / 10 : null;
			if (avg !== null && scale !== "off") {
				ratingMark(tableCell(tr, "rating"), Math.round(avg), scale);
				tableCell(tr, "stars").setText(`★${avg.toFixed(1)}`);
			} else {
				tableCell(tr, "rating");
				tableCell(tr, "stars");
			}
			tableCell(tr, "min").setText(duration(c.min));
			clickable(tr, `Show entries with #${c.tag}`, () => {
				this.tab = "diary";
				this.searchInput.value = `#${c.tag}`;
				this.setQuery(`#${c.tag}`);
			});
			onMenu(tr, (at) => tagMenu(this.plugin, c.tag, at, { back: tr }));
		}
	}

	private gaps(days: Day[], filtering: boolean) {
		const s = sumDays(days);
		this.showCount(`${duration(s.untracked)} not tracked`);
		this.overlaps(days);
		const shown = [...days].reverse().filter((d) => d.gaps.length);
		if (!shown.length) {
			if (this.body.querySelector(".hours-overlaps")) return;
			const tracked = days.some((d) => d.entries.length);
			if (tracked) this.empty("No gaps.");
			else this.nothing(filtering);
			return;
		}
		const table = this.table("gaps", [
			["time", "Time", "clock"],
			["gap", "Not tracked", "circle-dashed"],
			["fill", "", "plus"],
		]);
		for (const d of shown) {
			const rows = this.group(table, `day-${d.date}`, longDate(d.date), `${duration(d.untracked)} not tracked`, d.date);
			for (const g of [...d.gaps].reverse()) gapTableRow(rows, d.date, g, this.plugin);
		}
	}

	/**
	 * "1h 20m more than last week by now" after the total, and the paths that moved most, fairly: a week still
	 * running is held against last week up to the same weekday and minute.
	 */
	private async compare(days: Day[], from: string, to: string, total: number, gen: number) {
		const now = this.plugin.store.nowPoint();
		const r: Span = { kind: this.range, from, to };
		const { prior } = priorOf(r, now.date, now.minute);
		const before = await this.plugin.store.days(prior.from, prior.to).catch(() => null);
		if (!before || gen !== this.drawGen) return;
		const c = compareRanges(r, days, before, now.date, now.minute);
		const words = compareWords(c, r, now.date);
		if (!words) return;
		this.showCount(`${duration(total)} tracked · ${words.charAt(0).toLowerCase()}${words.slice(1)}`);
		if (!c.changes.length) return;
		const rows = this.group(this.table("paths", [
			["path", "Path", "folder-tree"],
			["now", "Now", "timer"],
			["before", "Before", "history"],
			["delta", "Change", "arrow-up-down"],
		]), "where-compare", `Than ${priorName(r, now.date)}${c.partial ? (r.kind === "day" ? " at this time" : " by now") : ""}`, String(c.changes.length));
		const map = this.plugin.store.rowMap();
		for (const ch of c.changes.slice(0, 12)) {
			const tr = rows.createDiv({ cls: "bases-tr tree-item-self hours-tr", attr: { "data-hours-focus": `compare-${keyOf(ch.path)}` } });
			const cell = tableCell(tr, "path");
			dot(cell, ch.path, map);
			pathText(cell, ch.path);
			tableCell(tr, "now").setText(duration(ch.now));
			tableCell(tr, "before").setText(duration(ch.before));
			tableCell(tr, "delta").createSpan({ cls: ch.now >= ch.before ? "hours-up" : "hours-down", text: signed(ch.now - ch.before) });
			clickable(tr, `Show ${ch.path} in the diary`, () => this.showPath(ch.path));
			onMenu(tr, (at) => this.pathMenu(ch.path, at));
		}
	}

	/** Entries that claim the same minutes in these days, with the fixes; "Join all" when one stretch was tracked twice more than once. */
	private overlaps(days: Day[]) {
		const list: Overlap[] = days.flatMap((d) => findOverlaps(d, undefined, (p) => isAlongside(p, this.plugin.store.rowMap())));
		if (!list.length) return;
		const box = this.body.createDiv({ cls: "hours-overlaps" });
		const table = box.createDiv({ cls: "hours-table hours-cols-gaps" }).createDiv({ cls: "bases-table-container" });
		const rows = this.group(table, "overlaps", "Overlaps", String(list.length));
		const twice = list.filter(samePath);
		if (twice.length > 1) {
			const tr = rows.createDiv({ cls: "bases-tr tree-item-self hours-tr", attr: { "data-hours-focus": "overlaps-join-all" } });
			tableCell(tr, "time").setText("");
			tableCell(tr, "gap").setText(`Join all ${twice.length} tracked twice`);
			tableCell(tr, "fill").createSpan({ cls: "hours-gap-fill", text: "Join" });
			clickable(tr, `Join all ${twice.length} entries tracked twice`, () => void this.plugin.joinAll(twice));
		}
		for (const o of list) {
			const tr = rows.createDiv({ cls: "bases-tr tree-item-self hours-tr", attr: { "data-hours-focus": `overlap-${o.a.id}-${o.b.id}` } });
			tableCell(tr, "time").setText(`${shortDay(o.a.date)} ${shownTime(o.from)} – ${shownTime(o.to)}`);
			tableCell(tr, "gap").setText(overlapWords(o));
			tableCell(tr, "fill").createSpan({ cls: "hours-gap-fill", text: "Fix" });
			const open = (at: { x: number; y: number }) => overlapMenu(this.plugin, o, at);
			clickable(tr, `${overlapWords(o)}. Enter for fixes.`, () => {
				const r = tr.getBoundingClientRect();
				open({ x: r.left + 40, y: r.bottom });
			});
			onMenu(tr, open);
		}
	}

	/** Every goal over the dates on screen: how far along, the days it was hit, and the run going now. */
	private async goals(days: Day[], gen: number) {
		const store = this.plugin.store;
		const map = store.rowMap();
		const goals = store.rows.filter((r) => !r.archived).flatMap((r) => {
			const g = parseGoal(r.goal);
			return g ? [{ path: r.path, g }] : [];
		});
		if (!goals.length) {
			this.empty("No goals yet. Right-click a path and pick Set goal….");
			return;
		}
		const today = store.today();
		const ws = this.plugin.weekStart();
		// The runs need the weeks before the range too; read once, a few months back.
		const history = await store.days(addDays(today, -119), today).catch(() => [] as Day[]);
		if (gen !== this.drawGen) return;
		const rows = this.group(this.table("goals", [
			["path", "Path", "folder-tree"],
			["goal", "Goal", "target"],
			["done", "Done", "timer"],
			["hits", "Days", "calendar-check"],
			["run", "In a row", "flame"],
		]), "goals", "Goals", String(goals.length));
		let hitAll = 0, ofAll = 0;
		for (const { path, g } of goals) {
			const prog = progressOver(g, path, days.filter((d) => d.date <= today));
			const hits = goalHits(g, path, days, today, ws, this.plugin.isDayOff);
			const run = goalStreak(g, path, history, today, ws, this.plugin.isDayOff);
			if (hits) {
				hitAll += hits.hit;
				ofAll += hits.of;
			}
			const tr = rows.createDiv({ cls: "bases-tr tree-item-self hours-tr" + (prog && (g.atLeast ? prog.done >= prog.target : prog.done > prog.target) ? (g.atLeast ? " is-reached" : " is-over") : ""), attr: { "data-hours-focus": `goal-${keyOf(path)}` } });
			const cell = tableCell(tr, "path");
			dot(cell, path, map);
			pathText(cell, path);
			tableCell(tr, "goal").setText(goalWords(g));
			const done = tableCell(tr, "done");
			if (prog) {
				done.createSpan({ text: `${duration(prog.done)} of ${duration(prog.target)}` });
				const fill = done.createDiv({ cls: "hours-goal-meter" }).createDiv({ cls: "hours-goal-fill" });
				fill.setCssStyles({ width: `${Math.round(Math.min(1, prog.done / Math.max(1, prog.target)) * 100)}%` });
				paintPath(fill, path, map);
			}
			tableCell(tr, "hits").setText(hits ? hitsWords(hits) : "");
			tableCell(tr, "run").setText(streakWords(g, run) ?? "");
			clickable(tr, `Show ${path} in the diary`, () => this.showPath(path));
			onMenu(tr, (at) => this.pathMenu(path, at));
		}
		this.showCount(ofAll ? `Hit ${hitAll} of ${ofAll}` : `${goals.length} ${goals.length === 1 ? "goal" : "goals"}`);
	}

	/** The year a cell a day: everything tracked (or the path picked), then each path with a daily goal. */
	private year(days: Day[], from: string) {
		const store = this.plugin.store;
		const map = store.rowMap();
		const today = store.today();
		const y = +from.slice(0, 4);
		const ws = this.plugin.weekStart();
		const open = (date: string) => {
			this.tab = "diary";
			this.range = "day";
			this.anchor = date;
			void this.draw();
		};
		const pick = this.body.createDiv({ cls: "tree-item-self hours-year-pick", attr: { "data-hours-focus": "year-pick" } });
		const inner = pick.createDiv({ cls: "tree-item-inner" });
		if (this.yearPath) dot(inner, this.yearPath, map);
		inner.createSpan({ text: this.yearPath || "Everything tracked" });
		pick.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: "Path…" });
		clickable(pick, "Pick a path to show", () =>
			new PathPicker(this.app, this.plugin, (r) => {
				this.yearPath = r.path;
				void this.draw();
			}, { allowAgo: false, placeholder: "Show which path?", verb: "show", newWord: "", noNew: true }).open(),
		);
		if (this.yearPath) onMenu(pick, (at) => {
			const m = new Menu();
			m.addItem((i) => i.setTitle("Show everything tracked").setIcon("rotate-ccw").onClick(() => {
				this.yearPath = "";
				void this.draw();
			}));
			m.showAtPosition(at);
			return m;
		});
		const main = pathYear(days, y, today, this.yearPath, null);
		this.showCount(main.days ? `${main.days} ${main.days === 1 ? "day" : "days"} · ${duration(main.minutes)}` : "");
		heatmap(this.body, main, { path: this.yearPath, title: this.yearPath || "Everything tracked", rows: map, weekStart: ws, onDay: open });
		for (const r of store.rows) {
			const g = parseGoal(r.goal);
			if (r.archived || !g || g.per !== "day" || !g.atLeast || keyOf(r.path) === keyOf(this.yearPath)) continue;
			const py = pathYear(days, y, today, r.path, g.minutes);
			heatmap(this.body, py, { path: r.path, title: `${r.path} · ${goalWords(g)}`, rows: map, weekStart: ws, onDay: open });
		}
	}
}

function shortDay(date: string): string {
	const d = parseYmd(date);
	return d ? d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : date;
}

/**
 * The search box's hints, the way core Search lists its options: on an empty box, the filters; after "path:",
 * your paths; after "tag:" your tags; after "is:", "has:", "after:" and "before:", what they take. Fuzzy, as
 * every Hours picker.
 */
class FilterSuggest extends AbstractInputSuggest<{ text: string; note: string; insert: string; key?: boolean }> {
	private tags: string[] = [];

	constructor(
		app: App,
		private plugin: HoursPluginType,
		private input: HTMLInputElement,
		private onDone: (q: string) => void,
	) {
		super(app, input);
		this.limit = 30;
		void recentTags(plugin).then((t) => (this.tags = t));
	}

	protected getSuggestions(q: string): { text: string; note: string; insert: string; key?: boolean }[] {
		const head = q.slice(0, q.length - (/\S*$/.exec(q)?.[0].length ?? 0));
		const last = /\S*$/.exec(q)?.[0] ?? "";
		const m = /^(-?)(path|tag|is|has|after|before):(.*)$/i.exec(last);
		if (m) {
			const [, neg, key, part] = m;
			const k = key.toLowerCase();
			const vals =
				k === "path" ? this.plugin.store.knownPaths() :
				k === "tag" ? this.tags :
				k === "is" ? [...STATES] :
				k === "has" ? ["notes", "tags"] :
				["today", "yesterday", "7d", "30d", "week", "month", "year"];
			const fuzzy = part ? prepareFuzzySearch(part) : null;
			return vals
				.map((v) => ({ v, s: fuzzy ? fuzzy(v)?.score ?? null : 0 }))
				.filter((x) => x.s !== null)
				.sort((a, b) => (b.s ?? 0) - (a.s ?? 0))
				.map(({ v }) => ({ text: v, note: "", insert: `${head}${neg}${k}:${/\s/.test(v) ? `"${v}"` : v} ` }));
		}
		// The filters: on an empty box, or once the start of one is typed ("pa" offers path:).
		const start = last.replace(/^-/, "").toLowerCase();
		if (last.includes(":") || (!last && q.trim()) || (last && start.length < 2)) return [];
		return FILTER_HINTS.filter(([k]) => !start || k.startsWith(start)).map(([k, note]) => {
			const open = k.endsWith(":") || k === "-word";
			return { text: k, note, insert: `${head}${last.startsWith("-") && k.endsWith(":") ? "-" : ""}${k === "-word" ? "-" : open ? k : `${k} `}`, key: open };
		});
	}

	renderSuggestion(v: { text: string; note: string }, el: HTMLElement): void {
		el.addClass("mod-complex");
		const c = el.createDiv({ cls: "suggestion-content" });
		c.createDiv({ cls: "suggestion-title", text: v.text });
		if (v.note) el.createDiv({ cls: "suggestion-aux" }).createSpan({ cls: "suggestion-flair hours-muted", text: v.note });
	}

	selectSuggestion(v: { insert: string; key?: boolean }): void {
		if (!v.insert) {
			this.close();
			return;
		}
		this.setValue(v.insert);
		this.input.focus();
		if (v.key) {
			// A filter name: its values come next.
			this.input.dispatchEvent(new Event("input"));
			return;
		}
		this.close();
		this.onDone(v.insert);
	}
}
