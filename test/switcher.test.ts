import { test } from "node:test";
import assert from "node:assert/strict";
import { ahkString, switcherScript, type SwitcherSettings } from "../src/switcherScript";

const base: SwitcherSettings = {
	vault: "C:\\Users\\me\\My Vault",
	device: "desk",
	storage: "daily-note",
	dailyFolder: "Daily",
	dailyFormat: "YYYY-MM-DD",
	folder: "Obsi/ObsiTime",
	monthName: "YYYY-MM",
	yearName: "YYYY",
	heading: "Time",
	listEntries: true,
	checkDate: "2026-12-20",
	checkPath: "Daily/2026-12-20.md",
};

test("an AutoHotkey string escapes backticks and quotes and stays on one line", () => {
	assert.equal(ahkString('a "b" `c`'), '"a `"b`" ``c``"');
	assert.equal(ahkString("one\r\ntwo"), '"one two"');
	assert.equal(ahkString("C:\\x\\y"), '"C:\\x\\y"', "backslashes are plain in AutoHotkey v2");
});

test("the script starts with the vault's settings as plain variables, then the body", () => {
	const s = switcherScript(base);
	assert.ok(s.startsWith("#Requires AutoHotkey v2.0\r\n"));
	assert.ok(s.includes('VaultPath   := "C:\\Users\\me\\My Vault"\r\n'));
	assert.ok(s.includes('Device      := "desk"'));
	assert.ok(s.includes('Storage     := "daily-note"'));
	assert.ok(s.includes('ListEntries := true\r\n'));
	assert.ok(s.includes('ShowHideKey := "^!t"'));
	assert.ok(s.includes('CheckPath   := "Daily/2026-12-20.md"\r\n'));
	// Every variable the body reads at its top is set above it.
	const at = s.indexOf("SharedPath := ");
	assert.ok(at > s.indexOf("CheckPath   := "));
	for (const v of ["VaultPath", "Device", "Storage", "DailyFolder", "DailyFormat", "LogFolder", "MonthName", "YearName", "Heading", "ListEntries", "ShowHideKey", "Favourites", "CheckDate", "CheckPath"])
		assert.ok(new RegExp(`^${v}\\s+:= `, "m").test(s.slice(0, at)), v);
	assert.equal(switcherScript({ ...base, listEntries: false }).includes("ListEntries := false\r\n"), true);
});

test("the script is plain ASCII with Windows line endings throughout", () => {
	const s = switcherScript(base);
	assert.ok(!/[^\x00-\x7f]/.test(s), "non-ASCII is written as Chr() so a copy read as ANSI still works");
	assert.ok(!/[^\r]\n/.test(s), "every line ends in CRLF");
});

test("letters outside ASCII are written as Chr(), so the script stays plain ASCII", () => {
	assert.equal(ahkString("Zoë"), '"Zo" Chr(0xEB)');
	assert.equal(ahkString("École/Maths"), '"" Chr(0xC9) "cole/Maths"');
	assert.equal(ahkString("a😀b"), '"a" Chr(0x1F600) "b"', "one Chr for a letter outside the BMP, not two halves");
	assert.equal(ahkString(""), '""');
	assert.equal(ahkString("Время"), '"" Chr(0x412) Chr(0x440) Chr(0x435) Chr(0x43C) Chr(0x44F)');
	const s = switcherScript({ ...base, vault: "C:\\Users\\Zoë\\Мой сейф", heading: "Zeit ⏱", checkPath: "Täglich/2026-12-20.md" });
	assert.ok(!/[^\x00-\x7f]/.test(s));
	assert.ok(s.includes('VaultPath   := "C:\\Users\\Zo" Chr(0xEB) "\\" Chr(0x41C)'));
});

test("the body has no unescaped non-ASCII and no em dash in what it shows", () => {
	const s = switcherScript(base);
	const body = s.slice(s.indexOf("SharedPath := "));
	assert.ok(!body.includes("\u2014"));
	// The window keeps its place per computer, never in the vault folder the script may sit in.
	assert.ok(body.includes('EnvGet("LOCALAPPDATA")'));
	// A note with a git conflict is never written.
	assert.ok(/HasConflict\(n\.text\)/.test(body));
});
