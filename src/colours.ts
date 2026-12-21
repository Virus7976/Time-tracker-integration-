/**
 * Colours for paths and tags, picked the way Obsidian picks a Canvas card's colour: a short menu of the
 * theme's own colours, "Custom…" for any other, and "Default". Path colours go in the path table and tag
 * colours in the front matter of the shared settings file, so the phone sees the same ones.
 *
 * Tag colours are drawn by one small style sheet (only inside Hours' own panes), so every tag pill and every
 * #tag in a note row picks them up without each row painting itself.
 */
import { ColorComponent, Menu, Modal, type App } from "obsidian";
import { normColour } from "./core/paths";
import { shownHex } from "./render";
import type HoursPlugin from "./main";

/** Obsidian's named colours, in the order its colour menus show them. */
const NAMED = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"] as const;

function title(c: string): string {
	return c[0].toUpperCase() + c.slice(1);
}

/** A CSS colour (a var, rgb() or a hex) as #rrggbb, read from the page. */
export function hexOf(css: string): string {
	const probe = activeDocument.body.createSpan();
	probe.setCssStyles({ color: css, display: "none" });
	const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(probe.win.getComputedStyle(probe).color);
	probe.remove();
	if (!m) return "";
	return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
}

export interface ColourChoice {
	/** What is being coloured, for the Custom box's title: "school", "#physics". */
	name: string;
	/** Its own colour now ("" = none). */
	current: string;
	/** The colour it shows in with none of its own, for the Custom box's start. */
	shown: string;
	/** Saves a colour, or "" for the default. */
	pick: (hex: string) => void | Promise<void>;
	/** Where the keyboard goes when the menu closes (it was opened from the keyboard). */
	back?: HTMLElement | null;
}

/** The colour menu, at a point. Arrow keys move, Enter picks, Esc closes. */
export function colourMenu(app: App, at: { x: number; y: number }, o: ColourChoice): Menu {
	const m = new Menu();
	const now = normColour(o.current);
	for (const c of NAMED) {
		const hex = hexOf(`var(--color-${c})`);
		m.addItem((i) => {
			i.setTitle(title(c))
				.setIcon("circle")
				.setChecked(!!now && now === hex)
				.onClick(() => void o.pick(hex));
			swatch(i, hex);
		});
	}
	m.addSeparator();
	m.addItem((i) =>
		i
			.setTitle("Custom…")
			.setIcon("palette")
			.onClick(() => new CustomColour(app, o).open()),
	);
	if (now)
		m.addItem((i) =>
			i
				.setTitle("Default colour")
				.setIcon("rotate-ccw")
				.onClick(() => void o.pick("")),
		);
	m.showAtPosition(at);
	if (o.back) m.onHide(() => window.setTimeout(() => o.back?.isConnected && !o.back.doc.querySelector(".modal-container") && o.back.focus(), 50));
	return m;
}

/** Fills a menu item's circle icon with the colour. The icon element is not in Obsidian's API, so this may do nothing. */
function swatch(item: unknown, hex: string): void {
	const icon = (item as { iconEl?: HTMLElement }).iconEl;
	if (!icon) return;
	icon.addClass("hours-swatch");
	icon.setCssProps({ "--hours-c": hex });
}

/** "Custom…": Obsidian's colour picker in a small box, with Save. */
class CustomColour extends Modal {
	private value: string;

	constructor(
		app: App,
		private o: ColourChoice,
	) {
		super(app);
		this.value = normColour(o.current) || normColour(o.shown) || "#888888";
	}

	onOpen(): void {
		this.setTitle(`Colour · ${this.o.name}`);
		this.modalEl.addClass("hours-colour-modal");
		const row = this.contentEl.createDiv({ cls: "setting-item" });
		const info = row.createDiv({ cls: "setting-item-info" });
		info.createDiv({ cls: "setting-item-name", text: "Colour" });
		const sample = info.createDiv({ cls: "setting-item-description hours-colour-sample" });
		const dot = sample.createSpan({ cls: "hours-dot" });
		const hex = sample.createSpan({ text: this.value });
		const paint = () => {
			dot.setCssProps({ "--hours-c": this.value });
			hex.setText(this.value);
		};
		paint();
		const control = row.createDiv({ cls: "setting-item-control" });
		new ColorComponent(control).setValue(this.value).onChange((v) => {
			this.value = normColour(v) || this.value;
			paint();
		});
		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		const save = buttons.createEl("button", { cls: "mod-cta", text: "Save" });
		save.addEventListener("click", () => {
			void this.o.pick(this.value);
			this.close();
		});
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
		this.scope.register([], "Enter", (ev) => {
			ev.preventDefault();
			save.click();
		});
		window.setTimeout(() => save.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
		const back = this.o.back;
		if (back) window.setTimeout(() => back.isConnected && back.focus(), 50);
	}
}

/** The colour menu for a path. */
export function pathColourMenu(plugin: HoursPlugin, path: string, at: { x: number; y: number }, back?: HTMLElement | null): Menu {
	const store = plugin.store;
	const row = store.row(path);
	return colourMenu(plugin.app, at, {
		name: path,
		current: row.colour,
		shown: shownHex(path, store.rowMap()),
		back,
		pick: async (hex) => {
			await store.saveRow({ ...store.row(path), colour: hex });
			plugin.changed();
		},
	});
}

/** The colour menu for a tag. */
export function tagColourMenu(plugin: HoursPlugin, tag: string, at: { x: number; y: number }, back?: HTMLElement | null): Menu {
	const store = plugin.store;
	const k = tag.toLowerCase();
	return colourMenu(plugin.app, at, {
		name: `#${tag}`,
		current: store.shared.tagColours[k] ?? "",
		shown: hexOf("var(--tag-color)") || "#888888",
		back,
		pick: async (hex) => {
			await store.setTagColour(tag, hex);
			applyTagColours(plugin);
			plugin.changed();
		},
	});
}

/** A tag's own colour, or "". */
export function tagColour(plugin: HoursPlugin, tag: string): string {
	return plugin.store.shared.tagColours[tag.toLowerCase()] ?? "";
}

const SCOPE = [".hours-today", ".hours-review", ".hours-block", ".hours-edit", ".hours-tags-modal", ".hours-reflect"];
const SHEET_ID = "hours-tag-colours";

function cssString(s: string): string {
	return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Writes the style sheet that colours tags inside Hours. Safe to call again at any time. */
export function applyTagColours(plugin: HoursPlugin, doc: Document = activeDocument): void {
	let sheet = doc.getElementById(SHEET_ID);
	const colours = plugin.store?.shared?.tagColours ?? {};
	const rules: string[] = [];
	for (const [tag, hex] of Object.entries(colours)) {
		const c = normColour(hex);
		if (!c) continue;
		const q = cssString(tag);
		const href = cssString("#" + tag);
		const pills = SCOPE.flatMap((s) => [`${s} a.tag[href=${href} i]`, `${s} .multi-select-pill[data-tag=${q} i]`]).join(",\n");
		rules.push(`${pills} { --hours-tag: ${c}; background-color: color-mix(in srgb, ${c} 24%, transparent); color: color-mix(in srgb, ${c} 72%, var(--text-normal)); }`);
		rules.push(SCOPE.map((s) => `${s} [data-hours-tag=${q} i]`).join(",\n") + ` { --hours-tag: ${c}; }`);
	}
	if (!rules.length) {
		sheet?.remove();
		return;
	}
	if (!sheet) {
		sheet = doc.head.createEl("style", { attr: { id: SHEET_ID } });
	}
	sheet.textContent = rules.join("\n");
}

/** Removes the style sheet (when the plugin unloads). */
export function removeTagColours(doc: Document = activeDocument): void {
	doc.getElementById(SHEET_ID)?.remove();
}

/** A small "circle" icon in a colour, for rows that show one (the Tags section). */
export function colourDot(parent: HTMLElement, hex: string): HTMLElement {
	const d = parent.createSpan({ cls: "hours-dot" });
	if (hex) d.setCssProps({ "--hours-c": hex });
	else d.addClass("is-tag");
	return d;
}
