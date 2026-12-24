import { test } from "node:test";
import assert from "node:assert/strict";
import { pickerKeys, toPurpose } from "../src/core/keys";

test("toPurpose starts with a lowercase 'to'", () => {
	assert.equal(toPurpose("open"), "to open");
	assert.equal(toPurpose("To open"), "to open");
	assert.equal(toPurpose(" Insert as text "), "to insert as text");
	assert.equal(toPurpose("open day in Review"), "to open day in Review");
});

test("pickerKeys reads like the quick switcher: navigate, Enter, extras, dismiss", () => {
	assert.deepEqual(pickerKeys("start", [{ command: "shift ↵", purpose: "add a live block" }]), [
		{ command: "↑↓", purpose: "to navigate" },
		{ command: "↵", purpose: "to start" },
		{ command: "shift ↵", purpose: "to add a live block" },
		{ command: "esc", purpose: "to dismiss" },
	]);
	assert.deepEqual(pickerKeys("pick").map((k) => k.command), ["↑↓", "↵", "esc"]);
});
