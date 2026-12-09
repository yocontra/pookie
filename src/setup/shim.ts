import {
	accessSync,
	chmodSync,
	constants,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const SHIM_MARKER = "# pookie shim: written by `pookie setup`";

export function binDir(home = homedir()): string {
	return join(home, ".local", "bin");
}

export function shimPath(home = homedir()): string {
	return join(binDir(home), "pookie");
}

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function shimScript(node: string, cli: string): string {
	return `#!/bin/sh\n${SHIM_MARKER}\nexec ${sq(node)} ${sq(cli)} "$@"\n`;
}

export function ownsShim(path: string): boolean {
	try {
		const entry = lstatSync(path, { throwIfNoEntry: false });
		if (!entry) return true;
		return entry.isFile() && readFileSync(path, "utf8").includes(SHIM_MARKER);
	} catch {
		return false;
	}
}

export function writeShim(node: string, cli: string, home = homedir()) {
	const path = shimPath(home);
	if (!ownsShim(path)) {
		throw new Error(`${path} exists and is not pookie's; left it alone`);
	}
	mkdirSync(binDir(home), { recursive: true });
	writeFileSync(path, shimScript(node, cli));
	chmodSync(path, 0o755);
}

export function shimIsCurrent(
	node: string,
	cli: string,
	home = homedir(),
): boolean {
	try {
		const path = shimPath(home);
		const entry = lstatSync(path);
		return (
			entry.isFile() &&
			(entry.mode & 0o111) === 0o111 &&
			readFileSync(path, "utf8") === shimScript(node, cli)
		);
	} catch {
		return false;
	}
}

export function removeShim(path: string) {
	if (existsSync(path) && ownsShim(path)) rmSync(path, { force: true });
}

export function onPath(dir: string, path = process.env.PATH ?? ""): boolean {
	const want = dir.replace(/\/+$/, "");
	return path.split(delimiter).some((p) => p.replace(/\/+$/, "") === want);
}

export function resolveOnPath(
	name = "pookie",
	path = process.env.PATH ?? "",
): string | null {
	for (const dir of path.split(delimiter)) {
		if (!dir) continue;
		const file = join(dir, name);
		try {
			accessSync(file, constants.X_OK);
			return file;
		} catch {}
	}
	return null;
}

export function shimStatus(
	home = homedir(),
	envPath = process.env.PATH ?? "",
): { ok: boolean; message: string } {
	const path = shimPath(home);
	const resolved = resolveOnPath("pookie", envPath);
	const ours = existsSync(path) && ownsShim(path);
	if (!ours) {
		return resolved
			? { ok: true, message: `pookie command: ${resolved}` }
			: {
					ok: false,
					message: "no `pookie` command on PATH: run `pookie setup`",
				};
	}
	if (!onPath(binDir(home), envPath)) {
		return {
			ok: false,
			message: `${binDir(home)} is not on PATH`,
		};
	}
	return { ok: true, message: `pookie command: ${path}` };
}
