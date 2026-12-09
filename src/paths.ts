import { homedir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Root directory for all pookie runtime data (`state.json`, `events.jsonl`,
 * `install/`, `backups/`, `setup-state.json`).
 *
 * `POOKIE_DATA_DIR` overrides this for isolated tests and evals.
 * Keeping `install/` separate from `state.json` guarantees that
 * `pookie setup --uninstall` removes the installed binary without wiping
 * relationship history unless `--purge` is passed.
 */
export function dataDir(): string {
	const override = process.env.POOKIE_DATA_DIR?.trim();
	if (override) return resolve(override);
	const xdg = process.env.XDG_DATA_HOME?.trim();
	return join(xdg || join(homedir(), ".local", "share"), "pookie");
}

export function statePath(dir = dataDir()): string {
	return join(dir, "state.json");
}

export function eventsPath(dir = dataDir()): string {
	return join(dir, "events.jsonl");
}

export function lockPath(dir = dataDir()): string {
	return join(dir, ".lock");
}

export function genLockPath(dir = dataDir()): string {
	return join(dir, ".gen.lock");
}

export function installRoot(dir = dataDir()): string {
	return join(dir, "install");
}

export function backupsDir(dir = dataDir()): string {
	return join(dir, "backups");
}

export function setupStatePath(dir = dataDir()): string {
	return join(dir, "setup-state.json");
}
