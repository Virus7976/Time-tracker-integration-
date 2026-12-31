/**
 * "How was it?" in the corner, for a stop made while Today is out of sight. The same box as in Today (see
 * ask.ts). After a stop you made, it takes the keyboard (no mouse needed) and gives it back when it ends.
 * When it was not your stop, it leaves the keyboard alone, and "Answer the note…" reaches it.
 */
import { Platform } from "obsidian";
import { Ask } from "./ask";
import type { DayEntry } from "./core/day";
import type HoursPlugin from "./main";

export class Reflection {
	private ask: Ask | null = null;
	private el: HTMLElement | null = null;

	constructor(private plugin: HoursPlugin) {}

	/** The floating "How was it?" box is on screen. */
	get isOpen(): boolean {
		return !!this.el?.isConnected && !!this.ask?.live;
	}

	/** Takes the box away at once; a typed note is kept. */
	close(): void {
		const ask = this.ask;
		this.ask = null;
		if (ask?.live) ask.finish("timeout");
		this.el?.remove();
		this.el = null;
	}

	/** Takes the box away without saving anything more, when it asks about this entry (its switch was undone). */
	dismiss(id: string): void {
		if (this.ask?.entry.id !== id) return;
		const ask = this.ask;
		this.ask = null;
		ask.finish("skip");
		this.el?.remove();
		this.el = null;
	}

	/** The keyboard to the box. False when no box shows. */
	focus(): boolean {
		if (!this.isOpen || !this.ask) return false;
		this.back ??= activeDocument.activeElement as HTMLElement | null;
		this.ask.focusFirst();
		return true;
	}

	/** Where the keyboard was before the box took it. */
	private back: HTMLElement | null = null;

	show(e: DayEntry, next = false): void {
		this.close();
		// The window you work in (not a Settings window that happens to have focus).
		const doc = activeDocument.querySelector(".workspace") ? activeDocument : document;
		const wrap = doc.body.createDiv({ cls: "hours-reflect" + (Platform.isMobile ? " is-mobile" : ""), attr: { role: "dialog", "aria-label": "How was it?" } });
		this.el = wrap;
		this.ask = new Ask(wrap, this.plugin, e, {
			next,
			onEnd: () => {
				const had = wrap.contains(wrap.doc.activeElement);
				const back = this.back;
				this.back = null;
				if (had && back?.isConnected) back.focus({ preventScroll: true });
				if (this.el === wrap) {
					this.el = null;
					this.ask = null;
				}
				wrap.remove();
			},
		});
		if (next) this.focus();
	}
}
