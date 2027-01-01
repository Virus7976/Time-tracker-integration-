import { Modal, Platform, prepareFuzzySearch, renderMatches, Setting, SuggestModal, type App, type SearchResult } from "obsidian";
import { pickerKeys } from "./core/keys";

/** A yes/no question. Resolves true on the main button. */
export function confirm(app: App, o: { title: string; body: string | string[]; ok: string; warning?: boolean; extra?: string }): Promise<"ok" | "extra" | null> {
	return new Promise((resolve) => {
		const m = new Modal(app);
		let done = false;
		const finish = (v: "ok" | "extra" | null) => {
			if (done) return;
			done = true;
			resolve(v);
			m.close();
		};
		m.setTitle(o.title);
		for (const p of Array.isArray(o.body) ? o.body : [o.body]) m.contentEl.createEl("p", { text: p });
		const bar = new Setting(m.contentEl);
		bar.addButton((b) => b.setButtonText("Cancel").onClick(() => finish(null)));
		if (o.extra) bar.addButton((b) => b.setButtonText(o.extra!).onClick(() => finish("extra")));
		bar.addButton((b) => {
			b.setButtonText(o.ok).onClick(() => finish("ok"));
			if (o.warning) b.setDestructive();
			else b.setCta();
		});
		m.onClose = () => finish(null);
		m.open();
	});
}

/** One line of text. Resolves the text, or null when closed. */
export function askText(app: App, o: { title: string; value?: string; placeholder?: string; ok: string }): Promise<string | null> {
	return new Promise((resolve) => {
		const m = new Modal(app);
		let done = false;
		const finish = (v: string | null) => {
			if (done) return;
			done = true;
			resolve(v);
			m.close();
		};
		m.setTitle(o.title);
		const input = m.contentEl.createEl("input", { cls: "hours-text-input", attr: { type: "text", placeholder: o.placeholder ?? "", enterkeyhint: "done" } });
		input.value = o.value ?? "";
		input.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" && !ev.isComposing) {
				ev.preventDefault();
				finish(input.value);
			}
		});
		new Setting(m.contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => finish(null)))
			.addButton((b) => b.setButtonText(o.ok).setCta().onClick(() => finish(input.value)));
		m.onClose = () => finish(null);
		m.open();
		input.focus();
		input.select();
	});
}

export interface Choice<T> {
	label: string;
	/** A second, quieter line. */
	detail?: string;
	value: T;
}

/**
 * An omni picker: type to fuzzy find, arrows or Ctrl+J/K to move, Enter to choose. `typed` may add a choice made from
 * what was typed (a date, a new name). Resolves the value, or null when closed.
 */
export function pickOne<T>(app: App, o: { placeholder: string; choices: Choice<T>[]; enter?: string; typed?: (q: string) => Choice<T> | null }): Promise<T | null> {
	return new Promise((resolve) => {
		let picked = false;
		class Picker extends SuggestModal<{ c: Choice<T>; m: SearchResult | null }> {
			getSuggestions(q: string) {
				const t = q.trim();
				const extra = t && o.typed ? o.typed(t) : null;
				const list = !t
					? o.choices.map((c) => ({ c, m: null }))
					: o.choices
							.map((c) => ({ c, m: prepareFuzzySearch(t)(c.label + (c.detail ? " " + c.detail : "")) }))
							.filter((x) => x.m)
							.sort((a, b) => b.m!.score - a.m!.score);
				// What you have comes first when it matches ("home/clea" picks Home/Cleaning); the typed one is last.
				return extra ? [...list, { c: extra, m: null }] : list;
			}
			renderSuggestion(x: { c: Choice<T>; m: SearchResult | null }, el: HTMLElement) {
				const title = el.createDiv({ cls: "suggestion-title" });
				if (x.m && x.m.matches.length && x.m.matches.every(([, b]) => b <= x.c.label.length)) renderMatches(title, x.c.label, x.m.matches);
				else title.setText(x.c.label);
				if (x.c.detail) el.createDiv({ cls: "suggestion-note", text: x.c.detail });
			}
			onChooseSuggestion(x: { c: Choice<T>; m: SearchResult | null }) {
				picked = true;
				resolve(x.c.value);
			}
			onClose() {
				super.onClose();
				// Choosing closes the modal before onChooseSuggestion runs: wait a tick before calling it a cancel.
				window.setTimeout(() => {
					if (!picked) resolve(null);
				}, 0);
			}
		}
		const m = new Picker(app);
		m.setPlaceholder(o.placeholder);
		if (!Platform.isMobile) m.setInstructions(pickerKeys(o.enter ?? "choose"));
		m.open();
	});
}
