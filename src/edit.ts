/** Edit one entry: path, times, rating, tags and note; or delete it. Also used to fill a gap. */
import { Modal, Setting, type App } from "obsidian";
import type { DayEntry } from "./core/day";
import { cleanPath } from "./core/paths";
import { joinNote, tagsOf, withoutTags } from "./core/tags";
import { DAY, duration, hhmm, parseHhmm } from "./core/time";
import { PathPicker } from "./picker";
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

export class EntryModal extends Modal {
	private d: Draft;
	private error!: HTMLElement;

	constructor(
		app: App,
		private plugin: HoursPlugin,
		/** The entry to edit, or null to add a new one from the draft. */
		private entry: DayEntry | null,
		draft?: Draft,
	) {
		super(app);
		this.d = draft ?? { date: entry!.date, start: entry!.start, end: entry!.end, path: entry!.path, rating: entry!.rating, note: entry!.note };
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("hours-edit");
		this.setTitle(this.entry ? "Edit entry" : "Add entry");
		const scale = this.plugin.store.shared.rating;

		const pathSetting = new Setting(contentEl).setName("Path");
		let pathInput: HTMLInputElement;
		pathSetting.addText((t) => {
			pathInput = t.inputEl;
			t.setPlaceholder("School/Math").setValue(this.d.path).onChange((v) => (this.d.path = v));
		});
		pathSetting.addExtraButton((b) =>
			b.setIcon("search").setTooltip("Pick a path").onClick(() => {
				new PathPicker(this.app, this.plugin, (r) => {
					this.d.path = r.path;
					pathInput.value = r.path;
				}, { allowAgo: false, placeholder: "Pick a path" }).open();
			}),
		);

		const time = (name: string, value: number | null, set: (v: number | null) => void, allowEmpty: boolean) =>
			new Setting(contentEl).setName(name).addText((t) => {
				t.inputEl.type = "time";
				t.setValue(value === null ? "" : hhmm(value)).onChange((v) => {
					if (!v && allowEmpty) set(null);
					else {
						const m = parseHhmm(v);
						if (m !== null) set(m);
					}
					this.check();
				});
			});
		time("Start", this.d.start, (v) => (this.d.start = v ?? this.d.start), false);
		const endSetting = time("End", this.d.end === null ? null : this.d.end % DAY, (v) => (this.d.end = v), this.entry?.running ?? false);
		if (this.entry?.running) endSetting.setDesc("Empty while it runs.");

		if (scale !== "off") {
			const r = new Setting(contentEl).setName("How was it?");
			const buttons: HTMLButtonElement[] = [];
			for (const [value, label] of ratingChoices(scale)) {
				r.addButton((b) => {
					b.setButtonText(scale === "stars" ? `★${label}` : label).onClick(() => {
						this.d.rating = choiceFor(this.d.rating, scale) === value ? null : value;
						buttons.forEach((x, i) => x.toggleClass("mod-cta", ratingChoices(scale)[i][0] === choiceFor(this.d.rating, scale)));
					});
					if (choiceFor(this.d.rating, scale) === value) b.setCta();
					buttons.push(b.buttonEl);
				});
			}
		}

		// Words and tags are edited apart and joined again on save: "words #tag #tag".
		let words = withoutTags(this.d.note);
		let tags = tagsOf(this.d.note);
		const join = () => (this.d.note = joinNote(words, tags));
		const tagSetting = new Setting(contentEl).setName("Tags");
		tagSetting.controlEl.addClass("hours-edit-tags");
		tagChips(tagSetting.controlEl, this.plugin, {
			note: () => tags.map((t) => "#" + t).join(" "),
			save: (n) => {
				tags = tagsOf(n);
				join();
			},
		});

		new Setting(contentEl).setName("Note").addTextArea((t) => {
			t.setPlaceholder("What did you do?").setValue(words).onChange((v) => {
				words = v;
				join();
			});
			t.inputEl.rows = 2;
			t.inputEl.addClass("hours-edit-note");
		});

		this.error = contentEl.createDiv({ cls: "hours-edit-error" });
		const bar = new Setting(contentEl);
		if (this.entry) {
			let sure = false;
			bar.addButton((b) =>
				b
					.setButtonText("Delete")
					.setDestructive()
					.onClick(async () => {
						if (!sure) {
							sure = true;
							b.setButtonText("Delete for good?");
							return;
						}
						await this.plugin.store.remove(this.entry!.date, this.entry!.id);
						this.plugin.changed();
						this.close();
					}),
			);
		}
		bar.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()));
		bar.addButton((b) => b.setButtonText("Save").setCta().onClick(() => void this.save()));
		this.check();
	}

	/** The end as stored: after the start, on the next day when the time is earlier. */
	private end(): number | null {
		if (this.d.end === null) return null;
		let e = this.d.end % DAY;
		const orig = this.entry?.end ?? null;
		// Keep the original day offset when the time did not move past the start.
		if (orig !== null && orig >= DAY && e + Math.floor(orig / DAY) * DAY > this.d.start) e += Math.floor(orig / DAY) * DAY;
		else if (e <= this.d.start) e += DAY;
		return e;
	}

	private check(): boolean {
		const end = this.end();
		let msg = "";
		if (end !== null && end - this.d.start > 2 * DAY) msg = "That is more than two days.";
		this.error.setText(msg || (end !== null ? duration(end - this.d.start) + (end >= DAY ? " · ends the next day" : "") : ""));
		this.error.toggleClass("is-error", !!msg);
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
