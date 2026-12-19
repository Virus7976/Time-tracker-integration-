/**
 * The path picker: one search box, omni style. Recents first; fuzzy per segment ("sch/ma", "math hw");
 * keywords and old names match too; type a new path to start it. A trailing "-15" starts it 15 minutes ago.
 */
import { SuggestModal, type App } from "obsidian";
import { ancestors, cleanPath, keyOf, matchPath } from "./core/paths";
import { duration } from "./core/time";
import { dot } from "./render";
import type HoursPlugin from "./main";

interface Item {
	path: string;
	isNew: boolean;
	recent: boolean;
	today: number;
	score: number;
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
	private recents: string[] = [];
	private today = new Map<string, number>();

	constructor(
		app: App,
		private plugin: HoursPlugin,
		private onPick: (r: PickResult) => void,
		opts: { placeholder?: string; allowAgo?: boolean } = {},
	) {
		super(app);
		this.allowAgo = opts.allowAgo ?? true;
		this.setPlaceholder(opts.placeholder ?? "Start what? Type a path, like School/Math");
		this.setInstructions([
			{ command: "↑↓", purpose: "to move" },
			{ command: "↵", purpose: "to start" },
			...(this.allowAgo ? [{ command: "-15", purpose: "at the end: 15 min ago" }] : []),
			{ command: "esc", purpose: "to close" },
		]);
		this.modalEl.addClass("hours-picker");
		this.limit = 50;
		this.emptyStateText = "Type what you are doing, like School/Math.";
	}

	private allowAgo: boolean;

	onOpen(): void {
		void super.onOpen();
		const store = this.plugin.store;
		void Promise.all([store.recents(8), store.day(store.nowPoint().date)]).then(([r, d]) => {
			this.recents = r;
			this.today = d.rolled;
			// Refresh the list now that recents are known.
			this.inputEl.dispatchEvent(new Event("input"));
		});
	}

	getSuggestions(raw: string): Item[] {
		const [q] = this.allowAgo ? splitAgo(raw.trim()) : [raw.trim(), 0];
		const store = this.plugin.store;
		const rows = store.rowMap();
		const all = new Map<string, string>();
		for (const p of [...this.recents, ...store.knownPaths()]) for (const a of ancestors(p)) if (!all.has(a.toLowerCase()) && !rows.get(a.toLowerCase())?.archived) all.set(a.toLowerCase(), a);
		const recentRank = new Map(this.recents.map((p, i) => [keyOf(p), i]));
		const items: Item[] = [];
		for (const [k, p] of all) {
			const row = rows.get(k);
			const score = matchPath(q, p, [...(row?.keywords ?? []), ...(row?.aliases ?? [])]);
			if (score <= 0) continue;
			items.push({ path: p, isNew: false, recent: recentRank.has(k), today: this.today.get(k) ?? 0, score });
		}
		items.sort((a, b) => {
			if (!q) {
				const ra = recentRank.get(keyOf(a.path)) ?? 1e6, rb = recentRank.get(keyOf(b.path)) ?? 1e6;
				return ra - rb || a.path.localeCompare(b.path);
			}
			return b.score - a.score || (recentRank.get(keyOf(a.path)) ?? 1e6) - (recentRank.get(keyOf(b.path)) ?? 1e6) || a.path.length - b.path.length;
		});
		const typed = cleanPath(q);
		if (typed && !all.has(typed.toLowerCase())) {
			const resolved = store.aliases.resolve(typed);
			if (keyOf(resolved) === keyOf(typed)) items.push({ path: typed, isNew: true, recent: false, today: 0, score: 0 });
		}
		return items;
	}

	renderSuggestion(item: Item, el: HTMLElement): void {
		el.addClass("mod-complex", "hours-suggestion");
		const content = el.createDiv({ cls: "suggestion-content" });
		const title = content.createDiv({ cls: "suggestion-title" });
		dot(title, item.path, this.plugin.store.rowMap());
		if (item.isNew) title.createSpan({ cls: "hours-muted", text: "Start " });
		title.createSpan({ text: item.path });
		const aux = el.createDiv({ cls: "suggestion-aux" });
		const bits: string[] = [];
		if (item.isNew) bits.push("new");
		if (item.recent) bits.push("recent");
		if (item.today > 0) bits.push(`${duration(item.today)} today`);
		if (bits.length) aux.createSpan({ cls: "suggestion-flair hours-muted", text: bits.join(" · ") });
	}

	onChooseSuggestion(item: Item): void {
		const [, ago] = this.allowAgo ? splitAgo(this.inputEl.value.trim()) : ["", 0];
		this.onPick({ path: item.path, ago });
	}
}
