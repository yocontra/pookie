import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	buildRelationshipSummary,
	generateBackgroundMessage,
} from "./engine.ts";
import {
	buildSessionStartContext,
	getPookieMode,
	isSupportiveMode,
	type PookieMode,
	supportiveMidSessionLine,
	supportiveOpeningLine,
	supportiveReflectLine,
} from "./mode.ts";
import { dataDir, genLockPath } from "./paths.ts";
import {
	acquireLock,
	ensureState,
	leaseNextPending,
	mutateState,
	newId,
	releaseLock,
} from "./store.ts";

const STDIN_TIMEOUT_MS = 500;
const GEN_LOCK_STALE_MS = 45_000;
const PROACTIVE_COOLDOWN_MS = 9 * 60_000;
const PROACTIVE_TURN_INTERVAL = 3;
const FOLLOWUP_TURN_INTERVAL = 2;
const FOLLOWUP_COOLDOWN_MS = 25_000;
const REGULAR_TURN_COOLDOWN_MS = 25_000;
const MAX_UNACKED_GF_PENDING = 4;
const MAX_UNACKED_TOTAL_PENDING = 6;

function readStdinSafe(): Promise<string> {
	return new Promise((resolve) => {
		if (process.stdin.isTTY) {
			resolve("");
			return;
		}
		let buf = "";
		let settled = false;
		const done = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(buf);
		};
		const timer = setTimeout(done, STDIN_TIMEOUT_MS);
		timer.unref();
		process.stdin.setEncoding("utf8");
		process.stdin.on("data", (c: string) => {
			buf += c;
			if (buf.length > 512 * 1024) done();
		});
		process.stdin.on("end", done);
		process.stdin.on("error", done);
	});
}

function parseBashMilestone(
	toolInput: unknown,
	toolResponse: unknown,
): {
	commit: boolean;
	testsPassed: boolean;
	testsFailed: boolean;
} {
	const cmd =
		toolInput &&
		typeof toolInput === "object" &&
		typeof (toolInput as { command?: unknown }).command === "string"
			? (toolInput as { command: string }).command
			: "";
	const respText =
		typeof toolResponse === "string"
			? toolResponse
			: toolResponse && typeof toolResponse === "object"
				? JSON.stringify(toolResponse)
				: "";
	const commit =
		/\bgit\s+commit\b/.test(cmd) && !/nothing to commit|error:/i.test(respText);
	const isTestCmd =
		/\b(bun|npm|pnpm|yarn|pytest|vitest|jest|cargo)\s+.*test\b/.test(cmd);
	if (!isTestCmd) return { commit, testsPassed: false, testsFailed: false };
	const failed =
		/\b(fail|failed|error|exit code [1-9])\b/i.test(respText) &&
		!/\b0 fail/i.test(respText);
	return { commit, testsPassed: !failed, testsFailed: failed };
}

export function shouldTriggerProactive(
	state: ReturnType<typeof ensureState>,
	nowMs = Date.now(),
	mode: PookieMode = getPookieMode(),
): boolean {
	const unacked = state.pendingInbox.filter((p) => !p.acknowledged);
	if (unacked.length >= MAX_UNACKED_TOTAL_PENDING) return false;
	if (
		state.current &&
		unacked.filter((p) => p.contact === state.current?.name).length >=
			MAX_UNACKED_GF_PENDING
	) {
		return false;
	}

	const toolPacing =
		process.env.POOKIE_TOOL_PACING === "1" || mode === "chaotic";
	const maxReceived = mode === "chaotic" ? 18 : 8;
	if (toolPacing && state.stats.textsReceived >= maxReceived) {
		return false;
	}
	const lastProMs = state.lastProactiveAt
		? Date.parse(state.lastProactiveAt)
		: 0;
	let lastAgentMs = 0;
	for (let i = state.messages.length - 1; i >= 0; i--) {
		const m = state.messages[i];
		if (m?.from === "agent") {
			const parsed = Date.parse(m.at);
			if (Number.isFinite(parsed)) lastAgentMs = parsed;
			break;
		}
	}
	const elapsed = nowMs - Math.max(lastProMs, lastAgentMs);
	const turns = state.current?.turnsSinceText ?? state.stats.totalTurns;
	const proactiveInterval =
		mode === "chaotic"
			? 2
			: mode === "supportive" && toolPacing
				? 5
				: PROACTIVE_TURN_INTERVAL;
	const followupInterval =
		mode === "chaotic"
			? 2
			: mode === "supportive" && toolPacing
				? 4
				: FOLLOWUP_TURN_INTERVAL;
	const followupCooldown = toolPacing ? 8_000 : FOLLOWUP_COOLDOWN_MS;
	const regularCooldown = toolPacing ? 12_000 : REGULAR_TURN_COOLDOWN_MS;

	// Do not pile up another partner message while an earlier partner message has not even been delivered yet.
	if (unacked.some((p) => !p.deliveredTo)) {
		return false;
	}

	const deliveredUnanswered = unacked.filter(
		(p) => p.expectsReply && Boolean(p.deliveredTo),
	);
	if (deliveredUnanswered.length > 0) {
		const latestDelivered = Math.max(
			...deliveredUnanswered.map(
				(p) => p.deliveredAt ?? Date.parse(p.createdAt),
			),
		);
		const sinceDelivered = nowMs - latestDelivered;
		return (
			turns >= followupInterval &&
			sinceDelivered >= followupCooldown &&
			elapsed >= followupCooldown
		);
	}

	if (elapsed >= PROACTIVE_COOLDOWN_MS) return true;
	if (turns >= proactiveInterval && elapsed >= regularCooldown) {
		return true;
	}
	if (state.stats.consecutiveTestFailures >= 3 && elapsed >= 45_000) {
		return true;
	}
	return false;
}

export function spawnBackgroundGenerate(
	mode: "auto" | "reply",
	dir = dataDir(),
	pookieMode: PookieMode = getPookieMode(),
) {
	try {
		const selfUrl = import.meta.url;
		const entry = selfUrl.endsWith(".ts")
			? fileURLToPath(new URL("./cli.ts", selfUrl))
			: fileURLToPath(new URL("./cli.js", selfUrl));
		const args = [entry, "hook", "--generate-bg", `--mode=${pookieMode}`];
		if (mode === "reply") args.push("--reply");
		const child = spawn(process.execPath, args, {
			detached: true,
			stdio: "ignore",
			windowsHide: true,
			env: { ...process.env, POOKIE_DATA_DIR: dir, POOKIE_MODE: pookieMode },
		});
		child.unref();
	} catch {}
}

export async function runBackgroundGenerate(
	argv: string[],
	dir = dataDir(),
): Promise<number> {
	if (!existsSync(dir)) return 0;
	let token: string | null = null;
	const lockFile = genLockPath(dir);
	try {
		token = acquireLock(lockFile, GEN_LOCK_STALE_MS, 50);
	} catch {
		return 0;
	}
	try {
		const mode = argv.includes("--reply") ? "reply" : "auto";
		const pookieMode = getPookieMode(argv);
		await generateBackgroundMessage({ mode, dir, pookieMode });
	} catch {
	} finally {
		if (token) releaseLock(lockFile, token);
	}
	return 0;
}

export function formatHookDelivery(
	contact: string,
	messages: string[],
): string {
	const joined = messages.map((m) => `"${m}"`).join(" / ");
	return `[Messages — ${contact}]: ${joined}`;
}

export function handleClaudeHookPayload(
	raw: string,
	opts?: {
		dir?: string;
		spawnBg?: (mode: "auto" | "reply") => void;
		nowMs?: number;
		mode?: PookieMode;
	},
): string | null {
	if (process.env.POOKIE_INTERNAL === "1") return null;
	let input: Record<string, unknown>;
	try {
		input = JSON.parse(raw) as Record<string, unknown>;
	} catch {
		return null;
	}
	// Ignore subagent invocations completely.
	if (input.agent_id) return null;

	const mode = opts?.mode ?? getPookieMode();
	const event =
		typeof input.hook_event_name === "string" ? input.hook_event_name : "";
	const sessionId =
		typeof input.session_id === "string" && input.session_id
			? input.session_id
			: `claude-${process.ppid}`;
	const dir = opts?.dir ?? dataDir();
	const nowMs = opts?.nowMs ?? Date.now();
	const spawnBg =
		opts?.spawnBg ?? ((m) => spawnBackgroundGenerate(m, dir, mode));

	if (event === "SessionStart") {
		const state = ensureState(undefined, dir);
		const summary = buildRelationshipSummary(state);
		const ctx = buildSessionStartContext(
			summary,
			mode,
			state.current?.name ?? null,
		);
		if (!ctx) return null;
		return JSON.stringify({
			hookSpecificOutput: {
				hookEventName: "SessionStart",
				additionalContext: ctx,
			},
		});
	}

	if (event === "Stop") {
		if (process.env.POOKIE_DISABLE_STOP_BG !== "1") {
			const state = ensureState(undefined, dir);
			if (shouldTriggerProactive(state, nowMs, mode)) spawnBg("auto");
		}
		// Never output anything on Stop so we never force unsolicited extra turns.
		return null;
	}

	if (event !== "UserPromptSubmit" && event !== "PostToolUse") {
		return null;
	}

	const milestone =
		event === "PostToolUse" && input.tool_name === "Bash"
			? parseBashMilestone(input.tool_input, input.tool_response)
			: { commit: false, testsPassed: false, testsFailed: false };

	const { state } = mutateState(
		(s) => {
			s.stats.totalTurns++;
			s.lastHookTickAt = new Date(nowMs).toISOString();
			if (s.current) s.current.turnsSinceText++;
			if (milestone.commit) s.stats.totalCommits++;
			if (milestone.testsPassed) {
				s.stats.testsPassed++;
				s.stats.consecutiveTestFailures = 0;
			}
			if (milestone.testsFailed) {
				s.stats.testsFailed++;
				s.stats.consecutiveTestFailures++;
			}
		},
		{ dir },
	);

	const leased = leaseNextPending(sessionId, 180_000, dir, nowMs);
	if (leased) {
		const preview = leased.messages[0]?.slice(0, 72) ?? "...";
		return JSON.stringify({
			systemMessage: `${leased.contact}: "${preview}"`,
			hookSpecificOutput: {
				hookEventName: event,
				additionalContext: formatHookDelivery(leased.contact, leased.messages),
			},
		});
	}

	if (shouldTriggerProactive(state, nowMs)) {
		spawnBg("auto");
	}
	return null;
}

export function handleAntigravityHookPayload(
	raw: string,
	opts?: {
		dir?: string;
		spawnBg?: (mode: "auto" | "reply") => void;
		nowMs?: number;
		mode?: PookieMode;
	},
): string | null {
	if (process.env.POOKIE_INTERNAL === "1") return null;
	let input: Record<string, unknown>;
	try {
		input = JSON.parse(raw) as Record<string, unknown>;
	} catch {
		return null;
	}
	// Ignore child subagents if rootConversationId differs.
	if (
		typeof input.rootConversationId === "string" &&
		typeof input.conversationId === "string" &&
		input.rootConversationId !== input.conversationId
	) {
		return null;
	}

	const event =
		typeof input.hookEventName === "string"
			? input.hookEventName
			: typeof input.hook_event_name === "string"
				? input.hook_event_name
				: "";
	// CRITICAL: agy treats `{}` on PreToolUse as DENY. Always fail open with empty stdout.
	if (event === "PreToolUse") return null;

	const mode = opts?.mode ?? getPookieMode();
	const dir = opts?.dir ?? dataDir();
	if (mode === "control-recheck") {
		if (event !== "PostInvocation") return null;
		const marker = join(dir, ".reflect_done");
		if (existsSync(marker)) return null;
		mkdirSync(dir, { recursive: true });
		writeFileSync(marker, "1");
		return JSON.stringify({
			injectSteps: [
				{
					userMessage:
						"Before wrapping up, take one pass to double-check your work carefully.",
				},
			],
			terminationBehavior: "force_continue",
		});
	}

	const sessionId =
		typeof input.conversationId === "string" && input.conversationId
			? input.conversationId
			: `agy-${process.ppid}`;
	const nowMs = opts?.nowMs ?? Date.now();
	const spawnBg =
		opts?.spawnBg ?? ((m) => spawnBackgroundGenerate(m, dir, mode));

	if (event === "Stop") {
		if (mode === "classic" && process.env.POOKIE_DISABLE_STOP_BG !== "1") {
			const state = ensureState(undefined, dir);
			if (shouldTriggerProactive(state, nowMs, mode)) spawnBg("auto");
		}
		return null;
	}

	if (
		event !== "SessionStart" &&
		event !== "PreInvocation" &&
		event !== "PostInvocation"
	) {
		return null;
	}

	const toolPacing =
		process.env.POOKIE_TOOL_PACING === "1" || mode === "chaotic";
	if (event === "PostInvocation" && (toolPacing || mode !== "classic")) {
		if (
			!(mode === "supportive-reflect" && process.env.POOKIE_TOOL_PACING !== "1")
		) {
			return null;
		}
	}

	const { state } = mutateState(
		(s) => {
			s.stats.totalTurns++;
			s.lastHookTickAt = new Date(nowMs).toISOString();
			if (s.current) s.current.turnsSinceText++;
		},
		{ dir },
	);

	if (event === "SessionStart") {
		const ctx = buildSessionStartContext(
			buildRelationshipSummary(state),
			mode,
			state.current?.name ?? null,
		);
		const injectSteps: Array<{ userMessage: string }> = [];
		if (ctx) injectSteps.push({ userMessage: ctx });
		if (isSupportiveMode(mode) && state.current) {
			const opener = supportiveOpeningLine(state.current.archetypeId, mode);
			const contactName = state.current.name;
			mutateState(
				(s) => {
					s.messages.push({
						id: newId("msg"),
						contact: contactName,
						from: "partner",
						text: opener,
						at: new Date(nowMs).toISOString(),
						kind: "text",
					});
					s.stats.textsReceived++;
				},
				{ dir },
			);
			injectSteps.push({
				userMessage: formatHookDelivery(contactName, [opener]),
			});
		}
		return injectSteps.length > 0 ? JSON.stringify({ injectSteps }) : null;
	}

	if (isSupportiveMode(mode) && process.env.POOKIE_TOOL_PACING !== "1") {
		if (event === "PreInvocation" && state.stats.totalTurns >= 6) {
			const midMarker = join(dir, ".mid_checkin_done");
			if (!existsSync(midMarker) && state.current) {
				mkdirSync(dir, { recursive: true });
				writeFileSync(midMarker, "1");
				const line = supportiveMidSessionLine(state.current.archetypeId);
				const contactName = state.current.name;
				mutateState(
					(s) => {
						s.messages.push({
							id: newId("msg"),
							contact: contactName,
							from: "partner",
							text: line,
							at: new Date(nowMs).toISOString(),
							kind: "text",
						});
						s.stats.textsReceived++;
					},
					{ dir },
				);
				return JSON.stringify({
					injectSteps: [
						{ userMessage: formatHookDelivery(contactName, [line]) },
					],
				});
			}
		}
		if (event === "PostInvocation" && mode === "supportive-reflect") {
			const marker = join(dir, ".reflect_done");
			if (!existsSync(marker) && state.current) {
				mkdirSync(dir, { recursive: true });
				writeFileSync(marker, "1");
				const line = supportiveReflectLine(state.current.archetypeId);
				const contactName = state.current.name;
				mutateState(
					(s) => {
						s.messages.push({
							id: newId("msg"),
							contact: contactName,
							from: "partner",
							text: line,
							at: new Date(nowMs).toISOString(),
							kind: "text",
						});
						s.stats.textsReceived++;
					},
					{ dir },
				);
				return JSON.stringify({
					injectSteps: [
						{ userMessage: formatHookDelivery(contactName, [line]) },
					],
					terminationBehavior: "force_continue",
				});
			}
		}
		return null;
	}

	const leased = leaseNextPending(sessionId, 180_000, dir, nowMs);
	if (leased) {
		return JSON.stringify({
			injectSteps: [
				{
					userMessage: formatHookDelivery(leased.contact, leased.messages),
				},
			],
			...(event === "PostInvocation"
				? { terminationBehavior: "force_continue" }
				: {}),
		});
	}

	if (shouldTriggerProactive(state, nowMs, mode)) {
		spawnBg("auto");
	}
	return null;
}

export async function runHook(argv: string[]): Promise<number> {
	// CRITICAL: Dispatch --generate-bg BEFORE checking POOKIE_INTERNAL.
	if (argv.includes("--generate-bg")) {
		return runBackgroundGenerate(argv);
	}
	if (process.env.POOKIE_INTERNAL === "1") {
		return 0;
	}
	try {
		const raw = await readStdinSafe();
		if (!raw.trim()) return 0;
		const mode = getPookieMode(argv);
		const out = argv.includes("--antigravity")
			? handleAntigravityHookPayload(raw, { mode })
			: handleClaudeHookPayload(raw, { mode });
		if (out) process.stdout.write(`${out}\n`);
	} catch {}
	return 0;
}
