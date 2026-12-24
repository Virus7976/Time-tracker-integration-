import { Modal, Setting, type App } from "obsidian";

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
