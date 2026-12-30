/**
 * Edit one entry: path, times, rating, tags and note; or delete it. Also used to fill a gap.
 * Built like Obsidian's own pop-ups: settings rows, a footer of buttons, the path box suggests as you type.
 * Keys: Tab moves on; Escape in a box leaves the box (the next one closes); Enter in a one-line box saves.
 */
import { ButtonComponent, Modal, Scope, Setting, type App } from "obsidian";
import type { DayEntry } from "./core/day";
import { cleanPath, pathStatus } from "./core/paths";
import { joinNote, tagsOf, withoutTags } from "./core/tags";
import { DAY, dayName, duration, endAt, hhmm, parseTimeText } from "./core/time";
import { PathSuggest } from "./picker";
import { choiceFor, ratingChoices } from "./render";
import { tagChips } from "./tags";
import type HoursPlugin from "./main";

export interface Draft {
	date: string;
	start: number;
	end: number | null;
	path: string;
	rating: number | null;
	note: string;
}

/** True for a box you type into. */
function isTextBox(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
	return !!el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && /^(text|search|)$/.test((el as HTMLInputElement).type)));
}

export class EntryModal extends Modal {
	private d: Draft;
	private error!: HTMLElement;
	/** "End the same day" / "End the next day", beside the length. */
	private dayButton!: HTMLButtonElement;
	/** The end time was typed here: its day follows the time, not the old entry. */
	private endTyped = false;
	/** The end's day picked with [dayButton]: 0 the same day, 1 the next. Null: from the time. */
	private endDay: 0 | 1 | null = null;
	/** Time boxes holding text that is not a time: name → message. */
	private bad = new Map<string, string>();

	constructor(
		app: App,
		private plugin: HoursPlugin,
		/** The entry to edit, or null to add a new one from the draft. */
		private entry: DayEntry | null,
		draft?: Draft,
	) {
		super(app);
		this.d = draft ?? { date: entry!.date, start: entry!.start, end: entry!.end, path: entry!.path, rating: entry!.rating, note: entry!.note };
		// Escape in a box leaves the box, so nothing typed is lost; Escape again closes. The pop-up's own
		// Escape would close at once, so this scope takes its place.
		this.scope = new Scope();
		this.scope.register([], "Escape", () => {
			if (!this.leaveBox()) this.close();
			return false;
		});
		this.scope.register(["Mod"], "Enter", () => {
			void this.save();
			return false;
		});
		this.scope.register([], "Enter", (ev) => {
			// In a one-line box Enter saves, as in a form. On a button or a row, Enter is left alone.
			const t = ev.target as Element | null;
			if (t?.tagName === "INPUT" && isTextBox(t) && this.contentEl.contains(t)) {
				void this.save();
				return false;
			}
			return true;
		});
	}

	/** Moves the keyboard from a box to its row. False when it was not in a box. */
	private leaveBox(): boolean {
		const a = this.contentEl.doc.activeElement;
		if (!isTextBox(a) || !this.contentEl.contains(a)) return false;
		const row = a.closest<HTMLElement>(".setting-item");
		if (!row) return false;
		row.tabIndex = -1;
		row.focus();
		return true;
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("hours-edit");
		// The day is in the title whenever it is not today: from Review or a block it could be any day.
		const today = this.plugin.store.nowPoint().date;
		const verb = this.entry ? "Edit entry" : "Add entry";
		this.setTitle(this.d.date === today ? verb : `${verb} · ${dayName(this.d.date, today)}`);
		const scale = this.plugin.store.shared.rating;

		// ---- Path: suggests the paths you have as you type, and says when a typed one is new.
		const pathSetting = new Setting(contentEl).setName("Path");
		const pathNote = (): void => {
			const store = this.plugin.store;
			const st = pathStatus(this.d.path, { recents: [], known: store.knownPaths(), rows: store.rowMap(), aliases: store.aliases });
			const msg = st.kind === "new" ? "New path. Check the spelling." : st.kind === "archived" ? "Archived path." : st.kind === "old" ? `Old name: counts as ${st.to}.` : "";
			pathSetting.descEl.setText(msg);
			pathSetting.descEl.toggleClass("hours-path-new", st.kind === "new");
		};
		pathSetting.addText((t) => {
			t.setPlaceholder("School/Math")
				.setValue(this.d.path)
				.onChange((v) => {
					this.d.path = v;
					pathNote();
				});
			t.inputEl.addClass("hours-edit-path");
			t.inputEl.setAttrs({ autocapitalize: "off", autocomplete: "off", spellcheck: "false", "aria-label": "Path" });
			// Typing replaces the path; an arrow key keeps it to fix a letter.
			t.inputEl.addEventListener("focus", () => t.inputEl.select());
			new PathSuggest(this.app, this.plugin, t.inputEl, (p) => {
				this.d.path = p;
				pathNote();
			});
		});
		pathNote();

		// ---- Start and end: plain text, typed the way you say it ("520", "5:20 pm"), shown as 24-hour time.
		const time = (name: string, value: number | null, set: (v: number | null) => void, allowEmpty: boolean) =>
			new Setting(contentEl).setName(name).addText((t) => {
				const input = t.inputEl;
				input.addClass("hours-time-input");
				input.setAttrs({ autocomplete: "off", spellcheck: "false", "aria-label": name });
				t.setPlaceholder(allowEmpty ? "Running" : "13:30").setValue(value === null ? "" : hhmm(value));
				t.onChange((v) => {
					const m = parseTimeText(v);
					const empty = !v.trim();
					if (empty && allowEmpty) set(null);
					else if (m !== null) set(m);
					if (m === null && !(empty && allowEmpty)) this.bad.set(name, empty ? `Give it a ${name.toLowerCase()} time.` : `${name}: "${v.trim()}" is not a time. Write it like 13:30.`);
					else this.bad.delete(name);
					input.toggleClass("is-invalid", this.bad.has(name));
					input.setAttr("aria-invalid", this.bad.has(name) ? "true" : "false");
					this.check();
				});
				// Typing replaces the time, as in the clock box it replaces.
				input.addEventListener("focus", () => input.select());
				// Show what was understood: "520" becomes "05:20" when you leave the box.
				input.addEventListener("blur", () => {
					const m = parseTimeText(input.value);
					if (m !== null) input.value = hhmm(m);
				});
			});
		time("Start", this.d.start, (v) => (this.d.start = v ?? this.d.start), false);
		const running = this.entry?.running ?? false;
		const endSetting = time("End", this.d.end === null ? null : this.d.end % DAY, (v) => { this.d.end = v; this.endTyped = true; this.endDay = null; }, running);
		if (running) endSetting.setDesc("Empty while it runs.");

		// ---- Rating: one button per choice; the picked one is marked, a second press clears it.
		if (scale !== "off") {
			const r = new Setting(contentEl).setName("How was it?");
			r.controlEl.addClass("hours-edit-rating");
			// For Sidebar Jump: Enter goes into the row and picks nothing yet; h and l move, Enter picks.
			r.settingEl.setAttr("data-sidebar-jump-step", "");
			const buttons: HTMLButtonElement[] = [];
			const mark = () =>
				buttons.forEach((x, i) => {
					const on = ratingChoices(scale)[i][0] === choiceFor(this.d.rating, scale);
					x.toggleClass("mod-cta", on);
					x.setAttr("aria-pressed", on ? "true" : "false");
				});
			for (const [value, label] of ratingChoices(scale)) {
				r.addButton((b) => {
					b.setButtonText(scale === "stars" ? `★${label}` : label).onClick(() => {
						this.d.rating = choiceFor(this.d.rating, scale) === value ? null : value;
						mark();
					});
					buttons.push(b.buttonEl);
				});
			}
			mark();
		}

		// ---- Tags and note. Words and tags are edited apart and joined again on save: "words #tag #tag".
		let words = withoutTags(this.d.note);
		let tags = tagsOf(this.d.note);
		const join = () => (this.d.note = joinNote(words, tags));
		const tagSetting = new Setting(contentEl).setName("Tags");
		tagSetting.controlEl.addClass("hours-edit-tags");
		// For Sidebar Jump: Enter goes into the chips; h and l move to a chip or "Tag", Enter uses it.
		tagSetting.settingEl.setAttr("data-sidebar-jump-step", "");
		tagChips(tagSetting.controlEl, this.plugin, {
			note: () => tags.map((t) => "#" + t).join(" "),
			save: (n) => {
				tags = tagsOf(n);
				join();
			},
		});

		const noteSetting = new Setting(contentEl).setName("Note").addTextArea((t) => {
			t.setPlaceholder("What did you do?")
				.setValue(words)
				.onChange((v) => {
					words = v;
					join();
				});
			t.inputEl.rows = 3;
			t.inputEl.addClass("hours-edit-note");
		});
		noteSetting.settingEl.addClass("hours-edit-note-row");

		const status = contentEl.createDiv({ cls: "hours-edit-status" });
		this.error = status.createDiv({ cls: "hours-edit-error", attr: { "aria-live": "polite" } });
		// A run left on overnight: one tap puts its end on the same day as its start.
		this.dayButton = status.createEl("button", { cls: "hours-edit-day" });
		this.dayButton.addEventListener("click", () => {
			const end = this.end();
			if (end === null) return;
			this.endDay = end >= DAY ? 0 : 1;
			this.check();
		});

		// ---- Footer, as in Obsidian's own pop-ups: Delete on the left, Cancel and Save on the right.
		const bar = contentEl.createDiv({ cls: "modal-button-container hours-edit-buttons" });
		if (this.entry) {
			// The same question as Delete in a row's menu, then Undo in a notice.
			const entry = this.entry;
			const del = new ButtonComponent(bar)
				.setButtonText("Delete")
				.setDestructive()
				.onClick(async () => {
					if (await this.plugin.deleteEntry(entry)) this.close();
				});
			del.buttonEl.addClass("hours-edit-delete");
		}
		new ButtonComponent(bar).setButtonText("Cancel").onClick(() => this.close());
		new ButtonComponent(bar)
			.setButtonText("Save")
			.setCta()
			.onClick(() => void this.save());
		this.check();
		// Open with the keyboard on the pop-up, not in the path box: the suggestions do not cover the form
		// before you type, and Tab goes to the first box.
		// A new entry with no path yet: the keyboard starts in the path box, since that is the one thing to type.
		const blank = !this.entry && !this.d.path;
		this.modalEl.win.setTimeout(() => {
			if (blank) {
				contentEl.querySelector<HTMLInputElement>(".hours-edit-path")?.focus();
				return;
			}
			const a = this.modalEl.doc.activeElement;
			if (a && a !== this.modalEl && !isTextBox(a) && this.modalEl.contains(a)) return;
			this.modalEl.tabIndex = -1;
			this.modalEl.focus({ preventScroll: true });
		}, 0);
	}

	/** The end as stored: after the start, on the next day when the time is earlier. */
	private end(): number | null {
		if (this.d.end === null) return null;
		return endAt(this.d.start, this.d.end, this.entry?.end ?? null, this.endTyped, this.endDay);
	}

	private check(): boolean {
		const end = this.end();
		let msg = [...this.bad.values()][0] ?? "";
		if (!msg && end !== null && end - this.d.start > 2 * DAY) msg = "That is more than two days.";
		if (!msg && end !== null && end <= this.d.start) msg = "It ends before it starts.";
		this.error.setText(msg || (end !== null ? duration(end - this.d.start) + (end >= DAY ? " · ends the next day" : "") : ""));
		this.error.toggleClass("is-error", !!msg);
		// Offer the other day only when it makes a real entry: the same day needs the end after the start.
		const t = end === null ? 0 : end % DAY;
		const other = end === null || !!msg ? null : end >= DAY ? (t > this.d.start ? "End the same day" : null) : end - this.d.start < DAY ? "End the next day" : null;
		this.dayButton.setText(other ?? "");
		this.dayButton.toggle(other !== null && (end! >= DAY || this.endDay === 0));
		return !msg;
	}

	private async save(): Promise<void> {
		const path = cleanPath(this.d.path);
		if (!path) {
			this.error.setText("Give it a path.");
			this.error.addClass("is-error");
			return;
		}
		if (!this.check()) return;
		const end = this.end();
		if (this.entry) await this.plugin.store.edit(this.entry.date, this.entry.id, { path, start: this.d.start, end, rating: this.d.rating, note: this.d.note });
		else await this.plugin.store.add(this.d.date, { start: this.d.start, end, path, rating: this.d.rating, note: this.d.note });
		this.plugin.changed();
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
