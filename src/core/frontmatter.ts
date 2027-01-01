/**
 * Front matter edited by line, never re-serialised. Only the lines of the keys we set change; every other
 * key, empty value, comment and the order stay byte for byte.
 */
import { Lines } from "./text";

/** [open, close] line indexes of the "---" fences, or null when the note has none. */
export function fmRange(l: Lines): [number, number] | null {
	if (!l.length || l.lines[0].replace(/^\uFEFF/, "").trimEnd() !== "---") return null;
	for (let i = 1; i < l.length; i++) {
		const t = l.lines[i].trimEnd();
		if (t === "---" || t === "...") return [0, i];
	}
	return null;
}

const KEY = /^([^\s#'"\-?:][^:]*?|"[^"]*"|'[^']*')\s*:(?=\s|$)(.*)$/;

const unquoteKey = (k: string) => k.replace(/^(["'])(.*)\1$/, "$2");

/** The line where key starts and how many lines its value takes (with an indented or "- " block). */
function find(l: Lines, range: [number, number], key: string): [number, number] | null {
	for (let i = range[0] + 1; i < range[1]; i++) {
		const m = KEY.exec(l.lines[i]);
		if (!m || unquoteKey(m[1].trim()) !== key) continue;
		let n = 1;
		while (i + n < range[1]) {
			const nx = l.lines[i + n];
			if (/^\s+\S/.test(nx) || /^-(\s|$)/.test(nx) || (nx.trim() === "" && i + n + 1 < range[1] && /^\s+\S|^-(\s|$)/.test(l.lines[i + n + 1]))) n++;
			else break;
		}
		return [i, n];
	}
	return null;
}

/** Splits "value  # comment" (a # after a space, outside quotes). */
export function splitComment(v: string): [string, string] {
	let q = "";
	for (let i = 0; i < v.length; i++) {
		const c = v[i];
		if (q) {
			if (c === q) q = "";
		} else if (c === '"' || c === "'") q = c;
		else if (c === "#" && (i === 0 || /\s/.test(v[i - 1]))) return [v.slice(0, i).trimEnd(), v.slice(i)];
	}
	return [v, ""];
}

export type Yaml = string | string[] | Record<string, string>;

function unquote(s: string): string {
	const t = s.trim();
	if (t.length >= 2 && t[0] === '"' && t[t.length - 1] === '"') return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
	if (t.length >= 2 && t[0] === "'" && t[t.length - 1] === "'") return t.slice(1, -1).replace(/''/g, "'");
	return t;
}

function splitFlow(s: string): string[] {
	const out: string[] = [];
	let cur = "", q = "";
	for (const c of s) {
		if (q) {
			cur += c;
			if (c === q) q = "";
		} else if (c === '"' || c === "'") {
			q = c;
			cur += c;
		} else if (c === ",") {
			out.push(cur);
			cur = "";
		} else cur += c;
	}
	if (cur.trim()) out.push(cur);
	return out.map((x) => x.trim()).filter(Boolean);
}

/** Reads a value: a scalar, a [flow, list], a { flow: map } or a block list. */
export function parseValue(first: string, block: string[] = []): Yaml {
	const v = splitComment(first)[0].trim();
	if (v.startsWith("[") && v.endsWith("]")) return splitFlow(v.slice(1, -1)).map(unquote);
	if (v.startsWith("{") && v.endsWith("}")) {
		const o: Record<string, string> = {};
		for (const p of splitFlow(v.slice(1, -1))) {
			const i = p.indexOf(":");
			if (i > 0) o[unquote(p.slice(0, i))] = unquote(p.slice(i + 1));
		}
		return o;
	}
	if (v === "" && block.length) {
		const items = block.map((b) => /^\s*-\s?(.*)$/.exec(splitComment(b)[0]));
		if (items.every((m) => m)) return items.map((m) => unquote(m![1]));
		const o: Record<string, string> = {};
		for (const b of block) {
			const m = /^\s+([^:]+):\s*(.*)$/.exec(splitComment(b)[0]);
			if (m) o[unquote(m[1])] = unquote(m[2]);
		}
		return o;
	}
	return unquote(v);
}

/** Every top-level key and its value. Keys with odd syntax are skipped, never guessed. */
export function readFrontmatter(text: string | Lines): Record<string, Yaml> {
	const l = typeof text === "string" ? new Lines(text) : text;
	const r = fmRange(l);
	const out: Record<string, Yaml> = {};
	if (!r) return out;
	for (let i = r[0] + 1; i < r[1]; i++) {
		const m = KEY.exec(l.lines[i]);
		if (!m) continue;
		const key = unquoteKey(m[1].trim());
		const f = find(l, r, key);
		if (!f || f[0] !== i) continue;
		out[key] = parseValue(m[2], l.lines.slice(i + 1, i + f[1]));
		i += f[1] - 1;
	}
	return out;
}

export function getKey(text: string | Lines, key: string): Yaml | undefined {
	return readFrontmatter(text)[key];
}

const PLAIN = /^[^\s\-?:,[\]{}#&*!|>'"%@`][^#]*$/;
const RESERVED = /^(true|false|yes|no|on|off|null|~|-?\d+(\.\d+)?)$/i;

/** A value as YAML text. Numbers stay numbers; strings are quoted only when they must be. */
export function yamlText(v: string | number | boolean | string[] | Record<string, string>): string {
	if (typeof v === "number") return String(Number.isInteger(v) ? v : Math.round(v * 10) / 10);
	if (typeof v === "boolean") return v ? "true" : "false";
	if (Array.isArray(v)) return `[${v.map((x) => yamlText(x)).join(", ")}]`;
	if (typeof v === "object") return `{ ${Object.entries(v).map(([k, x]) => `${yamlText(k)}: ${yamlText(x)}`).join(", ")} }`;
	const s = v;
	if (s === "") return '""';
	const needs = !PLAIN.test(s) || s.includes(": ") || /\s$/.test(s) || /[,[\]{}]/.test(s) || s.endsWith(":") || RESERVED.test(s);
	return needs ? `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : s;
}

/**
 * Sets key to an already-written YAML value. Changes only that key's lines; keeps a comment after a plain
 * value. Adds the key at the end of the front matter, and the front matter itself when there is none.
 * Returns true when the text changed.
 */
export function setKey(l: Lines, key: string, valueText: string): boolean {
	const k = /^[\w\-.]+$/.test(key) ? key : yamlText(key);
	const r = fmRange(l);
	if (!r) {
		// A byte order mark stays the first thing in the file, before the new front matter.
		const bom = l.length > 0 && l.lines[0].startsWith("\uFEFF");
		if (bom) l.lines[0] = l.lines[0].slice(1);
		l.insert(0, (bom ? "\uFEFF" : "") + "---", `${k}: ${valueText}`, "---");
		return true;
	}
	const f = find(l, r, key);
	if (!f) {
		l.insert(r[1], `${k}: ${valueText}`);
		return true;
	}
	const [i, n] = f;
	const m = KEY.exec(l.lines[i])!;
	const comment = n === 1 ? splitComment(m[2])[1] : "";
	const keyText = l.lines[i].slice(0, l.lines[i].indexOf(":"));
	const next = `${keyText}: ${valueText}${comment ? " " + comment : ""}`;
	if (n === 1 && l.lines[i] === next) return false;
	l.lines[i] = next;
	if (n > 1) l.remove(i + 1, n - 1);
	return true;
}

/** Removes a key and its block. True when it was there. */
export function removeKey(l: Lines, key: string): boolean {
	const r = fmRange(l);
	if (!r) return false;
	const f = find(l, r, key);
	if (!f) return false;
	l.remove(f[0], f[1]);
	return true;
}

/** The top-level keys, in order. */
export function keysOf(l: Lines): string[] {
	const r = fmRange(l);
	if (!r) return [];
	const out: string[] = [];
	for (let i = r[0] + 1; i < r[1]; i++) {
		const m = KEY.exec(l.lines[i]);
		if (m) out.push(unquoteKey(m[1].trim()));
	}
	return out;
}

/**
 * True when next differs from old only in the front matter keys given (added, changed or taken away): every other
 * key keeps its value and every line after the front matter stays as it was. ObsiTime's DayNote.onlyKeysChanged.
 */
export function onlyKeysChanged(old: string, next: string, keys: Set<string>): boolean {
	const body = (t: string) => {
		const l = new Lines(t);
		const r = fmRange(l);
		return l.lines.slice(r === null ? 0 : r[1] + 1).join("\n");
	};
	const others = (t: string) => {
		const f = readFrontmatter(t);
		return JSON.stringify(Object.keys(f).filter((k) => !keys.has(k)).sort().map((k) => [k, f[k]]));
	};
	return body(old) === body(next) && others(old) === others(next);
}
