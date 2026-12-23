/**
 * The path picker: one search box, omni style. Recents first; fuzzy per segment ("sch/ma", "math hw");
 * keywords and old names match too; type a new path to start it. A trailing "-15" starts it 15 minutes ago;
 * "math 13:00-14:10" adds that block. While something runs, an empty box offers Stop first.
 */
import { AbstractInputSuggest, SuggestModal, type App } from "obsidian";
import { cleanPath, keyOf, rankPaths, type PathChoice, type PathPool } from "./core/paths";
import { splitAgo, splitRange } from "./core/query";
import { duration, hhmm } from "./core/time";
import { dot } from "./render";
import type HoursPlugin from "./main";

interface Item extends PathChoice {
	/** Minutes on it today, its children included. */
	today: number;
	/** Not a path: the Stop row. */
	stop?: boolean;
	/** You usually start this around now. */
	usual?: boolean;
}

/** Recent paths, today's minutes and the habit of this hour, read once per picker. */
interface Known {
	recents: string[];
	today: Map<string, number>;
	usual: string | null;
	/** "On 5 of the last 6 Tuesdays, around 19:30." */
	why?: string;
}

async function loadKnown(plugin: HoursPlugin, habit = false): Promise<Known> {
	const store = plugin.store;
	const [recents, d, usual] = await Promise.all([store.recents(8), store.day(store.nowPoint().date), habit ? plugin.usualNow().catch(() => null) : Promise.resolve(null)]);
	return { recents, today: d.rolled, usual: usual?.path ?? null, why: usual?.why };
}

function poolOf(plugin: HoursPlugin, recents: string[]): PathPool {
	const store = plugin.store;
	return { recents, known: store.knownPaths(), rows: store.rowMap(), aliases: store.aliases };
}

function suggest(plugin: HoursPlugin, q: string, k: Known): Item[] {
	return rankPaths(q, poolOf(plugin, k.recents)).map((c) => ({ ...c, today: c.isNew ? 0 : (k.today.get(keyOf(c.path)) ?? 0) }));
}

/** One path in a list of suggestions: its colour dot, the path, and "new · recent · 1h today" at the end. */
function renderItem(plugin: HoursPlugin, item: Item, el: HTMLElement, newWord: string, lead = "", why = ""): void {
	el.addClass("mod-complex", "hours-suggestion");
	const content = el.createDiv({ cls: "suggestion-content" });
	const title = content.createDiv({ cls: "suggestion-title" });
	if (item.stop) {
		const run = plugin.running;
		title.createSpan({ cls: "hours-picker-stop", text: "Stop" });
		if (run) title.createSpan({ cls: "hours-muted", text: ` ${run.shown}` });
		return;
	}
	dot(title, item.path, plugin.store.rowMap());
	if (item.isNew || lead) title.createSpan({ cls: "hours-muted", text: lead || newWord });
	title.createSpan({ text: item.path });
	const aux = el.createDiv({ cls: "suggestion-aux" });
	const bits: string[] = [];
	if (item.usual) {
		bits.push("usually now");
		if (why) el.setAttr("title", why);
	}
	if (item.isNew) bits.push("new");
	if (item.archived) bits.push("archived");
	if (item.recent && !item.usual) bits.push("recent");
	if (item.today > 0) bits.push(`${duration(item.today)} today`);
	if (bits.length) aux.createSpan({ cls: "suggestion-flair hours-muted", text: bits.join(" · ") });
}

export interface PickResult {
	path: string;
	/** Minutes ago to start, 0 for now. */
	ago: number;
	/** A finished block typed as "13:00-14:10": add it, start nothing. */
	range?: { start: number; end: number };
	/** The Stop row was chosen. */
	stop?: boolean;
}

export class PathPicker extends SuggestModal<Item> {
	private known: Known = { recents: [], today: new Map(), usual: null };

	constructor(
		app: App,
		private plugin: HoursPlugin,
		private onPick: (r: PickResult) => void,
		opts: { placeholder?: string; allowAgo?: boolean; verb?: string; newWord?: string; exact?: boolean; noNew?: boolean } = {},
	) {
		super(app);
		this.noNew = opts.noNew ?? false;
		this.allowAgo = opts.allowAgo ?? true;
		this.newWord = opts.newWord ?? "Start ";
		this.exact = opts.exact ?? false;
		this.setPlaceholder(opts.placeholder ?? "Start what? Type a path, like School/Math");
		this.setInstructions([
			{ command: "↑↓", purpose: "to move" },
			{ command: "↵", purpose: opts.verb ?? "to start" },
			...(this.allowAgo
				? [
						{ command: "-15", purpose: "at the end: 15 min ago" },
						{ command: "13:00-14:10", purpose: "to add a block" },
					]
				: []),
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
	/** Only paths you have: no "new" row (to show a path, not make one). */
	private noNew: boolean;

	onOpen(): void {
		void super.onOpen();
		void loadKnown(this.plugin, this.allowAgo).then((k) => {
			this.known = k;
			// Refresh the list now that recents are known.
			this.inputEl.dispatchEvent(new Event("input"));
		});
	}

	/** What the box holds besides the path: a block, or minutes ago. */
	private parse(raw: string): { q: string; ago: number; range: { start: number; end: number } | null } {
		const t = raw.trim();
		if (!this.allowAgo) return { q: t, ago: 0, range: null };
		const r = splitRange(t);
		if (r) return { q: r.path, ago: 0, range: { start: r.start, end: r.end } };
		const [q, ago] = splitAgo(t);
		return { q, ago, range: null };
	}

	getSuggestions(raw: string): Item[] {
		const { q, range } = this.parse(raw);
		// "13:00-14:10" alone has no path yet: the list waits for one.
		if (range && !q) return [];
		const items: Item[] = suggest(this.plugin, q, this.known).filter((i) => !this.noNew || !i.isNew);
		const typed = cleanPath(q);
		if (this.exact && typed && !items.some((i) => i.path === typed)) items.push({ path: typed, isNew: true, recent: false, score: 0, today: 0 });
		if (!q && this.allowAgo) {
			// The habit of this hour goes first, marked; then the rest of the recents.
			const usual = this.known.usual;
			const at = usual ? items.findIndex((i) => keyOf(i.path) === keyOf(usual)) : -1;
			if (at >= 0) items.unshift({ ...items.splice(at, 1)[0], usual: true });
			// While something runs, Stop is one Enter away.
			if (this.plugin.running) {
				const run = keyOf(this.plugin.running.shown);
				const i = items.findIndex((x) => keyOf(x.path) === run);
				if (i >= 0) items.splice(i, 1);
				items.unshift({ path: "", isNew: false, recent: false, score: 0, today: 0, stop: true });
			}
		}
		return items;
	}

	renderSuggestion(item: Item, el: HTMLElement): void {
		const { range } = this.parse(this.inputEl.value);
		renderItem(this.plugin, item, el, this.newWord, range ? `Add ${hhmm(range.start)} – ${hhmm(range.end)} ` : "", this.known.why);
	}

	onChooseSuggestion(item: Item): void {
		if (item.stop) {
			this.onPick({ path: "", ago: 0, stop: true });
			return;
		}
		const { ago, range } = this.parse(this.inputEl.value);
		this.onPick({ path: item.path, ago, ...(range ? { range } : {}) });
	}
}

/**
 * Suggestions under a path text box, as Obsidian's own folder fields do: the same list as the path picker
 * (recents first, fuzzy per segment, keywords and old names), shown as you type. Picking fills the box.
 */
export class PathSuggest extends AbstractInputSuggest<Item> {
	private known: Known = { recents: [], today: new Map(), usual: null };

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
