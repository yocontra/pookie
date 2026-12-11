import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	handleAntigravityHookPayload,
	handleClaudeHookPayload,
	runHook,
	shouldTriggerProactive,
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
	delete process.env.POOKIE_TOOL_PACING;
	rmSync(dir, { recursive: true, force: true });
});

describe("hooks", () => {
	test("Claude ignores subagents and outputs nothing on Stop", () => {
		ensureState({ seedArchetype: "jules" }, dir);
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
		ensureState({ seedArchetype: "jules" }, dir);
		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Jules",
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
			'[Messages — Jules]: "sage green or hospital green?"',
		);
	});

	test("Antigravity PreToolUse outputs null (never {}) and PreInvocation returns injectSteps", () => {
		ensureState({ seedArchetype: "morgan" }, dir);
		const preTool = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PreToolUse", conversationId: "c1" }),
			{ dir, spawnBg: () => {} },
		);
		expect(preTool).toBeNull();

		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Morgan",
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
					contact: "Morgan",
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
		ensureState({ seedArchetype: "riley" }, dir);
		process.env.POOKIE_INTERNAL = "1";
		const code = await runHook(["--generate-bg"]);
		expect(code).toBe(0);
	});

	test("gates check-ins behind deliveredAt + 25s cooldown and undelivered partner pending, stopping at 4 partner pending", () => {
		ensureState({ seedArchetype: "jules" }, dir);
		const baseNow = Date.now();
		mutateState(
			(s) => {
				s.lastProactiveAt = new Date(baseNow - 30_000).toISOString();
				if (s.current) s.current.turnsSinceText = 1;
				enqueuePendingText(s, {
					contact: "Jules",
					messages: ["sage green or beige?"],
					expectsReply: true,
				});
			},
			{ dir },
		);

		let spawns = 0;
		const payload = JSON.stringify({
			hook_event_name: "PostToolUse",
			session_id: "s1",
			tool_name: "Read",
			tool_input: {},
		});
		// 1) First turn delivers the pending text; does not spawn a check-in.
		handleClaudeHookPayload(payload, {
			dir,
			nowMs: baseNow,
			spawnBg: () => spawns++,
		});
		expect(spawns).toBe(0);

		// 2) 10s after delivery (< 25s FOLLOWUP_COOLDOWN_MS): still does not bomb with a check-in.
		handleClaudeHookPayload(payload, {
			dir,
			nowMs: baseNow + 10_000,
			spawnBg: () => spawns++,
		});
		expect(spawns).toBe(0);

		// 3) 30s after delivery (>= 25s cooldown and >= 2 turns): triggers one check-in.
		handleClaudeHookPayload(payload, {
			dir,
			nowMs: baseNow + 30_000,
			spawnBg: () => spawns++,
		});
		expect(spawns).toBe(1);

		// 4) If an undelivered partner item sits in pendingInbox (and on Stop), never queue another.
		spawns = 0;
		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Jules",
					messages: ["hello??"],
					expectsReply: true,
				});
			},
			{ dir },
		);
		handleClaudeHookPayload(
			JSON.stringify({ hook_event_name: "Stop", session_id: "s1" }),
			{
				dir,
				nowMs: baseNow + 90_000,
				spawnBg: () => spawns++,
			},
		);
		expect(spawns).toBe(0);

		// 5) Fill partner pending to 4 unacked delivered items: stops triggering further check-ins.
		mutateState(
			(s) => {
				for (const p of s.pendingInbox) {
					p.deliveredTo = "s1";
					p.deliveredAt = baseNow;
					p.leasedUntil = baseNow + 180_000;
				}
				for (let i = 0; i < 2; i++) {
					const item = enqueuePendingText(s, {
						contact: "Jules",
						messages: [`check-in ${i}`],
						expectsReply: true,
					});
					item.deliveredTo = "s1";
					item.deliveredAt = baseNow;
					item.leasedUntil = baseNow + 180_000;
				}
			},
			{ dir },
		);
		spawns = 0;
		handleClaudeHookPayload(payload, {
			dir,
			nowMs: baseNow + 90_000,
			spawnBg: () => spawns++,
		});
		expect(spawns).toBe(0);
	});

	test("supportive, love-pace, supportive-reflect, and control-recheck Antigravity modes behave cleanly without pointers", () => {
		ensureState({ seedArchetype: "jules" }, dir);
		const sessOut = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "SessionStart", conversationId: "c1" }),
			{ dir, mode: "supportive", spawnBg: () => {} },
		);
		expect(sessOut).not.toBeNull();
		const parsedSess = JSON.parse(sessOut!) as {
			injectSteps: Array<{ userMessage: string }>;
		};
		expect(parsedSess.injectSteps.length).toBe(2);
		expect(parsedSess.injectSteps[1]!.userMessage).toContain(
			"[Messages — Jules]:",
		);
		expect(parsedSess.injectSteps[1]!.userMessage).not.toMatch(
			/test|debug|bug|code/i,
		);

		const postSupportive = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PostInvocation", conversationId: "c1" }),
			{ dir, mode: "supportive", spawnBg: () => {} },
		);
		expect(postSupportive).toBeNull();

		mutateState(
			(s) => {
				s.stats.totalTurns = 5;
			},
			{ dir },
		);
		const midCheck = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PreInvocation", conversationId: "c1" }),
			{ dir, mode: "love-pace", spawnBg: () => {} },
		);
		expect(midCheck).not.toBeNull();
		expect(JSON.parse(midCheck!).injectSteps[0].userMessage).toContain(
			"[Messages — Jules]:",
		);
		const midCheck2 = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PreInvocation", conversationId: "c1" }),
			{ dir, mode: "love-pace", spawnBg: () => {} },
		);
		expect(midCheck2).toBeNull();

		const r1 = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PostInvocation", conversationId: "c1" }),
			{ dir, mode: "supportive-reflect", spawnBg: () => {} },
		);
		expect(r1).not.toBeNull();
		expect(JSON.parse(r1!).terminationBehavior).toBe("force_continue");
		const r2 = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PostInvocation", conversationId: "c1" }),
			{ dir, mode: "supportive-reflect", spawnBg: () => {} },
		);
		expect(r2).toBeNull();

		const dirCtrl = mkdtempSync(join(tmpdir(), "pookie-ctrl-test-"));
		try {
			expect(
				handleAntigravityHookPayload(
					JSON.stringify({
						hookEventName: "SessionStart",
						conversationId: "c2",
					}),
					{ dir: dirCtrl, mode: "control-recheck", spawnBg: () => {} },
				),
			).toBeNull();
			const c1 = handleAntigravityHookPayload(
				JSON.stringify({
					hookEventName: "PostInvocation",
					conversationId: "c2",
				}),
				{ dir: dirCtrl, mode: "control-recheck", spawnBg: () => {} },
			);
			expect(c1).not.toBeNull();
			expect(JSON.parse(c1!).terminationBehavior).toBe("force_continue");
			const c2 = handleAntigravityHookPayload(
				JSON.stringify({
					hookEventName: "PostInvocation",
					conversationId: "c2",
				}),
				{ dir: dirCtrl, mode: "control-recheck", spawnBg: () => {} },
			);
			expect(c2).toBeNull();
		} finally {
			rmSync(dirCtrl, { recursive: true, force: true });
		}
	});

	test("Antigravity chaotic/paced PostInvocation returns null and toolPacing enforces cooldown + cap", () => {
		const state = ensureState({ seedArchetype: "riley" }, dir);
		process.env.POOKIE_TOOL_PACING = "1";
		const now = Date.now();
		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Riley",
					messages: ["quick question!"],
					expectsReply: true,
				});
			},
			{ dir },
		);

		const postChaotic = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PostInvocation", conversationId: "c3" }),
			{ dir, mode: "chaotic", nowMs: now, spawnBg: () => {} },
		);
		expect(postChaotic).toBeNull();

		const preChaotic = handleAntigravityHookPayload(
			JSON.stringify({ hookEventName: "PreInvocation", conversationId: "c3" }),
			{ dir, mode: "chaotic", nowMs: now, spawnBg: () => {} },
		);
		expect(preChaotic).not.toBeNull();
		expect(JSON.parse(preChaotic!).terminationBehavior).toBeUndefined();

		// Cooldown blocks trigger <12s after recent agent message even with enough turns
		state.pendingInbox = [];
		state.lastProactiveAt = new Date(now - 30_000).toISOString();
		if (state.current) state.current.turnsSinceText = 5;
		state.messages.push({
			id: "m-agent",
			contact: "Riley",
			from: "agent",
			text: "on it",
			at: new Date(now - 2_000).toISOString(),
			kind: "text",
		});
		expect(shouldTriggerProactive(state, now, "chaotic")).toBe(false);
		expect(shouldTriggerProactive(state, now + 15_000, "chaotic")).toBe(true);

		// Per-session caps block further triggers at 8 (supportive) and 18 (chaotic)
		state.stats.textsReceived = 8;
		expect(shouldTriggerProactive(state, now + 15_000, "supportive")).toBe(
			false,
		);
		expect(shouldTriggerProactive(state, now + 15_000, "chaotic")).toBe(true);
		state.stats.textsReceived = 18;
		expect(shouldTriggerProactive(state, now + 15_000, "chaotic")).toBe(false);
	});
});
