/**
 * Tags on entries: a chip row like the tags property in Obsidian's Properties panel, a tag picker (omni
 * style, the vault's tags plus recent ones, or a new one), and a click on a tag opens global search.
 * Tags are written into the entry's note as #tags (see core/tags.ts).
 */
import { AbstractInputSuggest, Menu, Modal, prepareFuzzySearch, renderMatches, setIcon, SuggestModal, type App, type SearchResult } from "obsidian";
import { pickerKeys } from "./core/keys";
import { paintTags, tagColourMenu } from "./colours";
import { onMenu } from "./rows";
import type { DayEntry } from "./core/day";
import { addTag, normTag, removeTag, tagsOf } from "./core/tags";
import { addDays } from "./core/time";
import { tagsForPath } from "./core/details";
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

/** Tags used in the last two weeks, most used first. With a path, the tags used with it come first. */
export async function recentTags(plugin: HoursPlugin, path?: string): Promise<string[]> {
	const today = plugin.store.today();
	const days = await plugin.store.days(addDays(today, -13), today);
	const own = path ? tagsForPath(days, path) : [];
	const n = new Map<string, { tag: string; n: number }>();
	for (const d of days)
		for (const e of d.entries)
			for (const t of tagsOf(e.note)) {
				const k = t.toLowerCase();
				const c = n.get(k) ?? { tag: t, n: 0 };
				c.n++;
				n.set(k, c);
			}
	const mine = new Set(own.map((t) => t.toLowerCase()));
	return [...own, ...[...n.values()].sort((a, b) => b.n - a.n).map((c) => c.tag).filter((t) => !mine.has(t.toLowerCase()))];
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

/** The tags to offer for what was typed: recent ones first, then the vault's, then the typed one as new. */
function tagSuggestions(app: App, recentList: string[], skipList: string[], raw: string): TagItem[] {
	const q = raw.trim().replace(/^#/, "");
	const skip = new Set(skipList.map((t) => t.toLowerCase()));
	const seen = new Set<string>();
	const recent = new Set(recentList.map((t) => t.toLowerCase()));
	const fuzzy = q ? prepareFuzzySearch(q) : null;
	const items: (TagItem & { score: number })[] = [];
	for (const tag of [...recentList, ...vaultTags(app)]) {
		const k = tag.toLowerCase();
		if (seen.has(k) || skip.has(k)) continue;
		seen.add(k);
		const match = fuzzy ? fuzzy(tag) : null;
		if (fuzzy && !match) continue;
		items.push({ tag, isNew: false, recent: recent.has(k), match, score: match?.score ?? 0 });
	}
	if (fuzzy) items.sort((a, b) => b.score - a.score || Number(b.recent) - Number(a.recent));
	const typed = normTag(q);
	if (typed && !seen.has(typed.toLowerCase()) && !skip.has(typed.toLowerCase())) {
		const item = { tag: typed, isNew: true, recent: false, match: null, score: -1e9 };
		// What was typed exactly, as a new tag, goes first only when nothing else matches it well.
		items.push(item);
	}
	return items.slice(0, 50);
}

function renderTagItem(item: TagItem, el: HTMLElement): void {
	el.addClass("mod-complex");
	const title = el.createDiv({ cls: "suggestion-content" }).createDiv({ cls: "suggestion-title" });
	title.createSpan({ cls: "hours-muted", text: "#" });
	if (item.match) renderMatches(title.createSpan(), item.tag, item.match.matches);
	else title.createSpan({ text: item.tag });
	if (item.isNew || item.recent) el.createDiv({ cls: "suggestion-aux" }).createSpan({ cls: "suggestion-flair", text: item.isNew ? "new" : "recent" });
}

/** The tag list under an inline tag box, as Obsidian shows it under a property box. */
class TagSuggest extends AbstractInputSuggest<TagItem> {
	recent: string[] = [];

	constructor(
		app: App,
		private input: HTMLInputElement,
		private skip: () => string[],
		private onPick: (tag: string) => void,
	) {
		super(app, input);
		this.limit = 50;
	}

	protected getSuggestions(raw: string): TagItem[] {
		return tagSuggestions(this.app, this.recent, this.skip(), raw);
	}

	renderSuggestion(item: TagItem, el: HTMLElement): void {
		renderTagItem(item, el);
	}

	selectSuggestion(item: TagItem): void {
		this.input.value = "";
		this.onPick(item.tag);
		this.close();
	}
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
		this.setPlaceholder("Add tag");
		this.setInstructions(pickerKeys("add"));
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
		return tagSuggestions(this.app, this.recent, this.skip, raw);
	}

	renderSuggestion(item: TagItem, el: HTMLElement): void {
		renderTagItem(item, el);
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
	/** Called while the tag box is open (true) and after it closes (false). */
	picking?: (open: boolean) => void;
	/** "Show only this tag" in a chip's menu. */
	filter?: (tag: string) => void;
	/** What a click (or Enter) on a chip does; global search for the tag when absent. */
	onTag?: (tag: string) => void;
	/** No "+ Tag" at the end: something else opens the box (gets the opener through `opener`). */
	noAddButton?: boolean;
	/** Draw with the tag box already open (it was open before the panel drew again). */
	startOpen?: boolean;
	/** Hands over a function that opens the tag box. */
	opener?: (open: () => void) => void;
	/** The box closed from the keyboard and there is no "+ Tag" to go back to. */
	onDone?: () => void;
	/** The box closed from the keyboard: go here, not back to "+ Tag" (the next step of a stop). */
	exitTo?: () => void;
	/** The entry's path: the tags used with it are offered first. */
	path?: string;
}

/** The menu of one tag: colour, show only it, search the vault for it, remove it. */
export function tagMenu(plugin: HoursPlugin, tag: string, at: { x: number; y: number }, o: { back?: HTMLElement | null; remove?: () => void; filter?: (tag: string) => void }): Menu {
	const m = new Menu();
	m.addItem((i) => i.setTitle("Colour…").setIcon("palette").onClick(() => tagColourMenu(plugin, tag, at, o.back)));
	if (o.filter) m.addItem((i) => i.setTitle("Show only this tag").setIcon("filter").onClick(() => o.filter!(tag)));
	m.addItem((i) => i.setTitle("Search the vault").setIcon("search").onClick(() => searchTag(plugin.app, tag)));
	if (o.remove) {
		m.addSeparator();
		m.addItem((i) => i.setTitle("Remove from this entry").setIcon("x").setSection("danger").onClick(() => o.remove!()));
	}
	m.showAtPosition(at);
	return m;
}

/**
 * The tags of a note as chips (the Properties panel's tag pills) with an × each and "+ Tag" at the end.
 * "+ Tag" turns into a small box right there, with Obsidian's suggestion list under it, so the eyes and the
 * keyboard stay in place: Enter adds and keeps the box open for the next tag, Esc (or an empty Enter) closes
 * it and puts the keyboard back on "+ Tag". A chip's name opens search for it; right-click for its menu.
 */
export function tagChips(parent: HTMLElement, plugin: HoursPlugin, o: ChipOptions): HTMLElement {
	const box = parent.createDiv({ cls: "hours-tags multi-select-container" });
	let typing = !!o.startOpen;
	let recent: string[] | null = null;
	const draw = () => {
		box.empty();
		const tags = tagsOf(o.note());
		for (const t of tags) {
			const pill = box.createDiv({ cls: "multi-select-pill", attr: { "data-tag": t } });
			const go = () => (o.onTag ? o.onTag(t) : searchTag(plugin.app, t));
			const content = pill.createDiv({ cls: "multi-select-pill-content", attr: { role: "button", tabindex: "0", "aria-label": o.onTag ? `Show only #${t}` : `Search #${t}`, "data-hours-focus": `tag-${t}` } });
			content.createSpan({ text: t });
			content.addEventListener("click", go);
			// The pill is one keyboard stop: Enter searches, Delete or Backspace removes. The × is for the mouse.
			content.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter" || ev.key === " ") {
					ev.preventDefault();
					go();
				} else if (ev.key === "Delete" || ev.key === "Backspace") {
					ev.preventDefault();
					void remove().then(() => box.querySelector<HTMLElement>(".multi-select-pill-content, .hours-tag-add")?.focus());
				}
			});
			content.setAttr("aria-description", "Delete to remove, menu key for more");
			onMenu(content, (at) => tagMenu(plugin, t, at, { back: content, remove: () => void remove(), filter: o.filter }));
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
		paintTags(plugin, box);
		if (typing) openBox(tags);
		else if (!o.noAddButton) addButton();
		box.toggleClass("is-empty", !tags.length && !typing);
	};
	const addButton = () => {
		const add = box.createDiv({ cls: "hours-tag-add clickable-icon", attr: { role: "button", tabindex: "0", "aria-label": "Add tag", "data-hours-focus": "tag-add" } });
		setIcon(add, "plus");
		add.createSpan({ text: "Tag" });
		const open = () => {
			typing = true;
			o.picking?.(true);
			draw();
		};
		add.addEventListener("click", open);
		add.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				open();
			}
		});
	};
	const openBox = (tags: string[]) => {
		const input = box.createEl("input", { cls: "multi-select-input hours-tag-input", attr: { type: "text", placeholder: "Add tag", "aria-label": "Add tag", "data-hours-focus": "tag-input", enterkeyhint: "done", autocapitalize: "off", spellcheck: "false" } });
		let closing = false;
		const close = (focusAdd: boolean) => {
			if (closing) return;
			closing = true;
			typing = false;
			win.removeEventListener("keydown", onEsc, true);
			suggest.close();
			o.picking?.(false);
			draw();
			if (focusAdd && o.exitTo) o.exitTo();
			else if (focusAdd) {
				const add = box.querySelector<HTMLElement>(".hours-tag-add");
				if (add) add.focus();
				else o.onDone?.();
			}
		};
		const add = (tag: string) => {
			const t = normTag(tag);
			if (!t) return;
			// The box stays open for the next tag; the panel may draw again and open a new one in its place.
			void Promise.resolve(o.save(addTag(o.note(), t))).then(() => {
				if (box.isConnected && typing) {
					draw();
					box.querySelector<HTMLInputElement>(".hours-tag-input")?.focus();
				}
			});
		};
		const suggest = new TagSuggest(plugin.app, input, () => tagsOf(o.note()), add);
		// Esc closes the list and the box together. Obsidian's list takes Esc for itself first, so listen
		// before it, on the window, while the box is open.
		const win = box.win;
		const onEsc = (ev: KeyboardEvent) => {
			// The panel drew again and this box is gone: stop listening.
			if (!input.isConnected) {
				win.removeEventListener("keydown", onEsc, true);
				return;
			}
			if (ev.key !== "Escape" || ev.isComposing || box.doc.activeElement !== input) return;
			ev.preventDefault();
			ev.stopPropagation();
			close(true);
		};
		win.addEventListener("keydown", onEsc, true);
		if (recent) suggest.recent = recent;
		else
			void recentTags(plugin, o.path).then((r) => {
				recent = r;
				suggest.recent = r;
				if (input.isConnected && box.doc.activeElement === input) input.dispatchEvent(new Event("input"));
			});
		input.addEventListener("keydown", (ev) => {
			if (ev.isComposing) return;
			if (ev.key === "Escape") {
				ev.preventDefault();
				ev.stopPropagation();
				close(true);
			} else if (ev.key === "Enter" && !input.value.trim()) {
				ev.preventDefault();
				ev.stopPropagation();
				close(true);
			} else if (ev.key === "Backspace" && !input.value && tags.length) {
				// As in Properties: Backspace in an empty box goes to the last tag.
				ev.preventDefault();
				const pills = box.querySelectorAll<HTMLElement>(".multi-select-pill-content");
				pills[pills.length - 1]?.focus();
			}
		});
		input.addEventListener("blur", () => {
			// A click in the suggestion list blurs the box first; wait to see where the keyboard went.
			box.win.setTimeout(() => {
				if (!input.isConnected || box.doc.activeElement === input || closing) return;
				const left = input.value.trim();
				if (left) add(left);
				close(false);
			}, 200);
		});
		box.win.setTimeout(() => input.isConnected && input.focus(), 0);
		void tags;
	};
	o.opener?.(() => {
		if (typing) {
			box.querySelector<HTMLInputElement>(".hours-tag-input")?.focus();
			return;
		}
		typing = true;
		o.picking?.(true);
		draw();
	});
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
