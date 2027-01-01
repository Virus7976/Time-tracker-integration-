/**
 * Rate the day: how it went against the plan, then one tap (or one key, 1 to 5) for how the day felt. Saved in
 * the daily note's properties, so a Base or a search can list your days: day-rating, plan-kept (percent of the
 * plan kept), critical-minutes (critical time kept) and, when you write them, improve (up to three lines).
 */
import { Modal, Notice, setIcon } from "obsidian";
import { doneMinutes, planScore, type PlanItem } from "./core/plan";
import { isOffPath } from "./core/offClock";
import { detailsKey, detailsModeOf, keepRecent, mergeReply, missingDetails } from "./core/details";
import { missedBlocks } from "./core/dayReview";
import { offerDone } from "./core/learned";
import { autoDone, IN_THE_WAY, isSet } from "./core/oneThing";
import { key as taskKey } from "./core/dailyTasks";
import { oneThingOn, saveOneThing, setTaskState, tasksOn, tryNext, type TaskNow } from "./pyramid";
import { addDays, duration, shownTime, parseYmd } from "./core/time";
import { dot, ratingChoices, ratingLabel } from "./render";
import type HoursPlugin from "./main";
import type { Day } from "./core/day";

export interface DayRating {
	rating: number | null;
	/** "How could I improve?": up to three lines. */
	improve: string[];
}

export class RateModal extends Modal {
	private lines: HTMLInputElement[] = [];
	/** The "Add details" boxes: typing in one keeps the number keys for the text. */
	private details: HTMLInputElement[] = [];

	constructor(
		private plugin: HoursPlugin,
		private date: string,
	) {
		super(plugin.app);
	}

	async onOpen() {
		const store = this.plugin.store;
		const [plan, day, counts, was] = await Promise.all([
			this.plugin.readPlan(this.date).catch(() => [] as PlanItem[]),
			store.day(this.date).catch(() => null as Day | null),
			this.plugin.counts(this.date).catch(() => []),
			this.plugin.dayRating(this.date).catch(() => null),
		]);
		const today = store.today();
		const name = this.date === today ? "today" : (parseYmd(this.date)?.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" }) ?? this.date);
		this.modalEl.addClass("hours-rate");
		// 1 to 5 rate the day: Sidebar Jump leaves the number keys to this window.
		this.modalEl.setAttr("data-sidebar-jump-own-keys", "digits");
		this.setTitle(`Rate ${name}`);
		const el = this.contentEl;
		el.empty();

		// How it went: plan kept, critical kept, tracked, counts. One line each, like a settings list.
		const s = planScore(plan, day, (p) => isOffPath(p, store.rowMap()), store.rowMap());
		const pct = s.planned ? Math.round((s.done / s.planned) * 100) : null;
		const facts = el.createDiv({ cls: "hours-rate-facts" });
		const fact = (label: string, value: string) => {
			const row = facts.createDiv({ cls: "hours-rate-fact" });
			row.createSpan({ cls: "hours-rate-label", text: label });
			row.createSpan({ cls: "hours-rate-value", text: value });
		};
		if (s.planned) fact("Plan kept", `${pct}% · ${duration(s.done)} of ${duration(s.planned)}`);
		else fact("Plan", "No plan for this day");
		fact("Hours", day ? duration(day.total) : "Nothing tracked");
		if (s.critical) fact("Focus", `${duration(s.criticalDone)} of ${duration(s.critical)} critical`);
		// Output: what you count (outreach, calls booked, distractions).
		for (const c of counts) fact(c.path, `${c.done} of ${c.target}`);

		if (plan.length) {
			const list = el.createDiv({ cls: "hours-rate-blocks" });
			for (const p of plan) {
				const len = p.end - p.start;
				const kept = Math.min(len, doneMinutes(p, day, store.rowMap()));
				const row = list.createDiv({ cls: "hours-rate-block" + (kept * 2 >= len ? " is-kept" : "") + (p.critical ? " is-critical" : "") });
				setIcon(row.createSpan({ cls: "hours-rate-mark" }), kept * 2 >= len ? "check" : "minus");
				row.createSpan({ cls: "hours-rate-at", text: shownTime(p.start) });
				dot(row, p.path, store.rowMap());
				row.createSpan({ cls: "hours-rate-path", text: p.path });
				row.createSpan({ cls: "hours-rate-kept", text: `${duration(kept)} of ${duration(len)}${p.critical ? " · critical" : ""}` });
			}
		}

		// The one thing: Done, Partly or No; after No, what was in the way. Auto-done when its task was ticked or the
		// critical blocks were kept.
		const [one, tryLine, tasks] = await Promise.all([oneThingOn(this.plugin, this.date), tryNext(this.plugin, this.date), tasksOn(this.plugin, this.date).catch(() => [] as TaskNow[])]);
		if (isSet(one)) {
			const ticked = new Set(tasks.filter((t) => t.mark?.state === "done").map((t) => taskKey(t.task.name)));
			const auto = autoDone(one, ticked, s.critical ? s.criticalDone / s.critical : null, false);
			el.createDiv({ cls: "hours-rate-heading", text: `The one thing: ${one.text}` });
			const row = el.createDiv({ cls: "hours-rate-choices hours-rate-one" });
			const chips = el.createDiv({ cls: "hours-rate-chips" });
			let cur = one;
			const drawChips = () => {
				chips.empty();
				if (cur.done !== "no") return;
				chips.createDiv({ cls: "hours-rate-hint", text: "What got in the way? Optional." });
				for (const w of IN_THE_WAY) {
					const c = chips.createEl("button", { cls: cur.inTheWay === w.id ? "mod-cta" : "", text: w.label });
					c.addEventListener("click", () => {
						cur = { ...cur, inTheWay: cur.inTheWay === w.id ? "" : w.id };
						void saveOneThing(this.plugin, this.date, cur);
						drawChips();
					});
				}
			};
			const btns: HTMLButtonElement[] = [];
			for (const [v, label] of [["yes", "Done"], ["partly", "Partly"], ["no", "No"]] as const) {
				const b = row.createEl("button", { cls: (cur.done ?? auto) === v ? "mod-cta" : "", text: label });
				btns.push(b);
				b.addEventListener("click", () => {
					// The picked one again takes the answer back, as on the phone.
					const d = cur.done === v ? null : v;
					cur = { ...cur, done: d, inTheWay: d === "no" ? cur.inTheWay : "" };
					for (const x of btns) x.toggleClass("mod-cta", d !== null && x === b);
					void saveOneThing(this.plugin, this.date, cur);
					drawChips();
				});
			}
			drawChips();
		}
		// Try next: yesterday's improve line. Kept it, or drop it.
		if (tryLine) {
			const row = el.createDiv({ cls: "hours-rate-offer setting-item" });
			row.createDiv({ cls: "setting-item-info" }).createDiv({ cls: "setting-item-name", text: `Tried it? ${tryLine}` });
			const ctl = row.createDiv({ cls: "setting-item-control" });
			for (const [v, label] of [["drop", "Drop"], ["kept", "Kept it"]] as const) {
				const b = ctl.createEl("button", { cls: one.tried === v ? "mod-cta" : "", text: label });
				b.addEventListener("click", () => {
					for (const x of Array.from(ctl.querySelectorAll("button"))) x.toggleClass("mod-cta", x === b);
					void oneThingOn(this.plugin, this.date).then((o) => saveOneThing(this.plugin, this.date, { ...o, tried: v }));
				});
			}
		}
		// Daily tasks still open: tick late, or Not today. No streak words.
		const open = tasks.filter((t) => t.mark?.state !== "done" && t.mark?.state !== "skipped");
		if (tasks.length) {
			el.createDiv({ cls: "hours-rate-heading", text: `Tasks ${tasks.length - open.length} of ${tasks.length}` });
			const list = el.createDiv({ cls: "hours-rate-blocks" });
			for (const t of open) {
				const row = list.createDiv({ cls: "hours-rate-block" });
				if (t.task.path) dot(row, t.task.path, store.rowMap());
				row.createSpan({ cls: "hours-rate-path", text: t.task.name });
				const tick = row.createEl("button", { text: "Done" });
				const skip = row.createEl("button", { text: "Not today" });
				tick.addEventListener("click", () => {
					row.remove();
					void setTaskState(this.plugin, t.task, "tick", this.date);
				});
				skip.addEventListener("click", () => {
					row.remove();
					void setTaskState(this.plugin, t.task, "skip", this.date);
				});
			}
		}

		// One setup offer at most, from what your days show: Yes sets it, Not now is a No (here and on the phone).
		// Only a missed block (not kept, not moved, over by now) asks "Cleaning filled Daily tasks", as on the phone.
		const rowMap = store.rowMap();
		const missed = missedBlocks(plan, day, this.date === today ? store.todayPoint().minute : null, rowMap, (p) => isOffPath(p, rowMap));
		const offer = this.date === today ? await this.plugin.setupOffer(day, missed).catch(() => null) : null;
		if (offer) {
			const row = el.createDiv({ cls: "hours-rate-offer setting-item" });
			row.createDiv({ cls: "setting-item-info" }).createDiv({ cls: "setting-item-name", text: offer.text });
			const ctl = row.createDiv({ cls: "setting-item-control" });
			const no = ctl.createEl("button", { text: "Not now" });
			const yes = ctl.createEl("button", { cls: "mod-cta", text: "Yes" });
			const done = (y: boolean) => {
				void this.plugin.answerOffer(offer, y).then((undo) => {
					if (!undo) return row.remove();
					// After Yes the row says what changed and where it lives, with Undo, for ten seconds (as on the phone).
					row.empty();
					row.createDiv({ cls: "setting-item-info" }).createDiv({ cls: "setting-item-name", text: `Done. ${offerDone(offer)}` });
					const b = row.createDiv({ cls: "setting-item-control" }).createEl("button", { text: "Undo" });
					// Taking the row away never drops the keyboard on the page: it goes to the next button.
					const gone = () => {
						const all = Array.from(el.querySelectorAll<HTMLElement>("button, input"));
						const next = all.find((x) => !row.contains(x) && !!(row.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING)) ?? all.find((x) => !row.contains(x));
						const had = row.contains(activeDocument.activeElement);
						row.remove();
						if (had) next?.focus();
					};
					b.addEventListener("click", () => {
						gone();
						void undo().catch((err: unknown) => new Notice(`Could not undo: ${err instanceof Error ? err.message : String(err)}`));
					});
					b.focus();
					window.setTimeout(gone, 10000);
				}, (err: unknown) => {
					row.remove();
					new Notice(`Could not save: ${err instanceof Error ? err.message : String(err)}`);
				});
			};
			yes.addEventListener("click", () => done(true));
			no.addEventListener("click", () => done(false));
		}

		// Add details (ask-details: evening): the longest entries with no note, each with a line for words and #tags.
		if (detailsModeOf(store.shared.askDetails) === "evening") {
			const skipped = new Set(this.plugin.prefs.detailsSkipped);
			const bare = missingDetails(day, (p) => isOffPath(p, store.rowMap()), skipped);
			if (bare.length) {
				el.createDiv({ cls: "hours-rate-heading", text: "Add details" });
				const list = el.createDiv({ cls: "hours-rate-details" });
				for (const e of bare) {
					const row = list.createDiv({ cls: "hours-rate-detail" });
					const head = row.createDiv({ cls: "hours-rate-block" });
					head.createSpan({ cls: "hours-rate-at", text: shownTime(e.start) });
					dot(head, e.shown, store.rowMap());
					head.createSpan({ cls: "hours-rate-path", text: e.shown });
					head.createSpan({ cls: "hours-rate-kept", text: duration(e.min) });
					const input = row.createEl("input", { cls: "hours-rate-review", attr: { type: "text", placeholder: "What did you do? #tags", "aria-label": `Details for ${e.shown} at ${shownTime(e.start)}` } });
					this.details.push(input);
					let saved = "";
					const save = () => {
						const typed = input.value.trim();
						if (!typed || typed === saved) return;
						saved = typed;
						void this.plugin.setNote(e, mergeReply(e.note, typed)).catch((err: unknown) => new Notice(`Could not save: ${err instanceof Error ? err.message : String(err)}`));
					};
					input.addEventListener("blur", save);
					input.addEventListener("keydown", (ev) => {
						if (ev.key !== "Enter" || ev.isComposing) return;
						ev.preventDefault();
						save();
						const next = this.details[this.details.indexOf(input) + 1] ?? this.lines[0];
						next?.focus();
					});
					const skip = head.createDiv({ cls: "clickable-icon hours-rate-skip", attr: { role: "button", tabindex: "0", "aria-label": "Not this one" } });
					setIcon(skip, "x");
					const drop = () => {
						const y = addDays(today, -1);
						this.plugin.prefs.detailsSkipped = keepRecent([...this.plugin.prefs.detailsSkipped, detailsKey(e.date || this.date, e.id)], today, y);
						void this.plugin.savePrefs();
						this.details = this.details.filter((x) => x !== input);
						row.remove();
					};
					skip.addEventListener("click", drop);
					skip.addEventListener("keydown", (ev) => {
						if (ev.key === "Enter" || ev.key === " ") {
							ev.preventDefault();
							drop();
						}
					});
				}
			}
		}

		// How could I improve? Up to three lines; the next one shows once you write in the last.
		el.createDiv({ cls: "hours-rate-heading", text: "How could I improve?" });
		const box = el.createDiv({ cls: "hours-rate-improve" });
		const addLine = (value: string) => {
			const i = this.lines.length;
			const input = box.createEl("input", { cls: "hours-rate-review", attr: { type: "text", placeholder: i === 0 ? "Optional" : "", "aria-label": `Improve ${i + 1}` } });
			input.value = value;
			this.lines.push(input);
			input.addEventListener("input", () => {
				if (input === this.lines[this.lines.length - 1] && input.value.trim() && this.lines.length < 3) addLine("");
			});
			input.addEventListener("keydown", (e) => {
				if (e.key !== "Enter") return;
				e.preventDefault();
				const next = this.lines[this.lines.indexOf(input) + 1];
				if (next && input.value.trim()) next.focus();
				else input.blur();
			});
		};
		const old = was?.improve ?? [];
		old.slice(0, 3).forEach(addLine);
		if (old.length < 3) addLine("");

		const scale = store.shared.rating === "faces" ? "faces" : "stars";
		const choices = ratingChoices(scale);
		const row = el.createDiv({ cls: "hours-rate-choices" });
		choices.forEach(([value, label, icon], i) => {
			const b = row.createEl("button", { cls: "hours-rate-choice" + (was?.rating === value ? " mod-cta" : ""), attr: { "aria-label": scale === "stars" ? `${value} of 5` : label } });
			setIcon(b.createSpan(), icon);
			b.createSpan({ text: scale === "stars" ? String(value) : label });
			b.createSpan({ cls: "hours-rate-key", text: String(i + 1) });
			b.addEventListener("click", () => void this.save(value, pct, s.criticalDone, s.critical > 0));
		});

		// 1 to 5 (or 1 to 3 for faces) rate at once, unless you are typing a line. Enter leaves the last line.
		choices.forEach(([value], i) =>
			this.scope.register([], String(i + 1), () => {
				const at = activeDocument.activeElement as HTMLInputElement;
				if (this.lines.includes(at) || this.details.includes(at)) return true;
				void this.save(value, pct, s.criticalDone, s.critical > 0);
				return false;
			}),
		);
	}

	private async save(rating: number, pct: number | null, critical: number, hasCritical: boolean) {
		const improve = this.lines.map((l) => l.value.trim()).filter(Boolean);
		this.close();
		const ok = await this.plugin.saveDayRating(this.date, { rating, improve }, { planKept: pct, critical: hasCritical ? critical : null });
		if (!ok) return;
		const scale = this.plugin.store.shared.rating === "faces" ? "faces" : "stars";
		const said = `Rated ${ratingLabel(rating, scale)}${pct !== null ? ` · ${pct}% of the plan kept` : ""}.`;
		// The end of the day is when tomorrow gets planned: straight on, so no button has to be reached.
		const tomorrow = addDays(this.date, 1);
		if (this.date === this.plugin.store.today()) {
			new Notice(said, 4000);
			this.plugin.openPlan(null, tomorrow);
		} else new Notice(said, 6000);
	}

	onClose() {
		this.contentEl.empty();
	}
}
