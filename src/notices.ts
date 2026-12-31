import { Notice, prepareFuzzySearch, SuggestModal, type App } from "obsidian";

/** One button on a note: its name and what it does. */
export interface NoteButton {
	label: string;
	run: () => void;
}

interface Live {
	notice: Notice;
	text: string;
	buttons: NoteButton[];
	until: number;
}

/**
 * Notes with buttons that work with no mouse. Every one is kept as the last note, so the "Answer the note…"
 * command can pick its buttons by keyboard (a search list, like every picker). The mouse still works the same.
 */
export class Notes {
	private live: Live | null = null;
	/** The last change that can be taken back, and until when. */
	private undoRun: { run: () => void; until: number } | null = null;

	constructor(private app: App) {}

	/** Shows `text` with `buttons` for `ms` (0 = until answered). Each button closes the note before it acts. */
	show(text: string, buttons: NoteButton[], ms: number): Notice {
		const frag = createFragment();
		frag.createSpan({ text });
		const els = buttons.map((b) => frag.createEl("button", { cls: "hours-notice-undo", text: b.label }));
		const n = new Notice(frag, ms);
		const live: Live = { notice: n, text, buttons, until: ms ? Date.now() + ms : Infinity };
		this.live = live;
		els.forEach((el, i) =>
			el.addEventListener("click", (ev) => {
				ev.stopPropagation();
				this.answer(live, i);
			}),
		);
		const undo = buttons.find((b) => b.label === "Undo");
		// Undo stays on the command for 5 minutes, also after the note has gone.
		if (undo) this.undoRun = { run: undo.run, until: Date.now() + 5 * 60000 };
		return n;
	}

	private answer(live: Live, i: number) {
		live.notice.hide();
		if (this.live === live) this.live = null;
		live.buttons[i]?.run();
	}

	/** The note still showing, or null. */
	current(): Live | null {
		const l = this.live;
		if (!l || Date.now() > l.until || !l.notice.messageEl.isConnected) return null;
		return l;
	}

	/** Runs the last Undo. False when there is nothing to undo. */
	undo(): boolean {
		const u = this.undoRun;
		if (!u || Date.now() > u.until) return false;
		this.undoRun = null;
		const l = this.current();
		if (l?.buttons.some((b) => b.run === u.run)) {
			l.notice.hide();
			this.live = null;
		}
		u.run();
		return true;
	}

	/** Opens the buttons of the note showing in a search list. False when no note with buttons shows. */
	pick(): boolean {
		const l = this.current();
		if (!l) return false;
		new NotePicker(this.app, l.text, l.buttons, (i) => this.answer(l, i)).open();
		return true;
	}
}

class NotePicker extends SuggestModal<number> {
	constructor(app: App, text: string, private buttons: NoteButton[], private go: (i: number) => void) {
		super(app);
		this.setPlaceholder(text);
		this.setInstructions([
			{ command: "↑↓", purpose: "to navigate" },
			{ command: "↵", purpose: "to choose" },
			{ command: "esc", purpose: "to leave the note" },
		]);
	}

	getSuggestions(q: string): number[] {
		const t = q.trim();
		if (!t) return this.buttons.map((_, i) => i);
		const fuzzy = prepareFuzzySearch(t);
		return this.buttons.map((b, i) => ({ i, m: fuzzy(b.label) })).filter((x) => x.m).sort((a, b) => b.m!.score - a.m!.score).map((x) => x.i);
	}

	renderSuggestion(i: number, el: HTMLElement) {
		el.setText(this.buttons[i].label);
	}

	onChooseSuggestion(i: number) {
		this.go(i);
	}
}
