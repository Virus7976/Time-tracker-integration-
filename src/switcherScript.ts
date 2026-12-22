/**
 * The Windows task switcher: an AutoHotkey v2 script (src/switcher.ahk) that shows a small always-on-top window
 * to start, switch and stop timers from any app. It reads and writes the vault the same way the store does.
 *
 * The script is the same for every vault; this file puts the vault's own settings at the top as plain variables,
 * so a person can read and change them. A check date and path at the end of them let the script refuse to write
 * when it would name a note differently from Hours.
 */
import body from "./switcher.ahk";

export const SWITCHER_FILE = "Hours switcher.ahk";
export const SWITCHER_KEY = "^!t";
/** A line only a script made by Hours has: Hours rewrites a saved copy only when it still carries it. */
export const SWITCHER_MARK = "; Made by the Hours plugin for one vault.";
/** Settings at the top that a person may change by hand: kept when Hours writes the file again. */
const OWN_LINES = ["ShowHideKey", "Favourites"];

export interface SwitcherSettings {
	/** The vault's folder on disk. */
	vault: string;
	device: string;
	storage: string;
	/** Daily notes as Hours finds them (its own settings first, then Obsidian's). */
	dailyFolder: string;
	dailyFormat: string;
	/** Folder of month and year files. */
	folder: string;
	monthName: string;
	yearName: string;
	heading: string;
	listEntries: boolean;
	/** A date and the file Hours writes it to, so the script can check that it names files the same way. */
	checkDate: string;
	checkPath: string;
}

/**
 * A value as an AutoHotkey v2 expression: one line, with ` and " escaped. Letters outside ASCII ("Zoë", "Время")
 * are written as Chr() so the file stays plain ASCII and reads the same whatever code page opens it:
 * "C:\Users\Zo" Chr(0xEB) "\Vault".
 */
export function ahkString(s: string): string {
	const parts: string[] = [];
	let lit = "";
	for (const ch of s.replace(/[\r\n]+/g, " ")) {
		const cp = ch.codePointAt(0) ?? 0;
		if (cp < 0x80) lit += ch === "`" ? "``" : ch === '"' ? '`"' : ch;
		else {
			if (lit || !parts.length) parts.push(`"${lit}"`);
			lit = "";
			parts.push(`Chr(0x${cp.toString(16).toUpperCase()})`);
		}
	}
	if (lit || !parts.length) parts.push(`"${lit}"`);
	return parts.join(" ");
}

/** The whole script, with Windows line endings. */
export function switcherScript(o: SwitcherSettings): string {
	const head = [
		"#Requires AutoHotkey v2.0",
		"#SingleInstance Force",
		"",
		"; Hours switcher: a small window to start, switch and stop Hours timers from any app.",
		`${SWITCHER_MARK} Double-click this file to run it (needs AutoHotkey v2).`,
		"; Hours keeps this file up to date when its settings or version change, and the window restarts by itself.",
		"; Your ShowHideKey and Favourites lines are kept when it does.",
		"",
		`VaultPath   := ${ahkString(o.vault)}`,
		`Device      := ${ahkString(o.device)}   ; entries go under this device name, as in Hours settings`,
		`Storage     := ${ahkString(o.storage)}   ; daily-note, month or year`,
		`DailyFolder := ${ahkString(o.dailyFolder)}`,
		`DailyFormat := ${ahkString(o.dailyFormat)}`,
		`LogFolder   := ${ahkString(o.folder)}   ; month and year files`,
		`MonthName   := ${ahkString(o.monthName)}`,
		`YearName    := ${ahkString(o.yearName)}`,
		`Heading     := ${ahkString(o.heading)}`,
		`ListEntries := ${o.listEntries ? "true" : "false"}`,
		`ShowHideKey := ${ahkString(SWITCHER_KEY)}   ; Ctrl+Alt+T shows and hides the window (^ Ctrl, ! Alt, + Shift, # Win)`,
		`Favourites  := ""   ; paths to list first, split by commas, like "Sleep, School/Math"`,
		"",
		"; Checks, so the window never writes to the wrong note. Do not change these.",
		`CheckDate   := ${ahkString(o.checkDate)}`,
		`CheckPath   := ${ahkString(o.checkPath)}`,
		"",
	];
	return (head.join("\n") + "\n" + body).replace(/\r?\n/g, "\r\n");
}

/** The script was made by Hours (and not replaced by something else with the same name). */
export function isOurScript(text: string): boolean {
	return text.replace(/^\uFEFF/, "").startsWith("#Requires AutoHotkey v2.0") && text.includes(SWITCHER_MARK);
}

/** The check date written in a saved script, or null. */
export function checkDateOf(text: string): string | null {
	const m = /^CheckDate\s*:=\s*"(\d{4}-\d{2}-\d{2})"/m.exec(text);
	return m ? m[1] : null;
}

/** `next` with the lines a person may have changed in `old` (ShowHideKey, Favourites) kept as they were. */
export function keepOwnLines(old: string, next: string): string {
	let out = next;
	for (const key of OWN_LINES) {
		const re = new RegExp(`^${key}\\s+:=[^\\r\\n]*`, "m");
		const was = re.exec(old);
		if (was) out = out.replace(re, () => was[0]);
	}
	return out;
}
