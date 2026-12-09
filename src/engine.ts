import { getArchetype } from "./archetypes.ts";
import { generateSideB } from "./llm.ts";
import { dataDir } from "./paths.ts";
import {
	type AgentAction,
	buildExPrompt,
	buildProactivePrompt,
	buildReplyPrompt,
	detectBreakupIntent,
	detectHrSpeak,
	offlineFallbackEx,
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
import type {
	ExGirlfriend,
	Girlfriend,
	PookieState,
	SideBResponse,
} from "./types.ts";

export interface AgentActionOutcome {
	deliveredAt: string;
	contact: string;
	isEx: boolean;
	replyMessages: string[] | null;
	expectsReply?: boolean;
	breakupTriggered: boolean;
	relationshipChanged: boolean;
	dumpedByHer: boolean;
	keptItem?: string;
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
	const unblockedExes = state.exes.filter((e) => !e.blocked);
	if (unblockedExes.length > 0) {
		const exStr = unblockedExes
			.slice(-2)
			.map((e) => `${e.name} (kept ${e.keptItem})`)
			.join(", ");
		parts.push(`Past: ${exStr}.`);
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

async function resolveExReply(
	state: PookieState,
	ex: ExGirlfriend,
	trigger: { kind: "random" | "entanglement" | "reply"; message?: string },
	now: Date,
): Promise<SideBResponse> {
	const req = buildExPrompt(state, ex, trigger, now);
	const raw = await generateSideB(req);
	if (raw) {
		const parsed = parseSideBResponse(raw.text, "icy");
		if (parsed) return parsed;
	}
	return offlineFallbackEx(state, ex);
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

			if (target.kind === "ex") {
				const ex = target.ex;
				const text =
					action.type === "text"
						? action.message
						: action.type === "delivery"
							? `Sent ${action.item}${action.note ? `: "${action.note}"` : ""}`
							: `Invited to ${action.title} (${action.when})`;
				state.messages.push({
					id: newId("msg"),
					contact: ex.name,
					from: "agent",
					text,
					at: nowIso,
					kind:
						action.type === "text"
							? "text"
							: action.type === "delivery"
								? "delivery"
								: "invite",
					harness: action.harness,
				});
				acknowledgePendingFor(state, ex.name);
				state.stats.textsSent++;
				return {
					missing: false as const,
					isEx: true as const,
					contact: ex.name,
					exId: ex.id,
				};
			}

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
				isEx: false as const,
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
			isEx: false,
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
			isEx: step1.result.isEx,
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
			isEx: step1.result.isEx,
			replyMessages: null,
			breakupTriggered: false,
			relationshipChanged: false,
			dumpedByHer: false,
		};
	}

	if (step1.result.isEx) {
		const ex = step1.state.exes.find((e) => e.id === step1.result.exId);
		if (!ex || ex.blocked) {
			return {
				deliveredAt: formatClock(now),
				contact: step1.result.contact,
				isEx: true,
				replyMessages: null,
				breakupTriggered: false,
				relationshipChanged: false,
				dumpedByHer: false,
			};
		}
		const resp = await resolveExReply(
			step1.state,
			ex,
			{
				kind: "reply",
				message: action.type === "text" ? action.message : action.type,
			},
			now,
		);
		mutateState(
			(fresh) => {
				const sameEx = fresh.exes.find((e) => e.id === ex.id);
				if (!sameEx || sameEx.blocked) return;
				const at = new Date().toISOString();
				for (const msg of resp.messages) {
					fresh.messages.push({
						id: newId("msg"),
						contact: sameEx.name,
						from: "ex",
						text: msg,
						at,
						kind: "text",
					});
					fresh.stats.textsReceived++;
				}
				sameEx.lastExTextAt = at;
				sameEx.exTextCount++;
			},
			{ dir },
		);
		return {
			deliveredAt: formatClock(now),
			contact: ex.name,
			isEx: true,
			replyMessages: resp.messages,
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
				const ex = transitionToBreakup(fresh, {
					reason:
						action.type === "text"
							? action.message.slice(0, 120)
							: "Ended relationship",
					initiatedBy,
					keptItem: resp.keptItemOnBreakup,
					now,
				});
				return {
					applied: true as const,
					breakupTriggered: true,
					dumpedByHer: initiatedBy === "her",
					keptItem: ex?.keptItem,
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
				keptItem: step2.result.keptItem ?? null,
			},
			dir,
		);
	}

	return {
		deliveredAt: formatClock(now),
		contact: step1.result.contact,
		isEx: false,
		replyMessages: step2.result.applied ? resp.messages : null,
		expectsReply:
			step2.result.applied && !step2.result.breakupTriggered
				? resp.expectsReply
				: false,
		breakupTriggered: step2.result.breakupTriggered,
		relationshipChanged: step2.result.breakupTriggered,
		dumpedByHer: step2.result.dumpedByHer,
		keptItem: step2.result.keptItem,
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
						keptItem: resp.keptItemOnBreakup,
						now,
					});
					enqueuePendingText(
						fresh,
						{
							contact: target.name,
							isEx: true,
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
						isEx: false,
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

	// Check if an unblocked ex should chime in occasionally (and always fire once on turn 2+).
	const unblockedExes = state.exes.filter((e) => !e.blocked);
	const firstUnpingedEx =
		state.stats.totalTurns >= 2
			? unblockedExes.find((e) => e.exTextCount === 0)
			: undefined;
	const ex =
		firstUnpingedEx ??
		(unblockedExes.length > 0 &&
		state.stats.totalTurns >= 3 &&
		(state.current === null || Math.random() < 0.25)
			? unblockedExes[unblockedExes.length - 1]
			: undefined);
	if (ex) {
		const msSinceEx = ex.lastExTextAt
			? now.getTime() - Date.parse(ex.lastExTextAt)
			: Number.POSITIVE_INFINITY;
		if (firstUnpingedEx || msSinceEx > 15 * 60_000) {
			const resp = await resolveExReply(
				state,
				ex,
				{
					kind:
						state.current && state.current.recentGifts.length > 0
							? "entanglement"
							: "random",
				},
				now,
			);
			const { result } = mutateState(
				(fresh) => {
					const sameEx = fresh.exes.find((e) => e.id === ex.id);
					if (!sameEx || sameEx.blocked) return false;
					const at = now.toISOString();
					for (const msg of resp.messages) {
						fresh.messages.push({
							id: newId("msg"),
							contact: sameEx.name,
							from: "ex",
							text: msg,
							at,
							kind: "text",
						});
						fresh.stats.textsReceived++;
					}
					sameEx.lastExTextAt = at;
					sameEx.exTextCount++;
					enqueuePendingText(
						fresh,
						{
							contact: sameEx.name,
							isEx: true,
							messages: resp.messages,
							expectsReply: false,
						},
						now,
					);
					return true;
				},
				{ dir },
			);
			if (result) {
				appendEvent({ type: "ex_text", contact: ex.name }, dir);
				return true;
			}
		}
	}

	if (!state.current) return false;
	const gf = state.current;
	const expectedId = gf.id;
	const hasUnansweredFromGf = state.pendingInbox.some(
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
		hasUnansweredFromGf && nextIgnoredCount >= 1
			? { kind: "ignored", count: nextIgnoredCount }
			: gf.ignoredCount >= 2
				? { kind: "ignored", count: gf.ignoredCount }
				: state.stats.consecutiveTestFailures >= 3
					? { kind: "error_streak", count: state.stats.consecutiveTestFailures }
					: state.stats.totalCommits > 0 && state.stats.totalTurns % 2 === 0
						? { kind: "commit" }
						: { kind: "midday" };

	const req = buildProactivePrompt(state, gfForPrompt, trigger, now);
	const raw = await generateSideB(req);
	let resp =
		(raw ? parseSideBResponse(raw.text, gfForPrompt.mood) : null) ??
		offlineFallbackProactive(state, gfForPrompt, trigger, now);
	if (
		trigger.kind === "ignored" &&
		(trigger.count >= 4 ||
			(trigger.count >= 3 && gfForPrompt.closeness <= 30)) &&
		resp.breakupState !== "she_dumped_you"
	) {
		resp = offlineFallbackProactive(state, gfForPrompt, trigger, now);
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
				const profile = getArchetype(target.archetypeId);
				transitionToBreakup(fresh, {
					reason: "Ignored too long",
					initiatedBy: "her",
					keptItem: resp.keptItemOnBreakup ?? profile.keptItemPool[0],
					now,
				});
				enqueuePendingText(
					fresh,
					{
						contact: target.name,
						isEx: true,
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
					isEx: false,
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
