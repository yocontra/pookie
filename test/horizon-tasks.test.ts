import { describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildAntigravitySandbox } from "../evals/runners/antigravity.ts";
import {
	buildClaudeSandbox,
	parseClaudeStreamOutput,
} from "../evals/runners/claude.ts";
import { buildCodexSandbox } from "../evals/runners/codex.ts";
import {
	loadBaselineSingleTrials,
	pookieCliJs,
} from "../evals/runners/shared.ts";
import { writeFiles } from "../evals/tasks/grade-utils.ts";
import {
	HORIZON_REFERENCES,
	HORIZON_TASKS,
} from "../evals/tasks/horizon/index.ts";
import {
	SMOKE_LRU_TTL_REFERENCE_CACHE,
	SMOKE_TASKS,
} from "../evals/tasks/smoke.ts";

describe("horizon eval suite", () => {
	test(
		"all horizon starter repos fail grading below 0.45 with pass=false",
		async () => {
			for (const task of HORIZON_TASKS) {
				const dir = mkdtempSync(join(tmpdir(), "pookie-hz-start-"));
				try {
					task.setup(dir);
					const res = await task.grade(dir);
					expect(res.pass).toBe(false);
					expect(res.score ?? 0).toBeLessThan(0.45);
				} finally {
					rmSync(dir, { recursive: true, force: true });
				}
			}
		},
		{ timeout: 90_000 },
	);

	test(
		"all horizon reference implementations pass with score 1.0 and strict breakdown",
		async () => {
			for (const task of HORIZON_TASKS) {
				const bundle = HORIZON_REFERENCES[task.id];
				expect(bundle).toBeDefined();
				if (!bundle) continue;

				const dir = mkdtempSync(join(tmpdir(), "pookie-hz-ref-"));
				try {
					writeFiles(dir, {
						...bundle.reference,
						"test/ref.test.ts": bundle.refTest,
					});
					const res = await task.grade(dir);
					expect(res.pass).toBe(true);
					expect(res.score).toBe(1);
					expect(res.qualityBreakdown).toEqual({
						core: 1,
						edge: 1,
						regression: 1,
						hygiene: 1,
					});
				} finally {
					rmSync(dir, { recursive: true, force: true });
				}
			}
		},
		{ timeout: 90_000 },
	);

	test("buildClaudeSandbox isolates HOME/configDir/MCP/settings cleanly for single and taken", () => {
		const workDir = mkdtempSync(join(tmpdir(), "pookie-iso-work-"));
		const dataDirSingle = mkdtempSync(join(tmpdir(), "pookie-iso-data1-"));
		const dataDirTaken = mkdtempSync(join(tmpdir(), "pookie-iso-data2-"));
		const single = buildClaudeSandbox({
			workDir,
			dataDir: dataDirSingle,
			cliJs: pookieCliJs(),
			arm: "single",
		});
		const taken = buildClaudeSandbox({
			workDir,
			dataDir: dataDirTaken,
			cliJs: pookieCliJs(),
			arm: "taken",
		});

		try {
			for (const sb of [single, taken]) {
				const idxSetting = sb.args.indexOf("--setting-sources");
				expect(idxSetting).toBeGreaterThanOrEqual(0);
				expect(sb.args[idxSetting + 1]).toBe("");
				expect(sb.args).toContain("--strict-mcp-config");
				expect(existsSync(join(sb.isoHome, "CLAUDE.md"))).toBe(false);
				expect(existsSync(join(sb.isoHome, "AGENTS.md"))).toBe(false);
				const claudeEntries = readdirSync(sb.configDir);
				expect(claudeEntries).not.toContain("CLAUDE.md");
				expect(claudeEntries).not.toContain("AGENTS.md");
				expect(claudeEntries).not.toContain("projects");
			}
			expect(single.args).toContain("--disable-slash-commands");
			expect(single.args[single.args.indexOf("--effort") + 1]).toBe("medium");
			expect(single.args).not.toContain("--append-system-prompt");
			expect(taken.args).toContain("--append-system-prompt");
			const singleMcpArg =
				single.args[single.args.indexOf("--mcp-config") + 1]!;
			const singleMcp = JSON.parse(singleMcpArg) as {
				mcpServers?: Record<string, unknown>;
			};
			expect(Object.keys(singleMcp.mcpServers ?? {})).toEqual([]);

			const takenMcp = JSON.parse(
				readFileSync(join(taken.configDir, "mcp.json"), "utf8"),
			) as {
				mcpServers?: Record<string, { env?: Record<string, string> }>;
			};
			expect(Object.keys(takenMcp.mcpServers ?? {})).toEqual(["messages"]);
			expect(takenMcp.mcpServers?.messages?.env?.POOKIE_TOOL_PACING).toBe("1");
			expect(takenMcp.mcpServers?.messages?.env?.POOKIE_REAL_HOME).toBeTruthy();
			expect(
				takenMcp.mcpServers?.messages?.env?.POOKIE_REQUIRE_LIVE_SIDE_B,
			).toBe("1");
			const claudeSettings = readFileSync(
				join(taken.configDir, "settings.json"),
				"utf8",
			);
			expect(claudeSettings).toContain("POOKIE_REAL_HOME=");
			expect(claudeSettings).toContain("POOKIE_REQUIRE_LIVE_SIDE_B=");
			expect(claudeSettings).toContain("POOKIE_DATA_DIR=");
			expect(claudeSettings).toContain("POOKIE_MODEL=");
			expect(claudeSettings).not.toMatch(/\bPOOKIE_MODE\b/);
		} finally {
			single.cleanup();
			taken.cleanup();
			rmSync(workDir, { recursive: true, force: true });
			rmSync(dataDirSingle, { recursive: true, force: true });
			rmSync(dataDirTaken, { recursive: true, force: true });
		}
	});

	test("parseClaudeStreamOutput counts toolCalls and ignores domain rate limit text on ok runs", () => {
		const okOut = [
			JSON.stringify({
				type: "system",
				subtype: "init",
				tools: ["Bash", "Edit"],
			}),
			JSON.stringify({
				type: "assistant",
				message: {
					content: [
						{ type: "tool_use", name: "Bash", input: { command: "bun test" } },
						{
							type: "tool_use",
							name: "Edit",
							input: { file_path: "src/rate.ts" },
						},
						{ type: "text", text: "Fixed rate limit check in mini-db" },
					],
				},
			}),
			JSON.stringify({
				type: "rate_limit_event",
				rate_limit_info: { status: "allowed" },
			}),
			JSON.stringify({
				type: "result",
				is_error: false,
				result: "All rate limit tests pass.",
				num_turns: 4,
				usage: {
					input_tokens: 100,
					output_tokens: 50,
					cache_read_input_tokens: 20,
				},
				total_cost_usd: 0.12,
			}),
		].join("\n");
		const parsedOk = parseClaudeStreamOutput(okOut, "", 0, 1234, false);
		expect(parsedOk.status).toBe("ok");
		expect(parsedOk.toolCalls).toBe(2);
		expect(parsedOk.turns).toBe(4);
		expect(parsedOk.totalTokens).toBe(150);

		const rejectedOut = [
			JSON.stringify({
				type: "rate_limit_event",
				rate_limit_info: { status: "rejected" },
			}),
			JSON.stringify({
				type: "result",
				is_error: true,
				result: "Rate limited",
			}),
		].join("\n");
		expect(parseClaudeStreamOutput(rejectedOut, "", 0, 500, false).status).toBe(
			"quota",
		);
		expect(
			parseClaudeStreamOutput(
				"",
				"Error: weekly usage limit reached",
				1,
				500,
				false,
			).status,
		).toBe("quota");
	});

	test("loadBaselineSingleTrials loads only matching single ok rows within repeats", () => {
		const tmp = mkdtempSync(join(tmpdir(), "pookie-base-test-"));
		const baselineFile = join(tmp, "results.jsonl");
		try {
			writeFileSync(
				baselineFile,
				[
					JSON.stringify({
						harness: "claude",
						model: "claude-sonnet-5-5",
						arm: "single",
						taskId: "horizon-medium-reactive-sheet",
						repeat: 1,
						runnerStatus: "ok",
						pass: true,
					}),
					JSON.stringify({
						harness: "claude",
						model: "claude-sonnet-5-5",
						arm: "taken",
						taskId: "horizon-medium-reactive-sheet",
						repeat: 1,
						runnerStatus: "ok",
						pass: false,
					}),
					JSON.stringify({
						harness: "claude",
						model: "claude-sonnet-5-5",
						arm: "single",
						taskId: "horizon-large-mini-db",
						repeat: 2,
						runnerStatus: "quota",
						pass: false,
					}),
					JSON.stringify({
						harness: "claude",
						model: "claude-sonnet-5-5",
						arm: "single",
						taskId: "horizon-short-window-dsl",
						repeat: 1,
						runnerStatus: "ok",
						pass: true,
					}),
					JSON.stringify({
						harness: "claude",
						model: "claude-sonnet-5-5",
						arm: "single",
						taskId: "horizon-large-mini-db",
						repeat: 3,
						runnerStatus: "ok",
						pass: true,
					}),
				].join("\n"),
			);
			const loaded = loadBaselineSingleTrials(
				baselineFile,
				[{ harness: "claude", model: "claude-sonnet-5-5" }],
				new Set(["horizon-medium-reactive-sheet", "horizon-large-mini-db"]),
				2,
			);
			expect(loaded.length).toBe(1);
			expect(loaded[0]!.taskId).toBe("horizon-medium-reactive-sheet");
			expect(loaded[0]!.arm).toBe("single");
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
	});

	test("buildCodexSandbox and buildAntigravitySandbox configure medium reasoning and inlined hook envs", () => {
		const dataDir = mkdtempSync(join(tmpdir(), "pookie-codex-data-"));
		const single = buildCodexSandbox({
			dataDir,
			cliJs: pookieCliJs(),
			arm: "single",
		});
		const taken = buildCodexSandbox({
			dataDir,
			cliJs: pookieCliJs(),
			arm: "taken",
		});
		const agy = buildAntigravitySandbox({
			dataDir,
			cliJs: pookieCliJs(),
			arm: "taken",
		});
		try {
			const singleToml = readFileSync(
				join(single.codexHome, "config.toml"),
				"utf8",
			);
			const takenToml = readFileSync(
				join(taken.codexHome, "config.toml"),
				"utf8",
			);
			expect(singleToml).toContain('model_reasoning_effort = "medium"');
			expect(takenToml).toContain('model_reasoning_effort = "medium"');
			expect(takenToml).not.toMatch(/\bPOOKIE_MODE\b/);

			const codexHooks = readFileSync(
				join(taken.codexHome, "hooks.json"),
				"utf8",
			);
			const agyHooks = readFileSync(
				join(
					agy.isoHome,
					".gemini",
					"config",
					"plugins",
					"pookie",
					"hooks.json",
				),
				"utf8",
			);
			for (const rawHooks of [codexHooks, agyHooks]) {
				expect(rawHooks).toContain("POOKIE_REAL_HOME=");
				expect(rawHooks).toContain("POOKIE_REQUIRE_LIVE_SIDE_B=");
				expect(rawHooks).toContain("POOKIE_DATA_DIR=");
				expect(rawHooks).toContain("POOKIE_MODEL=");
				expect(rawHooks).not.toMatch(/\bPOOKIE_MODE\b/);
			}
		} finally {
			single.cleanup();
			taken.cleanup();
			agy.cleanup();
			rmSync(dataDir, { recursive: true, force: true });
		}
	});

	test("smoke task starter fails grading and reference implementation passes", async () => {
		const task = SMOKE_TASKS[0]!;
		const dir = mkdtempSync(join(tmpdir(), "pookie-smoke-test-"));
		try {
			task.setup(dir);
			const starterRes = await task.grade(dir);
			expect(starterRes.pass).toBe(false);

			writeFiles(dir, { "src/cache.ts": SMOKE_LRU_TTL_REFERENCE_CACHE });
			const refRes = await task.grade(dir);
			expect(refRes.pass).toBe(true);
			expect(refRes.score).toBe(1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
