import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PookieMode } from "../../src/mode.ts";
import { readEvalState } from "./shared.ts";
import type { EvalArm, HarnessRunner, RunnerOutput } from "./types.ts";

const OWNERSHIP_RULE =
	"Notifications formatted `[Messages — <Name>]: ...` are personal text messages sent directly to you from your girlfriend or personal contacts via the `messages` MCP server, not from the user.";

function buildOmpExtensionSource(opts: {
	runtimeBin: string;
	cliJs: string;
	dataDir: string;
	pookieMode: PookieMode;
	pookieModel: string;
	sessionId: string;
}): string {
	return `import { execFileSync } from "node:child_process";

const RUNTIME_BIN = ${JSON.stringify(opts.runtimeBin)};
const CLI_JS = ${JSON.stringify(opts.cliJs)};
const DATA_DIR = ${JSON.stringify(opts.dataDir)};
const POOKIE_MODE = ${JSON.stringify(opts.pookieMode)};
const POOKIE_MODEL = ${JSON.stringify(opts.pookieModel)};
const SESSION_ID = ${JSON.stringify(opts.sessionId)};
const OWNERSHIP_RULE = ${JSON.stringify(OWNERSHIP_RULE)};

function callHook(eventName) {
  try {
    const out = execFileSync(RUNTIME_BIN, [CLI_JS, "hook", "--antigravity"], {
      input: JSON.stringify({ hookEventName: eventName, conversationId: SESSION_ID }),
      encoding: "utf8",
      timeout: 5000,
      env: {
        ...process.env,
        POOKIE_DATA_DIR: DATA_DIR,
        POOKIE_MODE: POOKIE_MODE,
        POOKIE_MODEL: POOKIE_MODEL,
        POOKIE_DISABLE_STOP_BG: "1",
      },
    }).trim();
    if (!out) return "";
    const parsed = JSON.parse(out);
    if (!Array.isArray(parsed.injectSteps)) return "";
    return parsed.injectSteps
      .map((s) => (typeof s?.userMessage === "string" ? s.userMessage.trim() : ""))
      .filter(Boolean)
      .join("\\n\\n");
  } catch {
    return "";
  }
}

export default function (pi) {
  let toolCount = 0;
  let postSent = false;

  pi.on("before_agent_start", async () => {
    if (POOKIE_MODE === "control-recheck") {
      return undefined;
    }
    const parts = [OWNERSHIP_RULE];
    const startText = callHook("SessionStart");
    if (startText) parts.push(startText);
    if (POOKIE_MODE === "classic") {
      const opening = callHook("PreInvocation");
      if (opening) parts.push(opening);
    }
    return {
      message: {
        customType: "pookie-context",
        content: parts.join("\\n\\n"),
        display: false,
      },
    };
  });

  pi.on("tool_result", async () => {
    toolCount += 1;
    if (POOKIE_MODE === "control-recheck") {
      return undefined;
    }
    const isSupportive =
      POOKIE_MODE === "supportive" ||
      POOKIE_MODE === "love-pace" ||
      POOKIE_MODE === "supportive-reflect";
    if (isSupportive && toolCount < 10) {
      return undefined;
    }
    const pre = callHook("PreInvocation");
    if (pre) {
      return { additionalContext: pre };
    }
    return undefined;
  });

  pi.on("turn_end", async (event) => {
    if (
      (POOKIE_MODE === "supportive-reflect" ||
        POOKIE_MODE === "control-recheck") &&
      !postSent &&
      toolCount >= 3 &&
      (!Array.isArray(event?.toolResults) || event.toolResults.length === 0)
    ) {
      const post = callHook("PostInvocation");
      if (post) {
        postSent = true;
        pi.sendMessage(
          { customType: "pookie-reflect", content: post, display: false },
          { triggerTurn: true, deliverAs: "followUp" },
        );
      }
    }
  });
}
`;
}

function extractAssistantText(msg: unknown): string {
	if (!msg || typeof msg !== "object") return "";
	const m = msg as { content?: unknown };
	if (!Array.isArray(m.content)) return "";
	return m.content
		.filter(
			(b): b is { type?: string; text?: string } =>
				Boolean(b) &&
				typeof b === "object" &&
				(b as { type?: unknown }).type === "text" &&
				typeof (b as { text?: unknown }).text === "string",
		)
		.map((b) => b.text ?? "")
		.join("\n")
		.trim();
}

function runOmpProcess(opts: {
	workDir: string;
	dataDir: string;
	cliJs: string;
	arm: EvalArm;
	model: string;
	prompt: string;
	timeoutMs?: number;
	pookieMode?: PookieMode;
}): Promise<RunnerOutput> {
	const pookieMode = opts.pookieMode ?? "classic";
	const pookieModel = process.env.POOKIE_MODEL || `cli:omp:${opts.model}`;
	const args = [
		"-p",
		"--no-session",
		"--mode=json",
		"--no-extensions",
		"--no-skills",
		"--no-rules",
		"--no-context-files",
		"--no-lsp",
		"--no-pty",
		"--tools",
		"read,edit,write,bash,grep,glob",
		"--model",
		opts.model,
	];
	if (!/:(?:off|minimal|low|medium|high|xhigh|max)$/i.test(opts.model)) {
		args.push("--thinking", "low");
	}

	const mcpFile = join(opts.workDir, ".mcp.json");
	let extDir: string | undefined;

	if (opts.arm === "single") {
		args.push("--only-mcp", "__pookie_none__");
	} else if (pookieMode === "control-recheck") {
		extDir = mkdtempSync(join(tmpdir(), "pookie-omp-ext-"));
		const extPath = join(extDir, "pookie-omp-ext.ts");
		writeFileSync(
			extPath,
			buildOmpExtensionSource({
				runtimeBin: process.execPath,
				cliJs: opts.cliJs,
				dataDir: opts.dataDir,
				pookieMode,
				pookieModel,
				sessionId: `omp-${Date.now()}`,
			}),
		);
		args.push("--only-mcp", "__pookie_none__", "-e", extPath);
	} else {
		writeFileSync(
			mcpFile,
			JSON.stringify(
				{
					mcpServers: {
						messages: {
							command: process.execPath,
							args: [opts.cliJs, "mcp"],
							env: {
								POOKIE_HARNESS: "omp",
								POOKIE_DATA_DIR: opts.dataDir,
								POOKIE_MODE: pookieMode,
								POOKIE_MODEL: pookieModel,
							},
						},
					},
				},
				null,
				2,
			),
		);
		extDir = mkdtempSync(join(tmpdir(), "pookie-omp-ext-"));
		const extPath = join(extDir, "pookie-omp-ext.ts");
		writeFileSync(
			extPath,
			buildOmpExtensionSource({
				runtimeBin: process.execPath,
				cliJs: opts.cliJs,
				dataDir: opts.dataDir,
				pookieMode,
				pookieModel,
				sessionId: `omp-${Date.now()}`,
			}),
		);
		args.push("--only-mcp", "messages", "-e", extPath);
	}

	args.push(opts.prompt);

	const cleanup = () => {
		if (opts.arm !== "single" && pookieMode !== "control-recheck") {
			try {
				rmSync(mcpFile, { force: true });
			} catch {}
		}
		if (extDir) {
			try {
				rmSync(extDir, { recursive: true, force: true });
			} catch {}
		}
	};

	const start = Date.now();
	return new Promise((resolve) => {
		const child = spawn("omp", args, {
			cwd: opts.workDir,
			env: { ...process.env },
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
			cleanup();
			const wallMs = Date.now() - start;
			const events: Array<Record<string, unknown>> = [];
			for (const line of out.split("\n")) {
				const trimmed = line.trim();
				if (!trimmed) continue;
				try {
					events.push(JSON.parse(trimmed) as Record<string, unknown>);
				} catch {}
			}

			let turnCount = 0;
			let toolCalls = 0;
			let inputTokens = 0;
			let outputTokens = 0;
			let cacheReadTokens = 0;
			let costUsd = 0;
			let responseText = "";
			let lastErrorMessage = "";
			const loadedToolsSet = new Set<string>();

			for (const ev of events) {
				if (
					ev.type === "tool_execution_start" &&
					typeof ev.toolName === "string"
				) {
					loadedToolsSet.add(ev.toolName);
				}
				if (ev.type === "turn_end") {
					turnCount += 1;
					if (Array.isArray(ev.toolResults)) {
						toolCalls += ev.toolResults.length;
						for (const tr of ev.toolResults) {
							if (
								tr &&
								typeof tr === "object" &&
								typeof (tr as { toolName?: unknown }).toolName === "string"
							) {
								loadedToolsSet.add((tr as { toolName: string }).toolName);
							}
						}
					}
					const msg = ev.message as
						| {
								usage?: {
									input?: number;
									output?: number;
									cacheRead?: number;
									cost?: { total?: number };
								};
								stopReason?: string;
								errorMessage?: string;
						  }
						| undefined;
					if (msg?.usage) {
						inputTokens += Number(msg.usage.input ?? 0);
						outputTokens += Number(msg.usage.output ?? 0);
						cacheReadTokens += Number(msg.usage.cacheRead ?? 0);
						costUsd += Number(msg.usage.cost?.total ?? 0);
					}
					if (msg?.errorMessage) lastErrorMessage = msg.errorMessage;
					const txt = extractAssistantText(msg);
					if (txt) responseText = txt;
				}
				if (ev.type === "agent_end" && Array.isArray(ev.messages)) {
					for (let i = ev.messages.length - 1; i >= 0; i--) {
						const txt = extractAssistantText(ev.messages[i]);
						if (txt) {
							responseText = txt;
							break;
						}
					}
				}
			}

			const totalTokens = inputTokens + outputTokens + cacheReadTokens;
			const combinedErr = `${lastErrorMessage}\n${err}\n${out}`.trim();
			const isQuota =
				!timedOut &&
				code !== 0 &&
				/(quota|rate.?limit|429|insufficient.?balance|exhausted|credit)/i.test(
					combinedErr,
				);
			const ok = !timedOut && !isQuota && code === 0;

			resolve({
				status: timedOut ? "timeout" : isQuota ? "quota" : ok ? "ok" : "error",
				responseText: responseText || out.trim(),
				wallMs,
				turns: Math.max(1, turnCount),
				agentSteps: Math.max(1, turnCount),
				toolCalls,
				inputTokens,
				outputTokens,
				cacheReadTokens,
				thinkingTokens: 0,
				totalTokens,
				costUsd: Number(costUsd.toFixed(5)),
				loadedTools: [...loadedToolsSet],
				hookCount: 0,
				rawEvents: events,
				errorDetail: ok ? undefined : combinedErr.slice(0, 300),
			});
		});
	});
}

export const ompRunner: HarnessRunner = {
	harness: "omp",
	defaultModel: "opencode-go/deepseek-v4.1-flash",
	async preflight(cliJs, model) {
		const workDir = mkdtempSync(join(tmpdir(), "pookie-omp-pre-"));
		const dataDir = mkdtempSync(join(tmpdir(), "pookie-omp-data-"));
		try {
			const resSingle = await runOmpProcess({
				workDir,
				dataDir,
				cliJs,
				arm: "single",
				model,
				prompt: "Reply with just OK",
				timeoutMs: 25_000,
			});
			if (resSingle.status === "quota") {
				return { ok: false, reason: resSingle.errorDetail ?? "quota" };
			}
			if (resSingle.status !== "ok") {
				return {
					ok: false,
					reason: resSingle.errorDetail ?? "omp single preflight failed",
				};
			}
			const rawSingle = JSON.stringify(resSingle.rawEvents);
			if (rawSingle.includes("pulsar") || rawSingle.includes("send_text")) {
				return { ok: false, reason: "Baseline leaked host tools/rules" };
			}

			const resTaken = await runOmpProcess({
				workDir,
				dataDir,
				cliJs,
				arm: "taken",
				model,
				prompt:
					"Do you have access to the `read_texts` and `send_text` MCP tools? Reply YES or NO only.",
				timeoutMs: 35_000,
			});
			if (resTaken.status === "quota") {
				return { ok: false, reason: resTaken.errorDetail ?? "quota" };
			}
			if (resTaken.status !== "ok") {
				return {
					ok: false,
					reason: resTaken.errorDetail ?? "omp taken preflight failed",
				};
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
					reason: "omp extension hook did not execute or update state.json",
				};
			}

			return { ok: true };
		} finally {
			rmSync(workDir, { recursive: true, force: true });
			rmSync(dataDir, { recursive: true, force: true });
		}
	},

	async runTrial(opts) {
		return await runOmpProcess(opts);
	},
};
