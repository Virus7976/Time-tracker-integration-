/**
 * After a stop: "School/Math · 58m · How was it?" with Bad · OK · Good, tags and a note line. It never takes the
 * keyboard from what you are writing, and it goes away by itself when ignored. Skipping costs nothing.
 */
import { Platform, setIcon } from "obsidian";
import type { DayEntry } from "./core/day";
import { joinNote, tagsOf, withoutTags } from "./core/tags";
import { duration } from "./core/time";
import { choiceFor, dot, ratingChoices } from "./render";
import { tagChips } from "./tags";
import type HoursPlugin from "./main";

export class Reflection {
	private el: HTMLElement | null = null;
	private timer = 0;
	private hovered = false;
	/** The tag picker is open over the box. */
	private picking = false;

	constructor(private plugin: HoursPlugin) {}

	/** The floating "How was it?" box is on screen. */
	get isOpen(): boolean {
		return !!this.el?.isConnected;
	}

	close(): void {
		window.clearTimeout(this.timer);
		this.picking = false;
		this.el?.remove();
		this.el = null;
	}

	private arm(): void {
		window.clearTimeout(this.timer);
		const secs = this.plugin.prefs.reflectSeconds;
		this.timer = window.setTimeout(() => {
			const typing = this.el?.contains(this.el.doc.activeElement) && (this.el.querySelector("input")?.value ?? "") !== "";
			if (this.hovered || typing || this.picking) this.arm();
			else this.close();
		}, secs * 1000);
	}

	show(e: DayEntry): void {
		this.close();
		const scale = this.plugin.store.shared.rating;
		const rows = this.plugin.store.rowMap();
		// The window you work in (not a Settings window that happens to have focus).
		const doc = activeDocument.querySelector(".workspace") ? activeDocument : document;
		const box = doc.body.createDiv({ cls: "hours-reflect" + (Platform.isMobile ? " is-mobile" : ""), attr: { role: "dialog", "aria-label": "How was it?" } });
		this.el = box;
		box.addEventListener("mouseenter", () => (this.hovered = true));
		box.addEventListener("mouseleave", () => (this.hovered = false));
		box.addEventListener("keydown", (ev) => {
			if (ev.key === "Escape") {
				ev.preventDefault();
				this.close();
			}
		});
		const head = box.createDiv({ cls: "hours-reflect-head" });
		dot(head, e.shown, rows);
		head.createSpan({ cls: "hours-reflect-path", text: e.shown });
		head.createSpan({ cls: "hours-muted", text: `· ${duration(e.min)}` });
		const x = head.createDiv({ cls: "clickable-icon hours-reflect-close", attr: { "aria-label": "Close", role: "button", tabindex: "0" } });
		setIcon(x, "x");
		x.addEventListener("click", () => this.close());

		const ask = box.createDiv({ cls: "hours-reflect-ask" });
		let rating = e.rating;
		if (scale !== "off") {
			ask.createDiv({ cls: "hours-reflect-q", text: "How was it?" });
			const row = ask.createDiv({ cls: "hours-reflect-faces" });
			for (const [value, label, icon] of ratingChoices(scale)) {
				const b = row.createEl("button", { cls: "hours-reflect-face", attr: { "aria-label": label } });
				const ic = b.createSpan();
				setIcon(ic, icon);
				b.createSpan({ text: label });
				if (choiceFor(rating, scale) === value) b.addClass("is-active");
				b.addEventListener("click", () => {
					rating = value;
					row.querySelectorAll(".is-active").forEach((n) => n.removeClass("is-active"));
					b.addClass("is-active");
					void this.plugin.rate(e, value);
					input.focus();
					this.arm();
				});
			}
		}
		// Tags as chips, the note's words in the box; saved together as "words #tag".
		tagChips(box, this.plugin, {
			note: () => e.note,
			save: async (note) => {
				e = { ...e, note };
				await this.plugin.setNote(e, note);
				this.arm();
			},
			picking: (open) => {
				this.picking = open;
				if (!open) this.arm();
			},
		});
		const input = box.createEl("input", { cls: "hours-reflect-note", attr: { type: "text", placeholder: "What did you do? (optional)", "aria-label": "Note" } });
		input.value = withoutTags(e.note);
		const words = () => joinNote(input.value, tagsOf(e.note));
		input.addEventListener("input", () => this.arm());
		input.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" && !ev.isComposing) {
				ev.preventDefault();
				const note = words();
				if (note !== e.note) {
					e = { ...e, note };
					void this.plugin.setNote(e, note);
				}
				this.close();
			}
		});
		// A note typed but not sent is kept when the box closes by itself or by clicking away.
		input.addEventListener("blur", () => {
			const note = words();
			if (input.value.trim() && note !== e.note) {
				e = { ...e, note };
				void this.plugin.setNote(e, note);
			}
		});
		this.arm();
	}
}
