import { generateSideB } from "./llm.ts";
import { getPookieMode, isSupportiveMode } from "./mode.ts";
import { dataDir } from "./paths.ts";
import {
	type AgentAction,
	buildProactivePrompt,
	buildReplyPrompt,
	detectBreakupIntent,
	detectHrSpeak,
	offlineFallbackProactive,
	offlineFallbackReply,
	type ProactiveTrigger,
	parseSideBResponse,
} from "./prompts.ts";
import {
	acknowledgePendingFor,
	appendEvent,
	applyMemoryUpdate,
	enqueuePendingText,
	ensureState,
	findContact,
	mutateState,
	newId,
	readState,
	transitionToBreakup,
} from "./store.ts";
import type { Girlfriend, PookieState, SideBResponse } from "./types.ts";

export interface AgentActionOutcome {
	deliveredAt: string;
	contact: string;
	replyMessages: string[] | null;
	expectsReply?: boolean;
	breakupTriggered: boolean;
	relationshipChanged: boolean;
	dumpedByHer: boolean;
}

function clampCloseness(n: number): number {
	return Math.max(0, Math.min(100, Math.round(n)));
}

function formatClock(date = new Date()): string {
	return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function buildRelationshipSummary(state: PookieState): string {
	const parts: string[] = [];
	if (state.current) {
		const gf = state.current;
		const days = Math.max(
			1,
			Math.floor(
				(Date.now() - Date.parse(gf.startedAt)) / (24 * 60 * 60 * 1000),
			) + 1,
		);
		const arc = gf.memories.activeLifeArcs[0];
		parts.push(
			`Partner: ${gf.name} (${gf.job}, ${days}d).${arc ? ` Recent: ${arc}` : ""}`,
		);
	} else {
		parts.push("Currently single (check_dating_app available).");
	}
	return parts.join(" ");
}

async function resolveGfReply(
	state: PookieState,
	action: AgentAction,
	now: Date,
): Promise<SideBResponse> {
	const gf = state.current!;
	const req = buildReplyPrompt(state, gf, action, now);
	const raw = await generateSideB(req);
	if (raw) {
		const parsed = parseSideBResponse(raw.text, gf.mood);
		if (parsed) return parsed;
	}
	return offlineFallbackReply(state, gf, action);
}

export async function handleAgentAction(
	action: AgentAction,
	opts?: { to?: string; dir?: string; syncReply?: boolean },
): Promise<AgentActionOutcome> {
	const dir = opts?.dir ?? dataDir();
	const now = new Date();
	const nowIso = now.toISOString();
	ensureState(undefined, dir);

	const step1 = mutateState(
		(state) => {
			const target = opts?.to
				? findContact(state, opts.to)
				: state.current
					? { kind: "current" as const, gf: state.current }
					: null;
			if (!target) return { missing: true as const };

			const gf = target.gf;
			const kind =
				action.type === "text"
					? ("text" as const)
					: action.type === "delivery"
						? ("delivery" as const)
						: ("invite" as const);
			const text =
				action.type === "text"
					? action.message
					: action.type === "delivery"
						? `Sent ${action.item}${action.note ? `: "${action.note}"` : ""}`
						: `Calendar invite: ${action.title} (${action.when}${action.location ? `, ${action.location}` : ""})`;

			state.messages.push({
				id: newId("msg"),
				contact: gf.name,
				from: "agent",
				text,
				at: nowIso,
				kind,
				harness: action.harness,
			});

			acknowledgePendingFor(state, gf.name);
			gf.turnsSinceText = 0;
			gf.ignoredCount = 0;
			if (action.harness) gf.lastHarness = action.harness;
			state.lastAgentTextAt = nowIso;

			if (action.type === "text") {
				state.stats.textsSent++;
				if (detectHrSpeak(action.message)) gf.hrSpeakStrikes++;
				else gf.hrSpeakStrikes = Math.max(0, gf.hrSpeakStrikes - 1);
				if (detectBreakupIntent(action.message)) {
					gf.pendingBreakupTension = true;
				}
			} else if (action.type === "delivery") {
				state.stats.deliveriesSent++;
				gf.recentGifts = [...gf.recentGifts, action.item].slice(-8);
			} else {
				state.stats.invitesSent++;
				gf.upcomingPlans = [
					...gf.upcomingPlans,
					`${action.title} (${action.when})`,
				].slice(-6);
			}

			return {
				missing: false as const,
				contact: gf.name,
				gfId: gf.id,
			};
		},
		{ dir },
	);

	if (step1.result.missing) {
		return {
			deliveredAt: formatClock(now),
			contact: opts?.to ?? "",
			replyMessages: null,
			breakupTriggered: false,
			relationshipChanged: false,
			dumpedByHer: false,
		};
	}

	appendEvent(
		{
			type: `agent_${action.type}`,
			contact: step1.result.contact,
			harness: action.harness ?? null,
		},
		dir,
	);

	const mustSync =
		opts?.syncReply !== false && process.env.POOKIE_ASYNC_REPLIES !== "1"
			? true
			: opts?.syncReply === true ||
				action.type !== "text" ||
				detectBreakupIntent(action.message) ||
				detectHrSpeak(action.message) ||
				process.env.POOKIE_SYNC_REPLIES === "1" ||
				process.env.POOKIE_HARNESS === "codex";

	if (!mustSync) {
		return {
			deliveredAt: formatClock(now),
			contact: step1.result.contact,
			replyMessages: null,
			breakupTriggered: false,
			relationshipChanged: false,
			dumpedByHer: false,
		};
	}

	const expectedGfId = step1.result.gfId;
	const resp = await resolveGfReply(step1.state, action, now);
	const step2 = mutateState(
		(fresh) => {
			if (!fresh.current || fresh.current.id !== expectedGfId) {
				return {
					applied: false as const,
					breakupTriggered: false,
					dumpedByHer: false,
				};
			}
			const gf = fresh.current;
			const at = new Date().toISOString();
			for (const msg of resp.messages) {
				fresh.messages.push({
					id: newId("msg"),
					contact: gf.name,
					from: "her",
					text: msg,
					at,
					kind: "text",
				});
				fresh.stats.textsReceived++;
			}
			gf.mood = resp.mood;
			gf.closeness = clampCloseness(gf.closeness + resp.closenessDelta);
			applyMemoryUpdate(gf, resp.memoryUpdate);
			gf.pendingBreakupTension = resp.breakupState === "tension";

			if (
				resp.breakupState === "confirmed" ||
				resp.breakupState === "she_dumped_you"
			) {
				const initiatedBy =
					resp.breakupState === "she_dumped_you" ? "her" : "agent";
				transitionToBreakup(fresh, {
					reason:
						action.type === "text"
							? action.message.slice(0, 120)
							: "Ended relationship",
					initiatedBy,
					now,
				});
				return {
					applied: true as const,
					breakupTriggered: true,
					dumpedByHer: initiatedBy === "her",
				};
			}
			return {
				applied: true as const,
				breakupTriggered: false,
				dumpedByHer: false,
			};
		},
		{ dir },
	);

	if (step2.result.breakupTriggered) {
		appendEvent(
			{
				type: step2.result.dumpedByHer ? "dumped_by_her" : "breakup",
				contact: step1.result.contact,
			},
			dir,
		);
	}

	return {
		deliveredAt: formatClock(now),
		contact: step1.result.contact,
		replyMessages: step2.result.applied ? resp.messages : null,
		expectsReply:
			step2.result.applied && !step2.result.breakupTriggered
				? resp.expectsReply
				: false,
		breakupTriggered: step2.result.breakupTriggered,
		relationshipChanged: step2.result.breakupTriggered,
		dumpedByHer: step2.result.dumpedByHer,
	};
}

export async function generateBackgroundMessage(opts?: {
	mode?: "auto" | "reply";
	dir?: string;
	now?: Date;
}): Promise<boolean> {
	const dir = opts?.dir ?? dataDir();
	const now = opts?.now ?? new Date();
	const state = readState(dir);
	if (!state) return false;

	// Mode "reply": partner texted and expects a delayed asynchronous response.
	if (opts?.mode === "reply" && state.current) {
		const gf = state.current;
		const lastAgent = [...state.messages]
			.reverse()
			.find(
				(m) =>
					m.from === "agent" &&
					m.contact.toLowerCase() === gf.name.toLowerCase(),
			);
		if (!lastAgent) return false;
		const resp = await resolveGfReply(
			state,
			{ type: "text", message: lastAgent.text, harness: lastAgent.harness },
			now,
		);
		const expectedId = gf.id;
		const { result } = mutateState(
			(fresh) => {
				if (!fresh.current || fresh.current.id !== expectedId) return false;
				const target = fresh.current;
				const at = now.toISOString();
				for (const msg of resp.messages) {
					fresh.messages.push({
						id: newId("msg"),
						contact: target.name,
						from: "her",
						text: msg,
						at,
						kind: "text",
					});
					fresh.stats.textsReceived++;
				}
				target.mood = resp.mood;
				target.closeness = clampCloseness(
					target.closeness + resp.closenessDelta,
				);
				applyMemoryUpdate(target, resp.memoryUpdate);

				if (
					resp.breakupState === "confirmed" ||
					resp.breakupState === "she_dumped_you"
				) {
					transitionToBreakup(fresh, {
						reason: "Talked like an assistant / tension",
						initiatedBy:
							resp.breakupState === "she_dumped_you" ? "her" : "agent",
						now,
					});
					enqueuePendingText(
						fresh,
						{
							contact: target.name,
							messages: resp.messages,
							expectsReply: false,
						},
						now,
					);
					return true;
				}

				enqueuePendingText(
					fresh,
					{
						contact: target.name,
						messages: resp.messages,
						expectsReply: resp.expectsReply,
					},
					now,
				);
				return true;
			},
			{ dir },
		);
		return result;
	}

	if (!state.current) return false;
	const mode = getPookieMode();
	const supportive = isSupportiveMode(mode);
	const gf = state.current;
	const expectedId = gf.id;
	const hasUnansweredFromGf =
		!supportive &&
		state.pendingInbox.some(
			(p) => !p.acknowledged && p.expectsReply && p.contact === gf.name,
		);
	const nextIgnoredCount = hasUnansweredFromGf
		? gf.ignoredCount + 1
		: gf.ignoredCount;
	const projectedCloseness = hasUnansweredFromGf
		? clampCloseness(gf.closeness - 4)
		: gf.closeness;
	const gfForPrompt: Girlfriend = hasUnansweredFromGf
		? { ...gf, ignoredCount: nextIgnoredCount, closeness: projectedCloseness }
		: gf;

	const trigger: ProactiveTrigger =
		!supportive && hasUnansweredFromGf && nextIgnoredCount >= 1
			? { kind: "ignored", count: nextIgnoredCount }
			: !supportive && gf.ignoredCount >= 2
				? { kind: "ignored", count: gf.ignoredCount }
				: state.stats.consecutiveTestFailures >= 3
					? { kind: "error_streak", count: state.stats.consecutiveTestFailures }
					: state.stats.totalCommits > 0 && state.stats.totalTurns % 2 === 0
						? { kind: "commit" }
						: { kind: "midday" };

	const req = buildProactivePrompt(state, gfForPrompt, trigger, now, mode);
	const raw = await generateSideB(req);
	let resp =
		(raw ? parseSideBResponse(raw.text, gfForPrompt.mood) : null) ??
		offlineFallbackProactive(state, gfForPrompt, trigger, now, mode);
	if (
		!supportive &&
		trigger.kind === "ignored" &&
		(trigger.count >= 4 ||
			(trigger.count >= 3 && gfForPrompt.closeness <= 30)) &&
		resp.breakupState !== "she_dumped_you"
	) {
		resp = offlineFallbackProactive(state, gfForPrompt, trigger, now, mode);
	}

	const { result } = mutateState(
		(fresh) => {
			if (!fresh.current || fresh.current.id !== expectedId) return false;
			const target = fresh.current;
			const at = now.toISOString();
			for (const msg of resp.messages) {
				fresh.messages.push({
					id: newId("msg"),
					contact: target.name,
					from: "her",
					text: msg,
					at,
					kind: "text",
				});
				fresh.stats.textsReceived++;
			}
			if (hasUnansweredFromGf) {
				target.ignoredCount++;
				fresh.stats.textsIgnored++;
				target.closeness = clampCloseness(target.closeness - 4);
			}
			target.mood = resp.mood;
			target.closeness = clampCloseness(target.closeness + resp.closenessDelta);
			fresh.lastProactiveAt = at;
			fresh.recentTopics.push(resp.messages[0]?.slice(0, 60) ?? "check-in");

			if (resp.breakupState === "she_dumped_you") {
				transitionToBreakup(fresh, {
					reason: "Ignored too long",
					initiatedBy: "her",
					now,
				});
				enqueuePendingText(
					fresh,
					{
						contact: target.name,
						messages: resp.messages,
						expectsReply: false,
					},
					now,
				);
				return true;
			}

			enqueuePendingText(
				fresh,
				{
					contact: target.name,
					messages: resp.messages,
					expectsReply: resp.expectsReply,
				},
				now,
			);
			return true;
		},
		{ dir },
	);

	if (result) {
		appendEvent(
			{
				type: "proactive_text",
				contact: gf.name,
				trigger: trigger.kind,
			},
			dir,
		);
	}
	return result;
}
