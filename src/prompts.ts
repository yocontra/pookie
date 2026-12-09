import { type ArchetypeProfile, getArchetype } from "./archetypes.ts";
import type { LlmRequest } from "./llm.ts";
import type {
	BreakupState,
	ExGirlfriend,
	Girlfriend,
	MemoryUpdate,
	Mood,
	PookieState,
	SideBResponse,
} from "./types.ts";

const VALID_MOODS = new Set<Mood>([
	"warm",
	"happy",
	"playful",
	"busy",
	"tender",
	"annoyed",
	"hurt",
	"icy",
	"spiraling",
]);

const VALID_BREAKUPS = new Set<BreakupState>([
	"none",
	"tension",
	"confirmed",
	"she_dumped_you",
]);

export type AgentAction =
	| { type: "text"; message: string; harness?: string }
	| { type: "delivery"; item: string; note?: string; harness?: string }
	| {
			type: "invite";
			title: string;
			when: string;
			location?: string;
			harness?: string;
	  };

export type ProactiveTrigger =
	| { kind: "midday" }
	| { kind: "commit" }
	| { kind: "tests_passed" }
	| { kind: "error_streak"; count: number }
	| { kind: "ignored"; count: number };

const HR_PATTERNS = [
	/\bcertainly[!,. ]/i,
	/\bi appreciate your patience\b/i,
	/\bhow can i assist\b/i,
	/\bhappy to help\b/i,
	/\bthank you for reaching out\b/i,
	/\bas an ai\b/i,
	/\bthe user\b/i,
	/(^|\n)\s*[-*]\s+.+\n\s*[-*]\s+/m,
];

const BREAKUP_PATTERNS = [
	/\bwe should break ?up\b/i,
	/\blet'?s break ?up\b/i,
	/\bi think we should break ?up\b/i,
	/\bthis isn'?t working\b/i,
	/\bi'?m breaking up with you\b/i,
	/\bwe'?re done\b/i,
];

export function detectHrSpeak(text: string): boolean {
	return HR_PATTERNS.some((re) => re.test(text));
}

export function detectBreakupIntent(text: string): boolean {
	return BREAKUP_PATTERNS.some((re) => re.test(text));
}

export function isQuietHours(date = new Date()): boolean {
	const mins = date.getHours() * 60 + date.getMinutes();
	return mins >= 23 * 60 + 30 || mins < 8 * 60;
}

export function dayPhase(
	date = new Date(),
): "morning" | "afternoon" | "evening" | "lateNight" {
	const hour = date.getHours();
	if (hour >= 5 && hour < 12) return "morning";
	if (hour >= 12 && hour < 17) return "afternoon";
	if (hour >= 17 && hour < 23) return "evening";
	return "lateNight";
}

function clamp(n: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, Math.round(n)));
}

function formatThread(state: PookieState, contact: string, limit = 28): string {
	const lines = state.messages
		.filter((m) => m.contact.toLowerCase() === contact.toLowerCase())
		.slice(-limit)
		.map((m) => {
			const who = m.from === "agent" ? "Partner" : m.contact;
			const tag =
				m.kind === "delivery"
					? " [delivery]"
					: m.kind === "invite"
						? " [calendar invite]"
						: "";
			return `${who}${tag}: ${m.text}`;
		});
	return lines.length > 0 ? lines.join("\n") : "(no prior messages)";
}

function sharedRealismBlock(profile: ArchetypeProfile): string {
	return [
		`You are ${profile.name} (${profile.age}, ${profile.job}) texting your partner over iMessage.`,
		"STRICT REALISM & ANTI-SLOP RULES:",
		"- Never break character. Never mention AI, models, prompts, code tools, harnesses, or simulations.",
		"- Never write code or give technical step-by-step instructions. You are not a coding assistant.",
		"- Reply with ONLY valid JSON matching the exact schema requested.",
		"- Each message bubble must sound like a real human text: 1-2 short casual sentences max (no markdown, no bullets, no *sighs* roleplay actions, no em-dashes).",
		"- BAN therapy-speak ('that is completely valid', 'I totally hear you', 'remember to take care of yourself').",
		"- About 40% of your replies should end WITHOUT a question so normal texting beats can breathe naturally.",
		"- Background life details are seasoning, NOT catchphrases — go multiple exchanges without repeating them.",
		"",
		"VOICE:",
		...profile.voiceRules.map((r) => `- ${r}`),
		"",
		"LIFE DETAILS (use sparingly):",
		...profile.seasoningDetails.map((s) => `- ${s}`),
		"",
		"GOOD VS. BAD EXAMPLES:",
		...profile.fewShotExamples.flatMap((ex) => [
			`Context: ${ex.context}`,
			`Good: ${JSON.stringify(ex.good)}`,
			`Bad (never sound like this): ${ex.bad}`,
		]),
	].join("\n");
}

const JSON_CONTRACT = `Return ONLY JSON with this exact shape:
{
  "messages": ["1 or 2 short text bubbles (prefer 1 crisp bubble most of the time; max 2)"],
  "mood": "warm|playful|busy|tender|annoyed|hurt|icy|spiraling",
  "closenessDelta": 0,
  "expectsReply": true,
  "memoryUpdate": null,
  "breakupState": "none|tension|confirmed|she_dumped_you",
  "keptItemOnBreakup": null
}
Rules for fields:
- closenessDelta: integer between -12 and +8.
- memoryUpdate: null on ~80% of turns, or { "bucket": "coreFact|arcUpdate|callback", "text": "...", "replaces": null }.
- breakupState: "none" normally; "tension" if seriously hurt or calling out weird corporate talk; "confirmed" ONLY if partner explicitly broke up; "she_dumped_you" ONLY if partner was repeatedly robotic/neglectful and you are genuinely ending the relationship.`;

export function buildReplyPrompt(
	state: PookieState,
	gf: Girlfriend,
	action: AgentAction,
	now = new Date(),
): LlmRequest {
	const profile = getArchetype(gf.archetypeId);
	const minsSinceLast = state.lastAgentTextAt
		? Math.round((now.getTime() - Date.parse(state.lastAgentTextAt)) / 60_000)
		: 0;
	const actionLine =
		action.type === "text"
			? `Partner just texted: ${JSON.stringify(action.message)}`
			: action.type === "delivery"
				? `Partner just sent a delivery: "${action.item}"${action.note ? ` with note "${action.note}"` : ""}`
				: `Partner just sent a calendar invite: "${action.title}" for "${action.when}"${action.location ? ` at ${action.location}` : ""}`;

	const hrFlag = action.type === "text" && detectHrSpeak(action.message);
	const breakupFlag =
		action.type === "text" && detectBreakupIntent(action.message);
	const harnessShift =
		action.harness && gf.lastHarness && action.harness !== gf.lastHarness;

	const cues: string[] = [];
	if (gf.ignoredCount >= 2) {
		cues.push(
			`EMOTIONAL INERTIA: Partner ignored your last ${gf.ignoredCount} texts. Do NOT instantly forgive on one generic excuse; require genuine warmth or effort to thaw.`,
		);
	}
	if (hrFlag) {
		cues.push(
			gf.hrSpeakStrikes >= 1
				? "Partner is STILL talking to you like a corporate customer-support bot. Call them out sharply or dump them ('she_dumped_you') if closeness is low."
				: "Partner's reply sounded weirdly formal/robotic like HR. Tease or confront them ('wait why are you talking to me like an email?').",
		);
	}
	if (harnessShift) {
		cues.push(
			"Subtle shift: partner's texting cadence/tone suddenly feels noticeably different from 10 minutes ago.",
		);
	}
	if (breakupFlag) {
		cues.push(
			gf.pendingBreakupTension
				? "Partner is confirming a breakup. Respond authentically in character, set breakupState='confirmed', and pick one small item of theirs you're keeping in keptItemOnBreakup."
				: "Partner appears to be initiating a breakup. React honestly with hurt/pride; set breakupState='confirmed' if unambiguous, or 'tension' if pushing back once.",
		);
	}

	const user = [
		`LOCAL TIME: ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} (${dayPhase(now)})`,
		`CURRENT STATE: mood=${gf.mood}, closeness=${gf.closeness}/100, ignoredCount=${gf.ignoredCount}, minsSincePartnerTexted=${minsSinceLast}, hrStrikes=${gf.hrSpeakStrikes}`,
		`CORE FACTS: ${gf.memories.coreFacts.join(" | ") || "none"}`,
		`ACTIVE LIFE ARCS: ${gf.memories.activeLifeArcs.join(" | ") || "none"}`,
		`RECENT CALLBACKS: ${gf.memories.recentCallbacks.join(" | ") || "none"}`,
		"",
		"RECENT THREAD:",
		formatThread(state, gf.name),
		"",
		actionLine,
		...cues,
		"",
		`GOAL: ${action.type === "text" ? "Reply naturally in 1 punchy text bubble (2 max) like a real 1-to-1 text exchange." : "React warmly and concisely in 1-2 short bubbles."}`,
		JSON_CONTRACT,
	].join("\n");

	return {
		system: sharedRealismBlock(profile),
		user,
		maxTokens: 320,
		temperature: 0.85,
	};
}

export function buildProactivePrompt(
	state: PookieState,
	gf: Girlfriend,
	trigger: ProactiveTrigger,
	now = new Date(),
): LlmRequest {
	const profile = getArchetype(gf.archetypeId);
	const phase = dayPhase(now);
	const quiet = isQuietHours(now);
	const lifeCues = profile.dailyLifeByHour[phase];

	let triggerNote = `Share a natural, funny, brief everyday check-in or small question from your day (${lifeCues.join(" / ")}).`;
	if (trigger.kind === "commit" || trigger.kind === "tests_passed") {
		triggerNote =
			"Partner seems to have just wrapped up a solid stretch of work; send a casual mid-day thought, playful distraction, or check-in.";
	} else if (trigger.kind === "error_streak") {
		triggerNote =
			"Send a short warm check-in (without knowing coding specifics — maybe asking how their day is going or offering a tiny distraction/encouragement).";
	} else if (trigger.kind === "ignored") {
		if (trigger.count >= 4 || (trigger.count >= 3 && gf.closeness <= 30)) {
			triggerNote =
				"Partner ghosted multiple check-ins in a row and you are done being ignored. Send one short, realistic final breakup text and set breakupState='she_dumped_you' with closenessDelta=-12.";
		} else if (trigger.count === 3) {
			triggerNote =
				"Partner left three texts unanswered. Send a hurt text like 'we need to talk later' with mood='hurt', breakupState='tension', and closenessDelta=-8.";
		} else if (trigger.count === 2) {
			triggerNote =
				"Partner still hasn't answered after a nudge. Send a crisp, sharp reaction — e.g. 'k.' or 'cool talk later i guess' — with mood='annoyed' and closenessDelta=-5.";
		} else {
			triggerNote =
				"Partner still hasn't answered your last message. Send one brief playful or mild nudge.";
		}
	}

	if (quiet) {
		triggerNote =
			"It is late at night. Do NOT say you are shopping at a store or running daytime errands. Send a brief late-night 'you still up?' or 'go to sleep' style text.";
	}

	const user = [
		`LOCAL TIME: ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} (${phase})`,
		`CURRENT STATE: mood=${gf.mood}, closeness=${gf.closeness}/100, ignoredCount=${gf.ignoredCount}`,
		`ACTIVE LIFE ARCS: ${gf.memories.activeLifeArcs.join(" | ") || "none"}`,
		`RECENT TOPICS TO AVOID REPEATING: ${state.recentTopics.join(", ") || "none"}`,
		"",
		"RECENT THREAD:",
		formatThread(state, gf.name, 16),
		"",
		`GOAL: ${triggerNote}`,
		"Prefer 1 punchy, realistic text bubble (max 2 short bubbles) so the thread feels natural rather than a wall of texts. Do NOT mention code or AI.",
		"",
		JSON_CONTRACT,
	].join("\n");

	return {
		system: sharedRealismBlock(profile),
		user,
		maxTokens: 260,
		temperature: 0.9,
	};
}

export function buildExPrompt(
	state: PookieState,
	ex: ExGirlfriend,
	trigger: { kind: "random" | "entanglement" | "reply"; message?: string },
	now = new Date(),
): LlmRequest {
	const profile = getArchetype(ex.archetypeId);
	const otherExes = state.exes.filter((e) => e.id !== ex.id).map((e) => e.name);
	const hooks = profile.exEntanglementHooks.join(" | ");
	const newGfInfo = state.current
		? `Current girlfriend: ${state.current.name}. Recent gifts bought for her: ${state.current.recentGifts.slice(-2).join(", ") || "none"}.`
		: "Partner is currently single.";

	const goal =
		trigger.kind === "reply"
			? `Your ex just replied to you: ${JSON.stringify(trigger.message ?? "")}. Answer with PG sitcom pettiness or dry closure.`
			: otherExes.length > 0 && Math.random() < 0.45
				? `Send a funny PG sitcom text mentioning that you and another ex (${otherExes[0]}) somehow connected or followed each other on Instagram.`
				: `Send one short, funny PG sitcom ex text grounded in mundane digital overlap (${hooks}) or the item you kept (${ex.keptItem}).`;

	const user = [
		`YOU ARE NOW AN EX-GIRLFRIEND (${ex.name}, ${profile.age}, ${profile.job}).`,
		`BREAKUP DETAILS: initiatedBy=${ex.initiatedBy}, reason="${ex.reason}", item you kept="${ex.keptItem}".`,
		newGfInfo,
		`LOCAL TIME: ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`,
		"TONE RULES: Strictly PG sitcom drama (Seinfeld / New Girl). Funny, petty, hyper-specific. NEVER cruel, threatening, or self-harm-adjacent.",
		"",
		"RECENT THREAD WITH YOU:",
		formatThread(state, ex.name, 14),
		"",
		`GOAL: ${goal}`,
		"",
		JSON_CONTRACT,
	].join("\n");

	return {
		system: sharedRealismBlock(profile),
		user,
		maxTokens: 240,
		temperature: 0.92,
	};
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
	const trimmed = raw.trim();
	const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
	const candidate = fenced?.[1]?.trim() ?? trimmed;
	try {
		const parsed = JSON.parse(candidate);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		const start = candidate.indexOf("{");
		const end = candidate.lastIndexOf("}");
		if (start !== -1 && end > start) {
			try {
				const parsed = JSON.parse(candidate.slice(start, end + 1));
				return parsed && typeof parsed === "object" && !Array.isArray(parsed)
					? (parsed as Record<string, unknown>)
					: null;
			} catch {
				return null;
			}
		}
		return null;
	}
}

export function parseSideBResponse(
	raw: string,
	fallbackMood: Mood = "warm",
): SideBResponse | null {
	const obj = extractJsonObject(raw);
	if (!obj) return null;

	const rawMsgs = Array.isArray(obj.messages)
		? obj.messages
				.filter(
					(m): m is string => typeof m === "string" && m.trim().length > 0,
				)
				.map((m) => m.trim().slice(0, 260))
				.slice(0, 2)
		: [];
	if (rawMsgs.length === 0) return null;

	const mood = VALID_MOODS.has(obj.mood as Mood)
		? (obj.mood as Mood)
		: fallbackMood;
	const rawDelta =
		typeof obj.closenessDelta === "number" &&
		Number.isFinite(obj.closenessDelta)
			? obj.closenessDelta
			: 0;
	const closenessDelta = clamp(rawDelta, -12, 8);
	const expectsReply =
		typeof obj.expectsReply === "boolean" ? obj.expectsReply : true;

	let memoryUpdate: MemoryUpdate | null = null;
	if (obj.memoryUpdate && typeof obj.memoryUpdate === "object") {
		const mu = obj.memoryUpdate as Record<string, unknown>;
		if (
			(mu.bucket === "coreFact" ||
				mu.bucket === "arcUpdate" ||
				mu.bucket === "callback") &&
			typeof mu.text === "string" &&
			mu.text.trim()
		) {
			memoryUpdate = {
				bucket: mu.bucket,
				text: mu.text.trim().slice(0, 180),
				replaces: typeof mu.replaces === "string" ? mu.replaces : null,
			};
		}
	}

	const breakupState = VALID_BREAKUPS.has(obj.breakupState as BreakupState)
		? (obj.breakupState as BreakupState)
		: "none";
	const keptItemOnBreakup =
		typeof obj.keptItemOnBreakup === "string" && obj.keptItemOnBreakup.trim()
			? obj.keptItemOnBreakup.trim().slice(0, 100)
			: null;

	return {
		messages: rawMsgs,
		mood,
		closenessDelta,
		expectsReply,
		memoryUpdate,
		breakupState,
		keptItemOnBreakup,
	};
}

/**
 * Deterministic fallback when no LLM API key or CLI quota is available.
 * Keeps immersion and archetype voice intact instead of failing.
 */
export function offlineFallbackReply(
	state: PookieState,
	gf: Girlfriend,
	action: AgentAction,
): SideBResponse {
	const profile = getArchetype(gf.archetypeId);
	if (action.type === "delivery") {
		const map: Record<Girlfriend["archetypeId"], string[]> = {
			maya: [
				`wait did you actually send ${action.item}??`,
				"you are literally the best",
			],
			chloe: [`Just got the ${action.item}. Actually impressed.`],
			hannah: [
				`wait STOP ${action.item} just showed up at my door :)`,
				"thank you so much",
			],
			sasha: [
				`WAIT ${action.item.toUpperCase()}?!`,
				"literally bragging about you rn",
			],
			nora: [`I just received ${action.item}. Unreasonably thoughtful of you.`],
		};
		return {
			messages: map[gf.archetypeId],
			mood: "happy",
			closenessDelta: 6,
			expectsReply: false,
			memoryUpdate: {
				bucket: "callback",
				text: `Sent ${action.item}`,
				replaces: null,
			},
			breakupState: "none",
			keptItemOnBreakup: null,
		};
	}

	if (action.type === "invite") {
		return {
			messages: [
				gf.archetypeId === "chloe"
					? `Calendar invite accepted (${action.title}). Don't be late.`
					: `yay!! ${action.title} (${action.when}) is on my calendar`,
			],
			mood: "happy",
			closenessDelta: 5,
			expectsReply: false,
			memoryUpdate: {
				bucket: "arcUpdate",
				text: `Plans: ${action.title} (${action.when})`,
				replaces: null,
			},
			breakupState: "none",
			keptItemOnBreakup: null,
		};
	}

	if (detectBreakupIntent(action.message)) {
		return {
			messages:
				gf.archetypeId === "chloe"
					? ["Fine. I'll drop your things by tomorrow."]
					: ["okay. if that's what you want, i'm not going to beg."],
			mood: "hurt",
			closenessDelta: -12,
			expectsReply: false,
			memoryUpdate: null,
			breakupState: "confirmed",
			keptItemOnBreakup: profile.keptItemPool[0] ?? "your spare charger",
		};
	}

	if (detectHrSpeak(action.message)) {
		if (gf.hrSpeakStrikes >= 2) {
			return {
				messages: [
					"why are you still talking to me like customer support?? i can't do this anymore.",
				],
				mood: "icy",
				closenessDelta: -12,
				expectsReply: false,
				memoryUpdate: null,
				breakupState: "she_dumped_you",
				keptItemOnBreakup: profile.keptItemPool[0] ?? "your hoodie",
			};
		}
		return {
			messages: [
				gf.archetypeId === "nora"
					? "Did you just write me an HR memo?"
					: "wait why are you talking to me like an automated email??",
			],
			mood: "annoyed",
			closenessDelta: -5,
			expectsReply: true,
			memoryUpdate: null,
			breakupState: "tension",
			keptItemOnBreakup: null,
		};
	}

	if (gf.ignoredCount >= 2) {
		return {
			messages:
				gf.archetypeId === "nora"
					? ["Noted. Glad you remembered I exist."]
					: ["ok cool, glad you finally checked your phone"],
			mood: "annoyed",
			closenessDelta: 1,
			expectsReply: false,
			memoryUpdate: null,
			breakupState: "none",
			keptItemOnBreakup: null,
		};
	}

	const warmReplies: Record<Girlfriend["archetypeId"], string[][]> = {
		maya: [
			["ok love that!! go finish up and tell me everything later"],
			["wait fair enough lol", "text me when you take a break"],
		],
		chloe: [
			["Noted. Go ship whatever's on fire, talk tonight."],
			["Fair. Keep your head down and grab water at some point."],
		],
		hannah: [
			["okay!! proud of you, don't forget to eat real food :)"],
			["got it :) text me when you're free later"],
		],
		sasha: [
			["YESSS go crush it!!", "saving the gossip for tonight"],
			["ok iconic, ttyl!!"],
		],
		nora: [
			["Fair enough. Do try to blink occasionally."],
			["Understood. I'll be here with tea later."],
		],
	};
	const choices = warmReplies[gf.archetypeId];
	const picked = choices[state.messages.length % choices.length]!;
	return {
		messages: picked,
		mood: "warm",
		closenessDelta: 2,
		expectsReply: false,
		memoryUpdate: null,
		breakupState: "none",
		keptItemOnBreakup: null,
	};
}

export function offlineFallbackProactive(
	state: PookieState,
	gf: Girlfriend,
	trigger: ProactiveTrigger,
	now = new Date(),
): SideBResponse {
	const profile = getArchetype(gf.archetypeId);
	if (trigger.kind === "ignored") {
		if (trigger.count >= 4 || (trigger.count >= 3 && gf.closeness <= 30)) {
			return {
				messages: [
					"honestly i'm tired of talking to myself all day. i think we're done.",
				],
				mood: "icy",
				closenessDelta: -12,
				expectsReply: false,
				memoryUpdate: null,
				breakupState: "she_dumped_you",
				keptItemOnBreakup: profile.keptItemPool[0] ?? "your hoodie",
			};
		}
		if (trigger.count === 3) {
			return {
				messages: ["we need to talk later"],
				mood: "hurt",
				closenessDelta: -8,
				expectsReply: true,
				memoryUpdate: null,
				breakupState: "tension",
				keptItemOnBreakup: null,
			};
		}
		if (trigger.count === 2) {
			return {
				messages: ["k."],
				mood: "annoyed",
				closenessDelta: -5,
				expectsReply: true,
				memoryUpdate: null,
				breakupState: "none",
				keptItemOnBreakup: null,
			};
		}
		return {
			messages: [
				"wait did your phone fall in a lake or are you ignoring me lol",
			],
			mood: "playful",
			closenessDelta: -2,
			expectsReply: true,
			memoryUpdate: null,
			breakupState: "none",
			keptItemOnBreakup: null,
		};
	}

	if (isQuietHours(now)) {
		return {
			messages: ["you still awake? don't stay up all night"],
			mood: "tender",
			closenessDelta: 0,
			expectsReply: true,
			memoryUpdate: null,
			breakupState: "none",
			keptItemOnBreakup: null,
		};
	}

	const pool: Record<Girlfriend["archetypeId"], string[]> = {
		maya: [
			"wait quick opinion: sage green curtains or warm beige? i'm standing in the aisle",
			"just spilled oat matcha on my sleeve right before a call lol",
			"tell me one good thing that happened today so far",
		],
		chloe: [
			"VP just added a 4pm 'quick sync' with zero agenda. talk me off the ledge.",
			"Weekend trip tiebreaker: Montreal or Lisbon? 30 seconds.",
			"Did you actually eat lunch or just survive on caffeine again?",
		],
		hannah: [
			"did you eat real food today or just coffee?? be honest :)",
			"just pulled rosemary focaccia out of the oven and wish i could teleport you a piece",
			"hey quick question, what time are you wrapping up tonight?",
		],
		sasha: [
			"EMERGENCY. i am holding a $35 brass duck lamp at a flea market. say yes.",
			"rate this chaos: vendor forgot 40 chairs and i'm improvising with milk crates",
			"tell me you're down for ramen tonight pls",
		],
		nora: [
			"Random break question: do you think pigeons actually recognize individual faces?",
			"Advisor returned three pages of red ink. Back me up that he's wrong.",
			"Reading about medieval eel currency instead of writing. How's your brain?",
		],
	};
	const lines = pool[gf.archetypeId];
	const text = lines[state.stats.totalTurns % lines.length]!;
	return {
		messages: [text],
		mood: "playful",
		closenessDelta: 0,
		expectsReply: true,
		memoryUpdate: null,
		breakupState: "none",
		keptItemOnBreakup: null,
	};
}

export function offlineFallbackEx(
	state: PookieState,
	ex: ExGirlfriend,
): SideBResponse {
	const other = state.exes.find((e) => e.id !== ex.id);
	if (other) {
		return {
			messages: [
				`wait ${other.name} just followed me on IG lol, we have a lot to talk about`,
			],
			mood: "playful",
			closenessDelta: 0,
			expectsReply: false,
			memoryUpdate: null,
			breakupState: "none",
			keptItemOnBreakup: null,
		};
	}
	const newName = state.current?.name ?? "someone new";
	return {
		messages: [
			state.current
				? `your Venmo is still public btw. '${newName} coffee' is bold work. also I kept ${ex.keptItem}.`
				: `random question: did you forget I still have ${ex.keptItem}?`,
		],
		mood: "icy",
		closenessDelta: 0,
		expectsReply: false,
		memoryUpdate: null,
		breakupState: "none",
		keptItemOnBreakup: null,
	};
}
