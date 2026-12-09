import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { setupStatePath } from "../paths.ts";

export type UndoAction =
	| { type: "json"; file: string; path: string[]; previous?: unknown }
	| { type: "json-array-items"; file: string; path: string[]; items: string[] }
	| {
			type: "toml";
			file: string;
			section: string;
			key: string;
			previous?: string | null;
	  }
	| { type: "cli"; cmd: string; args: string[] }
	| { type: "dir"; path: string }
	| { type: "hook"; file: string; event: string; marker: string }
	| { type: "shim"; path: string };

export interface SetupState {
	version: string;
	installDir: string;
	undo: Array<{ client: string; undo: UndoAction }>;
}

export function loadSetupState(file = setupStatePath()): SetupState | null {
	try {
		return JSON.parse(readFileSync(file, "utf8")) as SetupState;
	} catch {
		return null;
	}
}

export function saveSetupState(
	state: SetupState,
	file = setupStatePath(),
): void {
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
}
