/**
 * Plan my day: the clip picker's two panes, for time. On the left an omni search of paths (what you usually do
 * today, goals with time left, recents; type to find any, or "13:00 math"); on the right the day in half hours.
 * Enter puts the path in at the cursor for 30 minutes, and again grows it. Tab goes to the day, where j and k
 * move, x marks critical, + and - change the length, and d takes a block out. Every change is saved to the
 * daily note at once, so Esc just closes.
 */
import { Modal, Platform, prepareFuzzySearch, setIcon, SuggestModal } from "obsidian";
import { goalsProgress } from "./core/goals";
import { keyOf, rankPaths } from "./core/paths";
import { addToPlan, nextFree, planScore, type PlanItem } from "./core/plan";
import { splitRange } from "./core/query";
import { learnUsual } from "./core/usual";
import { DAY, duration, hhmm } from "./core/time";
import { dot, shownHex } from "./render";
import type HoursPlugin from "./main";
import type { Day } from "./core/day";

const STEP = 30;

interface Row {
	path: string;
	/** What it is: "usual 9:00", "1h left", "new". */
	why: string;
	isNew: boolean;
}

export class PlanModal extends Modal {
	private plan: PlanItem[] = [];
	private date = "";
	private nowMin = 0;
	private today: Day | null = null;
	private usual: { path: string; minute: number }[] = [];
	private goals = new Map<string, string>();
	private recents: string[] = [];
	private added: string[] = [];
	private rows: Row[] = [];
	private at = 0;
	/** The half hour new blocks go into. */
	private cursor = 0;
	private inDay = false;
	private saveTimer: number | null = null;
	private input!: HTMLInputElement;
	private list!: HTMLElement;
	private dayEl!: HTMLElement;
	private countEl!: HTMLElement;

	constructor(private plugin: HoursPlugin) {
		super(plugin.app);
	}

	async onOpen() {
		const el = this.modalEl;
		el.empty();
		el.className = "prompt hours-plan";
		const store = this.plugin.store;
		const now = store.nowPoint();
		this.date = now.date;
		this.nowMin = now.minute;
		const [plan, today, recents, past] = await Promise.all([
			this.plugin.readPlan(this.date),
			store.day(this.date).catch(() => null),
			store.recents(12).catch(() => [] as string[]),
			this.plugin.pastDays().catch(() => [] as Day[]),
		]);
		this.plan = plan;
		this.today = today;
		this.recents = recents;
		this.usual = learnUsual(past, this.date, store.rowMap()).map((s) => ({ path: s.path, minute: s.minute })).sort((a, b) => a.minute - b.minute);
		if (today) {
			const ws = past.slice(-6);
			for (const g of goalsProgress(store.rowMap(), today, [...ws, today], [...past.slice(-30), today]))
				if (g.goal.atLeast && !g.reached) this.goals.set(keyOf(g.path), `${duration(g.target - g.done)} left`);
		}
		this.cursor = nextFree(this.plan, this.nowMin, STEP);

		const head = el.createDiv({ cls: "hours-plan-head" });
		setIcon(head.createSpan({ cls: "hours-plan-icon" }), "calendar-clock");
		head.createSpan({ cls: "hours-plan-title", text: "Plan today" });
		this.countEl = head.createSpan({ cls: "hours-plan-count" });

		const box = el.createDiv({ cls: "prompt-input-container" });
		this.input = box.createEl("input", { cls: "prompt-input", attr: { type: "text", placeholder: "Find a path, or type 13:00 math", enterkeyhint: "done", "aria-label": "Path to plan" } });
		this.input.addEventListener("input", () => this.fill());
		this.input.addEventListener("focus", () => this.setDay(false));

		const body = el.createDiv({ cls: "hours-plan-body" });
		this.list = body.createDiv({ cls: "prompt-results hours-plan-rows", attr: { role: "listbox" } });
		this.dayEl = body.createDiv({ cls: "hours-plan-day", attr: { tabindex: "0", role: "listbox", "aria-label": "Today in half hours" } });
		this.dayEl.addEventListener("focus", () => this.setDay(true));

		const keys = el.createDiv({ cls: "prompt-instructions" });
		const hint = (cmd: string, purpose: string) => {
			const i = keys.createDiv({ cls: "prompt-instruction" });
			i.createSpan({ cls: "prompt-instruction-command", text: cmd });
			i.createSpan({ text: purpose });
		};
		if (!Platform.isMobile) {
			hint("↑↓", "to navigate");
			hint("↵", "to add 30m");
			hint("shift ↵", "to add as critical");
			hint("tab", "to the day");
			hint("x", "critical");
			hint("+ −", "longer or shorter");
			hint("d", "to remove");
			hint("esc", "to close");
		}

		const k = (mods: ("Shift" | "Mod")[], key: string, run: (e: KeyboardEvent) => boolean | void) =>
			this.scope.register(mods, key, (e) => {
				if (run(e) === false) return true;
				e.preventDefault();
				return false;
			});
		k([], "ArrowDown", () => (this.inDay ? this.moveCursor(1) : this.move(this.at + 1)));
		k([], "ArrowUp", () => (this.inDay ? this.moveCursor(-1) : this.move(this.at - 1)));
		k([], "Enter", () => (this.inDay ? this.setDay(false, true) : this.add(false)));
		k(["Shift"], "Enter", () => (this.inDay ? this.toggleCritical() : this.add(true)));
		k([], "Tab", () => this.setDay(!this.inDay, true));
		k(["Shift"], "Tab", () => this.setDay(!this.inDay, true));
		// Letter keys belong to the search box; in the day they act on the block at the cursor.
		const dayKey = (key: string, run: () => void, mods: ("Shift" | "Mod")[] = []) => k(mods, key, () => (this.inDay ? run() : false));
		dayKey("j", () => this.moveCursor(1));
		dayKey("k", () => this.moveCursor(-1));
		dayKey("x", () => this.toggleCritical());
		dayKey(" ", () => this.toggleCritical());
		dayKey("d", () => this.remove());
		dayKey("Delete", () => this.remove());
		dayKey("Backspace", () => this.remove());
		dayKey("=", () => this.resize(STEP));
		dayKey("+", () => this.resize(STEP), ["Shift"]);
		dayKey("-", () => this.resize(-STEP));
		dayKey("J", () => this.shift(STEP), ["Shift"]);
		dayKey("K", () => this.shift(-STEP), ["Shift"]);

		this.fill();
		this.drawDay();
		this.input.focus();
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
			for (const p of this.added) push(p, "just added");
			// What you usually do from now on, in time order, then goals with time left, then recents.
			for (const u of this.usual) if (u.minute >= this.cursor - 60) push(u.path, `usual ${hhmm(u.minute)}`);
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
			dot(title, r.path, store.rowMap());
			title.createSpan({ text: r.path });
			if (r.why) item.createDiv({ cls: "suggestion-aux" }).createSpan({ cls: "suggestion-flair hours-muted", text: r.why });
			item.addEventListener("mousemove", () => this.move(i, false));
			item.addEventListener("click", () => {
				this.move(i, false);
				this.add(false);
			});
		});
		if (!rows.length) this.list.createDiv({ cls: "suggestion-empty", text: "Type a path to plan it." });
		this.move(0);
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
		const path = r?.path ?? (range?.path || "");
		if (!path) return;
		let start = this.cursor, len = STEP;
		if (range) {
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

	// ------------------------------------------------------------ The day

	private setDay(on: boolean, focus = false) {
		// Into the day right after adding: the cursor goes onto the block just added, so x and + act on it.
		if (on && !this.inDay && !this.blockAt(this.cursor)) {
			const before = this.plan.find((p) => p.end === this.cursor);
			if (before) this.cursor = Math.max(before.start, this.cursor - STEP);
		}
		this.inDay = on;
		this.modalEl.toggleClass("is-in-day", on);
		if (focus) (on ? this.dayEl : this.input).focus();
		this.drawDay();
	}

	private blockAt(min: number): PlanItem | undefined {
		return this.plan.find((p) => p.start <= min && min < p.end);
	}

	private moveCursor(by: number) {
		this.cursor = Math.max(0, Math.min(DAY - STEP, this.cursor + by * STEP));
		this.drawDay();
	}

	private toggleCritical() {
		const b = this.blockAt(this.cursor);
		if (!b) return;
		b.critical = !b.critical;
		this.changed();
	}

	private remove() {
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

	private drawDay() {
		const store = this.plugin.store;
		const rows = store.rowMap();
		const el = this.dayEl;
		el.empty();
		const first = Math.min(Math.floor(this.nowMin / 60) * 60, ...this.plan.map((p) => Math.floor(p.start / 60) * 60), Math.floor(this.cursor / 60) * 60);
		const last = Math.max(22 * 60, ...this.plan.map((p) => p.end), this.cursor + STEP);
		let cursorEl: HTMLElement | null = null;
		for (let m = first; m < Math.min(DAY, last); m += STEP) {
			const b = this.blockAt(m);
			const slot = el.createDiv({ cls: "hours-plan-slot" + (m === this.cursor ? " is-selected" : "") + (m + STEP <= this.nowMin ? " is-past" : ""), attr: { role: "option" } });
			slot.createSpan({ cls: "hours-plan-time", text: m % 60 === 0 ? hhmm(m) : "" });
			const cell = slot.createDiv({ cls: "hours-plan-cell" });
			if (b) {
				cell.addClass("is-planned");
				if (b.critical) cell.addClass("is-critical");
				if (b.start >= m && b.start < m + STEP) {
					dot(cell, b.path, rows);
					cell.createSpan({ cls: "hours-plan-path", text: b.path });
					cell.createSpan({ cls: "hours-plan-len", text: `${hhmm(b.start)} – ${hhmm(b.end >= DAY ? b.end - DAY : b.end)}${b.critical ? " · critical" : ""}` });
				}
				cell.style.setProperty("--hours-plan-colour", shownHex(b.path, rows));
			}
			slot.addEventListener("click", () => {
				this.cursor = m;
				this.drawDay();
				if (!this.inDay) this.input.focus();
			});
			if (m === this.cursor) cursorEl = slot;
		}
		cursorEl?.scrollIntoView({ block: "nearest" });
		const s = planScore(this.plan, this.today);
		this.countEl.setText(s.planned ? `${duration(s.planned)} planned${s.critical ? ` · ${duration(s.critical)} critical` : ""}` : "Nothing planned yet");
	}

	// ------------------------------------------------------------ Saving

	private changed() {
		this.drawDay();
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
