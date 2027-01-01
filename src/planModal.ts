/**
 * Plan my day: the clip picker's two panes, for time. On the left an omni search of paths (what you usually do
 * today, goals with time left, recents; type to find any, or "13:00 math"); on the right the day in half hours.
 * Enter puts the path in at the cursor for 30 minutes, and again grows it. Tab goes to the day, where j and k
 * move, x marks critical, + and - change the length, and d takes a block out. With the mouse: drag a block's
 * bottom edge to change its length, drag the block to move it, drag over empty time to plan the path picked on
 * the left. Every change is saved to the daily note at once, so Esc just closes.
 */
import { Modal, Platform, prepareFuzzySearch, setIcon, SuggestModal } from "obsidian";
import { goalsProgress } from "./core/goals";
import { keyOf, rankPaths } from "./core/paths";
import { addToPlan, joinPlan, nextFree, placeFree, planScore, usualBlocks, type PlanItem } from "./core/plan";
import { splitRange } from "./core/query";
import { learnUsual, usualLength } from "./core/usual";
import { addDays, DAY, duration, shownTime } from "./core/time";
import { dot, shownHex } from "./render";
import type HoursPlugin from "./main";
import type { Day } from "./core/day";

const STEP = 30;

interface Row {
	path: string;
	/** What it is: "usual 9:00", "1h left", "new". */
	why: string;
	isNew: boolean;
	/** A row that does something instead of planning a path: fill the day, rate yesterday. */
	run?: () => void;
	icon?: string;
}

export class PlanModal extends Modal {
	private plan: PlanItem[] = [];
	private date = "";
	private nowMin = 0;
	private today: Day | null = null;
	private usual: { path: string; minute: number }[] = [];
	private goals = new Map<string, string>();
	private yesterday: PlanItem[] = [];
	private yesterdayRated = true;
	private yesterdayTracked = false;
	private lengths = new Map<string, number>();
	/** Plans before each change, for Ctrl+Z. */
	private history: PlanItem[][] = [];
	private saved: PlanItem[] = [];
	/** What the day before is called in "Same as …": yesterday, or today when planning tomorrow. */
	private dayName = "yesterday";
	private recents: string[] = [];
	private added: string[] = [];
	private rows: Row[] = [];
	private at = 0;
	/** The half hour new blocks go into. */
	private cursor = 0;
	/** Where picking several half hours began (v, Shift+arrow, Shift+click), or null. */
	private mark: number | null = null;
	private inDay = false;
	private saveTimer: number | null = null;
	private input!: HTMLInputElement;
	private list!: HTMLElement;
	private dayEl!: HTMLElement;
	private countEl!: HTMLElement;
	private keysEl!: HTMLElement;
	/** A drag in the day, from pointer down to pointer up. */
	private drag: { mode: "resize" | "move" | "paint" | "select"; from: number; offset: number; block: PlanItem | null; base: PlanItem[]; last: number; moved: boolean; id: number } | null = null;

	/** `at`: open on the day side with the cursor on this minute (Change the plan… on a block). */
	constructor(
		private plugin: HoursPlugin,
		private at0: number | null = null,
		/** Another day to plan (tomorrow, at the end of the day). Default: today. */
		private forDate: string | null = null,
	) {
		super(plugin.app);
	}

	async onOpen() {
		const el = this.modalEl;
		el.empty();
		el.className = "prompt hours-plan";
		// The plan has its own keys (j, k, h, l, gg, G, x, c, J, K and the rest): Sidebar Jump leaves them alone.
		// Esc still steps back one thing at a time, here.
		this.containerEl.setAttr("data-sidebar-jump-own-keys", "");
		el.setAttr("data-sidebar-jump-own-keys", "");
		const store = this.plugin.store;
		const now = store.nowPoint();
		this.date = this.forDate ?? now.date;
		const isToday = this.date === now.date;
		// Another day has no "now": nothing is past, and the day starts at 7:00.
		this.nowMin = isToday ? now.minute : -1;
		const yday = addDays(this.date, -1);
		const [plan, today, recents, past, yplan, yrating, counts] = await Promise.all([
			this.plugin.readPlan(this.date),
			store.day(this.date).catch(() => null),
			store.recents(12).catch(() => [] as string[]),
			this.plugin.pastDays().catch(() => [] as Day[]),
			this.plugin.readPlan(yday).catch(() => [] as PlanItem[]),
			isToday ? this.plugin.dayRating(yday).catch(() => null) : Promise.resolve({ rating: 0, improve: [] }),
			isToday ? this.plugin.counts(this.date).catch(() => []) : Promise.resolve([]),
		]);
		this.plan = joinPlan(plan);
		this.saved = this.plan.map((p) => ({ ...p }));
		this.yesterday = yplan;
		this.yesterdayRated = yrating !== null;
		this.yesterdayTracked = !!past.find((d) => d.date === yday && d.total > 0);
		for (const c of counts) this.goals.set(keyOf(c.path), `${c.done}/${c.target} today`);
		this.today = today;
		this.recents = recents;
		this.usual = learnUsual(past, this.date, store.rowMap()).map((s) => ({ path: s.path, minute: s.minute })).sort((a, b) => a.minute - b.minute);
		for (const u of this.usual) this.lengths.set(u.path, usualLength(past, u.path)?.median ?? 60);
		if (today) {
			const ws = past.slice(-6);
			for (const g of goalsProgress(store.rowMap(), today, [...ws, today], [...past.slice(-30), today], { off: this.plugin.isDayOff, weekStart: this.plugin.weekStart() }))
				if (g.goal.atLeast && !g.reached) this.goals.set(keyOf(g.path), `${duration(g.target - g.done)} left`);
		}
		this.cursor = this.at0 ?? nextFree(this.plan, isToday ? this.nowMin : 7 * 60, STEP);

		const head = el.createDiv({ cls: "hours-plan-head" });
		setIcon(head.createSpan({ cls: "hours-plan-icon" }), "calendar-clock");
		head.createSpan({ cls: "hours-plan-title", text: isToday ? "Plan today" : this.date === addDays(now.date, 1) ? "Plan tomorrow" : `Plan ${this.date}` });
		this.dayName = isToday ? "yesterday" : "today";
		this.countEl = head.createSpan({ cls: "hours-plan-count" });

		const box = el.createDiv({ cls: "prompt-input-container" });
		this.input = box.createEl("input", { cls: "prompt-input", attr: { type: "text", placeholder: "Find a path, or type 13:00 math", enterkeyhint: "done", "aria-label": "Path to plan" } });
		this.input.addEventListener("input", () => this.fill());
		this.input.addEventListener("focus", () => { this.setDay(false); this.drawKeys(); });

		const body = el.createDiv({ cls: "hours-plan-body" });
		this.list = body.createDiv({ cls: "prompt-results hours-plan-rows", attr: { role: "listbox", tabindex: "0", "aria-label": "Paths to plan" } });
		this.list.addEventListener("focus", () => { this.setDay(false); this.drawKeys(); });
		this.input.addEventListener("blur", () => window.setTimeout(() => this.drawKeys(), 0));
		this.dayEl = body.createDiv({ cls: "hours-plan-day", attr: { tabindex: "0", role: "listbox", "aria-label": "Today in half hours" } });
		this.dayEl.addEventListener("focus", () => this.setDay(true));
		this.dayEl.addEventListener("pointerdown", (e) => this.dragStart(e));
		this.dayEl.addEventListener("pointermove", (e) => this.dragMove(e));
		this.dayEl.addEventListener("pointerup", (e) => this.dragEnd(e));
		this.dayEl.addEventListener("pointercancel", () => this.dragCancel());

		// The keys of the side you are on: the list's, or the day's.
		this.keysEl = el.createDiv({ cls: "prompt-instructions" });

		const k = (mods: ("Shift" | "Mod")[], key: string, run: (e: KeyboardEvent) => boolean | void) =>
			this.scope.register(mods, key, (e) => {
				if (run(e) === false) return true;
				e.preventDefault();
				return false;
			});
		k([], "ArrowDown", () => (this.inDay ? this.moveCursor(1) : this.move(this.at + 1)));
		k([], "ArrowUp", () => (this.inDay ? this.moveCursor(-1) : this.move(this.at - 1)));
		// Shift+arrow picks several half hours, like selecting text.
		k(["Shift"], "ArrowDown", () => (this.inDay ? this.extend(1) : false));
		k(["Shift"], "ArrowUp", () => (this.inDay ? this.extend(-1) : false));
		// Vim keys in the list, where letters go to the search box.
		k(["Mod"], "j", () => (this.inDay ? false : this.move(this.at + 1)));
		k(["Mod"], "k", () => (this.inDay ? false : this.move(this.at - 1)));
		k([], "Enter", () => (this.inDay ? this.setDay(false, true) : this.add(false)));
		k(["Shift"], "Enter", () => (this.inDay ? this.toggleCritical() : this.add(true)));
		k([], "Tab", () => (this.inDay ? this.toList() : this.setDay(true, true)));
		// Undo the last change. In the search box with text, Ctrl+Z undoes the typing instead.
		k(["Mod"], "z", () => (!this.inDay && this.input.value ? false : this.undo()));
		k(["Shift"], "Tab", () => (this.inDay ? this.toList() : this.setDay(true, true)));
		// Letter keys belong to the search box; in the day they act on the block at the cursor.
		const dayKey = (key: string, run: () => void, mods: ("Shift" | "Mod")[] = []) => k(mods, key, () => (this.inDay ? run() : false));
		dayKey("v", () => this.toggleMark());
		// One key, three places: the day, the list (vim keys), or the search box (it types).
		const where = (key: string, day: () => void, list: () => void, mods: ("Shift" | "Mod")[] = []) =>
			k(mods, key, () => (this.inDay ? day() : this.typing() ? false : list()));
		where("j", () => this.moveCursor(1), () => this.move(this.at + 1));
		where("k", () => this.moveCursor(-1), () => this.move(this.at - 1));
		where("l", () => undefined, () => this.setDay(true, true));
		where("/", () => this.toSearch(), () => this.toSearch());
		where("i", () => (Date.now() - this.gAt < 800 ? this.toSearch() : undefined), () => this.toSearch());
		where("g", () => { this.gAt = Date.now(); }, () => {
			// gg: the top of the list. g then i: search.
			if (Date.now() - this.gAt < 800) { this.gAt = 0; this.move(0); } else this.gAt = Date.now();
		});
		where("G", () => undefined, () => this.move(Number.MAX_SAFE_INTEGER), ["Shift"]);
		dayKey("x", () => this.remove());
		dayKey("c", () => this.toggleCritical());
		// Space picks several half hours: press it, move, then Enter and a path fills them.
		dayKey(" ", () => this.toggleMark());
		dayKey("d", () => this.remove());
		dayKey("Delete", () => this.remove());
		dayKey("Backspace", () => this.remove());
		dayKey("=", () => this.resize(STEP));
		dayKey("+", () => this.resize(STEP), ["Shift"]);
		dayKey("-", () => this.resize(-STEP));
		dayKey("J", () => this.shift(STEP), ["Shift"]);
		dayKey("K", () => this.shift(-STEP), ["Shift"]);
		dayKey("h", () => this.toList());
		dayKey("ArrowLeft", () => this.toList());
		// Right arrow at the end of the search box (or with it empty) goes into the day, as Left comes back.
		k([], "ArrowRight", () => {
			if (this.inDay) return false;
			const i = this.input;
			if (this.typing() && i.value && (i.selectionStart ?? 0) < i.value.length) return false;
			this.setDay(true, true);
		});
		k(["Mod"], "l", () => this.setDay(true, true));
		k(["Mod"], "h", () => this.toList());

		// Obsidian's own Esc of a window hands the key on afterwards: the note behind takes the keyboard for a
		// moment and it lands in the search box. Here Esc steps back one thing at a time, so it keeps the key.
		const esc = (this.scope as unknown as { keys?: { key: string | null; modifiers: string | null; func: () => unknown }[] }).keys?.find((x) => x.key === "Escape" && !x.modifiers);
		if (esc)
			esc.func = () => {
				this.onEscapeKey();
				return false;
			};

		this.fill();
		this.drawKeys();
		this.drawDay();
		if (this.at0 !== null) this.setDay(true, true);
		else if (this.plugin.prefs.planOpensIn === "search" || Platform.isMobile) this.input.focus();
		else this.list.focus();
	}

	/** The search box has the keyboard: letters type. Otherwise, in the list, letters are vim keys. */
	private typing(): boolean {
		return activeDocument.activeElement === this.input;
	}
	private gAt = 0;
	/** gi (or /, or i) goes to the search box, as in vim. */
	private toSearch() {
		this.gAt = 0;
		this.input.focus();
		this.input.select();
	}
	private toList() {
		this.setDay(false);
		this.list.focus();
	}

	private drawKeys() {
		const keys = this.keysEl;
		keys.empty();
		if (Platform.isMobile) return;
		const hint = (cmd: string, purpose: string) => {
			const i = keys.createDiv({ cls: "prompt-instruction" });
			i.createSpan({ cls: "prompt-instruction-command", text: cmd });
			i.createSpan({ text: purpose });
		};
		if (this.mark !== null) {
			hint("j k", "to pick more");
			hint("space", "to stop");
			hint("↵", "then a path to fill it");
			hint("c", "critical");
			hint("d", "to clear");
			hint("ctrl z", "to undo");
			hint("esc", "to stop");
		} else if (this.inDay) {
			hint("j k", "to move");
			hint("space", "to pick several");
			hint("+ −", "longer or shorter");
			hint("shift j k", "to move the block");
			hint("c", "critical");
			hint("x", "to remove");
			hint("drag", "the bottom edge to resize");
			hint("ctrl z", "to undo");
			hint("h", "to the list");
		} else {
			const typing = this.typing();
			hint(typing ? "↑↓" : "j k", "to navigate");
			hint("↵", "to add 30m");
			hint("shift ↵", "to add as critical");
			hint(typing ? "tab" : "l", "to the day");
			if (!typing) hint("gi", "to search");
			hint(this.mark !== null ? "↵" : "drag", this.mark !== null ? "to fill the picked time" : "in the day to plan");
			hint("esc", typing ? "to the list" : "to close");
		}
	}

	/** Obsidian's Esc for a modal: in the day it goes back to the list; in the list it closes. */
	onEscapeKey() {
		if (this.mark !== null) {
			// One Esc does one thing: the pick ends and the keyboard stays in the day.
			this.clearMark();
		} else if (this.inDay) this.toList();
		else if (this.typing() && !Platform.isMobile) this.toList();
		else this.close();
	}

	onClose() {
		this.flush();
		this.contentEl.empty();
	}

	// ------------------------------------------------------------ The list

	private fill() {
		const q = this.input.value.trim();
		const range = splitRange(q);
		const word = range ? range.path : q.replace(/^\d{1,2}:\d{2}\s*|\s*\d{1,2}:\d{2}$/g, "").trim();
		const store = this.plugin.store;
		const rows: Row[] = [];
		const seen = new Set<string>();
		const push = (path: string, why: string, isNew = false) => {
			const key = keyOf(path);
			if (seen.has(key)) return;
			seen.add(key);
			rows.push({ path, why, isNew });
		};
		if (!word) {
			const free = (blocks: PlanItem[]) => placeFree(this.plan, blocks, this.fromNow()).length - this.plan.length;
			const yRow = (n: number) => `${n} block${n === 1 ? "" : "s"}`;
			if (!this.yesterdayRated && (this.yesterday.length || this.yesterdayTracked))
				rows.push({ path: "Rate yesterday", why: "not rated", isNew: false, icon: "star", run: () => this.plugin.openRate(addDays(this.date, -1)) });
			const usual = usualBlocks(this.usual, (p) => this.lengths.get(p) ?? 60, STEP);
			const nu = free(usual);
			if (nu > 0) rows.push({ path: "Fill with my usual day", why: yRow(nu), isNew: false, icon: "wand-2", run: () => this.fillWith(usual, "usual") });
			const ny = free(this.yesterday);
			if (ny > 0) rows.push({ path: `Same as ${this.dayName}`, why: yRow(ny), isNew: false, icon: "copy", run: () => this.fillWith(this.yesterday, "yesterday") });
			for (const p of this.added) push(p, "just added");
			// What you usually do from now on, in time order, then goals with time left, then recents.
			for (const u of this.usual) if (u.minute >= this.cursor - 60) push(u.path, `usual ${shownTime(u.minute)}`);
			for (const [key, left] of this.goals) {
				const r = store.rowMap().get(key);
				if (r) push(r.path, left);
			}
			for (const p of this.recents) push(p, "recent");
			// Then every other path, so the list is never only one or two.
			for (const r of store.rowMap().values()) if (!r.archived) push(r.path, "");
		} else {
			const pool = { recents: this.recents, known: store.knownPaths(), rows: store.rowMap(), aliases: store.aliases };
			for (const c of rankPaths(word, pool)) push(c.path, c.isNew ? "new" : (this.goals.get(keyOf(c.path)) ?? (c.recent ? "recent" : "")), c.isNew);
		}
		this.rows = rows;
		this.list.empty();
		rows.forEach((r, i) => {
			const item = this.list.createDiv({ cls: "suggestion-item mod-complex hours-suggestion", attr: { role: "option" } });
			const title = item.createDiv({ cls: "suggestion-content" }).createDiv({ cls: "suggestion-title" });
			if (r.icon) {
				item.addClass("hours-plan-action");
				setIcon(title.createSpan({ cls: "hours-plan-action-icon" }), r.icon);
			} else dot(title, r.path, store.rowMap());
			title.createSpan({ text: r.path });
			if (r.why) item.createDiv({ cls: "suggestion-aux" }).createSpan({ cls: "suggestion-flair hours-muted", text: r.why });
			item.addEventListener("mousemove", () => this.move(i, false));
			item.addEventListener("click", () => {
				this.move(i, false);
				this.add(false);
			});
		});
		if (!rows.length) this.list.createDiv({ cls: "suggestion-empty", text: "Type a path to plan it." });
		// Right after adding, the cursor stays on what you added, so Enter again makes it longer.
		const justAdded = !q && this.added.length ? rows.findIndex((r) => !r.run) : -1;
		this.move(Math.max(0, justAdded));
	}

	private move(i: number, scroll = true) {
		const items = this.list.querySelectorAll<HTMLElement>(".suggestion-item");
		if (!items.length) return;
		this.at = Math.max(0, Math.min(items.length - 1, i));
		items.forEach((r, n) => r.toggleClass("is-selected", n === this.at));
		if (scroll) items[this.at].scrollIntoView({ block: "nearest" });
	}

	private add(critical: boolean) {
		const q = this.input.value.trim();
		const range = splitRange(q);
		const lead = /^(\d{1,2}):(\d{2})\b/.exec(q) ?? /\b(\d{1,2}):(\d{2})$/.exec(q);
		const r = this.rows[this.at];
		if (r?.run && !q) {
			r.run();
			return;
		}
		const path = (r?.run ? "" : r?.path) ?? (range?.path || "");
		if (!path) return;
		let start = this.cursor, len = STEP;
		const picked = this.range();
		if (picked && !range && !lead) {
			// Several half hours picked: the path fills all of them.
			start = picked.start;
			len = picked.end - picked.start;
			this.mark = null;
			this.drawKeys();
		} else if (range) {
			start = range.start;
			len = Math.max(5, Math.min(DAY, range.end) - range.start);
		} else if (lead) start = Math.min(DAY - STEP, +lead[1] * 60 + +lead[2]);
		this.plan = addToPlan(this.plan, path, start, len, critical);
		this.cursor = Math.min(DAY - STEP, start + len);
		this.added = [path, ...this.added.filter((p) => keyOf(p) !== keyOf(path))];
		this.input.value = "";
		this.changed();
		this.fill();
	}

	/** Plans start from now: the half hour that holds now. */
	private fromNow(): number {
		return this.nowMin < 0 ? 0 : Math.floor(this.nowMin / STEP) * STEP;
	}

	/** Fills the free time from now with your usual day, or yesterday's plan. Ctrl+Z takes it back. */
	private fillWith(blocks: PlanItem[], what: "usual" | "yesterday") {
		const before = this.plan.length;
		this.plan = placeFree(this.plan, blocks.map((b) => ({ ...b, done: false })), this.fromNow());
		this.cursor = nextFree(this.plan, Math.max(this.nowMin, 7 * 60), STEP);
		this.changed();
		this.fill();
		this.flash(`${this.plan.length - before} blocks from ${what === "usual" ? "your usual day" : this.dayName}. Ctrl+Z to undo.`);
	}

	private flash(text: string) {
		this.countEl.setText(text);
		window.setTimeout(() => this.drawDay(false), 2500);
	}

	private undo() {
		const last = this.history.pop();
		if (!last) return;
		this.plan = last;
		this.saved = last.map((p) => ({ ...p }));
		this.drawDay();
		this.queueSave();
		this.fill();
	}

	// ------------------------------------------------------------ The day

	private setDay(on: boolean, focus = false) {
		// Into the day right after adding: the cursor goes onto the block just added, so x and + act on it.
		if (on && !this.inDay && !this.blockAt(this.cursor)) {
			const before = this.plan.find((p) => p.end === this.cursor);
			if (before) this.cursor = Math.max(before.start, this.cursor - STEP);
		}
		const was = this.inDay;
		this.inDay = on;
		this.modalEl.toggleClass("is-in-day", on);
		if (was !== on) this.drawKeys();
		if (focus) (on ? this.dayEl : this.input).focus();
		this.drawDay();
	}

	/** The path tracked most in the half hour from `m`, or null. */
	private didAt(m: number): string | null {
		let best: string | null = null, most = 0;
		const end = Math.min(m + STEP, this.nowMin);
		for (const e of this.today?.entries ?? []) {
			const t = Math.min(end, e.running ? this.nowMin : e.until) - Math.max(m, e.start);
			if (t > most) {
				most = t;
				best = e.shown;
			}
		}
		return most >= 5 ? best : null;
	}

	/** The block in the half hour from `min`: one that starts at 8:45 shows in the 8:30 half hour. */
	private blockAt(min: number): PlanItem | undefined {
		return this.plan.find((p) => p.start <= min && min < p.end) ?? this.plan.find((p) => p.start < min + STEP && p.end > min);
	}

	private moveCursor(by: number) {
		this.cursor = Math.max(0, Math.min(DAY - STEP, this.cursor + by * STEP));
		this.drawDay();
	}

	/** The half hours picked, start and end, or null when only the cursor is. */
	private range(): { start: number; end: number } | null {
		if (this.mark === null) return null;
		return { start: Math.min(this.mark, this.cursor), end: Math.max(this.mark, this.cursor) + STEP };
	}

	private toggleMark() {
		this.mark = this.mark === null ? this.cursor : null;
		this.drawKeys();
		this.drawDay();
	}

	private extend(by: number) {
		if (this.mark === null) {
			this.mark = this.cursor;
			this.drawKeys();
		}
		this.moveCursor(by);
	}

	private clearMark() {
		if (this.mark === null) return;
		this.mark = null;
		this.drawKeys();
		this.drawDay();
	}

	/** The plan with the time from `start` to `end` cut out; blocks that cross an edge are cut there. */
	private without(start: number, end: number): PlanItem[] {
		const out: PlanItem[] = [];
		for (const p of this.plan) {
			if (p.end <= start || p.start >= end) out.push(p);
			else {
				if (p.start < start) out.push({ ...p, end: start });
				if (p.end > end) out.push({ ...p, start: end });
			}
		}
		return out;
	}

	private toggleCritical() {
		const r = this.range();
		if (r) {
			const hit = this.plan.filter((p) => p.start < r.end && p.end > r.start);
			if (!hit.length) return;
			const on = hit.some((p) => !p.critical);
			// Only the picked time changes: a block that sticks out keeps its own state outside it.
			const inside = hit.map((p) => ({ ...p, start: Math.max(p.start, r.start), end: Math.min(p.end, r.end), critical: on }));
			this.plan = [...this.without(r.start, r.end), ...inside].sort((a, b) => a.start - b.start);
			this.changed();
			return;
		}
		const b = this.blockAt(this.cursor);
		if (!b) return;
		b.critical = !b.critical;
		this.changed();
	}

	private remove() {
		const r = this.range();
		if (r) {
			this.plan = this.without(r.start, r.end);
			this.mark = null;
			this.drawKeys();
			this.changed();
			return;
		}
		const b = this.blockAt(this.cursor);
		if (!b) return;
		this.plan = this.plan.filter((p) => p !== b);
		this.changed();
	}

	private resize(by: number) {
		const b = this.blockAt(this.cursor);
		if (!b) return;
		const end = Math.max(b.start + STEP, Math.min(DAY, b.end + by));
		if (by > 0 && this.plan.some((p) => p !== b && p.start >= b.end && p.start < end)) {
			// Growing pushes into the next block: that one gives way.
			this.plan = addToPlan(this.plan.filter((p) => p !== b), b.path, b.start, end - b.start, b.critical);
		} else b.end = end;
		this.changed();
	}

	private shift(by: number) {
		const b = this.blockAt(this.cursor);
		if (!b) return;
		const len = b.end - b.start;
		const start = Math.max(0, Math.min(DAY - len, b.start + by));
		this.plan = addToPlan(this.plan.filter((p) => p !== b), b.path, start, len, b.critical);
		this.cursor = Math.max(0, Math.min(DAY - STEP, this.cursor + (start - b.start)));
		this.changed();
	}

	// ------------------------------------------------------------ The mouse

	/** The half hour under the pointer. Above or below the day: its first or last half hour. */
	private minuteAt(y: number): number {
		const slots = this.dayEl.querySelectorAll<HTMLElement>(".hours-plan-slot");
		if (!slots.length) return this.cursor;
		const top = slots[0].getBoundingClientRect().top;
		const h = slots[0].getBoundingClientRect().height || 26;
		const i = Math.max(0, Math.min(slots.length - 1, Math.floor((y - top) / h)));
		return Number(slots[i].dataset.min);
	}

	private dragStart(e: PointerEvent) {
		if (e.button !== 0) return;
		const t = e.target as HTMLElement;
		const slot = t.closest<HTMLElement>(".hours-plan-slot");
		if (!slot) return;
		const m = Number(slot.dataset.min);
		const b = this.blockAt(m) ?? null;
		const grip = !!t.closest(".hours-plan-grip");
		// On a touch screen a drag scrolls the day, except on a block's edge.
		if (e.pointerType === "touch" && !grip) return;
		// Shift: pick several half hours, from the cursor (a click) or across a drag.
		const mode = e.shiftKey ? "select" : grip && b ? "resize" : b ? "move" : "paint";
		if (mode === "select") {
			if (this.mark === null) this.mark = this.cursor;
			this.cursor = m;
			this.drawKeys();
			this.drawDay(false);
		} else if (this.mark !== null) this.clearMark();
		this.drag = { mode, from: m, offset: b ? m - b.start : 0, block: b, base: this.plan.map((p) => ({ ...p })), last: m, moved: false, id: e.pointerId };
		this.dayEl.setPointerCapture(e.pointerId);
		e.preventDefault();
	}

	private dragMove(e: PointerEvent) {
		const d = this.drag;
		if (!d || e.pointerId !== d.id) return;
		// Near the top or bottom edge the day scrolls.
		const r = this.dayEl.getBoundingClientRect();
		if (e.clientY > r.bottom - 24) this.dayEl.scrollTop += 12;
		else if (e.clientY < r.top + 24) this.dayEl.scrollTop -= 12;
		const m = this.minuteAt(e.clientY);
		if (m === d.last) return;
		d.last = m;
		d.moved = true;
		const b = d.block;
		const others = b ? d.base.filter((p) => !(p.start === b.start && p.end === b.end && p.path === b.path)) : d.base;
		if (d.mode === "resize" && b) {
			const end = Math.max(b.start + STEP, Math.min(DAY, m + STEP));
			this.plan = addToPlan(others, b.path, b.start, end - b.start, b.critical);
			this.cursor = end - STEP;
		} else if (d.mode === "move" && b) {
			const len = b.end - b.start;
			const start = Math.max(0, Math.min(DAY - len, m - d.offset));
			this.plan = addToPlan(others, b.path, start, len, b.critical);
			this.cursor = start + d.offset;
		} else if (d.mode === "select") {
			this.cursor = m;
		} else if (d.mode === "paint") {
			const path = this.rows[this.at]?.path;
			if (!path) return;
			const start = Math.min(d.from, m);
			const end = Math.max(d.from, m) + STEP;
			this.plan = addToPlan(d.base, path, start, end - start, false);
			this.cursor = m;
		}
		this.drawDay(false);
	}

	private dragEnd(e: PointerEvent) {
		const d = this.drag;
		if (!d || e.pointerId !== d.id) return;
		this.drag = null;
		if (this.dayEl.hasPointerCapture(e.pointerId)) this.dayEl.releasePointerCapture(e.pointerId);
		if (d.mode === "select") {
			this.dayEl.focus();
			return;
		}
		if (!d.moved) {
			// A click: the cursor goes there. On empty time, the path picked on the left is planned there.
			this.cursor = d.from;
			if (!d.block && !this.inDay) {
				this.add(false);
				return;
			}
			this.drawDay();
			return;
		}
		if (d.mode === "paint") {
			const path = this.rows[this.at]?.path;
			if (path) this.added = [path, ...this.added.filter((p) => keyOf(p) !== keyOf(path))];
			this.input.value = "";
			this.fill();
		}
		this.changed();
	}

	private dragCancel() {
		if (!this.drag) return;
		this.plan = this.drag.base;
		this.drag = null;
		this.drawDay();
	}

	private drawDay(scroll = true) {
		const store = this.plugin.store;
		const rows = store.rowMap();
		const el = this.dayEl;
		el.empty();
		// While a drag runs, the rows it started with stay: a block dragged out of the morning must not make the
		// morning rows go, or the whole day jumps under the mouse.
		const shown = [...this.plan, ...(this.drag?.base ?? [])];
		const first = Math.min(Math.floor((this.nowMin < 0 ? 7 * 60 : this.nowMin) / 60) * 60, ...shown.map((p) => Math.floor(p.start / 60) * 60), Math.floor(this.cursor / 60) * 60);
		const last = Math.max(22 * 60, ...shown.map((p) => p.end), this.cursor + STEP);
		let cursorEl: HTMLElement | null = null;
		const sel = this.range();
		for (let m = first; m < Math.min(DAY, last); m += STEP) {
			const b = this.blockAt(m);
			const inRange = !!sel && m >= sel.start && m < sel.end;
			const slot = el.createDiv({ cls: "hours-plan-slot" + (m === this.cursor ? " is-selected" : "") + (inRange ? " is-in-range" : "") + (m + STEP <= this.nowMin ? " is-past" : ""), attr: { role: "option", "data-min": String(m) } });
			slot.createSpan({ cls: "hours-plan-time", text: m % 60 === 0 ? shownTime(m) : "" });
			// What you really did then: a thin bar in its path's colour, beside the plan.
			const did = this.didAt(m);
			const bar = slot.createSpan({ cls: "hours-plan-did" });
			if (did) {
				bar.style.setProperty("--hours-plan-colour", shownHex(did, rows));
				bar.addClass("is-done");
				bar.setAttr("aria-label", `Tracked: ${did}`);
			}
			if (this.nowMin >= m && this.nowMin < m + STEP) {
				slot.addClass("is-now");
				slot.style.setProperty("--hours-plan-now", `${((this.nowMin - m) / STEP) * 100}%`);
			}
			const cell = slot.createDiv({ cls: "hours-plan-cell" });
			if (b) {
				cell.addClass("is-planned");
				if (b.critical) cell.addClass("is-critical");
				if (b.start >= m && b.start < m + STEP) {
					dot(cell, b.path, rows);
					cell.createSpan({ cls: "hours-plan-path", text: b.path });
					cell.createSpan({ cls: "hours-plan-len", text: `${shownTime(b.start)} – ${shownTime(b.end >= DAY ? b.end - DAY : b.end)}${b.critical ? " · critical" : ""}` });
				}
				cell.style.setProperty("--hours-plan-colour", shownHex(b.path, rows));
				if (b.start >= m && b.start < m + STEP) cell.addClass("is-first");
				// The last half hour of a block has the edge you drag to change its length.
				if (m + STEP >= b.end) {
					cell.addClass("is-last");
					cell.createDiv({ cls: "hours-plan-grip", attr: { "aria-label": "Drag to change the length" } });
				}
			} else cell.addClass("is-free");
			if (m === this.cursor) cursorEl = slot;
		}
		if (scroll) cursorEl?.scrollIntoView({ block: "nearest" });
		const s = planScore(this.plan, this.today, undefined, this.plugin.store.rowMap());
		if (sel) {
			this.countEl.setText(`${duration(sel.end - sel.start)} picked · ${shownTime(sel.start)} – ${shownTime(sel.end)}`);
			return;
		}
		this.countEl.setText(s.planned ? `${duration(s.planned)} planned${s.critical ? ` · ${duration(s.critical)} critical` : ""}` : "Nothing planned yet");
	}

	// ------------------------------------------------------------ Saving

	private changed() {
		this.plan = joinPlan(this.plan);
		if (JSON.stringify(this.plan) !== JSON.stringify(this.saved)) {
			this.history.push(this.saved);
			if (this.history.length > 50) this.history.shift();
			this.saved = this.plan.map((p) => ({ ...p }));
		}
		this.drawDay();
		this.queueSave();
	}

	private queueSave() {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => this.flush(), 400);
	}

	private flush() {
		if (this.saveTimer === null) return;
		window.clearTimeout(this.saveTimer);
		this.saveTimer = null;
		void this.plugin.savePlan(this.date, this.plan);
	}
}

interface CountRow {
	path: string;
	key: string;
	done: number;
	target: number;
}

/** "Add one to a count…": the count goals, fuzzy. Enter adds one; Shift+Enter takes one away. */
export class CountPicker extends SuggestModal<CountRow> {
	private less = false;

	constructor(
		private plugin: HoursPlugin,
		private rows: CountRow[],
	) {
		super(plugin.app);
		this.setPlaceholder("Find a count");
		this.emptyStateText = "No counts. Give a path a goal like 5 times a day.";
		this.setInstructions([
			{ command: "↵", purpose: "to add one" },
			{ command: "shift ↵", purpose: "to take one away" },
			{ command: "esc", purpose: "to close" },
		]);
		this.scope.register(["Shift"], "Enter", (e) => {
			this.less = true;
			// The list's own Enter picks the selected row.
			(this as unknown as { chooser?: { useSelectedItem?: (e: KeyboardEvent) => void } }).chooser?.useSelectedItem?.(e);
			return false;
		});
	}

	getSuggestions(q: string): CountRow[] {
		const f = prepareFuzzySearch(q.trim());
		return q.trim() ? this.rows.filter((r) => f(r.path)) : this.rows;
	}

	renderSuggestion(r: CountRow, el: HTMLElement) {
		el.addClass("mod-complex");
		const t = el.createDiv({ cls: "suggestion-content" }).createDiv({ cls: "suggestion-title" });
		dot(t, r.path, this.plugin.store.rowMap());
		t.createSpan({ text: r.path });
		el.createDiv({ cls: "suggestion-aux" }).createSpan({ cls: "suggestion-flair", text: `${r.done}/${r.target}` });
	}

	onChooseSuggestion(r: CountRow) {
		void this.plugin.addCount(r.key, this.less ? -1 : 1);
	}
}
