/**
 * The path picker: one search box, omni style. Recents first; fuzzy per segment ("sch/ma", "math hw");
 * keywords and old names match too; type a new path to start it. A trailing "-15" starts it 15 minutes ago.
 */
import { AbstractInputSuggest, SuggestModal, type App } from "obsidian";
import { cleanPath, keyOf, rankPaths, type PathChoice, type PathPool } from "./core/paths";
import { duration } from "./core/time";
import { dot } from "./render";
import type HoursPlugin from "./main";

interface Item extends PathChoice {
	/** Minutes on it today, its children included. */
	today: number;
}

/** Recent paths and today's minutes, read once per picker. */
interface Known {
	recents: string[];
	today: Map<string, number>;
}

async function loadKnown(plugin: HoursPlugin): Promise<Known> {
	const store = plugin.store;
	const [recents, d] = await Promise.all([store.recents(8), store.day(store.nowPoint().date)]);
	return { recents, today: d.rolled };
}

function poolOf(plugin: HoursPlugin, recents: string[]): PathPool {
	const store = plugin.store;
	return { recents, known: store.knownPaths(), rows: store.rowMap(), aliases: store.aliases };
}

function suggest(plugin: HoursPlugin, q: string, k: Known): Item[] {
	return rankPaths(q, poolOf(plugin, k.recents)).map((c) => ({ ...c, today: c.isNew ? 0 : (k.today.get(keyOf(c.path)) ?? 0) }));
}

/** One path in a list of suggestions: its colour dot, the path, and "new · recent · 1h today" at the end. */
function renderItem(plugin: HoursPlugin, item: Item, el: HTMLElement, newWord: string): void {
	el.addClass("mod-complex", "hours-suggestion");
	const content = el.createDiv({ cls: "suggestion-content" });
	const title = content.createDiv({ cls: "suggestion-title" });
	dot(title, item.path, plugin.store.rowMap());
	if (item.isNew) title.createSpan({ cls: "hours-muted", text: newWord });
	title.createSpan({ text: item.path });
	const aux = el.createDiv({ cls: "suggestion-aux" });
	const bits: string[] = [];
	if (item.isNew) bits.push("new");
	if (item.archived) bits.push("archived");
	if (item.recent) bits.push("recent");
	if (item.today > 0) bits.push(`${duration(item.today)} today`);
	if (bits.length) aux.createSpan({ cls: "suggestion-flair hours-muted", text: bits.join(" · ") });
}

export interface PickResult {
	path: string;
	/** Minutes ago to start, 0 for now. */
	ago: number;
}

/** "math -15" → ["math", 15]. */
export function splitAgo(q: string): [string, number] {
	const m = /^(.*?)\s+-(\d{1,3})\s*m?$/.exec(q);
	return m ? [m[1], +m[2]] : [q, 0];
}

export class PathPicker extends SuggestModal<Item> {
	private known: Known = { recents: [], today: new Map() };

	constructor(
		app: App,
		private plugin: HoursPlugin,
		private onPick: (r: PickResult) => void,
		opts: { placeholder?: string; allowAgo?: boolean; verb?: string; newWord?: string; exact?: boolean } = {},
	) {
		super(app);
		this.allowAgo = opts.allowAgo ?? true;
		this.newWord = opts.newWord ?? "Start ";
		this.exact = opts.exact ?? false;
		this.setPlaceholder(opts.placeholder ?? "Start what? Type a path, like School/Math");
		this.setInstructions([
			{ command: "↑↓", purpose: "to move" },
			{ command: "↵", purpose: opts.verb ?? "to start" },
			...(this.allowAgo ? [{ command: "-15", purpose: "at the end: 15 min ago" }] : []),
			{ command: "esc", purpose: "to close" },
		]);
		this.modalEl.addClass("hours-picker");
		this.limit = 50;
		this.emptyStateText = "Type what you are doing, like School/Math.";
	}

	private allowAgo: boolean;
	private newWord: string;
	/** Offer the typed text as written even when it differs from a path only in capitals (to rename). */
	private exact: boolean;

	onOpen(): void {
		void super.onOpen();
		void loadKnown(this.plugin).then((k) => {
			this.known = k;
			// Refresh the list now that recents are known.
			this.inputEl.dispatchEvent(new Event("input"));
		});
	}

	getSuggestions(raw: string): Item[] {
		const [q] = this.allowAgo ? splitAgo(raw.trim()) : [raw.trim(), 0];
		const items = suggest(this.plugin, q, this.known);
		const typed = cleanPath(q);
		if (this.exact && typed && !items.some((i) => i.path === typed)) items.push({ path: typed, isNew: true, recent: false, score: 0, today: 0 });
		return items;
	}

	renderSuggestion(item: Item, el: HTMLElement): void {
		renderItem(this.plugin, item, el, this.newWord);
	}

	onChooseSuggestion(item: Item): void {
		const [, ago] = this.allowAgo ? splitAgo(this.inputEl.value.trim()) : ["", 0];
		this.onPick({ path: item.path, ago });
	}
}

/**
 * Suggestions under a path text box, as Obsidian's own folder fields do: the same list as the path picker
 * (recents first, fuzzy per segment, keywords and old names), shown as you type. Picking fills the box.
 */
export class PathSuggest extends AbstractInputSuggest<Item> {
	private known: Known = { recents: [], today: new Map() };

	constructor(
		app: App,
		private plugin: HoursPlugin,
		input: HTMLInputElement,
		private onPick: (path: string) => void,
	) {
		super(app, input);
		this.limit = 50;
		void loadKnown(plugin).then((k) => (this.known = k));
	}

	protected getSuggestions(q: string): Item[] {
		return suggest(this.plugin, q, this.known);
	}

	renderSuggestion(item: Item, el: HTMLElement): void {
		renderItem(this.plugin, item, el, "New path: ");
	}

	selectSuggestion(item: Item): void {
		this.setValue(item.path);
		this.onPick(item.path);
		this.close();
	}
}
