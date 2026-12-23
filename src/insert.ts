/**
 * Two pickers for writing: "Insert tracked time…" (a day, week, month, path, tag or search, as text or a live block)
 * and "Find when…" (the entries a search finds; open the day in Review or link its daily note).
 */
import { Platform, SuggestModal, type App, type Editor, type MarkdownFileInfo, type MarkdownView } from "obsidian";
import type { Day } from "./core/day";
import { findEntries, insertChoices, type Found, type InsertPick } from "./core/insert";
import { duration } from "./core/time";
import { dot, rangeText } from "./render";
import { recentTags } from "./tags";
import type HoursPlugin from "./main";

/** Shift+Enter chooses too, with the event saying Shift was held. */
function shiftEnter(m: SuggestModal<unknown>) {
	m.scope.register(["Shift"], "Enter", (ev) => {
		m.selectActiveSuggestion(ev);
		return false;
	});
}

export class InsertPicker extends SuggestModal<InsertPick> {
	private paths: string[] = [];
	private tags: string[] = [];

	constructor(
		app: App,
		private plugin: HoursPlugin,
		private editor: Editor,
		private ctx: MarkdownView | MarkdownFileInfo,
	) {
		super(app);
		this.setPlaceholder("Day, week, month, path, #tag, or search…");
		this.setInstructions([
			{ command: "↵", purpose: "to insert as text" },
			{ command: "shift ↵", purpose: "to insert a live block" },
			{ command: "esc", purpose: "to close" },
		]);
		this.limit = 60;
		shiftEnter(this);
	}

	onOpen(): void {
		void super.onOpen();
		const store = this.plugin.store;
		void Promise.all([store.recents(8).catch(() => [] as string[]), recentTags(this.plugin).catch(() => [] as string[])]).then(([recent, tags]) => {
			const seen = new Set<string>();
			this.paths = [...recent, ...store.knownPaths()].filter((p) => {
				const k = p.toLowerCase();
				if (seen.has(k)) return false;
				seen.add(k);
				return true;
			});
			this.tags = tags;
			this.inputEl.dispatchEvent(new Event("input"));
		});
	}

	getSuggestions(q: string): InsertPick[] {
		const store = this.plugin.store;
		return insertChoices(q, { today: store.nowPoint().date, anchor: this.plugin.anchorOf(this.ctx), weekStart: this.plugin.prefs.weekStart, paths: this.paths, tags: this.tags });
	}

	renderSuggestion(p: InsertPick, el: HTMLElement): void {
		el.addClass("mod-complex", "hours-suggestion");
		const title = el.createDiv({ cls: "suggestion-content" }).createDiv({ cls: "suggestion-title" });
		if (p.kind === "path") dot(title, p.path!, this.plugin.store.rowMap());
		title.createSpan({ text: p.label });
		el.createDiv({ cls: "suggestion-aux" }).createSpan({ cls: "suggestion-flair", text: p.aux });
	}

	onChooseSuggestion(p: InsertPick, ev: MouseEvent | KeyboardEvent): void {
		void this.plugin.insertPick(this.editor, this.ctx, p, ev.shiftKey);
	}
}

export class FindPicker extends SuggestModal<Found> {
	private days: Day[] | null = null;
	/** The note open when the picker opened: where Shift+Enter writes the link. */
	private target = this.app.workspace.activeEditor;

	constructor(
		app: App,
		private plugin: HoursPlugin,
	) {
		super(app);
		this.setPlaceholder("Find entries: words, #tag, path:, after:7d…");
		const ins = [
			{ command: "↵", purpose: "to open the day in Review" },
			{ command: Platform.isMacOS ? "cmd ↵" : "ctrl ↵", purpose: "to open its daily note" },
		];
		if (this.target?.editor) ins.push({ command: "shift ↵", purpose: "to link the day here" });
		ins.push({ command: "esc", purpose: "to close" });
		this.setInstructions(ins);
		this.limit = 100;
		this.emptyStateText = "Reading…";
		shiftEnter(this);
		this.scope.register(["Mod"], "Enter", (ev) => {
			this.selectActiveSuggestion(ev);
			return false;
		});
	}

	onOpen(): void {
		void super.onOpen();
		void this.plugin.allDays().then((d) => {
			this.days = d;
			this.emptyStateText = "Nothing found.";
			this.inputEl.dispatchEvent(new Event("input"));
		}).catch((e: unknown) => {
			this.emptyStateText = `Could not read: ${e instanceof Error ? e.message : String(e)}`;
			this.inputEl.dispatchEvent(new Event("input"));
		});
	}

	getSuggestions(q: string): Found[] {
		if (!this.days) return [];
		return findEntries(this.days, q, this.plugin.store.nowPoint().date, this.limit);
	}

	renderSuggestion(f: Found, el: HTMLElement): void {
		el.addClass("mod-complex", "hours-suggestion");
		const content = el.createDiv({ cls: "suggestion-content" });
		const title = content.createDiv({ cls: "suggestion-title" });
		dot(title, f.entry.shown, this.plugin.store.rowMap());
		title.createSpan({ text: f.entry.shown });
		const words = f.entry.note.trim();
		if (words) content.createDiv({ cls: "suggestion-note", text: words });
		const when = new Date(`${f.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
		el.createDiv({ cls: "suggestion-aux" }).createSpan({ cls: "suggestion-flair", text: `${when} · ${rangeText(f.entry)} · ${duration(f.entry.min)}` });
	}

	onChooseSuggestion(f: Found, ev: MouseEvent | KeyboardEvent): void {
		const ed = this.target?.editor;
		if (ev.shiftKey && ed) ed.replaceSelection(this.plugin.dayLink(f.date, this.target?.file?.path ?? ""));
		else if (ev.ctrlKey || ev.metaKey) void this.plugin.openDayNote(f.date);
		else void this.plugin.reviewDay(f.date);
	}
}
