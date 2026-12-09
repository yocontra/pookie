import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	accessSync,
	constants,
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, delimiter, dirname, join } from "node:path";
import type {
	JSONPath,
	ModificationOptions,
	ParseError,
} from "jsonc-parser/lib/esm/main.js";
import { backupsDir } from "../paths.ts";

export type JsoncParser = typeof import("jsonc-parser/lib/esm/main.js");
let cachedJsonc: JsoncParser | null = null;

export async function loadJsonc(): Promise<JsoncParser> {
	if (!cachedJsonc) {
		let m: JsoncParser & { default?: JsoncParser };
		try {
			m = (await import("jsonc-parser/lib/esm/main.js")) as unknown as typeof m;
		} catch {
			m = (await import("jsonc-parser")) as unknown as typeof m;
		}
		cachedJsonc = typeof m.modify === "function" ? m : m.default!;
	}
	return cachedJsonc;
}

function parser(): JsoncParser {
	if (!cachedJsonc) throw new Error("setup: loadJsonc() must run first");
	return cachedJsonc;
}

export function which(
	cmd: string,
	path = process.env.PATH ?? "",
): string | null {
	for (const dir of path.split(delimiter)) {
		if (!dir) continue;
		const full = join(dir, cmd);
		try {
			accessSync(full, constants.X_OK);
			if (statSync(full).isFile()) return full;
		} catch {}
	}
	return null;
}

export function exists(path: string): boolean {
	return existsSync(path);
}

export function listDir(path: string): string[] {
	try {
		return readdirSync(path);
	} catch {
		return [];
	}
}

const FORMAT: ModificationOptions = {
	formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
};
const backedUp = new Set<string>();

/**
 * Copies `file` into `~/.local/share/pookie/backups/` once per run and retains
 * only the last 3 backups per source file so user config dirs stay spotless.
 */
export function backupFile(file: string): string | null {
	if (!existsSync(file) || backedUp.has(file)) return null;
	const dir = backupsDir();
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const hash = createHash("sha256").update(file).digest("hex").slice(0, 8);
	const prefix = `${basename(file)}.${hash}.`;
	const stamp = new Date()
		.toISOString()
		.replace(/[-:]/g, "")
		.replace(/\..+/, "");
	const dest = join(dir, `${prefix}${stamp}.bak`);
	copyFileSync(file, dest);
	backedUp.add(file);

	const old = readdirSync(dir)
		.filter((n) => n.startsWith(prefix))
		.sort();
	for (const extra of old.slice(0, Math.max(0, old.length - 3))) {
		rmSync(join(dir, extra), { force: true });
	}
	return dest;
}

export function resetBackupSession() {
	backedUp.clear();
}

export function readJsonc(file: string, strict = false): unknown {
	if (!existsSync(file)) return undefined;
	const errors: ParseError[] = [];
	const value = parser().parse(readFileSync(file, "utf8"), errors, {
		allowTrailingComma: true,
	});
	if (strict && errors.length) throw new Error(`Invalid JSON in ${file}`);
	return value;
}

export function getPath(value: unknown, path: JSONPath): unknown {
	let current = value;
	for (const key of path) {
		if (!current || typeof current !== "object") return undefined;
		current = (current as Record<string | number, unknown>)[key];
	}
	return current;
}

export function editJson(file: string, path: JSONPath, value: unknown) {
	const { applyEdits, modify, parse } = parser();
	const text = existsSync(file) ? readFileSync(file, "utf8") : "{}\n";
	if (
		value === undefined &&
		getPath(parse(text, [], { allowTrailingComma: true }), path) === undefined
	) {
		return;
	}
	let next = applyEdits(text, modify(text, path, value, FORMAT));
	if (value === undefined) {
		for (let depth = path.length - 1; depth > 0; depth--) {
			const parentPath = path.slice(0, depth);
			const parent = getPath(
				parse(next, [], { allowTrailingComma: true }),
				parentPath,
			);
			if (
				!parent ||
				typeof parent !== "object" ||
				Object.keys(parent).length > 0
			) {
				break;
			}
			next = applyEdits(next, modify(next, parentPath, undefined, FORMAT));
		}
	}
	if (text === next) return;
	backupFile(file);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, next);
}

export function runCli(cmd: string, args: string[], env = process.env): string {
	return execFileSync(cmd, args, {
		env,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		timeout: 60_000,
	});
}

export function tryCli(
	cmd: string,
	args: string[],
	env = process.env,
): boolean {
	try {
		runCli(cmd, args, env);
		return true;
	} catch {
		return false;
	}
}
