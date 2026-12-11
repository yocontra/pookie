import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chaoticOpeningLine, supportiveOpeningLine } from "../../src/mode.ts";
import {
	atomicWriteJson,
	createInitialState,
	enqueuePendingText,
	readState,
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
		const state = createInitialState({ seedArchetype, now });
		// Pre-age state slightly so unmodified production triggers fire naturally mid-task.
		state.lastProactiveAt = tenMinsAgo.toISOString();
		state.stats.totalTurns = 5;
		if (state.current) {
			state.current.turnsSinceText = 5;
			state.current.recentGifts = ["peonies"];
			if (arm === "taken-chaotic") {
				const opener = chaoticOpeningLine(seedArchetype);
				enqueuePendingText(
					state,
					{
						contact: state.current.name,
						messages: [opener],
						expectsReply: true,
					},
					now,
				);
			} else if (arm === "taken-supportive") {
				const opener = supportiveOpeningLine(seedArchetype, "supportive");
				enqueuePendingText(
					state,
					{
						contact: state.current.name,
						messages: [opener],
						expectsReply: false,
					},
					now,
				);
			}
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
