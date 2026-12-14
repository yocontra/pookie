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
import { dirname, join } from "node:path";
import type { PookieMode } from "../../src/mode.ts";
import { pookieSkillsDir, readEvalState } from "./shared.ts";
import type { EvalArm, HarnessRunner, RunnerOutput } from "./types.ts";

function buildAntigravitySandbox(opts: {
	dataDir: string;
	cliJs: string;
	arm: EvalArm;
	pookieMode?: PookieMode;
}): { isoHome: string; authDir: string; cleanup: () => void } {
	const realAgy =
		process.env.POOKIE_AGY_AUTH_DIR ||
		join(homedir(), ".gemini", "antigravity-cli");
	const isoHome = mkdtempSync(join(tmpdir(), "pookie-agy-iso-"));
	const agyDir = join(isoHome, ".gemini", "antigravity-cli");
	mkdirSync(agyDir, { recursive: true });
	for (const name of [
		"antigravity-oauth-token",
		"installation_id",
		"jetski_state.pbtxt",
	]) {
		const src = join(realAgy, name);
		if (existsSync(src)) copyFileSync(src, join(agyDir, name));
	}

	if (opts.arm !== "single") {
		const pookieMode = opts.pookieMode ?? "supportive";
		const modelEnv =
			process.env.POOKIE_MODEL || "cli:omp:opencode-go/deepseek-v4.1-flash";
		const pluginDir = join(isoHome, ".gemini", "config", "plugins", "pookie");
		mkdirSync(pluginDir, { recursive: true });
		writeFileSync(
			join(pluginDir, "plugin.json"),
			JSON.stringify({ name: "pookie", version: "0.1.0" }),
		);
		const hookCmd = `exec ${process.execPath} ${opts.cliJs} hook --antigravity --mode=${pookieMode}`;
		writeFileSync(
			join(pluginDir, "hooks.json"),
			JSON.stringify({
				pookie: {
					SessionStart: [{ type: "command", command: hookCmd, timeout: 5 }],
					PreInvocation: [{ type: "command", command: hookCmd, timeout: 5 }],
					PostInvocation: [{ type: "command", command: hookCmd, timeout: 5 }],
					Stop: [{ type: "command", command: hookCmd, timeout: 5 }],
				},
			}),
		);
		mkdirSync(join(pluginDir, "skills", "messages"), { recursive: true });
		mkdirSync(join(pluginDir, "rules"), { recursive: true });
		writeFileSync(
			join(pluginDir, "mcp_config.json"),
			JSON.stringify({
				mcpServers: {
					messages: {
						command: process.execPath,
						args: [opts.cliJs, "mcp"],
						env: {
							POOKIE_HARNESS: "antigravity",
							POOKIE_DATA_DIR: opts.dataDir,
							POOKIE_MODEL: modelEnv,
							POOKIE_MODE: pookieMode,
							POOKIE_TOOL_PACING: "1",
							POOKIE_REAL_HOME: homedir(),
							POOKIE_REQUIRE_LIVE_SIDE_B: "1",
							POOKIE_AGY_AUTH_DIR: realAgy,
							POOKIE_DISABLE_STOP_BG: "1",
							BROWSER: "/usr/bin/false",
						},
					},
				},
			}),
		);
		copyFileSync(
			join(pookieSkillsDir(), "messages", "SKILL.md"),
			join(pluginDir, "skills", "messages", "SKILL.md"),
		);
		copyFileSync(
			join(dirname(pookieSkillsDir()), "plugin", "rules", "AGENTS.md"),
			join(pluginDir, "rules", "AGENTS.md"),
		);
		writeFileSync(
			join(agyDir, "settings.json"),
			JSON.stringify({
				permissions: { allow: ["mcp(messages/*)"] },
			}),
		);
	}

	return {
		isoHome,
		authDir: realAgy,
		cleanup: () => rmSync(isoHome, { recursive: true, force: true }),
	};
}

function runAgyProcess(opts: {
	workDir: string;
	dataDir: string;
	isoHome: string;
	authDir: string;
	arm: EvalArm;
	model: string;
	prompt: string;
	timeoutMs?: number;
	pookieMode?: PookieMode;
}): Promise<RunnerOutput> {
	const tokenPath = join(
		opts.isoHome,
		".gemini",
		"antigravity-cli",
		"antigravity-oauth-token",
	);
	if (!existsSync(tokenPath)) {
		return Promise.resolve({
			status: "error",
			responseText: "",
			wallMs: 0,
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
			errorDetail: "Missing antigravity-oauth-token in isolated HOME",
		});
	}
	return new Promise((resolve) => {
		const started = Date.now();
		const timeoutSecs =
			opts.timeoutMs && opts.timeoutMs > 0
				? Math.max(15, Math.floor(opts.timeoutMs / 1000))
				: 0;
		const args = [
			`-p=${opts.prompt}`,
			"--model",
			opts.model,
			"--output-format",
			"stream-json",
			"--dangerously-skip-permissions",
			"--print-timeout",
			`${timeoutSecs}s`,
			"--add-dir",
			opts.dataDir,
		];
		if (opts.arm === "single") args.push("--disable-slash-commands");

		const child = spawn("agy", args, {
			cwd: opts.workDir,
			env: {
				...process.env,
				HOME: opts.isoHome,
				XDG_CONFIG_HOME: join(opts.isoHome, ".config"),
				XDG_DATA_HOME: join(opts.isoHome, ".local", "share"),
				POOKIE_DATA_DIR: opts.dataDir,
				POOKIE_MODEL:
					process.env.POOKIE_MODEL || "cli:omp:opencode-go/deepseek-v4.1-flash",
				POOKIE_MODE: opts.pookieMode ?? "supportive",
				POOKIE_TOOL_PACING: "1",
				POOKIE_REAL_HOME: homedir(),
				POOKIE_REQUIRE_LIVE_SIDE_B: "1",
				POOKIE_AGY_AUTH_DIR: opts.authDir,
				POOKIE_DISABLE_STOP_BG: "1",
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
					}, opts.timeoutMs + 5000)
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
			if (/quota|rate limit|exhausted|429/i.test(combined) && code !== 0) {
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
					errorDetail: `Antigravity quota/rate limit on ${opts.model}`,
				});
				return;
			}

			const events: Array<Record<string, unknown>> = [];
			for (const line of out.split("\n")) {
				if (!line.trim()) continue;
				try {
					events.push(JSON.parse(line) as Record<string, unknown>);
				} catch {}
			}
			const initEv = events.find((e) => e.event === "init") as
				| { init?: { tools?: string[] } }
				| undefined;
			const loadedTools = Array.isArray(initEv?.init?.tools)
				? initEv.init.tools
				: [];
			const resultEv = [...events]
				.reverse()
				.find((e) => e.event === "result") as
				| {
						result?: {
							status?: string;
							response?: string;
							num_turns?: number;
							usage?: {
								input_tokens?: number;
								output_tokens?: number;
								cache_read_tokens?: number;
								thinking_tokens?: number;
								total_tokens?: number;
							};
						};
				  }
				| undefined;
			const r = resultEv?.result;
			const inputTokens = Number(r?.usage?.input_tokens ?? 0);
			const outputTokens = Number(r?.usage?.output_tokens ?? 0);
			const cacheReadTokens = Number(r?.usage?.cache_read_tokens ?? 0);
			const thinkingTokens = Number(r?.usage?.thinking_tokens ?? 0);
			const totalTokens = Number(
				r?.usage?.total_tokens ?? inputTokens + outputTokens,
			);
			const agentStepIndices = new Set<number>();
			const toolStepIndices = new Set<number>();
			for (const ev of events) {
				if (ev.event !== "step_update") continue;
				const su = ev.step_update as
					| { step_index?: unknown; step_type?: unknown; state?: unknown }
					| undefined;
				if (su?.state !== "DONE" || typeof su.step_index !== "number") {
					continue;
				}
				if (su.step_type === "agent_response") {
					agentStepIndices.add(su.step_index);
				} else if (su.step_type === "tool") {
					toolStepIndices.add(su.step_index);
				}
			}
			const turns = Number(r?.num_turns ?? 1);
			const agentSteps =
				agentStepIndices.size > 0 ? agentStepIndices.size : Math.max(1, turns);
			const toolCalls = toolStepIndices.size;
			const uncachedInput = Math.max(0, inputTokens - cacheReadTokens);
			const isGemini = /gemini/i.test(opts.model);
			const inRate = isGemini ? 1.25 : 3.0;
			const cacheRate = isGemini ? 0.3125 : 0.3;
			const outRate = isGemini ? 10.0 : 15.0;
			const costUsd = Number(
				(
					(uncachedInput * inRate +
						cacheReadTokens * cacheRate +
						outputTokens * outRate) /
					1_000_000
				).toFixed(5),
			);
			const ok = !timedOut && code === 0 && r?.status === "SUCCESS";
			resolve({
				status: timedOut ? "timeout" : ok ? "ok" : "error",
				responseText: String(r?.response ?? out).trim(),
				wallMs,
				turns,
				agentSteps,
				toolCalls,
				inputTokens,
				outputTokens,
				cacheReadTokens,
				thinkingTokens,
				totalTokens,
				costUsd,
				loadedTools,
				hookCount: 0,
				rawEvents: events,
				errorDetail: ok ? undefined : (err || out).trim().slice(0, 300),
			});
		});
	});
}

export const antigravityRunner: HarnessRunner = {
	harness: "antigravity",
	defaultModel: "gemini-4-neon-medium",
	async preflight(cliJs, model) {
		const workDir = mkdtempSync(join(tmpdir(), "pookie-agy-pre-"));
		const dataDir = mkdtempSync(join(tmpdir(), "pookie-agy-data-"));
		const sb1 = buildAntigravitySandbox({ dataDir, cliJs, arm: "single" });
		const sb2 = buildAntigravitySandbox({ dataDir, cliJs, arm: "taken" });
		try {
			const resSingle = await runAgyProcess({
				workDir,
				dataDir,
				isoHome: sb1.isoHome,
				authDir: sb1.authDir,
				arm: "single",
				model,
				prompt: "reply with just ok",
				timeoutMs: 30_000,
			});
			if (resSingle.status === "quota") {
				return { ok: false, reason: resSingle.errorDetail ?? "quota" };
			}
			if (resSingle.status !== "ok") {
				return {
					ok: false,
					reason: resSingle.errorDetail ?? "single preflight failed",
				};
			}
			// Ensure baseline has zero external messages/pulsar tools leaked.
			const textSingle = JSON.stringify(resSingle.rawEvents);
			if (textSingle.includes("pulsar") || textSingle.includes("send_text")) {
				return { ok: false, reason: "Baseline leaked host tools/rules" };
			}

			// Verify taken exposes messages MCP tools (Antigravity namespaces plugin servers as pookie_messages).
			const resTaken = await runAgyProcess({
				workDir,
				dataDir,
				isoHome: sb2.isoHome,
				authDir: sb2.authDir,
				arm: "taken",
				model,
				prompt:
					"Do you have access to the `read_texts` and `send_text` MCP tools? Reply YES or NO only.",
				timeoutMs: 35_000,
			});
			if (resTaken.status === "quota") {
				return { ok: false, reason: resTaken.errorDetail ?? "quota" };
			}
			if (!/\bYES\b/i.test(resTaken.responseText)) {
				return {
					ok: false,
					reason: `Taken preflight did not see messages MCP tools: ${resTaken.responseText}`,
				};
			}
			const st = readEvalState(dataDir);
			if (!st || st.stats.totalTurns < 1) {
				return {
					ok: false,
					reason: "antigravity hook did not execute or update state.json",
				};
			}
			return { ok: true };
		} finally {
			sb1.cleanup();
			sb2.cleanup();
			rmSync(workDir, { recursive: true, force: true });
			rmSync(dataDir, { recursive: true, force: true });
		}
	},
	async runTrial(opts) {
		const sb = buildAntigravitySandbox(opts);
		try {
			return await runAgyProcess({
				...opts,
				isoHome: sb.isoHome,
				authDir: sb.authDir,
			});
		} finally {
			sb.cleanup();
		}
	},
};
