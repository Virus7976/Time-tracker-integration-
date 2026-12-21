/**
 * Tags on entries: a chip row like the tags property in Obsidian's Properties panel, a tag picker (omni
 * style, the vault's tags plus recent ones, or a new one), and a click on a tag opens global search.
 * Tags are written into the entry's note as #tags (see core/tags.ts).
 */
import { Modal, prepareFuzzySearch, renderMatches, setIcon, SuggestModal, type App, type SearchResult } from "obsidian";
import type { DayEntry } from "./core/day";
import { addTag, normTag, removeTag, tagsOf } from "./core/tags";
import { addDays } from "./core/time";
import type HoursPlugin from "./main";

interface GlobalSearch {
	openGlobalSearch(query: string): void;
}

/** Opens Obsidian's search for a tag, like clicking a tag in a note. */
export function searchTag(app: App, tag: string): void {
	const internal = (app as unknown as { internalPlugins?: { getPluginById(id: string): { instance?: GlobalSearch; enabled?: boolean } | null } }).internalPlugins;
	internal?.getPluginById("global-search")?.instance?.openGlobalSearch(`tag:#${tag}`);
}

/** Makes Obsidian-rendered tag links in el open search (they do nothing outside a note). */
export function wireTags(app: App, el: HTMLElement): void {
	el.querySelectorAll<HTMLAnchorElement>("a.tag").forEach((a) => {
		a.addEventListener("click", (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			searchTag(app, (a.getAttr("href") ?? a.getText()).replace(/^#/, ""));
		});
	});
}

/** Tags used in the last two weeks, most used first. */
export async function recentTags(plugin: HoursPlugin): Promise<string[]> {
	const today = plugin.store.nowPoint().date;
	const days = await plugin.store.days(addDays(today, -13), today);
	const n = new Map<string, { tag: string; n: number }>();
	for (const d of days)
		for (const e of d.entries)
			for (const t of tagsOf(e.note)) {
				const k = t.toLowerCase();
				const c = n.get(k) ?? { tag: t, n: 0 };
				c.n++;
				n.set(k, c);
			}
	return [...n.values()].sort((a, b) => b.n - a.n).map((c) => c.tag);
}

/** Every tag Obsidian knows in the vault, without "#", most used first. */
export function vaultTags(app: App): string[] {
	const all = (app.metadataCache as unknown as { getTags?: () => Record<string, number> }).getTags?.() ?? {};
	return Object.entries(all)
		.sort((a, b) => b[1] - a[1])
		.map(([t]) => t.replace(/^#/, ""));
}

interface TagItem {
	tag: string;
	isNew: boolean;
	recent: boolean;
	match: SearchResult | null;
}

/** Pick a tag: recent ones first, then the vault's; type to filter; a new one is offered too. */
export class TagPicker extends SuggestModal<TagItem> {
	private recent: string[] = [];

	constructor(
		app: App,
		private plugin: HoursPlugin,
		private skip: string[],
		private onPick: (tag: string) => void,
	) {
		super(app);
		this.setPlaceholder("Add a tag");
		this.setInstructions([
			{ command: "↑↓", purpose: "to move" },
			{ command: "↵", purpose: "to add" },
			{ command: "esc", purpose: "to close" },
		]);
		this.limit = 50;
		this.emptyStateText = "Type a tag.";
	}

	onOpen(): void {
		void super.onOpen();
		void recentTags(this.plugin).then((r) => {
			this.recent = r;
			this.inputEl.dispatchEvent(new Event("input"));
		});
	}

	getSuggestions(raw: string): TagItem[] {
		const q = raw.trim().replace(/^#/, "");
		const skip = new Set(this.skip.map((t) => t.toLowerCase()));
		const seen = new Set<string>();
		const recent = new Set(this.recent.map((t) => t.toLowerCase()));
		const fuzzy = q ? prepareFuzzySearch(q) : null;
		const items: (TagItem & { score: number })[] = [];
		for (const tag of [...this.recent, ...vaultTags(this.app)]) {
			const k = tag.toLowerCase();
			if (seen.has(k) || skip.has(k)) continue;
			seen.add(k);
			const match = fuzzy ? fuzzy(tag) : null;
			if (fuzzy && !match) continue;
			items.push({ tag, isNew: false, recent: recent.has(k), match, score: match?.score ?? 0 });
		}
		if (fuzzy) items.sort((a, b) => b.score - a.score || Number(b.recent) - Number(a.recent));
		const typed = normTag(q);
		if (typed && !seen.has(typed.toLowerCase()) && !skip.has(typed.toLowerCase())) items.push({ tag: typed, isNew: true, recent: false, match: null, score: -1e9 });
		return items;
	}

	renderSuggestion(item: TagItem, el: HTMLElement): void {
		el.addClass("mod-complex");
		const title = el.createDiv({ cls: "suggestion-content" }).createDiv({ cls: "suggestion-title" });
		title.createSpan({ cls: "hours-muted", text: "#" });
		if (item.match) renderMatches(title.createSpan(), item.tag, item.match.matches);
		else title.createSpan({ text: item.tag });
		if (item.isNew || item.recent) el.createDiv({ cls: "suggestion-aux" }).createSpan({ cls: "suggestion-flair", text: item.isNew ? "new" : "recent" });
	}

	onChooseSuggestion(item: TagItem): void {
		this.onPick(item.tag);
	}
}

export interface ChipOptions {
	/** The note now; tags are read from it. */
	note: () => string;
	/** Saves the note with a tag added or removed. */
	save: (note: string) => void | Promise<void>;
	/** Called while the tag picker is open (true) and after it closes (false). */
	picking?: (open: boolean) => void;
}

/**
 * The tags of a note as chips (the Properties panel's tag pills) with an × each and "Add tag" at the end.
 * A chip's name opens search for it.
 */
export function tagChips(parent: HTMLElement, plugin: HoursPlugin, o: ChipOptions): HTMLElement {
	const box = parent.createDiv({ cls: "hours-tags multi-select-container" });
	const draw = () => {
		box.empty();
		const tags = tagsOf(o.note());
		for (const t of tags) {
			const pill = box.createDiv({ cls: "multi-select-pill" });
			const content = pill.createDiv({ cls: "multi-select-pill-content", attr: { role: "button", tabindex: "0", "aria-label": `Search #${t}`, "data-hours-focus": `tag-${t}` } });
			content.createSpan({ text: t });
			content.addEventListener("click", () => searchTag(plugin.app, t));
			// The pill is one keyboard stop: Enter searches, Delete or Backspace removes. The × is for the mouse.
			content.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					searchTag(plugin.app, t);
				} else if (ev.key === "Delete" || ev.key === "Backspace") {
					ev.preventDefault();
					void remove().then(() => box.querySelector<HTMLElement>(".multi-select-pill-content, .hours-tag-add")?.focus());
				}
			});
			content.setAttr("aria-description", "Delete to remove");
			const x = pill.createDiv({ cls: "multi-select-pill-remove-button", attr: { "aria-hidden": "true", "data-sidebar-jump-ignore": "" } });
			setIcon(x, "x");
			const remove = async () => {
				await o.save(removeTag(o.note(), t));
				draw();
			};
			x.addEventListener("click", (ev) => {
				ev.stopPropagation();
				void remove();
			});
		}
		const add = box.createDiv({ cls: "hours-tag-add clickable-icon", attr: { role: "button", tabindex: "0", "aria-label": "Add tag", "data-hours-focus": "tag-add" } });
		setIcon(add, "plus");
		add.createSpan({ text: "Tag" });
		const open = () => {
			o.picking?.(true);
			const picker = new TagPicker(plugin.app, plugin, tags, (tag) => {
				void Promise.resolve(o.save(addTag(o.note(), tag))).then(draw);
			});
			const close = picker.onClose.bind(picker);
			picker.onClose = () => {
				close();
				o.picking?.(false);
				// Back to "Tag" once the list is gone, so the keyboard is where it was (not lost on the page).
				box.win.setTimeout(() => {
					const again = box.querySelector<HTMLElement>(".hours-tag-add");
					if (again?.isConnected && (box.doc.activeElement === box.doc.body || !box.doc.activeElement)) again.focus();
				}, 50);
			};
			picker.open();
		};
		add.addEventListener("click", open);
		add.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				open();
			}
		});
	};
	draw();
	return box;
}

/** "Tags…" from a row's menu: the chip row for one entry, saved as you go. */
export class TagsModal extends Modal {
	private note: string;

	constructor(
		app: App,
		private plugin: HoursPlugin,
		private entry: DayEntry,
	) {
		super(app);
		this.note = entry.note;
	}

	onOpen(): void {
		this.setTitle(`Tags · ${this.entry.shown}`);
		this.modalEl.addClass("hours-tags-modal");
		tagChips(this.contentEl, this.plugin, {
			note: () => this.note,
			save: async (note) => {
				this.note = note;
				await this.plugin.setNote(this.entry, note);
			},
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
