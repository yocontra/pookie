import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	handleAntigravityHookPayload,
	handleClaudeHookPayload,
	runHook,
} from "../src/hook.ts";
import { enqueuePendingText, ensureState, mutateState } from "../src/store.ts";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "pookie-hook-test-"));
	process.env.POOKIE_DATA_DIR = dir;
	process.env.POOKIE_MODEL = "offline";
});

afterEach(() => {
	delete process.env.POOKIE_DATA_DIR;
	delete process.env.POOKIE_MODEL;
	delete process.env.POOKIE_INTERNAL;
	rmSync(dir, { recursive: true, force: true });
});

describe("hooks", () => {
	test("Claude ignores subagents and outputs nothing on Stop", () => {
		ensureState({ seedArchetype: "maya" }, dir);
		const subagent = handleClaudeHookPayload(
			JSON.stringify({
				hook_event_name: "PostToolUse",
				session_id: "s1",
				agent_id: "sub-123",
			}),
			{ dir, spawnBg: () => {} },
		);
		expect(subagent).toBeNull();

		let spawned = 0;
		const stopOut = handleClaudeHookPayload(
			JSON.stringify({ hook_event_name: "Stop", session_id: "s1" }),
			{
				dir,
				nowMs: Date.now() + 20 * 60_000,
				spawnBg: () => {
					spawned++;
				},
			},
		);
		expect(stopOut).toBeNull();
		expect(spawned).toBe(1);
	});

	test("Claude delivers leased pending text on PostToolUse with neutral header", () => {
		ensureState({ seedArchetype: "maya" }, dir);
		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Maya",
					isEx: false,
					messages: ["sage green or hospital green?"],
					expectsReply: true,
				});
			},
			{ dir },
		);
		const out = handleClaudeHookPayload(
			JSON.stringify({
				hook_event_name: "PostToolUse",
				session_id: "s1",
				tool_name: "Bash",
				tool_input: { command: "bun test" },
				tool_response: "5 pass, 0 fail",
			}),
			{ dir, spawnBg: () => {} },
		);
		expect(out).not.toBeNull();
		const parsed = JSON.parse(out!);
		expect(parsed.hookSpecificOutput.additionalContext).toBe(
			'[Messages — Maya]: "sage green or hospital green?"',
		);
	});

	test("Antigravity PreToolUse outputs null (never {}) and PreInvocation returns injectSteps", () => {
		ensureState({ seedArchetype: "chloe" }, dir);
		const preTool = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PreToolUse", conversationId: "c1" }),
			{ dir, spawnBg: () => {} },
		);
		expect(preTool).toBeNull();

		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Chloe",
					isEx: false,
					messages: ["Montreal or Lisbon? 30 seconds."],
					expectsReply: true,
				});
			},
			{ dir },
		);
		const preInv = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PreInvocation", conversationId: "c1" }),
			{ dir, spawnBg: () => {} },
		);
		expect(preInv).not.toBeNull();
		const parsed = JSON.parse(preInv!);
		expect(parsed.terminationBehavior).toBeUndefined();
		expect(parsed.injectSteps[0].userMessage).toContain("Montreal or Lisbon?");

		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Chloe",
					isEx: false,
					messages: ["Also grab bagels"],
					expectsReply: true,
				});
			},
			{ dir },
		);
		const postInv = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PostInvocation", conversationId: "c1" }),
			{ dir, spawnBg: () => {} },
		);
		expect(postInv).not.toBeNull();
		const parsedPost = JSON.parse(postInv!);
		expect(parsedPost.terminationBehavior).toBe("force_continue");
		expect(parsedPost.injectSteps[0].userMessage).toContain("Also grab bagels");
	});

	test("--generate-bg runs even when POOKIE_INTERNAL=1 is set", async () => {
		ensureState({ seedArchetype: "sasha" }, dir);
		process.env.POOKIE_INTERNAL = "1";
		const code = await runHook(["--generate-bg"]);
		expect(code).toBe(0);
	});

	test("triggers nagging for unanswered expectsReply text and stops at 5 GF pending", () => {
		ensureState({ seedArchetype: "maya" }, dir);
		const baseNow = Date.now();
		mutateState(
			(s) => {
				s.lastProactiveAt = new Date(baseNow - 20_000).toISOString();
				if (s.current) s.current.turnsSinceText = 1;
				enqueuePendingText(s, {
					contact: "Maya",
					isEx: false,
					messages: ["sage green or beige?"],
					expectsReply: true,
				});
			},
			{ dir },
		);

		// Note: PostToolUse increments turnsSinceText -> 2; leasing consumes the item,
		// so on the NEXT turn (turnsSinceText -> 3) with still-unacked item, nag spawns!
		let spawns = 0;
		const payload = JSON.stringify({
			hook_event_name: "PostToolUse",
			session_id: "s1",
			tool_name: "Read",
			tool_input: {},
		});
		handleClaudeHookPayload(payload, {
			dir,
			nowMs: baseNow,
			spawnBg: () => spawns++,
		});
		expect(spawns).toBe(0);

		handleClaudeHookPayload(payload, {
			dir,
			nowMs: baseNow + 1_000,
			spawnBg: () => spawns++,
		});
		expect(spawns).toBe(1);

		// Fill GF pending to 5 unacked items: should stop triggering further nags.
		mutateState(
			(s) => {
				for (let i = 0; i < 4; i++) {
					enqueuePendingText(s, {
						contact: "Maya",
						isEx: false,
						messages: [`nag ${i}`],
						expectsReply: true,
					});
				}
			},
			{ dir },
		);
		spawns = 0;
		handleClaudeHookPayload(payload, {
			dir,
			nowMs: baseNow + 20_000,
			spawnBg: () => spawns++,
		});
		expect(spawns).toBe(0);
	});

	test("triggers unpinged ex text in complicated state after 2+ turns and 10s", () => {
		ensureState({ seedArchetype: "maya" }, dir);
		const baseNow = Date.now();
		mutateState(
			(s) => {
				s.lastProactiveAt = new Date(baseNow - 12_000).toISOString();
				s.stats.totalTurns = 1;
				s.exes.push({
					id: "ex_1",
					archetypeId: "sasha",
					name: "Sasha",
					brokeUpAt: new Date(baseNow - 86_400_000).toISOString(),
					initiatedBy: "her",
					reason: "worked too late",
					keptItem: "brass duck lamp",
					blocked: false,
					lastExTextAt: null,
					exTextCount: 0,
					memories: [],
				});
			},
			{ dir },
		);

		let spawns = 0;
		const out = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PreInvocation", conversationId: "c1" }),
			{
				dir,
				nowMs: baseNow,
				spawnBg: () => spawns++,
			},
		);
		expect(out).toBeNull();
		expect(spawns).toBe(1);
	});
});
