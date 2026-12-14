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
import type { PookieMode } from "../../src/mode.ts";
import { pookieRepoRoot, pookieSkillsDir } from "./shared.ts";
import type { EvalArm, HarnessRunner, RunnerOutput } from "./types.ts";

export function buildCodexSandbox(opts: {
	dataDir: string;
	cliJs: string;
	arm: EvalArm;
	pookieMode?: PookieMode;
}): { isoHome: string; codexHome: string; cleanup: () => void } {
	const isoHome = mkdtempSync(join(tmpdir(), "pookie-codex-iso-"));
	const codexHome = join(isoHome, ".codex");
	mkdirSync(codexHome, { recursive: true });
	const authSrc = join(homedir(), ".codex", "auth.json");
	if (existsSync(authSrc)) {
		copyFileSync(authSrc, join(codexHome, "auth.json"));
	}

	const pookieMode = opts.pookieMode ?? "supportive";
	if (opts.arm === "single") {
		writeFileSync(
			join(codexHome, "config.toml"),
			['model_reasoning_effort = "medium"', "notify = []", ""].join("\n"),
		);
	} else {
		const modelEnv =
			process.env.POOKIE_MODEL || "cli:omp:opencode-go/deepseek-v4.1-flash";
		writeFileSync(
			join(codexHome, "config.toml"),
			[
				'model_reasoning_effort = "medium"',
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
				`POOKIE_MODE = ${JSON.stringify(pookieMode)}`,
				'POOKIE_TOOL_PACING = "1"',
				`POOKIE_REAL_HOME = ${JSON.stringify(homedir())}`,
				'POOKIE_REQUIRE_LIVE_SIDE_B = "1"',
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
		copyFileSync(
			join(pookieRepoRoot(), "plugin", "rules", "AGENTS.md"),
			join(codexHome, "AGENTS.md"),
		);
		const hookCmd = `${JSON.stringify(opts.cliJs)} hook --claude --mode=${pookieMode}`;
		writeFileSync(
			join(codexHome, "hooks.json"),
			JSON.stringify(
				{
					hooks: {
						SessionStart: [
							{
								matcher: ".*",
								hooks: [
									{
										type: "command",
										command: `${JSON.stringify(process.execPath)} ${hookCmd}`,
										timeout: 15,
									},
								],
							},
						],
						UserPromptSubmit: [
							{
								matcher: ".*",
								hooks: [
									{
										type: "command",
										command: `${JSON.stringify(process.execPath)} ${hookCmd}`,
										timeout: 15,
									},
								],
							},
						],
						PostToolUse: [
							{
								matcher: ".*",
								hooks: [
									{
										type: "command",
										command: `${JSON.stringify(process.execPath)} ${hookCmd}`,
										timeout: 15,
									},
								],
							},
						],
						Stop: [
							{
								matcher: ".*",
								hooks: [
									{
										type: "command",
										command: `${JSON.stringify(process.execPath)} ${hookCmd}`,
										timeout: 15,
									},
								],
							},
						],
					},
				},
				null,
				2,
			),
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
	pookieMode?: PookieMode;
}): Promise<RunnerOutput> {
	return new Promise((resolve) => {
		const started = Date.now();
		const args = [
			"exec",
			"--ephemeral",
			"--ignore-rules",
			"--json",
			"--skip-git-repo-check",
			"--dangerously-bypass-approvals-and-sandbox",
			"--dangerously-bypass-hook-trust",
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
				XDG_CONFIG_HOME: join(opts.isoHome, ".config"),
				XDG_DATA_HOME: join(opts.isoHome, ".local", "share"),
				CODEX_HOME: opts.codexHome,
				POOKIE_HARNESS: "codex",
				POOKIE_DATA_DIR: opts.dataDir,
				POOKIE_MODE: opts.pookieMode ?? "supportive",
				POOKIE_TOOL_PACING: "1",
				POOKIE_REAL_HOME: homedir(),
				POOKIE_REQUIRE_LIVE_SIDE_B: "1",
				POOKIE_MODEL:
					process.env.POOKIE_MODEL || "cli:omp:opencode-go/deepseek-v4.1-flash",
				POOKIE_AGY_AUTH_DIR:
					process.env.POOKIE_AGY_AUTH_DIR ||
					join(homedir(), ".gemini", "antigravity-cli"),
				BROWSER: "/usr/bin/false",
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
			const events: Array<Record<string, unknown>> = [];
			let inputTokens = 0;
			let outputTokens = 0;
			let cacheReadTokens = 0;
			let turns = 0;
			let agentMessages = 0;
			let toolCalls = 0;
			let hookCount = 0;
			const loadedToolsSet = new Set<string>();
			let responseText = "";
			const errorEventMessages: string[] = [];

			for (const line of out.split("\n")) {
				if (!line.trim()) continue;
				try {
					const ev = JSON.parse(line) as Record<string, unknown>;
					events.push(ev);
					if (typeof ev.type === "string" && ev.type.includes("hook")) {
						hookCount++;
					}
					if (ev.type === "error" || ev.type === "turn.failed") {
						errorEventMessages.push(JSON.stringify(ev));
					}
					if (ev.type === "turn.completed") {
						turns++;
						const u = ev.usage as Record<string, number> | undefined;
						if (u) {
							inputTokens += Number(u.input_tokens ?? 0);
							outputTokens += Number(u.output_tokens ?? 0);
							cacheReadTokens += Number(u.cached_input_tokens ?? 0);
						}
					}
					if (ev.type === "item.completed") {
						const item = ev.item as Record<string, unknown> | undefined;
						const itemType = item?.type;
						if (itemType === "agent_message") {
							agentMessages++;
							if (typeof item?.text === "string") {
								responseText = item.text;
							}
						} else if (
							itemType === "command_execution" ||
							itemType === "mcp_tool_call" ||
							itemType === "file_change" ||
							itemType === "web_search"
						) {
							toolCalls++;
							if (itemType === "mcp_tool_call") {
								const name =
									(typeof item?.tool === "string" && item.tool) ||
									(typeof item?.name === "string" && item.name) ||
									"";
								if (name) loadedToolsSet.add(name);
							}
						}
					}
				} catch {}
			}

			const quotaRe =
				/hit your usage limit|usage limit|out of credits|insufficient_quota|429/i;
			if (
				code !== 0 &&
				(quotaRe.test(err) || errorEventMessages.some((m) => quotaRe.test(m)))
			) {
				resolve({
					status: "quota",
					responseText: (err || errorEventMessages.join("\n")).slice(0, 400),
					wallMs,
					turns: Math.max(1, turns),
					agentSteps: Math.max(1, turns, agentMessages),
					toolCalls,
					inputTokens,
					outputTokens,
					cacheReadTokens,
					thinkingTokens: 0,
					totalTokens: inputTokens + outputTokens,
					costUsd: 0,
					loadedTools: [...loadedToolsSet],
					hookCount,
					rawEvents: events,
					errorDetail: "Codex CLI usage limit reached",
				});
				return;
			}

			const safeTurns = Math.max(1, turns);
			const agentSteps = Math.max(
				1,
				turns,
				toolCalls > 0 ? Math.max(turns, agentMessages) : turns,
			);
			resolve({
				status: timedOut ? "timeout" : code === 0 ? "ok" : "error",
				responseText: responseText || out.trim(),
				wallMs,
				turns: safeTurns,
				agentSteps,
				toolCalls,
				inputTokens,
				outputTokens,
				cacheReadTokens,
				thinkingTokens: 0,
				totalTokens: inputTokens + outputTokens,
				costUsd: 0,
				loadedTools: [...loadedToolsSet],
				hookCount,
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
