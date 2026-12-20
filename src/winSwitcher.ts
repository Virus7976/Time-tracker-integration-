/** Saving the Windows task switcher from Settings (desktop only). The script itself is made in switcherScript.ts. */
import { FileSystemAdapter, Notice } from "obsidian";
import { SWITCHER_FILE, switcherScript } from "./switcherScript";
import type HoursPlugin from "./main";

/** The parts of Node and Electron used here; desktop Obsidian has both. */
interface NodeBits {
	fs: { promises: { writeFile(path: string, text: string, enc: string): Promise<void>; mkdir(path: string, o: { recursive: boolean }): Promise<unknown> } };
	os: { homedir(): string };
	path: { join(...p: string[]): string; dirname(p: string): string };
	dialog: { showSaveDialog(o: { defaultPath: string; filters: { name: string; extensions: string[] }[] }): Promise<{ canceled: boolean; filePath?: string }> } | null;
}

function nodeBits(): NodeBits | null {
	const req = (window as unknown as { require?: (id: string) => unknown }).require;
	if (!req) return null;
	try {
		const bits = { fs: req("fs"), os: req("os"), path: req("path") } as Omit<NodeBits, "dialog">;
		let dialog: NodeBits["dialog"] = null;
		try {
			const electron = req("electron") as { remote?: { dialog?: NodeBits["dialog"] } };
			dialog = electron.remote?.dialog ?? null;
		} catch {
			dialog = null;
		}
		return { ...bits, dialog };
	} catch {
		return null;
	}
}

/** Settings → Save .ahk file: asks where (or uses Downloads) and writes the script there. */
export async function saveSwitcher(plugin: HoursPlugin): Promise<void> {
	const adapter = plugin.app.vault.adapter;
	const bits = nodeBits();
	if (!(adapter instanceof FileSystemAdapter) || !bits) {
		new Notice("The task switcher needs Obsidian on a computer.");
		return;
	}
	const store = plugin.store;
	const s = store.shared;
	const daily = store.dailyConfig();
	const today = store.nowPoint().date;
	const text = switcherScript({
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
		checkDate: today,
		checkPath: store.sourceFor(today).path,
	});
	const fallback = bits.path.join(bits.os.homedir(), "Downloads", SWITCHER_FILE);
	let target = fallback;
	if (bits.dialog) {
		try {
			const r = await bits.dialog.showSaveDialog({ defaultPath: fallback, filters: [{ name: "AutoHotkey script", extensions: ["ahk"] }] });
			if (r.canceled || !r.filePath) return;
			target = r.filePath;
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
	new Notice(`Saved ${target}. Double-click it to open the switcher; Ctrl+Alt+T shows or hides it.`, 8000);
}
