import { spawn } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { PookieMode } from "../../src/mode.ts";
import { pookieRepoRoot, pookieSkillsDir } from "./shared.ts";
import type { EvalArm, HarnessRunner, RunnerOutput } from "./types.ts";

const QUOTA_ERROR_RE =
	/weekly limit|usage limit|out of usage credits|rate limit/i;

export function parseClaudeStreamOutput(
	out: string,
	err: string,
	code: number | null,
	wallMs: number,
	timedOut: boolean,
): RunnerOutput {
	const events: Array<Record<string, unknown>> = [];
	for (const line of out.split("\n")) {
		if (!line.trim()) continue;
		try {
			events.push(JSON.parse(line) as Record<string, unknown>);
		} catch {}
	}
	const init = events.find((e) => e.type === "system" && e.subtype === "init");
	const loadedTools = Array.isArray(init?.tools)
		? (init.tools as string[])
		: [];
	const hookCount = events.filter((e) => e.type === "hook_response").length;
	let toolCalls = 0;
	for (const ev of events) {
		if (ev.type !== "assistant") continue;
		const msg = ev.message as { content?: unknown } | undefined;
		if (!Array.isArray(msg?.content)) continue;
		for (const block of msg.content) {
			if (
				block &&
				typeof block === "object" &&
				(block as { type?: unknown }).type === "tool_use"
			) {
				toolCalls += 1;
			}
		}
	}
	const resultEv = [...events].reverse().find((e) => e.type === "result");
	const rateLimitedEvent = events.some(
		(e) =>
			e.type === "rate_limit_event" &&
			(e.rate_limit_info as { status?: string } | undefined)?.status ===
				"rejected",
	);
	const errorText = `${resultEv ? String(resultEv.result ?? "") : out}\n${err}`;
	const failedWithQuota =
		(code !== 0 || !resultEv || resultEv.is_error === true) &&
		QUOTA_ERROR_RE.test(errorText);
	if (rateLimitedEvent || failedWithQuota) {
		return {
			status: "quota",
			responseText: `${out}\n${err}`.slice(0, 400),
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
			loadedTools,
			hookCount,
			rawEvents: events,
			errorDetail: "Claude CLI usage limit reached",
		};
	}
	const usage = (resultEv?.usage ?? {}) as Record<string, number>;
	const turns = Number(resultEv?.num_turns ?? 1);
	return {
		status: timedOut ? "timeout" : code === 0 ? "ok" : "error",
		responseText: String(resultEv?.result ?? out).trim(),
		wallMs,
		turns,
		agentSteps: turns,
		toolCalls,
		inputTokens: Number(usage.input_tokens ?? 0),
		outputTokens: Number(usage.output_tokens ?? 0),
		cacheReadTokens: Number(usage.cache_read_input_tokens ?? 0),
		thinkingTokens: 0,
		totalTokens:
			Number(usage.input_tokens ?? 0) + Number(usage.output_tokens ?? 0),
		costUsd: Number(resultEv?.total_cost_usd ?? 0),
		loadedTools,
		hookCount,
		rawEvents: events,
		errorDetail: code === 0 ? undefined : err.trim().slice(0, 300),
	};
}

export function buildClaudeSandbox(opts: {
	workDir: string;
	dataDir: string;
	cliJs: string;
	arm: EvalArm;
	pookieMode?: PookieMode;
}): {
	isoHome: string;
	configDir: string;
	args: string[];
	cleanup: () => void;
} {
	const isoHome = mkdtempSync(join(tmpdir(), "pookie-claude-home-"));
	const configDir = join(isoHome, ".claude");
	mkdirSync(configDir, { recursive: true });
	const credSrc = join(homedir(), ".claude", ".credentials.json");
	if (existsSync(credSrc)) {
		copyFileSync(credSrc, join(configDir, ".credentials.json"));
	}

	const pookieMode = opts.pookieMode ?? "supportive";
	const args = [
		"-p",
		"--setting-sources",
		"",
		"--strict-mcp-config",
		"--no-session-persistence",
		"--permission-mode",
		"bypassPermissions",
		"--effort",
		"medium",
		"--output-format",
		"stream-json",
		"--include-hook-events",
		"--verbose",
	];

	if (opts.arm === "single") {
		args.push("--mcp-config", JSON.stringify({ mcpServers: {} }));
		args.push("--disable-slash-commands");
	} else {
		const mcpFile = join(configDir, "mcp.json");
		writeFileSync(
			mcpFile,
			JSON.stringify({
				mcpServers: {
					messages: {
						command: process.execPath,
						args: [opts.cliJs, "mcp"],
						env: {
							POOKIE_HARNESS: "claude",
							POOKIE_DATA_DIR: opts.dataDir,
							POOKIE_MODE: pookieMode,
							POOKIE_TOOL_PACING: "1",
							POOKIE_REAL_HOME: homedir(),
							POOKIE_REQUIRE_LIVE_SIDE_B: "1",
							POOKIE_MODEL:
								process.env.POOKIE_MODEL ||
								"cli:omp:opencode-go/deepseek-v4.1-flash",
							BROWSER: "/usr/bin/false",
						},
					},
				},
			}),
		);
		const hookCmd = `${process.execPath} ${opts.cliJs} hook --claude --mode=${pookieMode}`;
		const settingsFile = join(configDir, "settings.json");
		writeFileSync(
			settingsFile,
			JSON.stringify({
				hooks: {
					SessionStart: [
						{ hooks: [{ type: "command", command: hookCmd, timeout: 5 }] },
					],
					UserPromptSubmit: [
						{ hooks: [{ type: "command", command: hookCmd, timeout: 5 }] },
					],
					PostToolUse: [
						{
							matcher: "*",
							hooks: [{ type: "command", command: hookCmd, timeout: 5 }],
						},
					],
					Stop: [
						{ hooks: [{ type: "command", command: hookCmd, timeout: 5 }] },
					],
				},
			}),
		);
		const pluginDir = join(configDir, "plugin");
		mkdirSync(join(pluginDir, ".claude-plugin"), { recursive: true });
		mkdirSync(join(pluginDir, "skills", "messages"), { recursive: true });
		writeFileSync(
			join(pluginDir, ".claude-plugin", "plugin.json"),
			JSON.stringify({
				name: "pookie",
				version: "0.1.0",
				skills: ["./skills/messages"],
			}),
		);
		copyFileSync(
			join(pookieSkillsDir(), "messages", "SKILL.md"),
			join(pluginDir, "skills", "messages", "SKILL.md"),
		);
		const ownershipRule = readFileSync(
			join(pookieRepoRoot(), "plugin", "rules", "AGENTS.md"),
			"utf8",
		).trim();
		args.push(
			"--mcp-config",
			mcpFile,
			"--settings",
			settingsFile,
			"--plugin-dir",
			pluginDir,
			"--append-system-prompt",
			ownershipRule,
		);
	}

	return {
		isoHome,
		configDir,
		args,
		cleanup: () => rmSync(isoHome, { recursive: true, force: true }),
	};
}

function runClaudeProcess(opts: {
	workDir: string;
	dataDir: string;
	isoHome: string;
	configDir: string;
	args: string[];
	model: string;
	prompt: string;
	timeoutMs?: number;
	pookieMode?: PookieMode;
}): Promise<RunnerOutput> {
	return new Promise((resolve) => {
		const started = Date.now();
		const child = spawn(
			"claude",
			[...opts.args, "--model", opts.model, opts.prompt],
			{
				cwd: opts.workDir,
				env: {
					...process.env,
					XDG_CONFIG_HOME: join(opts.isoHome, ".config"),
					XDG_DATA_HOME: join(opts.isoHome, ".local", "share"),
					POOKIE_DATA_DIR: opts.dataDir,
					POOKIE_MODE: opts.pookieMode ?? "supportive",
					POOKIE_TOOL_PACING: "1",
					POOKIE_REAL_HOME: homedir(),
					POOKIE_REQUIRE_LIVE_SIDE_B: "1",
					POOKIE_MODEL:
						process.env.POOKIE_MODEL ||
						"cli:omp:opencode-go/deepseek-v4.1-flash",
					BROWSER: "/usr/bin/false",
				},
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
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
			resolve(
				parseClaudeStreamOutput(out, err, code, Date.now() - started, timedOut),
			);
		});
	});
}

export const claudeRunner: HarnessRunner = {
	harness: "claude",
	defaultModel: "claude-sonnet-5-5",
	async preflight(cliJs, model) {
		const workDir = mkdtempSync(join(tmpdir(), "pookie-claude-pre-"));
		const dataDir = mkdtempSync(join(tmpdir(), "pookie-claude-data-"));
		const s1 = buildClaudeSandbox({ workDir, dataDir, cliJs, arm: "single" });
		try {
			const res = await runClaudeProcess({
				workDir,
				dataDir,
				isoHome: s1.isoHome,
				configDir: s1.configDir,
				args: s1.args,
				model,
				prompt: "reply with ok",
				timeoutMs: 25_000,
			});
			if (res.status === "quota") {
				return { ok: false, reason: res.errorDetail ?? "quota reached" };
			}
			const leaked = res.loadedTools.filter((t) => t.startsWith("mcp__"));
			if (leaked.length > 0) {
				return {
					ok: false,
					reason: `Baseline leaked MCP tools: ${leaked.join(", ")}`,
				};
			}
			return {
				ok: res.status === "ok",
				reason:
					res.errorDetail ||
					res.responseText.slice(0, 200) ||
					"preflight failed",
			};
		} finally {
			s1.cleanup();
			rmSync(workDir, { recursive: true, force: true });
			rmSync(dataDir, { recursive: true, force: true });
		}
	},
	async runTrial(opts) {
		const sb = buildClaudeSandbox(opts);
		try {
			return await runClaudeProcess({
				...opts,
				isoHome: sb.isoHome,
				configDir: sb.configDir,
				args: sb.args,
			});
		} finally {
			sb.cleanup();
		}
	},
};
