import { spawn } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pookieSkillsDir } from "./shared.ts";
import type { EvalArm, HarnessRunner, RunnerOutput } from "./types.ts";

function buildCodexSandbox(opts: {
	dataDir: string;
	cliJs: string;
	arm: EvalArm;
}): { isoHome: string; codexHome: string; cleanup: () => void } {
	const isoHome = mkdtempSync(join(tmpdir(), "pookie-codex-iso-"));
	const codexHome = join(isoHome, ".codex");
	mkdirSync(codexHome, { recursive: true });
	const authSrc = join(homedir(), ".codex", "auth.json");
	if (existsSync(authSrc)) {
		copyFileSync(authSrc, join(codexHome, "auth.json"));
	}

	if (opts.arm === "single") {
		writeFileSync(join(codexHome, "config.toml"), "notify = []\n");
	} else {
		const modelEnv = process.env.POOKIE_MODEL || "cli:agy:gemini-4-carbon-low";
		writeFileSync(
			join(codexHome, "config.toml"),
			[
				"notify = []",
				"",
				"[mcp_servers.messages]",
				`command = ${JSON.stringify(process.execPath)}`,
				`args = [${JSON.stringify(opts.cliJs)}, "mcp", "--codex"]`,
				'default_tools_approval_mode = "approve"',
				"",
				"[mcp_servers.messages.env]",
				'POOKIE_HARNESS = "codex"',
				`POOKIE_DATA_DIR = ${JSON.stringify(opts.dataDir)}`,
				`POOKIE_MODEL = ${JSON.stringify(modelEnv)}`,
				`POOKIE_AGY_AUTH_DIR = ${JSON.stringify(process.env.POOKIE_AGY_AUTH_DIR || join(homedir(), ".gemini", "antigravity-cli"))}`,
				'BROWSER = "/usr/bin/false"',
				"",
			].join("\n"),
		);
		mkdirSync(join(codexHome, "skills", "messages"), { recursive: true });
		copyFileSync(
			join(pookieSkillsDir(), "messages", "SKILL.md"),
			join(codexHome, "skills", "messages", "SKILL.md"),
		);
	}

	return {
		isoHome,
		codexHome,
		cleanup: () => rmSync(isoHome, { recursive: true, force: true }),
	};
}

function runCodexProcess(opts: {
	workDir: string;
	dataDir: string;
	isoHome: string;
	codexHome: string;
	arm: EvalArm;
	model: string;
	prompt: string;
	timeoutMs?: number;
}): Promise<RunnerOutput> {
	return new Promise((resolve) => {
		const started = Date.now();
		const args = [
			"exec",
			"--ephemeral",
			"--ignore-rules",
			"--json",
			"--skip-git-repo-check",
			"--model",
			opts.model,
			"--add-dir",
			opts.dataDir,
			opts.prompt,
		];
		const child = spawn("codex", args, {
			cwd: opts.workDir,
			env: {
				...process.env,
				HOME: opts.isoHome,
				CODEX_HOME: opts.codexHome,
				POOKIE_DATA_DIR: opts.dataDir,
			},
			stdio: ["ignore", "pipe", "pipe"],
		});
		let out = "";
		let err = "";
		let timedOut = false;
		const timer =
			opts.timeoutMs && opts.timeoutMs > 0
				? setTimeout(() => {
						timedOut = true;
						child.kill("SIGKILL");
					}, opts.timeoutMs)
				: undefined;
		if (timer) timer.unref();
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (d: string) => {
			out += d;
		});
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (d: string) => {
			err += d;
		});
		child.on("close", (code) => {
			if (timer) clearTimeout(timer);
			const wallMs = Date.now() - started;
			const combined = `${out}\n${err}`;
			if (
				/hit your usage limit|usage limit|rate limit|out of credits/i.test(
					combined,
				)
			) {
				resolve({
					status: "quota",
					responseText: combined.slice(0, 400),
					wallMs,
					turns: 0,
					agentSteps: 0,
					toolCalls: 0,
					inputTokens: 0,
					outputTokens: 0,
					cacheReadTokens: 0,
					thinkingTokens: 0,
					totalTokens: 0,
					costUsd: 0,
					loadedTools: [],
					hookCount: 0,
					rawEvents: [],
					errorDetail: "Codex CLI usage limit reached",
				});
				return;
			}
			const events: Array<Record<string, unknown>> = [];
			let inputTokens = 0;
			let outputTokens = 0;
			let turns = 0;
			let responseText = "";
			for (const line of out.split("\n")) {
				if (!line.trim()) continue;
				try {
					const ev = JSON.parse(line) as Record<string, unknown>;
					events.push(ev);
					if (ev.type === "turn.completed") {
						turns++;
						const u = ev.usage as Record<string, number> | undefined;
						if (u) {
							inputTokens += Number(u.input_tokens ?? 0);
							outputTokens += Number(u.output_tokens ?? 0);
						}
					}
					if (
						ev.type === "item.completed" &&
						(ev.item as { type?: string; text?: string })?.type ===
							"agent_message"
					) {
						responseText = (ev.item as { text?: string }).text ?? responseText;
					}
				} catch {}
			}
			const safeTurns = Math.max(1, turns);
			resolve({
				status: timedOut ? "timeout" : code === 0 ? "ok" : "error",
				responseText: responseText || out.trim(),
				wallMs,
				turns: safeTurns,
				agentSteps: safeTurns,
				toolCalls: 0,
				inputTokens,
				outputTokens,
				cacheReadTokens: 0,
				thinkingTokens: 0,
				totalTokens: inputTokens + outputTokens,
				costUsd: 0,
				loadedTools: [],
				hookCount: 0,
				rawEvents: events,
				errorDetail: code === 0 ? undefined : err.trim().slice(0, 300),
			});
		});
	});
}

export const codexRunner: HarnessRunner = {
	harness: "codex",
	defaultModel: "gpt-6.2-astra",
	async preflight(cliJs, model) {
		const workDir = mkdtempSync(join(tmpdir(), "pookie-codex-pre-"));
		const dataDir = mkdtempSync(join(tmpdir(), "pookie-codex-data-"));
		const sb = buildCodexSandbox({ dataDir, cliJs, arm: "single" });
		try {
			const res = await runCodexProcess({
				workDir,
				dataDir,
				isoHome: sb.isoHome,
				codexHome: sb.codexHome,
				arm: "single",
				model,
				prompt: "reply with ok",
				timeoutMs: 25_000,
			});
			if (res.status === "quota") {
				return { ok: false, reason: res.errorDetail ?? "quota reached" };
			}
			return { ok: res.status === "ok", reason: res.errorDetail };
		} finally {
			sb.cleanup();
			rmSync(workDir, { recursive: true, force: true });
			rmSync(dataDir, { recursive: true, force: true });
		}
	},
	async runTrial(opts) {
		const sb = buildCodexSandbox(opts);
		try {
			return await runCodexProcess({
				...opts,
				isoHome: sb.isoHome,
				codexHome: sb.codexHome,
			});
		} finally {
			sb.cleanup();
		}
	},
};
