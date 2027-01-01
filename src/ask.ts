/**
 * "How was it?": one box, the same in Today and in the floating corner box. The entry's name and time, Bad ·
 * OK · Good, its tags and a note line.
 *
 * - A face saves and ends it, unless a note or a tag is being typed; then Enter (or Done) ends it.
 * - Esc or × skips: what was saved stays (a face, a tag), a typed note is dropped.
 * - Left alone, it ends by itself after the "Rating box stays for" setting, keeping a typed note. It waits
 *   while the pointer is on it, the tag box is open, or a note is being typed.
 *
 * After a Stop (`next`), it is a short walk instead: a face, then the tag box, then the note, then Next…
 * opens the picker for what comes next. Enter moves on at each step, so Stop, a face, Enter, Enter is enough.
 * It waits as long as the keyboard is in it.
 */
import { setIcon } from "obsidian";
import { askWaits, faceFinishes } from "./core/ask";
import type { DayEntry } from "./core/day";
import { joinNote, tagsOf, withoutTags } from "./core/tags";
import { detailsModeOf } from "./core/details";
import { duration } from "./core/time";
import { choiceFor, dot, pathText, ratingChoices } from "./render";
import { tagChips } from "./tags";
import type HoursPlugin from "./main";

export type AskEnd = "done" | "skip" | "timeout";

export interface AskOptions {
	/** Called once, when it ends. */
	onEnd: (how: AskEnd) => void;
	/** Extra class on the box. */
	cls?: string;
	/** It follows a Stop: after the note, Next… opens the picker. */
	next?: boolean;
}

export class Ask {
	readonly el: HTMLElement;
	private timer = 0;
	private hovered = false;
	private picking = false;
	private ended = false;
	/** The note as saved (tags added here go in at once). */
	private note: string;
	private input!: HTMLInputElement;
	private doneBtn!: HTMLButtonElement;
	/** The note line shows (ask-details is not off, or the path asks). */
	private noteOn = true;
	private faces: HTMLButtonElement[] = [];
	private openTags: (() => void) | null = null;

	constructor(
		parent: HTMLElement,
		private plugin: HoursPlugin,
		readonly entry: DayEntry,
		private o: AskOptions,
	) {
		this.note = entry.note;
		const e = entry;
		const scale = plugin.store.shared.rating;
		// In Today the box is a tree item: Sidebar Jump stops on the buttons of a tree item, so j and k reach
		// the faces, Tag and Done (h and l move along the faces).
		const inline = (o.cls ?? "").includes("hours-ask-inline");
		// The number keys pick a face from anywhere in the box: Sidebar Jump leaves them to it (no 3j count here).
		const box = parent.createDiv({ cls: (inline ? "tree-item " : "") + "hours-ask" + (o.cls ? " " + o.cls : ""), attr: { role: "group", "aria-label": `How was ${e.shown}?`, ...(scale !== "off" ? { "data-sidebar-jump-own-keys": "digits" } : {}) } });
		this.el = box;
		box.addEventListener("mouseenter", () => (this.hovered = true));
		box.addEventListener("mouseleave", () => (this.hovered = false));
		box.addEventListener("keydown", (ev) => {
			if (ev.key === "Escape" && !ev.isComposing) {
				ev.preventDefault();
				ev.stopPropagation();
				this.finish("skip");
			}
		});

		const head = box.createDiv({ cls: "hours-ask-head" });
		dot(head, e.shown, plugin.store.rowMap());
		pathText(head, e.shown, "hours-ask-path");
		head.createSpan({ cls: "hours-ask-meta", text: scale === "off" ? duration(e.min) : `${duration(e.min)} · How was it?` });
		const x = head.createDiv({ cls: "clickable-icon hours-ask-skip", attr: { role: "button", tabindex: "0", "aria-label": "Skip", "data-hours-focus": "ask-skip", "data-sidebar-jump-ignore": "" } });
		setIcon(x, "x");
		x.addEventListener("click", () => this.finish("skip"));
		x.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				this.finish("skip");
			}
		});

		if (scale !== "off") {
			// One row of equal choices: j and k stop on it once. The row keeps its own keys: h and l (and the arrows)
			// move along the faces, Enter or a number picks one, Esc skips. Sidebar Jump moves on with j and k.
			const row = box.createDiv({ cls: "hours-ask-faces", attr: { role: "radiogroup", "aria-label": "How was it?", "data-sidebar-jump-row": "", "data-sidebar-jump-own-keys": "digits h l Enter ArrowLeft ArrowRight" } });
			const now = choiceFor(e.rating, scale);
			for (const [value, label, ic] of ratingChoices(scale)) {
				const b = row.createEl("button", { cls: "hours-ask-face" + (now === value ? " is-active" : ""), attr: { role: "radio", "aria-label": label, "aria-checked": String(now === value), "data-hours-focus": `ask-${value}` } });
				setIcon(b.createSpan({ cls: "hours-ask-icon" }), ic);
				b.createSpan({ text: label });
				b.addEventListener("click", () => this.pick(value, b));
				this.faces.push(b);
			}
			// A number picks that face from anywhere in the box but a text box: 1 is the first.
			box.addEventListener("keydown", (ev) => {
				const t = ev.target as HTMLElement;
				if (ev.ctrlKey || ev.metaKey || ev.altKey || t.tagName === "INPUT" || t.isContentEditable) return;
				const n = Number(ev.key);
				const face = Number.isInteger(n) && n >= 1 ? this.faces[n - 1] : undefined;
				const choice = face ? ratingChoices(scale)[n - 1] : undefined;
				if (!face || !choice) return;
				ev.preventDefault();
				ev.stopPropagation();
				this.pick(choice[0], face);
			});
			// h / l and left / right move along the faces, and stop at the ends; up, down, j and k leave them, as from
			// any row. On the row itself (where Sidebar Jump puts its cursor), they go in, on the chosen face.
			row.addEventListener("keydown", (ev) => {
				if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
				const step = ev.key === "ArrowRight" || ev.key === "l" ? 1 : ev.key === "ArrowLeft" || ev.key === "h" ? -1 : 0;
				const i = this.faces.indexOf(ev.target as HTMLButtonElement);
				if (i < 0) {
					if (ev.target !== row || (!step && ev.key !== "Enter")) return;
					ev.preventDefault();
					ev.stopPropagation();
					(this.faces.find((f) => f.hasClass("is-active")) ?? this.faces[0])?.focus();
					return;
				}
				if (!step) return;
				ev.preventDefault();
				ev.stopPropagation();
				this.faces[Math.max(0, Math.min(this.faces.length - 1, i + step))].focus();
			});
		}

		tagChips(box, plugin, {
			path: e.shown,
			note: () => this.note,
			save: async (note) => {
				this.note = note;
				await plugin.setNote({ ...e, note }, note);
				this.arm();
			},
			picking: (open) => {
				this.picking = open;
				this.arm();
			},
			opener: (open) => (this.openTags = open),
			...(o.next ? { exitTo: () => this.noteStep().focus() } : {}),
		});

		const line = box.createDiv({ cls: "hours-ask-note-row" });
		// ask-details: off drops the note step, unless this path always asks.
		this.noteOn = detailsModeOf(plugin.store.shared.askDetails) !== "off" || plugin.pathAsks(e.shown);
		this.input = line.createEl("input", { cls: "hours-ask-note", attr: { type: "text", placeholder: "What did you do? (optional)", "aria-label": "Note", "data-hours-focus": "ask-note", enterkeyhint: "done" } });
		if (!this.noteOn) this.input.hide();
		this.input.value = withoutTags(e.note);
		this.input.addEventListener("input", () => this.arm());
		this.input.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" && !ev.isComposing) {
				ev.preventDefault();
				this.finish("done");
			}
		});
		const done = (this.doneBtn = line.createEl("button", { cls: "hours-ask-done" + (o.next ? " mod-cta" : ""), text: o.next ? "Next…" : "Done", attr: { "data-hours-focus": "ask-done", "aria-label": o.next ? "Save and pick what is next" : "Done" } }));
		done.addEventListener("click", () => this.finish("done"));
		this.arm();
	}

	/** The keyboard to the first step: the chosen face, else the first one, else the note. */
	focusFirst(): void {
		(this.faces.find((f) => f.hasClass("is-active")) ?? this.faces[0] ?? this.noteStep()).focus({ preventScroll: true });
	}

	/** The note line, or Done when there is no note step. */
	private noteStep(): HTMLElement {
		return this.noteOn ? this.input : this.doneBtn;
	}

	/** Still asking (not ended). */
	get live(): boolean {
		return !this.ended;
	}

	private pick(value: number, b: HTMLButtonElement): void {
		if (this.ended) return;
		for (const f of this.faces) {
			const on = f === b;
			f.toggleClass("is-active", on);
			f.setAttr("aria-checked", String(on));
		}
		void this.plugin.rate(this.entry, value);
		// After a Stop the face is step one: on to the tags (Enter in an empty tag box goes to the note).
		if (this.o.next) {
			if (this.picking) this.el.querySelector<HTMLInputElement>(".hours-tag-input")?.focus();
			else if (this.openTags) this.openTags();
			else this.noteStep().focus();
			this.arm();
		} else if (faceFinishes(this.input.value, this.picking)) this.finish("done", false);
		else this.arm();
	}

	/** Starts the time-out again (each touch of the box gives it the full time). */
	private arm(): void {
		if (this.ended) return;
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => {
			const inside = this.el.contains(this.el.doc.activeElement);
			const typing = inside && (!!this.o.next || this.input.value.trim() !== "");
			if (this.el.isConnected && askWaits({ hovered: this.hovered, picking: this.picking, typing })) this.arm();
			else this.finish("timeout");
		}, this.plugin.prefs.reflectSeconds * 1000);
	}

	/** Ends it once. Done and time-out keep a typed note; Skip drops it. */
	finish(how: AskEnd, saveNote = how !== "skip"): void {
		if (this.ended) return;
		this.ended = true;
		window.clearTimeout(this.timer);
		if (saveNote) {
			const note = joinNote(this.input.value, tagsOf(this.note));
			if (note !== this.note) {
				this.note = note;
				void this.plugin.setNote({ ...this.entry, note }, note);
			}
		}
		this.o.onEnd(how);
		// Next…: pick what comes next, unless something started meanwhile.
		if (how === "done" && this.o.next && !this.plugin.running) this.plugin.pick();
	}
}
