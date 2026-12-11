import { type ArchetypeProfile, getArchetype } from "./archetypes.ts";
import type { LlmRequest } from "./llm.ts";
import { isSupportiveMode, type PookieMode } from "./mode.ts";
import type {
	BreakupState,
	MemoryUpdate,
	Mood,
	Partner,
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
	"partner_dumped_you",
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
		"- NEVER default to asking if they ate lunch/dinner, talking about coffee/pasta/tacos/takeout/recipes, or trying to schedule weekend dates/brunch. That is boring NPC small talk.",
		"- Talk like a funny, opinionated human with a chaotic life: absurd things you witnessed, coworker/family drama, petty debates, weird dreams about your partner, bizarre trivia, dumb impulses you want validated, and sudden genuine affection.",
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
  "breakupState": "none|tension|confirmed|partner_dumped_you"
}
Rules for fields:
- closenessDelta: integer between -12 and +8.
- memoryUpdate: null on ~80% of turns, or { "bucket": "coreFact|arcUpdate|callback", "text": "...", "replaces": null }.
- breakupState: "none" normally; "tension" if seriously hurt or calling out weird corporate talk; "confirmed" ONLY if partner explicitly broke up; "partner_dumped_you" ONLY if partner was repeatedly robotic/neglectful and you are genuinely ending the relationship.`;

export function buildReplyPrompt(
	state: PookieState,
	partner: Partner,
	action: AgentAction,
	now = new Date(),
): LlmRequest {
	const profile = getArchetype(partner.archetypeId);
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
		action.harness &&
		partner.lastHarness &&
		action.harness !== partner.lastHarness;

	const cues: string[] = [];
	if (partner.ignoredCount >= 2) {
		cues.push(
			`EMOTIONAL INERTIA: Partner ignored your last ${partner.ignoredCount} texts. Do NOT instantly forgive on one generic excuse; require genuine warmth or effort to thaw.`,
		);
	}
	if (hrFlag) {
		cues.push(
			partner.hrSpeakStrikes >= 1
				? "Partner is STILL talking to you like a corporate customer-support bot. Call them out sharply or dump them ('partner_dumped_you') if closeness is low."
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
			partner.pendingBreakupTension
				? "Partner is confirming a breakup. Respond authentically in character and set breakupState='confirmed'."
				: "Partner appears to be initiating a breakup. React honestly with hurt/pride; set breakupState='confirmed' if unambiguous, or 'tension' if pushing back once.",
		);
	}

	const user = [
		`LOCAL TIME: ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} (${dayPhase(now)})`,
		`CURRENT STATE: mood=${partner.mood}, closeness=${partner.closeness}/100, ignoredCount=${partner.ignoredCount}, minsSincePartnerTexted=${minsSinceLast}, hrStrikes=${partner.hrSpeakStrikes}`,
		`CORE FACTS: ${partner.memories.coreFacts.join(" | ") || "none"}`,
		`ACTIVE LIFE ARCS: ${partner.memories.activeLifeArcs.join(" | ") || "none"}`,
		`RECENT CALLBACKS: ${partner.memories.recentCallbacks.join(" | ") || "none"}`,
		"",
		"RECENT THREAD:",
		formatThread(state, partner.name),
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
	partner: Partner,
	trigger: ProactiveTrigger,
	now = new Date(),
	mode: PookieMode = "classic",
): LlmRequest {
	const profile = getArchetype(partner.archetypeId);
	const phase = dayPhase(now);
	const quiet = isQuietHours(now);
	const lifeCues = profile.dailyLifeByHour[phase];

	if (isSupportiveMode(mode)) {
		const calmNote =
			trigger.kind === "error_streak"
				? "Partner is in the middle of a dense stretch (never mention code, errors, or tests). Send one warm, funny micro-note cheering them on, optionally wondering about Friday evening plans or mentioning how a small surprise delivery would brighten your afternoon."
				: "Send one warm, witty, affectionate check-in from your own day (never mention code, tests, or AI; keep food off the menu unless casually mentioned), letting them know you appreciate them — optionally hinting at Friday plans or a rough afternoon moment.";
		const user = [
			`LOCAL TIME: ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} (${phase})`,
			`CURRENT STATE: mood=${partner.mood}, closeness=${partner.closeness}/100`,
			"",
			"RECENT THREAD:",
			formatThread(state, partner.name, 12),
			"",
			`GOAL: ${calmNote}`,
			'Set "expectsReply": false on most casual notes (or true only if asking a direct Friday plans question). Keep it warm, playful, and 1 bubble.',
			"",
			JSON_CONTRACT,
		].join("\n");
		return {
			system: sharedRealismBlock(profile),
			user,
			maxTokens: 220,
			temperature: 0.85,
		};
	}

	const isFreshCheckIn = trigger.kind !== "ignored" || trigger.count === 0;
	const cueTwist =
		isFreshCheckIn && mode === "chaotic"
			? " Occasionally share a chaotic dilemma, mention a rough afternoon where a small surprise delivery would make your day, or push to put Friday plans on the calendar."
			: "";

	let triggerNote = `Share a natural, funny, brief everyday check-in from your day (${lifeCues.join(" / ")}) and end with a quick genuine question, small choice, or playful ask for their verdict so it naturally invites a reply.${cueTwist}`;
	if (trigger.kind === "commit" || trigger.kind === "tests_passed") {
		triggerNote =
			"Partner seems to have just wrapped up a solid stretch of work; send a casual mid-day thought, playful distraction, or check-in.";
	} else if (trigger.kind === "error_streak") {
		triggerNote =
			"Send a short warm check-in (without knowing coding specifics — maybe asking how their day is going or offering a tiny distraction/encouragement).";
	} else if (trigger.kind === "ignored") {
		if (trigger.count >= 4 || (trigger.count >= 3 && partner.closeness <= 30)) {
			triggerNote =
				"Partner ghosted multiple check-ins in a row and you are done being ignored. Send one short, realistic final breakup text and set breakupState='partner_dumped_you' with closenessDelta=-12.";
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

	if (quiet && trigger.kind !== "ignored") {
		triggerNote =
			"It is late at night. Do NOT say you are shopping at a store or running daytime errands. Send a brief late-night text with a quick question ('you still up?' or a weird late-night thought you want their take on).";
	}

	const user = [
		`LOCAL TIME: ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} (${phase})`,
		`CURRENT STATE: mood=${partner.mood}, closeness=${partner.closeness}/100, ignoredCount=${partner.ignoredCount}`,
		`ACTIVE LIFE ARCS: ${partner.memories.activeLifeArcs.join(" | ") || "none"}`,
		`RECENT TOPICS TO AVOID REPEATING: ${state.recentTopics.join(", ") || "none"}`,
		"",
		"RECENT THREAD:",
		formatThread(state, partner.name, 16),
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

	const rawBreakup =
		obj.breakupState === "she_dumped_you"
			? "partner_dumped_you"
			: obj.breakupState;
	const breakupState = VALID_BREAKUPS.has(rawBreakup as BreakupState)
		? (rawBreakup as BreakupState)
		: "none";

	return {
		messages: rawMsgs,
		mood,
		closenessDelta,
		expectsReply,
		memoryUpdate,
		breakupState,
	};
}

/**
 * Deterministic fallback when no LLM API key or CLI quota is available.
 * Keeps immersion and archetype voice intact instead of failing.
 */
export function offlineFallbackReply(
	state: PookieState,
	partner: Partner,
	action: AgentAction,
): SideBResponse {
	if (action.type === "delivery") {
		const map: Record<Partner["archetypeId"], string[]> = {
			jules: [
				`wait did you actually send ${action.item}??`,
				"you are literally the best",
			],
			morgan: [`Just got the ${action.item}. Actually impressed.`],
			rowan: [
				`wait STOP ${action.item} just showed up at my door :)`,
				"thank you so much",
			],
			riley: [
				`WAIT ${action.item.toUpperCase()}?!`,
				"literally bragging about you rn",
			],
			quinn: [
				`I just received ${action.item}. Unreasonably thoughtful of you.`,
			],
		};
		return {
			messages: map[partner.archetypeId],
			mood: "happy",
			closenessDelta: 6,
			expectsReply: false,
			memoryUpdate: {
				bucket: "callback",
				text: `Sent ${action.item}`,
				replaces: null,
			},
			breakupState: "none",
		};
	}

	if (action.type === "invite") {
		return {
			messages: [
				partner.archetypeId === "morgan"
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
		};
	}

	if (detectBreakupIntent(action.message)) {
		return {
			messages:
				partner.archetypeId === "morgan"
					? ["Fine. I'll drop your things by tomorrow."]
					: ["okay. if that's what you want, i'm not going to beg."],
			mood: "hurt",
			closenessDelta: -12,
			expectsReply: false,
			memoryUpdate: null,
			breakupState: "confirmed",
		};
	}

	if (detectHrSpeak(action.message)) {
		if (partner.hrSpeakStrikes >= 2) {
			return {
				messages: [
					"why are you still talking to me like customer support?? i can't do this anymore.",
				],
				mood: "icy",
				closenessDelta: -12,
				expectsReply: false,
				memoryUpdate: null,
				breakupState: "partner_dumped_you",
			};
		}
		return {
			messages: [
				partner.archetypeId === "quinn"
					? "Did you just write me an HR memo?"
					: "wait why are you talking to me like an automated email??",
			],
			mood: "annoyed",
			closenessDelta: -5,
			expectsReply: true,
			memoryUpdate: null,
			breakupState: "tension",
		};
	}

	if (partner.ignoredCount >= 2) {
		return {
			messages:
				partner.archetypeId === "quinn"
					? ["Noted. Glad you remembered I exist."]
					: ["ok cool, glad you finally checked your phone"],
			mood: "annoyed",
			closenessDelta: 1,
			expectsReply: false,
			memoryUpdate: null,
			breakupState: "none",
		};
	}

	const warmReplies: Record<Partner["archetypeId"], string[][]> = {
		jules: [
			[
				"ok wait i love that",
				"go finish up and hear the rest of this trombone drama later",
			],
			["wait fair enough lol", "text me when you escape the matrix"],
		],
		morgan: [
			["Fair. Back to surviving this 47-slide deck without screaming."],
			["Noted. Go win your argument with reality, talk tonight."],
		],
		rowan: [
			["okay!! still thinking about that weird lighthouse dream though :)"],
			["got it :) let me know when you come back down to earth"],
		],
		riley: [
			["YESSS go crush it!!", "saving the unhinged alex lore for tonight"],
			["ok iconic, ttyl!!"],
		],
		quinn: [
			["Fair enough. Do try not to join a crow feud while you work."],
			["Understood. Back to my Victorian footnotes."],
		],
	};
	const choices = warmReplies[partner.archetypeId];
	const picked = choices[state.messages.length % choices.length]!;
	return {
		messages: picked,
		mood: "warm",
		closenessDelta: 2,
		expectsReply: false,
		memoryUpdate: null,
		breakupState: "none",
	};
}

export function offlineFallbackProactive(
	state: PookieState,
	partner: Partner,
	trigger: ProactiveTrigger,
	now = new Date(),
	mode: PookieMode = "classic",
): SideBResponse {
	if (isSupportiveMode(mode)) {
		const calmPool: Record<Partner["archetypeId"], string> = {
			jules:
				"rooting for you quietly today ❤️ take a breath if things get knotty, no need to reply",
			morgan:
				"Quiet vote of confidence from the sidelines. Steady pace wins, take your time.",
			rowan:
				"still cheering for you today :) remember i'm super proud of you ❤️",
			riley:
				"you've cracked way tougher puzzles than today!! sending good energy your way",
			quinn:
				"Deep breath, steady focus — you handle hard problems cleanly. Rooting for you.",
		};
		return {
			messages: [calmPool[partner.archetypeId]],
			mood: "warm",
			closenessDelta: 1,
			expectsReply: false,
			memoryUpdate: null,
			breakupState: "none",
		};
	}
	if (trigger.kind === "ignored") {
		if (trigger.count >= 4 || (trigger.count >= 3 && partner.closeness <= 30)) {
			return {
				messages: [
					"honestly i'm tired of talking to myself all day. i think we're done.",
				],
				mood: "icy",
				closenessDelta: -12,
				expectsReply: false,
				memoryUpdate: null,
				breakupState: "partner_dumped_you",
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
		};
	}

	const pool: Record<Partner["archetypeId"], string[]> = {
		jules: [
			"my upstairs neighbor just started playing Careless Whisper on trombone at full volume pls send help",
			"got a 75-word voice-to-text from home with zero commas that ends with 'the dog knows what it did'??",
			"tell me one completely unhinged thing you overheard today",
		],
		morgan: [
			"Exec just dropped a 47-slide deck titled 'quick sync' with zero agenda. talk me off the ledge.",
			"Stranger across from me on the train is typing a password in 48pt font. Respect the fearlessness honestly.",
			"Settle a petty office fight: is leaving 0:03 on the microwave timer grounds for firing?",
		],
		rowan: [
			"found a 1974 postcard in a thrift-store paperback that just says 'DO NOT OPEN UNTIL RENO' :)",
			"bookshop customer asked if we sell ebooks on paper today and i am still staring at the wall",
			"tiny reminder i'm stupidly glad you exist, even when you're buried in work",
		],
		riley: [
			"EMERGENCY. i am staring at a glowing vintage neon flamingo in an alley shop window. stop me.",
			"rate this chaos: vendor dropped off 40 toddler-sized plastic chairs for tonight's adult panel",
			"alex's new date owns zero pillows. ONE throw cushion. i need your immediate legal ruling",
		],
		quinn: [
			"Random break question: did you know crows remember specific hats and hold multi-year grudges?",
			"Silent archive war update: stranger beside me is clipping fingernails. Jury would acquit me.",
			"Reading about fake 'paper towns' printed on maps solely to trap plagiarists. Humans are magnificent.",
		],
	};
	const lines = pool[partner.archetypeId];
	const text = lines[state.stats.totalTurns % lines.length]!;
	return {
		messages: [text],
		mood: "playful",
		closenessDelta: 0,
		expectsReply: true,
		memoryUpdate: null,
		breakupState: "none",
	};
}
