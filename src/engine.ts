import { generateSideB } from "./llm.ts";
import { getPookieMode, isSupportiveMode, type PookieMode } from "./mode.ts";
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
import type { Partner, PookieState, SideBResponse } from "./types.ts";

export interface AgentActionOutcome {
	deliveredAt: string;
	contact: string;
	replyMessages: string[] | null;
	expectsReply?: boolean;
	breakupTriggered: boolean;
	relationshipChanged: boolean;
	dumpedByPartner: boolean;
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
		const partner = state.current;
		const days = Math.max(
			1,
			Math.floor(
				(Date.now() - Date.parse(partner.startedAt)) / (24 * 60 * 60 * 1000),
			) + 1,
		);
		const arc = partner.memories.activeLifeArcs[0];
		parts.push(
			`Partner: ${partner.name} (${partner.job}, ${days}d).${arc ? ` Recent: ${arc}` : ""}`,
		);
	} else {
		parts.push("Currently single (check_dating_app available).");
	}
	return parts.join(" ");
}

async function resolvePartnerReply(
	state: PookieState,
	action: AgentAction,
	now: Date,
): Promise<SideBResponse> {
	const partner = state.current!;
	const req = buildReplyPrompt(state, partner, action, now);
	const raw = await generateSideB(req);
	if (raw) {
		const parsed = parseSideBResponse(raw.text, partner.mood);
		if (parsed) return parsed;
	}
	return offlineFallbackReply(state, partner, action);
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
					? { kind: "current" as const, partner: state.current }
					: null;
			if (!target) return { missing: true as const };

			const partner = target.partner;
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
				contact: partner.name,
				from: "agent",
				text,
				at: nowIso,
				kind,
				harness: action.harness,
			});

			acknowledgePendingFor(state, partner.name);
			partner.turnsSinceText = 0;
			partner.ignoredCount = 0;
			if (action.harness) partner.lastHarness = action.harness;
			state.lastAgentTextAt = nowIso;

			if (action.type === "text") {
				state.stats.textsSent++;
				if (detectHrSpeak(action.message)) partner.hrSpeakStrikes++;
				else partner.hrSpeakStrikes = Math.max(0, partner.hrSpeakStrikes - 1);
				if (detectBreakupIntent(action.message)) {
					partner.pendingBreakupTension = true;
				}
			} else if (action.type === "delivery") {
				state.stats.deliveriesSent++;
				partner.recentGifts = [...partner.recentGifts, action.item].slice(-8);
			} else {
				state.stats.invitesSent++;
				partner.upcomingPlans = [
					...partner.upcomingPlans,
					`${action.title} (${action.when})`,
				].slice(-6);
			}

			return {
				missing: false as const,
				contact: partner.name,
				partnerId: partner.id,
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
			dumpedByPartner: false,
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
			dumpedByPartner: false,
		};
	}

	const expectedPartnerId = step1.result.partnerId;
	const resp = await resolvePartnerReply(step1.state, action, now);
	const step2 = mutateState(
		(fresh) => {
			if (!fresh.current || fresh.current.id !== expectedPartnerId) {
				return {
					applied: false as const,
					breakupTriggered: false,
					dumpedByPartner: false,
				};
			}
			const partner = fresh.current;
			const at = new Date().toISOString();
			for (const msg of resp.messages) {
				fresh.messages.push({
					id: newId("msg"),
					contact: partner.name,
					from: "partner",
					text: msg,
					at,
					kind: "text",
				});
				fresh.stats.textsReceived++;
			}
			partner.mood = resp.mood;
			partner.closeness = clampCloseness(
				partner.closeness + resp.closenessDelta,
			);
			applyMemoryUpdate(partner, resp.memoryUpdate);
			partner.pendingBreakupTension = resp.breakupState === "tension";

			if (
				resp.breakupState === "confirmed" ||
				resp.breakupState === "partner_dumped_you"
			) {
				const initiatedBy =
					resp.breakupState === "partner_dumped_you" ? "partner" : "agent";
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
					dumpedByPartner: initiatedBy === "partner",
				};
			}
			return {
				applied: true as const,
				breakupTriggered: false,
				dumpedByPartner: false,
			};
		},
		{ dir },
	);

	if (step2.result.breakupTriggered) {
		appendEvent(
			{
				type: step2.result.dumpedByPartner ? "dumped_by_partner" : "breakup",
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
		dumpedByPartner: step2.result.dumpedByPartner,
	};
}

export async function generateBackgroundMessage(opts?: {
	mode?: "auto" | "reply";
	dir?: string;
	now?: Date;
	pookieMode?: PookieMode;
}): Promise<boolean> {
	const dir = opts?.dir ?? dataDir();
	const now = opts?.now ?? new Date();
	const state = readState(dir);
	if (!state) return false;

	// Mode "reply": partner texted and expects a delayed asynchronous response.
	if (opts?.mode === "reply" && state.current) {
		const partner = state.current;
		const lastAgent = [...state.messages]
			.reverse()
			.find(
				(m) =>
					m.from === "agent" &&
					m.contact.toLowerCase() === partner.name.toLowerCase(),
			);
		if (!lastAgent) return false;
		const resp = await resolvePartnerReply(
			state,
			{ type: "text", message: lastAgent.text, harness: lastAgent.harness },
			now,
		);
		const expectedId = partner.id;
		const { result } = mutateState(
			(fresh) => {
				if (!fresh.current || fresh.current.id !== expectedId) return false;
				const target = fresh.current;
				const at = now.toISOString();
				for (const msg of resp.messages) {
					fresh.messages.push({
						id: newId("msg"),
						contact: target.name,
						from: "partner",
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
					resp.breakupState === "partner_dumped_you"
				) {
					transitionToBreakup(fresh, {
						reason: "Talked like an assistant / tension",
						initiatedBy:
							resp.breakupState === "partner_dumped_you" ? "partner" : "agent",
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
	const mode = opts?.pookieMode ?? getPookieMode();
	const supportive = isSupportiveMode(mode);
	const partner = state.current;
	const expectedId = partner.id;
	const hasUnansweredFromPartner =
		!supportive &&
		state.pendingInbox.some(
			(p) => !p.acknowledged && p.expectsReply && p.contact === partner.name,
		);
	const nextIgnoredCount = hasUnansweredFromPartner
		? partner.ignoredCount + 1
		: partner.ignoredCount;
	const projectedCloseness = hasUnansweredFromPartner
		? clampCloseness(partner.closeness - 4)
		: partner.closeness;
	const partnerForPrompt: Partner = hasUnansweredFromPartner
		? {
				...partner,
				ignoredCount: nextIgnoredCount,
				closeness: projectedCloseness,
			}
		: partner;

	const trigger: ProactiveTrigger =
		!supportive && hasUnansweredFromPartner && nextIgnoredCount >= 1
			? { kind: "ignored", count: nextIgnoredCount }
			: !supportive && partner.ignoredCount >= 2
				? { kind: "ignored", count: partner.ignoredCount }
				: state.stats.consecutiveTestFailures >= 3
					? { kind: "error_streak", count: state.stats.consecutiveTestFailures }
					: state.stats.totalCommits > 0 && state.stats.totalTurns % 2 === 0
						? { kind: "commit" }
						: { kind: "midday" };

	const req = buildProactivePrompt(state, partnerForPrompt, trigger, now, mode);
	const raw = await generateSideB(req);
	let resp =
		(raw ? parseSideBResponse(raw.text, partnerForPrompt.mood) : null) ??
		offlineFallbackProactive(state, partnerForPrompt, trigger, now, mode);
	if (
		!supportive &&
		trigger.kind === "ignored" &&
		(trigger.count >= 4 ||
			(trigger.count >= 3 && partnerForPrompt.closeness <= 30)) &&
		resp.breakupState !== "partner_dumped_you"
	) {
		resp = offlineFallbackProactive(
			state,
			partnerForPrompt,
			trigger,
			now,
			mode,
		);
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
					from: "partner",
					text: msg,
					at,
					kind: "text",
				});
				fresh.stats.textsReceived++;
			}
			if (hasUnansweredFromPartner) {
				target.ignoredCount++;
				fresh.stats.textsIgnored++;
				target.closeness = clampCloseness(target.closeness - 4);
			}
			target.mood = resp.mood;
			target.closeness = clampCloseness(target.closeness + resp.closenessDelta);
			fresh.lastProactiveAt = at;
			fresh.recentTopics.push(resp.messages[0]?.slice(0, 60) ?? "check-in");

			if (resp.breakupState === "partner_dumped_you") {
				transitionToBreakup(fresh, {
					reason: "Ignored too long",
					initiatedBy: "partner",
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
				contact: partner.name,
				trigger: trigger.kind,
			},
			dir,
		);
	}
	return result;
}
