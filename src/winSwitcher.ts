/**
 * Saving the Windows task switcher from Settings (desktop only), and keeping a saved copy up to date. The script
 * itself is made in switcherScript.ts.
 */
import { FileSystemAdapter, Notice } from "obsidian";
import { checkDateOf, isOurScript, keepOwnLines, SWITCHER_FILE, switcherScript } from "./switcherScript";
import type HoursPlugin from "./main";

type SaveDialog = { showSaveDialog(o: { defaultPath: string; filters: { name: string; extensions: string[] }[] }): Promise<{ canceled: boolean; filePath?: string }> };

/** The parts of Node and Electron used here; desktop Obsidian has both. */
interface NodeBits {
	fs: { promises: { writeFile(path: string, text: string, enc: string): Promise<void>; readFile(path: string, enc: string): Promise<string>; mkdir(path: string, o: { recursive: boolean }): Promise<unknown> } };
	os: { homedir(): string };
	path: { join(...p: string[]): string; dirname(p: string): string };
	/** Electron's save dialog, when this Obsidian lets plugins reach it. */
	dialog: SaveDialog | null;
}

function nodeBits(): NodeBits | null {
	const req = (window as unknown as { require?: (id: string) => unknown }).require;
	if (!req) return null;
	try {
		const bits = { fs: req("fs"), os: req("os"), path: req("path") } as Omit<NodeBits, "dialog">;
		return { ...bits, dialog: saveDialog(req) };
	} catch {
		return null;
	}
}

/**
 * Electron's dialog from the renderer: `electron.remote` (Obsidian has long turned it on for plugins), else the
 * @electron/remote package. Either may be gone in a later Obsidian; then the file goes to Downloads.
 */
function saveDialog(req: (id: string) => unknown): SaveDialog | null {
	const ways = [() => (req("electron") as { remote?: { dialog?: SaveDialog } }).remote?.dialog, () => (req("@electron/remote") as { dialog?: SaveDialog }).dialog];
	for (const get of ways) {
		try {
			const d = get();
			if (d && typeof d.showSaveDialog === "function") return d;
		} catch {
			// Not there in this Obsidian: try the next.
		}
	}
	return null;
}

/** The script for this vault as Hours would write it now. `checkDate` is the date its file-name check uses. */
function scriptNow(plugin: HoursPlugin, adapter: FileSystemAdapter, checkDate?: string): string {
	const store = plugin.store;
	const s = store.shared;
	const daily = store.dailyConfig();
	const date = checkDate ?? store.nowPoint().date;
	return switcherScript({
		vault: adapter.getBasePath(),
		device: store.device,
		storage: s.storage,
		dailyFolder: daily.folder,
		dailyFormat: daily.format,
		folder: s.folder.replace(/\/+$/, ""),
		monthName: s.monthName,
		yearName: s.yearName,
		heading: s.dailyHeading,
		listEntries: s.listEntries,
		checkDate: date,
		checkPath: store.sourceFor(date).path,
	});
}

/** Settings → Save .ahk file: asks where (or uses Downloads) and writes the script there. */
export async function saveSwitcher(plugin: HoursPlugin): Promise<void> {
	const adapter = plugin.app.vault.adapter;
	const bits = nodeBits();
	if (!(adapter instanceof FileSystemAdapter) || !bits) {
		new Notice("The task switcher needs Obsidian on a computer.");
		return;
	}
	const text = scriptNow(plugin, adapter);
	const fallback = plugin.prefs.switcherPath || bits.path.join(bits.os.homedir(), "Downloads", SWITCHER_FILE);
	let target = fallback;
	let asked = false;
	if (bits.dialog) {
		try {
			const r = await bits.dialog.showSaveDialog({ defaultPath: fallback, filters: [{ name: "AutoHotkey script", extensions: ["ahk"] }] });
			if (r.canceled || !r.filePath) return;
			target = r.filePath;
			asked = true;
		} catch {
			target = fallback;
		}
	}
	try {
		await bits.fs.promises.mkdir(bits.path.dirname(target), { recursive: true });
		await bits.fs.promises.writeFile(target, text, "utf8");
	} catch (e) {
		new Notice(`Could not save the task switcher: ${e instanceof Error ? e.message : String(e)}`);
		return;
	}
	plugin.prefs.switcherPath = target;
	await plugin.savePrefs();
	// No save box in this Obsidian: say plainly where the file went.
	const where = asked ? `Saved ${target}.` : `Saved to ${target} (this Obsidian has no save box for plugins).`;
	new Notice(`${where} Double-click it to open the switcher; Ctrl+Alt+T shows or hides it. Hours keeps it up to date.`, 10000);
}

/**
 * On load: the copy saved before is rewritten when this version or these settings would make it differently,
 * so the switcher never runs old code. Only that exact file, and only while it is still a script made by
 * Hours. Its own check date stays (a new day alone changes nothing), and so do the lines a person may change.
 * The running switcher sees the new file and restarts into it.
 */
export async function refreshSwitcher(plugin: HoursPlugin): Promise<void> {
	const path = plugin.prefs.switcherPath;
	const adapter = plugin.app.vault.adapter;
	if (!path || !(adapter instanceof FileSystemAdapter)) return;
	const bits = nodeBits();
	if (!bits) return;
	let old: string;
	try {
		old = await bits.fs.promises.readFile(path, "utf8");
	} catch {
		return; // Moved or deleted: nothing to keep up to date.
	}
	if (!isOurScript(old)) return;
	const next = keepOwnLines(old, scriptNow(plugin, adapter, checkDateOf(old) ?? undefined));
	if (next === old) return;
	try {
		await bits.fs.promises.writeFile(path, next, "utf8");
	} catch {
		// Read-only or locked: the old copy keeps working, and it is tried again next time.
	}
}
