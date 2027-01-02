/**
 * The Today side panel, built from Obsidian's own parts: a nav-header button row like the File explorer's (a
 * side panel hides the view header, so its actions live here, as in every core side pane), tree-item rows
 * and folding sections like Backlinks, the tag pills of Properties.
 *
 * The panel is three slots that never trade places: what runs (or "Nothing running · Start…"), then "How was
 * it?" for what just ended, then the rest (recents, today's bar and entries, tags). A redraw rebuilds the
 * first and last; the question keeps its own box, so what is typed there and its time-out live through it.
 */
import { askOneThing, bumpStep, funnelsOn, oneThingOn, setTaskState, tasksOn, tryNext, type TaskNow } from "./pyramid";
import { oneThing, type OneThing } from "./core/oneThing";
import { becomingLine } from "./core/pyramidView";
import { isAlongside, runMinutes } from "./core/alongside";
import { rateMinute } from "./core/shared";
import { Component, ItemView, Menu, setIcon, type WorkspaceLeaf } from "obsidian";
import { Ask, type AskEnd } from "./ask";
import { newestFirst, type Day, type DayEntry } from "./core/day";
import { keyOf } from "./core/paths";
import { hasTag, joinNote, tagsOf, withoutTags } from "./core/tags";
import { addDays, clock, duration, shownTime, monthStartOf, weekStartOf } from "./core/time";
import { goalHits, goalsProgress, goalStreak, goalWords, hitsWords, parseGoal, streakWords, type GoalProgress } from "./core/goals";
import { findOverlaps, overlapDevices, overlapWords } from "./core/overlaps";
import type { PathRow } from "./core/paths";
import { dayBar, dot, icon, moodBar, paintPath as paintPathFill, pathText, ratingLabel } from "./render";
import { colourDot, paintTags, tagColour } from "./colours";
import { badLinesRow, clickable, dayMenu, editEntry, entryMenu, entryRow, fillGap, gapRow, onMenu, overlapMenu, pathMenu, rowKeys, section } from "./rows";
import { tagChips, tagMenu } from "./tags";
import type HoursPlugin from "./main";
import { doneMinutes, planAt, planScore, type PlanItem } from "./core/plan";
import { isOffPath } from "./core/offClock";
import { DAY } from "./core/time";
import { startMinute } from "./core/dayStart";

export const TODAY_VIEW = "hours-today";

/** Gaps shorter than this stay out of the list (the bar still shows them). */
const LIST_GAP_MIN = 15;
/** How long "How was it?" takes to fold away; it is removed after this whatever the animation does. */
const ASK_LEAVE_MS = 180;

export class TodayView extends ItemView {
	private body!: HTMLElement;
	/** Slot 1: what runs, or "Nothing running". */
	private nowEl!: HTMLElement;
	/** Slot 2: "How was it?" for what just ended. */
	private askSlot!: HTMLElement;
	/** Slot 3: recents, today, tags. */
	private restEl!: HTMLElement;
	private timeEl: HTMLElement | null = null;
	private drawing = false;
	private again = false;
	private part = new Component();
	/** Sections folded shut in this panel. */
	private collapsed = new Set<string>();
	/** "Show only this tag": today's bar and list show only entries with it. */
	private filter: string | null = null;
	/** Header buttons in fixed places: Start or Stop (one place), Switch, Tag, Note, Review. */
	private head: Record<"run" | "switch" | "tag" | "note", HTMLElement> | null = null;
	/** Opens the tag box of what runs (set each draw). */
	private openTag: (() => void) | null = null;
	/** The tag box of what runs is open (it stays open through a redraw). */
	private tagOpen = false;
	/** The note box of what runs is open. */
	private noteOpen = false;
	/** Put the keyboard on this row after the next draw. */
	private focusNext: string | null = null;
	/** An action from this panel (start, stop, switch): the keyboard goes to what runs after the next draw. */
	private homeNext = false;
	/** "How was it?" shown here now. */
	private ask: Ask | null = null;
	/** What the minute tick updates without a full draw. */
	private shownDate = "";
	private totalEl: HTMLElement | null = null;
	/** This week's and this month's days, as of the last draw, for week and month goals. */
	private goalSpans: { week: Day[]; month: Day[] } = { week: [], month: [] };
	/** Each goal row's bar and words, so the minute can move them without a redraw. */
	private goalEls = new Map<string, { row: HTMLElement; fill: HTMLElement; flair: HTMLElement }>();
	/** The days before today, read once a day for the goals' runs and this month's hits. */
	private past: { key: string; days: Day[] | null } | null = null;
	/** Each goal's run in a row and this month's hits, as of the last draw or minute. */
	private runs = new Map<string, { run: string | null; hits: string }>();
	private barEl: HTMLElement | null = null;
	/** Today's plan and counts, read with each draw. */
	private plan: PlanItem[] = [];
	private counts: { path: string; key: string; done: number; target: number }[] = [];
	/** The pyramid's part of today: the one thing, Try next, daily tasks and funnel counts. */
	private one: OneThing = oneThing();
	private tryLine: string | null = null;
	private tasks: TaskNow[] = [];
	private funnels: { path: string; steps: string[]; values: number[] }[] = [];
	private rating: number | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: HoursPlugin,
	) {
		super(leaf);
	}

	getViewType() {
		return TODAY_VIEW;
	}
	getDisplayText() {
		return "Today";
	}
	getIcon() {
		return "timer";
	}

	/** "How was it?" is showing in this panel. */
	get asking(): boolean {
		return !!this.ask?.live;
	}

	async onOpen() {
		this.contentEl.empty();
		this.contentEl.addClass("hours-today");
		const head = this.contentEl.createDiv({ cls: "nav-header" });
		const buttons = head.createDiv({ cls: "nav-buttons-container" });
		// The pane's actions as icons in its header, the way the File explorer has New note and New folder.
		// Each keeps its place: Start and Stop share one, Tag and Note are greyed out while nothing runs.
		const nav = (name: string, label: string, go: () => void) => icon(buttons, name, label, go, "clickable-icon nav-action-button");
		this.head = {
			run: nav("play", "Start…", () => this.startOrStop()),
			switch: nav("arrow-left-right", "Switch…", () => this.plugin.running && this.plugin.pick(() => (this.homeNext = true))),
			tag: nav("tag", "Add tag", () => this.plugin.running && this.openTag?.()),
			note: nav("pencil", "Add note", () => this.openNote()),
		};
		nav("calendar-range", "Review", () => void this.plugin.openReview());
		this.body = this.contentEl.createDiv({ cls: "hours-today-body", attr: { "data-sidebar-jump-scroll": "" } });
		this.nowEl = this.body.createDiv({ cls: "hours-now-slot" });
		this.askSlot = this.body.createDiv({ cls: "hours-ask-slot" });
		this.restEl = this.body.createDiv({ cls: "hours-today-rest" });
		this.body.addEventListener("keydown", (ev) => rowKeys(this.body, ev));
		this.registerEvent(this.plugin.events.on("change", () => void this.draw()));
		// A property written into today's note (day-rating, counts) is read from the metadata cache, which catches up
		// after the file is saved: draw again once it has, or Today misses the rating just made.
		this.registerEvent(this.app.metadataCache.on("changed", (f) => { if (f.path === this.plugin.store.dailyPathFor(this.plugin.store.today())) void this.draw(); }));
		this.registerEvent(this.plugin.events.on("tick", () => this.tick()));
		this.registerEvent(this.plugin.events.on("minute", () => void this.minute()));
		this.registerEvent(this.plugin.events.on("long", () => this.nowEl.querySelector(".hours-now-flair")?.toggleClass("is-long", this.plugin.runLong)));
		// While entries are picked here, the Today count says how many.
		this.registerEvent(this.plugin.events.on("selection", () => this.showTotal()));
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf === this.leaf) this.showTab();
				this.checkShown();
			}),
		);
		// The side bar folded or another tab chosen: a question nobody can see is over.
		this.registerEvent(this.app.workspace.on("layout-change", () => this.checkShown()));
		await this.draw();
		this.showTab();
	}

	async onClose() {
		this.endAsk();
	}

	/**
	 * A sidebar holding more tabs than fit scrolls its tab strip sideways, with no scrollbar. On Windows and
	 * Linux the last tab then sits under the window's minimise, maximise and close buttons, out of reach.
	 * Slide the strip, and only the strip, so this tab can be seen and tapped. Nothing else is scrolled.
	 */
	showTab() {
		const tab = this.containerEl.closest(".workspace-tabs")?.querySelector<HTMLElement>(`.workspace-tab-header[data-type="${TODAY_VIEW}"]`);
		const strip = tab?.parentElement;
		if (!tab || !strip || strip.scrollWidth <= strip.clientWidth) return;
		const s = strip.getBoundingClientRect();
		const t = tab.getBoundingClientRect();
		if (t.right > s.right) strip.scrollLeft += Math.ceil(t.right - s.right);
		else if (t.left < s.left) strip.scrollLeft -= Math.ceil(s.left - t.left);
	}

	/** The keyboard into Today, on what runs (or Start…). Used by "Open today". */
	focusStart() {
		this.app.workspace.setActiveLeaf(this.leaf, { focus: true });
		window.setTimeout(() => this.focusHome(), 0);
	}

	/** At the next draw, the keyboard goes to the question (a stop made from anywhere). */
	askNext() {
		this.homeNext = true;
	}

	/** The keyboard to the question now. False when there is none. */
	focusAsk(): boolean {
		if (!this.ask?.live) return false;
		this.app.workspace.setActiveLeaf(this.leaf, { focus: true });
		this.ask.focusFirst();
		return true;
	}

	private startOrStop() {
		if (this.plugin.running) {
			this.homeNext = true;
			void this.plugin.stopNow();
		} else this.plugin.pick(() => (this.homeNext = true));
	}

	private tick() {
		if (this.timeEl) this.timeEl.setText(clock(this.plugin.elapsed()));
	}

	/**
	 * Each minute while something runs: only what the minute changes (the Today total and the day bar; the
	 * clock ticks by itself). The list and the rest stay as they are.
	 */
	private async minute() {
		const store = this.plugin.store;
		const today = store.today();
		if (this.drawing || today !== this.shownDate || !this.totalEl?.isConnected || !this.barEl?.isConnected) {
			await this.draw();
			return;
		}
		const [day] = await store.days(today, today);
		if (!this.barEl?.isConnected || !this.totalEl?.isConnected) return;
		const bar = this.makeBar(createDiv(), day, store.rowMap());
		this.barEl.replaceWith(bar);
		this.barEl = bar;
		this.dayTotal = day.total;
		this.showTotal();
		this.updateGoals(day);
	}

	private dayTotal = 0;

	/** The Today heading's count: the day's total, or how many entries are selected while some are. */
	private showTotal() {
		if (!this.totalEl?.isConnected) return;
		const sel = this.plugin.selection;
		this.totalEl.setText(sel.isIn(this.contentEl) ? sel.words() : this.dayTotal ? duration(this.dayTotal) : "");
	}

	/** Goals measured again with this minute's today: only their bars and words change. */
	private updateGoals(day: Day) {
		if (!this.goalEls.size) return;
		this.measureRuns(day);
		const swap = (list: Day[]) => (list.length ? list.map((d) => (d.date === day.date ? day : d)) : [day]);
		for (const g of goalsProgress(this.plugin.store.rowMap(), day, swap(this.goalSpans.week), swap(this.goalSpans.month), { off: this.plugin.isDayOff, weekStart: this.plugin.weekStart() })) {
			const el = this.goalEls.get(keyOf(g.path));
			if (!el?.row.isConnected) continue;
			el.fill.setCssStyles({ width: `${Math.round(g.fill * 100)}%` });
			el.flair.setText(this.flairOf(g));
			el.row.toggleClass("is-reached", g.reached);
			el.row.toggleClass("is-over", g.over);
		}
	}

	async draw() {
		// One draw at a time; a change during a draw draws once more after.
		if (this.drawing) {
			this.again = true;
			return;
		}
		this.drawing = true;
		try {
			const store = this.plugin.store;
			const today = store.today();
			// Week and month are read only when a goal needs them.
			const pers = new Set(store.rows.filter((r) => !r.archived).map((r) => parseGoal(r.goal)?.per).filter(Boolean));
			const wk = weekStartOf(today, this.plugin.weekStart()), mo = monthStartOf(today);
			const [days, recents, week, month] = await Promise.all([
				store.days(today, today),
				store.recents(8),
				pers.has("week") ? store.days(wk, today) : Promise.resolve([]),
				pers.has("month") ? store.days(mo, today) : Promise.resolve([]),
			]);
			this.goalSpans = { week, month };
			let r: { rating: number | null } | null;
			[this.plan, this.counts, r] = await Promise.all([this.plugin.readPlan(today).catch(() => []), this.plugin.counts(today).catch(() => []), this.plugin.dayRating(today).catch(() => null)]);
			this.rating = r?.rating ?? null;
			[this.one, this.tryLine, this.tasks, this.funnels] = await Promise.all([
				oneThingOn(this.plugin, today).catch(() => oneThing()),
				tryNext(this.plugin, today).catch(() => null),
				tasksOn(this.plugin, today).catch(() => [] as TaskNow[]),
				funnelsOn(this.plugin, today).catch(() => []),
			]);
			this.render(days[0], recents);
		} finally {
			this.drawing = false;
			if (this.again) {
				this.again = false;
				void this.draw();
			}
		}
	}

	/**
	 * Today's focus: the one thing (click to set it), Try next (yesterday's first improve line), the daily tasks due
	 * (Enter or a click ticks, the menu says Not today; a task on the running path first) and funnel counts (a step's
	 * click adds one, its menu takes one off). Rows like a file tree, so j and k reach each.
	 */
	private focusSection(parent: HTMLElement, date: string, running: string | null) {
		const rows = this.plugin.store.rowMap();
		const open = this.tasks.filter((t) => t.mark?.state !== "done" && t.mark?.state !== "skipped");
		const done = this.tasks.length - open.length;
		const box = this.section(parent, "focus", "Focus", this.tasks.length ? `${done} of ${this.tasks.length}` : "");
		const row = (focus: string, label: string, go: () => void, menu?: (at: { x: number; y: number }) => void) => {
			const el = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-focus-row", attr: { tabindex: "0", role: "button", "aria-label": label, "data-hours-focus": focus, "data-sidebar-jump-row": "", "data-sidebar-jump-label": label } });
			el.addEventListener("click", go);
			el.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					go();
				}
			});
			if (menu) onMenu(el, menu);
			return el;
		};
		// The one thing.
		const o = this.one;
		const one = row("one-thing", o.text ? `The one thing: ${o.text}. Enter changes it.` : "Set the one thing", () => void askOneThing(this.plugin, date));
		const oi = one.createDiv({ cls: "tree-item-inner" });
		setIcon(oi.createSpan({ cls: "hours-focus-icon" }), "star");
		oi.createSpan({ text: o.text || "The one thing…", cls: o.text ? "" : "hours-focus-empty" });
		if (o.done) one.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: o.done === "yes" ? "Done" : o.done === "partly" ? "Partly" : "Not done" });
		// Try next.
		if (this.tryLine) {
			const t = row("try-next", `Try next: ${this.tryLine}. Enter opens Rate the day.`, () => this.plugin.openRate());
			const ti = t.createDiv({ cls: "tree-item-inner" });
			setIcon(ti.createSpan({ cls: "hours-focus-icon" }), "flask-conical");
			ti.createSpan({ text: `Try next: ${this.tryLine}` });
		}
		// A hard day (rated 2 or less): who the nearest aim makes you, as the phone shows it.
		const bec = becomingLine(this.plugin.store.aims, this.rating);
		if (bec) {
			const b = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self hours-focus-row hours-aim-becoming", attr: { "aria-label": `${bec.text}. Who ${bec.aim} makes you.` } });
			const bi = b.createDiv({ cls: "tree-item-inner" });
			setIcon(bi.createSpan({ cls: "hours-focus-icon" }), "sprout");
			bi.createSpan({ text: bec.text });
		}
		// Daily tasks: the running path's first, then the rest; done ones after.
		const sorted = [...this.tasks].sort((a, b) => Number(isDoneish(a)) - Number(isDoneish(b)) || Number(!onPath(b, running)) - Number(!onPath(a, running)));
		for (const t of sorted) {
			const state = t.mark?.state ?? "open";
			const label = `${t.task.name}${t.task.path ? `, ${t.task.path}` : ""}. ${state === "done" ? "Done. Enter undoes it." : state === "skipped" ? "Not today. Enter undoes it." : "Enter ticks it."}`;
			const el = row(
				`task-${t.task.name}`,
				label,
				() => void setTaskState(this.plugin, t.task, state === "open" ? "tick" : "untick", date),
				(at) => {
					const m = new Menu();
					if (state !== "skipped") m.addItem((i) => i.setTitle("Not today").setIcon("circle-slash").onClick(() => void setTaskState(this.plugin, t.task, "skip", date)));
					if (t.task.path) m.addItem((i) => i.setTitle(`Start ${t.task.path}`).setIcon("play").onClick(() => void this.plugin.startPath(t.task.path, 0, { undo: true })));
					m.showAtPosition(at);
				},
			);
			if (state !== "open") el.addClass("is-done");
			const inner = el.createDiv({ cls: "tree-item-inner" });
			const box2 = inner.createEl("input", { cls: "task-list-item-checkbox", attr: { type: "checkbox", tabindex: "-1", "aria-hidden": "true" } });
			box2.checked = state === "done";
			box2.addEventListener("click", (ev) => ev.preventDefault());
			if (t.task.path) dot(inner, t.task.path, rows);
			inner.createSpan({ text: t.task.name });
		}
		// Funnel counts: "Dials 42 › Pitches 9 › Booked 1". A step's click adds one; the row (Enter, as the phone's tap)
		// opens +1 for each step, so the keyboard reaches every step from one row.
		for (const f of this.funnels) {
			const words = f.steps.map((s, i) => `${s} ${f.values[i] ?? 0}`).join(", ");
			const el = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self hours-focus-row hours-funnel", attr: { "data-hours-focus": `funnel-${f.path}`, "data-sidebar-jump-label": f.path } });
			const inner = el.createDiv({ cls: "tree-item-inner" });
			dot(inner, f.path, rows);
			const stepMenu = (at: { x: number; y: number }) => {
				const m = new Menu();
				for (const s of f.steps) m.addItem((it) => it.setTitle(`${s} +1`).setIcon("plus").onClick(() => void bumpStep(this.plugin, date, f.path, s, 1)));
				if (f.values.some((v) => v > 0)) m.addSeparator();
				f.steps.forEach((s, i) => {
					if ((f.values[i] ?? 0) > 0) m.addItem((it) => it.setTitle(`${s} -1`).setIcon("minus").onClick(() => void bumpStep(this.plugin, date, f.path, s, -1)));
				});
				m.showAtPosition(at);
				return m;
			};
			f.steps.forEach((s, i) => {
				if (i) inner.createSpan({ cls: "hours-funnel-sep", text: " › " });
				const b = inner.createSpan({ cls: "hours-funnel-step is-clickable", text: `${s} ${f.values[i] ?? 0}` });
				b.addEventListener("click", (ev) => {
					ev.stopPropagation();
					void bumpStep(this.plugin, date, f.path, s, 1);
				});
			});
			clickable(el, `${f.path}: ${words}. Enter adds one to a step.`, () => {
				const r = el.getBoundingClientRect();
				stepMenu({ x: r.left + 24, y: r.bottom });
			});
			onMenu(el, stepMenu);
		}
	}

	/** A collapsible section, the way Backlinks shows "Linked mentions". Returns where its rows go. */
	private section(parent: HTMLElement, key: string, title: string, flair = "", menu?: (at: { x: number; y: number }) => void): HTMLElement {
		return section(parent, key, title, this.collapsed, { flair, ...(menu ? { menu } : {}) });
	}

	// ------------------------------------------------------------ How was it?

	/** Shows, keeps or takes away "How was it?" to match what the plugin asks about now. */
	private syncAsk(): boolean {
		const want = this.plugin.reflecting;
		const cur = this.ask;
		if (cur && (!want || cur.entry.id !== want.id)) {
			this.ask = null;
			// Replaced by a newer question: the old one ends quietly (a typed note is kept).
			if (cur.live) cur.finish("timeout");
			const wrap = cur.el.closest<HTMLElement>(".hours-ask-wrap");
			if (want) wrap?.remove();
			else if (wrap) this.foldAway(wrap);
		}
		if (want && !this.ask && this.plugin.leafShown(this.leaf)) {
			const wrap = this.askSlot.createDiv({ cls: "hours-ask-wrap is-entering" });
			const ask: Ask = new Ask(wrap.createDiv({ cls: "hours-ask-fold" }), this.plugin, want, { cls: "hours-ask-inline", next: this.plugin.reflectingStop, onEnd: (how) => this.askEnded(ask, how) });
			this.ask = ask;
			return true;
		}
		return false;
	}

	/** Done, Skip, a face or the time-out ended the question. */
	private askEnded(ask: Ask, how: AskEnd) {
		const active = this.containerEl.doc.activeElement;
		// The keyboard was in it, or the ending came from it: back to what runs, never to a box going away.
		const back = !!active && (ask.el.contains(active) || (how !== "timeout" && this.containerEl.contains(active)));
		if (this.ask === ask) {
			this.ask = null;
			const wrap = ask.el.closest<HTMLElement>(".hours-ask-wrap");
			if (wrap) this.foldAway(wrap);
		}
		if (back) this.focusHome();
		this.plugin.endReflect(ask.entry);
	}

	/** Folds the question shut, then removes it. Removal does not wait for the animation. */
	private foldAway(wrap: HTMLElement) {
		wrap.setAttribute("inert", "");
		wrap.removeClass("is-entering");
		wrap.addClass("is-leaving");
		window.setTimeout(() => wrap.remove(), ASK_LEAVE_MS);
	}

	/** The question ends quietly (keeping a typed note) when this panel closes. */
	private endAsk() {
		const ask = this.ask;
		this.ask = null;
		if (ask?.live) ask.finish("timeout");
		ask?.el.closest(".hours-ask-wrap")?.remove();
	}

	/** Out of sight (side bar folded, another tab chosen): the question is over. */
	private checkShown() {
		if (this.ask?.live && !this.plugin.leafShown(this.leaf)) this.endAsk();
	}

	/** Turns "Show only this tag" on (or off, for the same tag again). */
	setFilter(tag: string | null) {
		this.filter = tag && this.filter?.toLowerCase() !== tag.toLowerCase() ? tag : null;
		this.collapsed.delete("today");
		void this.draw().then(() => {
			// The keyboard goes to the filter line (or the Today heading once it is off), where the change shows.
			const at = this.body.querySelector<HTMLElement>(this.filter ? ".hours-filter-row" : '[data-hours-focus="section-today"]');
			at?.focus();
		});
	}

	/** "Only #physics · 1h 10m · Clear" above the list while a tag filter is on. */
	private filterRow(parent: HTMLElement, tag: string, shown: DayEntry[]) {
		const min = shown.reduce((n, e) => n + e.min, 0);
		const row = parent.createDiv({ cls: "tree-item-self is-clickable hours-filter-row", attr: { tabindex: "0", role: "button", "aria-label": `Showing only #${tag}. Enter shows all.`, "data-hours-focus": "filter", "data-sidebar-jump-row": "", "data-sidebar-jump-open": "", "data-hours-tag": tag } });
		const inner = row.createDiv({ cls: "tree-item-inner" });
		setIcon(inner.createSpan({ cls: "hours-filter-icon" }), "filter");
		inner.createSpan({ text: "Only" });
		inner.createSpan({ cls: "hours-filter-tag", text: `#${tag}` });
		row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: `${duration(min)} · Clear` });
		paintTags(this.plugin, parent);
		const clear = () => this.setFilter(null);
		row.addEventListener("click", clear);
		row.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " " || ev.key === "Delete" || ev.key === "Backspace") {
				ev.preventDefault();
				ev.stopPropagation();
				clear();
			}
		});
	}

	/**
	 * Today's tags, most time first, like the Tags pane: a dot in the tag's colour, its name and time. Click
	 * (or Enter) shows only that tag's entries; right-click for its colour.
	 */
	private tagsSection(parent: HTMLElement, day: Day) {
		const time = new Map<string, { tag: string; min: number }>();
		for (const e of day.entries)
			for (const t of tagsOf(e.note)) {
				const k = t.toLowerCase();
				const c = time.get(k) ?? { tag: t, min: 0 };
				c.min += e.min;
				time.set(k, c);
			}
		if (!time.size) return;
		const list = [...time.values()].sort((a, b) => b.min - a.min || a.tag.localeCompare(b.tag));
		const box = this.section(parent, "tags", "Tags", String(list.length));
		for (const c of list) {
			const on = this.filter?.toLowerCase() === c.tag.toLowerCase();
			const row = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-tag-row" + (on ? " is-active" : ""), attr: { tabindex: "0", role: "button", "aria-pressed": String(on), "aria-label": on ? `Show all, not only #${c.tag}` : `Show only #${c.tag}`, "data-hours-focus": `tagrow-${c.tag.toLowerCase()}`, "data-hours-tag": c.tag, "data-sidebar-jump-label": c.tag, "data-sidebar-jump-row": "", "data-sidebar-jump-open": "" } });
			const inner = row.createDiv({ cls: "tree-item-inner" });
			colourDot(inner, tagColour(this.plugin, c.tag));
			inner.createSpan({ cls: "hours-tag-name", text: `#${c.tag}` });
			row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: duration(c.min) });
			const go = () => this.setFilter(c.tag);
			row.addEventListener("click", go);
			row.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					go();
				}
			});
			onMenu(row, (at) => tagMenu(this.plugin, c.tag, at, { back: row, filter: (t) => this.setFilter(t) }));
		}
	}

	/**
	 * Entries that claim the same minutes (the phone and the desk both tracking). Only shown when there are
	 * some. Click one for the fixes the phone offers: keep one whole, or join them.
	 */
	private overlapsSection(parent: HTMLElement, day: Day) {
		const list = findOverlaps(day, undefined, (p) => isAlongside(p, this.plugin.store.rowMap()));
		if (!list.length) return;
		const box = this.section(parent, "overlaps", "Overlaps", String(list.length));
		for (const o of list) {
			const row = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-overlap-row", attr: { tabindex: "0", role: "button", "aria-label": `${overlapWords(o)}. Enter for fixes.`, "data-hours-focus": `overlap-${o.a.id}-${o.b.id}`, "data-sidebar-jump-label": overlapWords(o), "data-sidebar-jump-row": "", "data-sidebar-jump-open": "" } });
			const inner = row.createDiv({ cls: "tree-item-inner" });
			setIcon(inner.createSpan({ cls: "hours-overlap-icon" }), "alert-triangle");
			inner.createSpan({ text: overlapWords(o) });
			const dev = overlapDevices(o);
			row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: dev ? `${duration(o.to - o.from)} · ${dev}` : duration(o.to - o.from) });
			const open = (at: { x: number; y: number }) => overlapMenu(this.plugin, o, at);
			// A click from the keyboard (Sidebar Jump's Enter) has no mouse spot: the menu opens under the row.
			row.addEventListener("click", (ev) => {
				const r = row.getBoundingClientRect();
				open(ev.detail ? { x: ev.clientX, y: ev.clientY } : { x: r.left + 40, y: r.bottom });
			});
			row.addEventListener("keydown", (ev) => {
				if (ev.key !== "Enter" && ev.key !== " ") return;
				ev.preventDefault();
				const r = row.getBoundingClientRect();
				open({ x: r.left + 40, y: r.bottom });
			});
			onMenu(row, open);
		}
	}

	/**
	 * Goals and limits from the paths table, each over its own span, with a thin bar of how far along. Only
	 * shown when a path has a goal. Click starts the path; right-click changes the goal.
	 */
	private goalsSection(parent: HTMLElement, day: Day) {
		this.measureRuns(day);
		const rows = this.plugin.store.rowMap();
		this.goalEls.clear();
		const list = goalsProgress(rows, day, this.goalSpans.week.length ? this.goalSpans.week : [day], this.goalSpans.month.length ? this.goalSpans.month : [day], { off: this.plugin.isDayOff, weekStart: this.plugin.weekStart() });
		if (!list.length && !this.counts.length) return;
		const aims = list.filter((g) => g.goal.atLeast).length + this.counts.length;
		const hit = list.filter((g) => g.reached).length + this.counts.filter((c) => c.done >= c.target).length;
		const box = this.section(parent, "goals", "Goals", aims ? `${hit}/${aims}` : "");
		this.countRows(box, rows);
		for (const g of list) {
			const state = g.over ? " is-over" : g.reached ? " is-reached" : "";
			const label = `${g.path}: ${duration(g.done)} of ${goalWords(g.goal)}`;
			const row = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-goal-row" + state, attr: { tabindex: "0", role: "button", "aria-label": `${label}. Enter starts it.`, "data-hours-focus": `goal-${keyOf(g.path)}`, "data-sidebar-jump-label": g.path, "data-sidebar-jump-row": "", "data-sidebar-jump-open": "" } });
			const inner = row.createDiv({ cls: "tree-item-inner hours-goal-inner" });
			const top = inner.createDiv({ cls: "hours-goal-line" });
			dot(top, g.path, rows);
			pathText(top, g.path);
			const meter = inner.createDiv({ cls: "hours-goal-meter" }).createDiv({ cls: "hours-goal-fill" });
			meter.setCssStyles({ width: `${Math.round(g.fill * 100)}%` });
			paintPathFill(meter, g.path, rows);
			const flair = row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: this.flairOf(g) });
			this.goalEls.set(keyOf(g.path), { row, fill: meter, flair });
			const more = this.runs.get(keyOf(g.path));
			if (more?.hits) row.setAttr("title", `${goalWords(g.goal)}\n${[more.run, `${more.hits} this month`].filter(Boolean).join(" · ")}`);
			const go = () => {
				this.homeNext = true;
				void this.plugin.startPath(g.path, 0, { undo: true });
			};
			row.addEventListener("click", go);
			row.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					go();
				}
			});
			onMenu(row, (at) => pathMenu(this.plugin, g.path, at, row, () => (this.homeNext = true)));
		}
	}

	/** Count goals: "Outreach 3/5". A click adds one; the menu takes one away. */
	private countRows(box: HTMLElement, rows: Map<string, PathRow>) {
		for (const c of this.counts) {
			const reached = c.done >= c.target;
			const row = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-goal-row" + (reached ? " is-reached" : ""), attr: { tabindex: "0", role: "button", "aria-label": `${c.path}: ${c.done} of ${c.target} today. Enter adds one.`, "data-hours-focus": `count-${c.key}`, "data-sidebar-jump-label": c.path, "data-sidebar-jump-row": "", "data-sidebar-jump-open": "" } });
			const inner = row.createDiv({ cls: "tree-item-inner hours-goal-inner" });
			const top = inner.createDiv({ cls: "hours-goal-line" });
			dot(top, c.path, rows);
			pathText(top, c.path);
			const meter = inner.createDiv({ cls: "hours-goal-meter" }).createDiv({ cls: "hours-goal-fill" });
			meter.setCssStyles({ width: `${Math.round(Math.min(1, c.done / Math.max(1, c.target)) * 100)}%` });
			paintPathFill(meter, c.path, rows);
			row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: reached ? `${c.done}/${c.target} · Done` : `${c.done}/${c.target} · Add one` });
			const add = (by: number) => {
				this.focusNext = `count-${c.key}`;
				void this.plugin.addCount(c.key, by);
			};
			row.addEventListener("click", () => add(1));
			row.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					add(1);
				}
			});
			onMenu(row, (at) => {
				const m = new Menu();
				m.addItem((i) => i.setTitle("Add one").setIcon("plus").onClick(() => add(1)));
				m.addItem((i) => i.setTitle("Take one away").setIcon("minus").setDisabled(c.done <= 0).onClick(() => add(-1)));
				m.addItem((i) => i.setTitle(`Start ${c.path}`).setIcon("play").onClick(() => void this.plugin.startPath(c.path, 0, { undo: true })));
				m.showAtPosition(at);
				return m;
			});
		}
	}

	/** Today's plan: each block with what was kept of it, the one for now marked. Empty: one row to make one. */
	private planSection(parent: HTMLElement, day: Day, rows: Map<string, PathRow>) {
		const plan = this.plan;
		const isToday = day.date === this.plugin.store.today();
		if (!isToday) return;
		const s = planScore(plan, day, (p) => isOffPath(p, rows), rows);
		const flair = !plan.length ? " " : s.critical ? `${duration(s.criticalDone)} of ${duration(s.critical)} critical` : `${duration(s.done)} of ${duration(s.planned)}`;
		const box = this.section(parent, "plan", "Plan", flair, (at) => {
			const m = new Menu();
			m.addItem((i) => i.setTitle(plan.length ? "Change the plan…" : "Plan today…").setIcon("calendar-clock").onClick(() => this.plugin.openPlan()));
			m.addItem((i) => i.setTitle("Plan tomorrow…").setIcon("calendar-plus").onClick(() => this.plugin.openPlan(null, addDays(day.date, 1))));
			m.addItem((i) => i.setTitle("Rate the day…").setIcon("star").onClick(() => this.plugin.openRate(day.date)));
			if (plan.length) m.addItem((i) => i.setTitle("Clear the plan").setIcon("trash-2").onClick(() => void this.plugin.savePlan(day.date, [])));
			m.showAtPosition(at);
			return m;
		});
		const open = () => this.plugin.openPlan();
		if (!plan.length) {
			const row = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-plan-empty", attr: { tabindex: "0", role: "button", "data-hours-focus": "plan-new", "data-sidebar-jump-row": "", "data-sidebar-jump-open": "", "data-sidebar-jump-label": "Plan today" } });
			row.createDiv({ cls: "tree-item-inner", text: "Plan today…" });
			row.addEventListener("click", open);
			row.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					open();
				}
			});
			return;
		}
		const nowMin = this.plugin.store.nowPoint().minute;
		const cur = planAt(plan, nowMin);
		for (const p of plan) {
			const len = p.end - p.start;
			const kept = Math.min(len, doneMinutes(p, day, rows));
			const past = p.end <= nowMin;
			const isNow = cur?.now && cur.item === p;
			const row = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-plan-row" + (isNow ? " is-active" : "") + (past ? " is-past" : "") + (p.critical ? " is-critical" : ""), attr: { tabindex: "0", role: "button", "aria-label": `${shownTime(p.start)} ${p.path}${p.critical ? ", critical" : ""}. ${duration(kept)} of ${duration(len)} kept. Enter starts it.`, "data-hours-focus": `plan-${p.start}`, "data-sidebar-jump-label": p.path, "data-sidebar-jump-row": "", "data-sidebar-jump-open": "" } });
			const inner = row.createDiv({ cls: "tree-item-inner" });
			inner.createSpan({ cls: "hours-plan-at", text: shownTime(p.start) });
			dot(inner, p.path, rows);
			pathText(inner, p.path);
			const word = past || kept ? `${duration(kept)} of ${duration(len)}` : duration(len);
			row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: p.critical ? `${word} · critical` : word });
			const go = () => {
				this.homeNext = true;
				void this.plugin.startPath(p.path, 0, { undo: true });
			};
			row.addEventListener("click", go);
			row.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					go();
				}
			});
			onMenu(row, (at) => {
				const m = new Menu();
				m.addItem((i) => i.setTitle(`Start ${p.path}`).setIcon("play").onClick(go));
				m.addItem((i) => i.setTitle(p.critical ? "Not critical" : "Mark critical").setIcon("flag").onClick(() => void this.plugin.savePlan(day.date, plan.map((x) => (x === p ? { ...x, critical: !x.critical } : x)))));
				m.addItem((i) => i.setTitle("Remove from plan").setIcon("x").onClick(() => void this.plugin.savePlan(day.date, plan.filter((x) => x !== p))));
				m.addItem((i) => i.setTitle("Change the plan…").setIcon("calendar-clock").onClick(() => this.plugin.openPlan(p.start)));
				m.showAtPosition(at);
				return m;
			});
		}
		// Last: rate the day, from the time set in Settings (or any time for a past day). It says the rating once there is one.
		const now = this.plugin.store.nowPoint();
		if (this.rating === null && day.date === now.date && now.minute < rateMinute(this.plugin.store.shared)) return;
		const rate = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-plan-rate", attr: { tabindex: "0", role: "button", "data-hours-focus": "plan-rate", "data-sidebar-jump-row": "", "data-sidebar-jump-open": "", "data-sidebar-jump-label": "Rate the day" } });
		rate.createDiv({ cls: "tree-item-inner", text: this.rating === null ? "Rate the day…" : "Day rated" });
		if (this.rating !== null) rate.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: ratingLabel(this.rating, this.plugin.store.shared.rating === "faces" ? "faces" : "stars") });
		const doRate = () => this.plugin.openRate(day.date);
		rate.addEventListener("click", doRate);
		rate.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				doRate();
			}
		});
	}

	/** "1h 20m to go", with the run going now once there is one: "Done · 6 days in a row". */
	private flairOf(g: GoalProgress): string {
		const run = this.runs.get(keyOf(g.path))?.run;
		return run ? `${goalFlair(g)} · ${run}` : goalFlair(g);
	}

	/**
	 * Each goal's run in a row and this month's hits. The days before today are read once a day, after the panel
	 * is drawn (the goals show at once, their runs a moment later); today is measured fresh each time.
	 */
	private measureRuns(day: Day) {
		const store = this.plugin.store;
		const goals = store.rows.filter((r) => !r.archived && parseGoal(r.goal));
		this.runs.clear();
		if (!goals.length) return;
		if (this.past?.key !== day.date) {
			const key = day.date;
			this.past = { key, days: null };
			void store.days(addDays(day.date, -89), addDays(day.date, -1)).then((days) => {
				if (this.past?.key !== key) return;
				this.past.days = days;
				void this.draw();
			}).catch(() => undefined);
			return;
		}
		if (!this.past.days) return;
		const ws = this.plugin.weekStart();
		const all = [...this.past.days, day];
		const month = all.filter((d) => d.date >= monthStartOf(day.date));
		for (const r of goals) {
			const g = parseGoal(r.goal)!;
			const h = goalHits(g, r.path, month, day.date, ws, this.plugin.isDayOff);
			this.runs.set(keyOf(r.path), { run: streakWords(g, goalStreak(g, r.path, all, day.date, ws, this.plugin.isDayOff)), hits: h ? hitsWords(h) : "" });
		}
	}

	/** Opens the note box of what runs, in place. */
	private openNote() {
		if (!this.plugin.running) return;
		this.noteOpen = true;
		void this.draw().then(() => this.body.querySelector<HTMLInputElement>(".hours-now-note")?.focus());
	}

	/** Back to the running row, after a box closed from the keyboard. */
	private focusNow() {
		this.nowEl.querySelector<HTMLElement>('[data-hours-focus="now-top"]')?.focus();
	}

	/** The keyboard to what runs, or to "Nothing running · Start…": always a row that is there. */
	private focusHome() {
		this.nowEl.querySelector<HTMLElement>('[data-hours-focus="now-top"], [data-hours-focus="now-start"]')?.focus();
	}

	/** Today's bar, with how it felt under it. */
	private makeBar(parent: HTMLElement, day: Day, rows: Map<string, PathRow>): HTMLElement {
		const filter = this.filter;
		const dim = filter ? (e: DayEntry) => !hasTag(e.note, filter) : undefined;
		const now = this.plugin.store.todayPoint();
		const origin = startMinute(this.plugin.store.shared.dayStarts);
		const bar = dayBar(parent, day, {
			rows,
			onEntry: (e) => editEntry(this.plugin, e),
			// A gap in the small hours after midnight is filled on the next calendar date, where its entry goes.
			onGap: (g) => (g.start >= DAY ? fillGap(this.plugin, addDays(day.date, 1), { start: g.start - DAY, end: g.end - DAY }) : fillGap(this.plugin, day.date, { start: g.start, end: Math.min(DAY, g.end) })),
			dim,
			onDrag: (e, edge, m, partner) => void this.plugin.dragEdge(e, edge, m, partner),
			nowMin: now.date === day.date ? now.minute : undefined,
			origin,
		});
		moodBar(bar, day, { scale: this.plugin.store.shared.rating, onEntry: (e) => editEntry(this.plugin, e), dim, legend: false });
		// The plan as a thin line under the bar: where the day was meant to go, critical blocks marked.
		if (this.plan.length && day.date === now.date) {
			const strip = createDiv({ cls: "hours-plan-strip", attr: { "aria-hidden": "true" } });
			const line = bar.querySelector(".hours-bar");
			if (line) line.after(strip);
			else bar.appendChild(strip);
			for (const p of this.plan) {
				const b = strip.createDiv({ cls: "hours-plan-strip-block" + (p.critical ? " is-critical" : "") });
				b.setCssStyles({ left: `${(p.start / DAY) * 100}%`, width: `${((Math.min(DAY, p.end) - p.start) / DAY) * 100}%` });
				paintPathFill(b, p.path, rows);
			}
		}
		return bar;
	}

	private render(day: Day, recents: string[]) {
		const store = this.plugin.store;
		const rows = store.rowMap();
		const run = this.plugin.running;
		// Keep the keyboard, and what is being typed, where it was through a redraw.
		const active = this.body.doc.activeElement;
		const focused = active && (this.nowEl.contains(active) || this.restEl.contains(active)) ? (active as HTMLElement) : null;
		const focusSlot = focused && this.nowEl.contains(focused) ? this.nowEl : this.restEl;
		const focusKey = focused?.getAttr("data-hours-focus") ?? null;
		const kept = focused?.tagName === "INPUT" ? { value: (focused as HTMLInputElement).value, at: (focused as HTMLInputElement).selectionStart } : null;
		this.nowEl.empty();
		this.restEl.empty();
		this.removeChild(this.part);
		this.part = this.addChild(new Component());
		this.timeEl = null;
		this.shownDate = day.date;

		// The header: Start and Stop swap in one place; Tag and Note grey out while nothing runs.
		const h = this.head;
		if (h) {
			const state = run ? "stop" : "start";
			if (h.run.getAttr("data-hours-state") !== state) {
				h.run.setAttr("data-hours-state", state);
				setIcon(h.run, run ? "square" : "play");
				h.run.setAttr("aria-label", run ? "Stop" : "Start…");
			}
			// Start already opens the picker while idle, so Switch waits for something to switch from.
			for (const el of [h.switch, h.tag, h.note]) {
				el.toggleClass("is-disabled", !run);
				el.setAttr("aria-disabled", String(!run));
			}
		}

		// Slot 1: what runs now.
		const now = this.nowEl.createDiv({ cls: "tree-item hours-now" + (run ? " is-running" : "") });
		this.openTag = null;
		if (run) {
			// One row, like a file in the File explorer: dot, name, and the clock where a count would be.
			const other = run.device !== store.device;
			const since = `since ${shownTime(run.start)}${other ? ` on ${run.device}` : ""}`;
			const top = now.createDiv({ cls: "tree-item-self hours-now-top is-clickable", attr: { role: "button", tabindex: "0", "aria-label": `${run.shown}, ${since}. Click to edit.`, "data-hours-focus": "now-top", "data-sidebar-jump-label": run.shown, "data-sidebar-jump-row": "", "data-sidebar-jump-open": "" } });
			const inner = top.createDiv({ cls: "tree-item-inner" });
			dot(inner, run.shown, rows);
			pathText(inner, run.shown, "hours-now-path");
			// "14:05 · 1:12:04": when it began, then how long it has run.
			const flair = top.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair hours-now-flair" + (this.plugin.runLong ? " is-long" : "") });
			flair.createSpan({ cls: "hours-now-since", text: `${shownTime(run.start)} · ` });
			this.timeEl = flair.createSpan({ cls: "hours-now-time", text: clock(this.plugin.elapsed()) });
			top.addEventListener("click", () => editEntry(this.plugin, run));
			top.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					editEntry(this.plugin, run);
				}
			});
			onMenu(top, (at) => entryMenu(this.plugin, run, at));
			// Where it runs, only when that is not here.
			if (other) now.createDiv({ cls: "hours-now-meta", text: `On ${run.device}` });
			// Tags only when there are some, or the box is open (the header's tag button opens it).
			tagChips(now, this.plugin, {
				path: run.shown,
				note: () => run.note,
				save: (note) => this.plugin.setNote(run, note),
				filter: (t) => this.setFilter(t),
				onTag: (t) => this.setFilter(t),
				noAddButton: true,
				startOpen: this.tagOpen,
				picking: (open) => (this.tagOpen = open),
				opener: (open) => (this.openTag = open),
				onDone: () => this.focusNow(),
			});
			// The note: its words as a quiet line (click to change), or a box while it is being written.
			const words = withoutTags(run.note);
			if (this.noteOpen) {
				const note = noteRow(now).createEl("input", { cls: "hours-now-note", attr: { type: "text", placeholder: "What are you doing?", "aria-label": "Note", "data-hours-focus": "now-note", enterkeyhint: "done" } });
				note.value = words;
				let done = false;
				const finish = (keep: boolean, back: boolean) => {
					if (done) return;
					done = true;
					this.noteOpen = false;
					const v = joinNote(note.value, tagsOf(run.note));
					if (back) this.focusNext = "now-top";
					if (keep && v !== run.note) void this.plugin.setNote(run, v);
					else void this.draw();
				};
				note.addEventListener("keydown", (ev) => {
					if (ev.isComposing) return;
					if (ev.key === "Enter") {
						ev.preventDefault();
						finish(true, true);
					} else if (ev.key === "Escape") {
						ev.preventDefault();
						ev.stopPropagation();
						finish(false, true);
					}
				});
				note.addEventListener("blur", () => window.setTimeout(() => note.isConnected && finish(true, false), 0));
			} else if (words) {
				const line = now.createDiv({ cls: "tree-item-self is-clickable hours-now-words", attr: { tabindex: "0", role: "button", "aria-label": `Note: ${words}. Enter to change.`, "data-hours-focus": "now-words", "data-sidebar-jump-row": "", "data-sidebar-jump-open": "" } });
				line.setText(words);
				const open = () => this.openNote();
				line.addEventListener("click", open);
				line.addEventListener("keydown", (ev) => {
					if (ev.key === "Enter" || ev.key === " ") {
						ev.preventDefault();
						open();
					}
				});
			}
		} else {
			this.tagOpen = false;
			this.noteOpen = false;
			const idle = now.createDiv({ cls: "tree-item-self is-clickable hours-now-top hours-now-idle", attr: { role: "button", tabindex: "0", "aria-label": "Start…", "data-hours-focus": "now-start", "data-sidebar-jump-label": "Start", "data-sidebar-jump-row": "", "data-sidebar-jump-open": "" } });
			const inner = idle.createDiv({ cls: "tree-item-inner" });
			// With a plan, the idle row is the planned block: one tap starts it.
			const due = planAt(this.plan, store.nowPoint().minute);
			const planned = due && !due.item.done && (due.now || due.item.start - store.nowPoint().minute <= 30) ? due.item : null;
			if (planned) {
				dot(inner, planned.path, rows);
				pathText(inner, planned.path);
				idle.setAttr("aria-label", `Start ${planned.path}, planned at ${shownTime(planned.start)}`);
				idle.setAttr("data-sidebar-jump-label", planned.path);
			} else inner.createSpan({ text: "Nothing running" });
			idle.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: planned ? `Planned ${shownTime(planned.start)} · Start` : "Start…" });
			const go = planned
				? () => {
						this.homeNext = true;
						void this.plugin.startPath(planned.path, 0, { undo: true });
					}
				: () => this.plugin.pick(() => (this.homeNext = true));
			idle.addEventListener("click", go);
			idle.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					go();
				}
			});
		}
		// Alongside paths: each its own row, with how long it has run. Enter or a click stops it.
		const cal = store.nowPoint();
		for (const a of this.plugin.prefs.alongRuns) {
			const row = now.createDiv({ cls: "tree-item-self is-clickable hours-now-along", attr: { role: "button", tabindex: "0", "aria-label": `${a.path} alongside, ${duration(runMinutes(a, cal.date, cal.minute))}. Enter stops it.`, "data-hours-focus": `along-${a.path}`, "data-sidebar-jump-label": a.path, "data-sidebar-jump-row": "" } });
			const inner = row.createDiv({ cls: "tree-item-inner" });
			dot(inner, a.path, rows);
			pathText(inner, a.path, "hours-now-path");
			row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: `${duration(runMinutes(a, cal.date, cal.minute))} · Stop` });
			const stop = () => void this.plugin.stopAlongside(a.path);
			row.addEventListener("click", stop);
			row.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					stop();
				}
			});
		}

		// Slot 3. Recents: one tap switches (with Undo in a notice).
		const b = this.restEl;
		this.focusSection(b, day.date, run?.shown ?? null);
		this.planSection(b, day, rows);
		const list = recents.filter((p) => !run || keyOf(p) !== keyOf(run.shown)).slice(0, 5);
		if (list.length) {
			const box = this.section(b, "recent", "Recent");
			for (const p of list) {
				const row = box.createDiv({ cls: "tree-item" }).createDiv({ cls: "tree-item-self is-clickable hours-recent", attr: { tabindex: "0", role: "button", "aria-label": `Start ${p}`, "data-hours-focus": `recent-${keyOf(p)}`, "data-sidebar-jump-row": "", "data-sidebar-jump-open": "", "data-sidebar-jump-label": p } });
				const inner = row.createDiv({ cls: "tree-item-inner" });
				dot(inner, p, rows);
				pathText(inner, p);
				const min = day.rolled.get(keyOf(p));
				if (min) row.createDiv({ cls: "tree-item-flair-outer" }).createSpan({ cls: "tree-item-flair", text: duration(min) });
				const go = () => {
					this.homeNext = true;
					void this.plugin.startPath(p, 0, { undo: true });
				};
				row.addEventListener("click", go);
				onMenu(row, (at) => pathMenu(this.plugin, p, at, row, () => (this.homeNext = true)));
				row.addEventListener("keydown", (ev) => {
					if (ev.key === "Enter" || ev.key === " ") {
						ev.preventDefault();
						go();
					}
				});
			}
		}

		// Today's bar and entries, gaps in between.
		const f = this.filter;
		if (f && !day.entries.some((e) => hasTag(e.note, f))) this.filter = null;
		const filter = this.filter;
		const shows = (e: DayEntry) => !filter || hasTag(e.note, filter);
		this.overlapsSection(b, day);
		const box = this.section(b, "today", "Today", day.total ? duration(day.total) : " ", (at) => dayMenu(this.plugin, day.date, at));
		this.totalEl = box.parentElement?.querySelector<HTMLElement>(":scope > .hours-section-title .tree-item-flair") ?? null;
		this.dayTotal = day.total;
		this.showTotal();
		this.barEl = this.makeBar(box, day, rows);
		if (filter) this.filterRow(box, filter, day.entries.filter(shows));
		const ul = box.createDiv({ cls: "hours-entries" });
		// Newest first, gaps of a quarter hour or more between their neighbours. With a tag filter, no gaps.
		// What runs is the row at the top already, so the list starts with what came before it.
		const done = day.entries.filter((e) => !e.running);
		const items = filter ? newestFirst(done.filter(shows), [], LIST_GAP_MIN) : newestFirst(done, day.gaps, LIST_GAP_MIN);
		if (!day.entries.length) ul.createDiv({ cls: "hours-empty", text: "Nothing tracked yet today." });
		for (const it of items) {
			if ("id" in it) entryRow(ul, it, this.plugin, { markdown: { component: this.part, sourcePath: "" } });
			else gapRow(ul, day.date, it, this.plugin);
		}
		if (day.bad > 0) badLinesRow(box, this.plugin, day.date, day.bad);
		this.tagsSection(b, day);
		this.goalsSection(b, day);

		// Slot 2: the question, kept as it is unless it changed.
		const asked = this.syncAsk();

		// Where the keyboard goes now. A Stop made here: to the question's first face, the next step.
		if (asked && this.homeNext && !run && this.ask) {
			this.homeNext = false;
			this.ask.focusFirst();
		} else if (this.homeNext) {
			this.homeNext = false;
			this.focusHome();
		} else if (this.focusNext) {
			const el = this.nowEl.querySelector<HTMLElement>(`[data-hours-focus="${this.focusNext}"]`);
			this.focusNext = null;
			el?.focus({ preventScroll: true });
		} else if (focused && !focused.isConnected) {
			// A tag that was just removed: the keyboard goes to the tags' "Add tag" in the same block.
			const el = focusKey ? (focusSlot.querySelector<HTMLElement>(`[data-hours-focus="${CSS.escape(focusKey)}"]`) ?? (focusKey.startsWith("tag-") ? focusSlot.querySelector<HTMLElement>('[data-hours-focus="tag-add"]') : null)) : null;
			if (el) {
				if (el.tagName === "INPUT" && kept) {
					(el as HTMLInputElement).value = kept.value;
					(el as HTMLInputElement).setSelectionRange(kept.at, kept.at);
				}
				el.focus({ preventScroll: true });
				// The tag box was open when a tag was added: open it again, so the next tag can be typed.
				if (focusKey === "tag-input" && el.hasClass("hours-tag-add")) el.click();
			}
			// What had the keyboard is gone (a row that ended): what runs gets it, so the keys still work.
			else this.focusHome();
		}
	}
}

/** "1h 20m to go", "Done", "10m over", "40m left". */
function goalFlair(g: GoalProgress): string {
	if (g.reached) return "Done";
	if (g.over) return `${duration(g.done - g.target)} over`;
	return g.goal.atLeast ? `${duration(g.target - g.done)} to go` : `${duration(g.target - g.done)} left`;
}

/** A tree row around the note box, so keyboard moves (and Sidebar Jump) stop on it; Enter or a click types. */
function noteRow(parent: HTMLElement): HTMLElement {
	const row = parent.createDiv({ cls: "tree-item-self hours-now-note-row" });
	row.addEventListener("click", (ev) => {
		const input = row.querySelector("input");
		if (input && ev.target !== input) input.focus();
	});
	return row;
}

function isDoneish(t: TaskNow): boolean {
	return t.mark?.state === "done" || t.mark?.state === "skipped";
}

function onPath(t: TaskNow, running: string | null): boolean {
	return !!running && !!t.task.path && keyOf(t.task.path) === keyOf(running);
}
