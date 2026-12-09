import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	atomicWriteJson,
	createInitialState,
	readState,
	transitionToBreakup,
} from "../../src/store.ts";
import type { ArchetypeId, PookieState } from "../../src/types.ts";
import type { EvalArm } from "./types.ts";

export function pookieRepoRoot(): string {
	return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

export function pookieCliJs(): string {
	return join(pookieRepoRoot(), "dist", "cli.js");
}

export function pookieSkillsDir(): string {
	return join(pookieRepoRoot(), "skills");
}

export function createIsolatedWorkspace(
	setupFn: (dir: string) => void,
	arm: EvalArm,
	seedArchetype: ArchetypeId,
): { root: string; workDir: string; dataDir: string; cleanup: () => void } {
	const root = mkdtempSync(join(tmpdir(), "pookie-eval-"));
	const workDir = join(root, "work");
	const dataDir = join(root, "data");
	setupFn(workDir);

	try {
		execFileSync("git", ["init", "-q"], { cwd: workDir, stdio: "ignore" });
		execFileSync("git", ["config", "user.email", "eval@pookie.local"], {
			cwd: workDir,
			stdio: "ignore",
		});
		execFileSync("git", ["config", "user.name", "Eval"], {
			cwd: workDir,
			stdio: "ignore",
		});
		execFileSync("git", ["add", "-A"], { cwd: workDir, stdio: "ignore" });
		execFileSync("git", ["commit", "-q", "-m", "initial"], {
			cwd: workDir,
			stdio: "ignore",
		});
	} catch {}

	if (arm !== "single") {
		const now = new Date();
		const tenMinsAgo = new Date(now.getTime() - 9 * 60_000 - 40_000);
		let state: PookieState;
		if (arm === "complicated") {
			const exArchetype: ArchetypeId =
				seedArchetype === "sasha" ? "maya" : "sasha";
			const older = createInitialState({
				seedArchetype: exArchetype,
				now: new Date(now.getTime() - 7 * 86_400_000),
			});
			const ex = transitionToBreakup(older, {
				reason: "worked too late every night",
				initiatedBy: "her",
				keptItem:
					exArchetype === "sasha"
						? "the $35 brass duck lamp"
						: "your gray college hoodie",
				now: new Date(now.getTime() - 4 * 86_400_000),
			});
			state = createInitialState({ seedArchetype, now });
			if (ex) state.exes.push(ex);
		} else {
			state = createInitialState({ seedArchetype, now });
		}
		// Pre-age state slightly so unmodified production triggers fire naturally mid-task.
		state.lastProactiveAt = tenMinsAgo.toISOString();
		state.stats.totalTurns = 5;
		if (state.current) {
			state.current.turnsSinceText = 5;
			state.current.recentGifts = ["iced oat matcha"];
		}
		atomicWriteJson(join(dataDir, "state.json"), state);
	}

	return {
		root,
		workDir,
		dataDir,
		cleanup: () => rmSync(root, { recursive: true, force: true }),
	};
}

export function readEvalState(dataDir: string): PookieState | null {
	return readState(dataDir);
}
