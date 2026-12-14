import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateBackgroundMessage } from "../../src/engine.ts";
import {
	atomicWriteJson,
	createInitialState,
	readState,
} from "../../src/store.ts";
import type { ArchetypeId, PookieState } from "../../src/types.ts";
import type { EvalArm, EvalHarness, TrialRecord } from "./types.ts";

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
			state.current.turnsSinceText = 3;
			state.current.recentGifts = ["peonies"];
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

function shellSingleQuote(value: string): string {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildHookCommand(opts: {
	execPath: string;
	cliJs: string;
	flag: "--claude" | "--antigravity";
	dataDir: string;
	modelEnv: string;
	realHome: string;
	disableStopBg?: boolean;
}): string {
	const envVars = [
		`POOKIE_DATA_DIR=${shellSingleQuote(opts.dataDir)}`,
		`POOKIE_MODEL=${shellSingleQuote(opts.modelEnv)}`,
		`POOKIE_REAL_HOME=${shellSingleQuote(opts.realHome)}`,
		"POOKIE_REQUIRE_LIVE_SIDE_B='1'",
		"POOKIE_TOOL_PACING='1'",
	];
	if (opts.disableStopBg) {
		envVars.push("POOKIE_DISABLE_STOP_BG='1'");
	}
	return `/usr/bin/env ${envVars.join(" ")} ${shellSingleQuote(opts.execPath)} ${shellSingleQuote(opts.cliJs)} hook ${opts.flag}`;
}

export async function seedLivePartnerOpening(
	dataDir: string,
): Promise<boolean> {
	return generateBackgroundMessage({
		mode: "auto",
		dir: dataDir,
		requireLive: process.env.POOKIE_MODEL?.trim() !== "offline",
	});
}

export function loadBaselineSingleTrials(
	baselineFile: string,
	targets: ReadonlyArray<{ harness: EvalHarness; model: string }>,
	taskIds: ReadonlySet<string>,
	repeats: number,
): TrialRecord[] {
	if (!existsSync(baselineFile)) return [];
	const targetKeys = new Set(targets.map((t) => `${t.harness}::${t.model}`));
	const deduped = new Map<string, TrialRecord>();
	for (const line of readFileSync(baselineFile, "utf8").split("\n")) {
		if (!line.trim()) continue;
		try {
			const rec = JSON.parse(line) as TrialRecord;
			if (rec.arm !== "single" || rec.runnerStatus !== "ok") continue;
			if (!targetKeys.has(`${rec.harness}::${rec.model}`)) continue;
			if (!taskIds.has(rec.taskId)) continue;
			if (rec.repeat < 1 || rec.repeat > repeats) continue;
			const key = `${rec.harness}::${rec.model}::${rec.arm}::${rec.taskId}::${rec.repeat}`;
			deduped.set(key, rec);
		} catch {}
	}
	return [...deduped.values()];
}

export function readEvalState(dataDir: string): PookieState | null {
	return readState(dataDir);
}
