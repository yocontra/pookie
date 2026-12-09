import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { backupFile } from "./files.ts";

function findSectionRange(
	lines: string[],
	section: string,
): { header: number; end: number } | null {
	const header = lines.findIndex((l) => l.trim() === `[${section}]`);
	if (header === -1) return null;
	let end = lines.length;
	for (let i = header + 1; i < lines.length; i++) {
		if (/^\s*\[/.test(lines[i]!)) {
			end = i;
			break;
		}
	}
	return { header, end };
}

export function readTomlKey(
	file: string,
	section: string,
	key: string,
): string | null {
	if (!existsSync(file)) return null;
	const lines = readFileSync(file, "utf8").split("\n");
	const range = findSectionRange(lines, section);
	if (!range) return null;
	const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const re = new RegExp(`^\\s*${escaped}\\s*=\\s*(.*?)\\s*$`);
	for (let i = range.header + 1; i < range.end; i++) {
		const m = re.exec(lines[i]!);
		if (m) return m[1]!;
	}
	return null;
}

/**
 * Sets `key = rawValue` inside `[section]`, creating `[section]` at the end of
 * `file` if it does not yet exist. Preserves surrounding keys and comments.
 */
export function setTomlKey(
	file: string,
	section: string,
	key: string,
	rawValue: string,
): void {
	const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
	const lines = existing ? existing.split("\n") : [];
	const range = findSectionRange(lines, section);
	const assignment = `${key} = ${rawValue}`;
	const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const keyRe = new RegExp(`^\\s*${escaped}\\s*=`);

	if (!range) {
		if (lines.length > 0 && lines[lines.length - 1] !== "") lines.push("");
		lines.push(`[${section}]`, assignment, "");
	} else {
		let replaced = false;
		for (let i = range.header + 1; i < range.end; i++) {
			if (keyRe.test(lines[i]!)) {
				lines[i] = assignment;
				replaced = true;
				break;
			}
		}
		if (!replaced) {
			let insertAt = range.end;
			while (
				insertAt > range.header + 1 &&
				lines[insertAt - 1]!.trim() === ""
			) {
				insertAt--;
			}
			lines.splice(insertAt, 0, assignment);
		}
	}

	const next = `${lines.join("\n").replace(/\n+$/, "")}\n`;
	if (next === existing) return;
	backupFile(file);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, next);
}

/**
 * Removes `key` from `[section]`. If the `[section]` becomes empty (ignoring
 * blank lines), removes the section header too.
 */
export function removeTomlKey(
	file: string,
	section: string,
	key: string,
): void {
	if (!existsSync(file)) return;
	const existing = readFileSync(file, "utf8");
	const lines = existing.split("\n");
	const range = findSectionRange(lines, section);
	if (!range) return;

	const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const keyRe = new RegExp(`^\\s*${escaped}\\s*=`);
	const filtered: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		if (i > range.header && i < range.end && keyRe.test(lines[i]!)) continue;
		filtered.push(lines[i]!);
	}

	const newRange = findSectionRange(filtered, section);
	if (newRange) {
		const body = filtered.slice(newRange.header + 1, newRange.end);
		if (body.every((l) => l.trim() === "")) {
			filtered.splice(newRange.header, newRange.end - newRange.header);
		}
	}

	const next = `${filtered.join("\n").replace(/\n+$/, "")}\n`;
	if (next === existing) return;
	backupFile(file);
	writeFileSync(file, next);
}
