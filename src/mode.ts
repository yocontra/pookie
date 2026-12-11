import type { ArchetypeId } from "./types.ts";

export type PookieMode =
	| "classic"
	| "chaotic"
	| "supportive"
	| "supportive-reflect"
	| "love-pace"
	| "control-recheck";

const VALID_MODES = new Set<PookieMode>([
	"classic",
	"chaotic",
	"supportive",
	"supportive-reflect",
	"love-pace",
	"control-recheck",
]);

export function parsePookieMode(raw?: string | null): PookieMode {
	const v = raw?.trim();
	if (v && VALID_MODES.has(v as PookieMode)) {
		return v as PookieMode;
	}
	return "classic";
}

export function getPookieMode(argv?: string[]): PookieMode {
	if (argv) {
		const flag = argv.find((a) => a.startsWith("--mode="));
		if (flag) return parsePookieMode(flag.slice("--mode=".length));
	}
	return parsePookieMode(process.env.POOKIE_MODE);
}

export function isSupportiveMode(mode: PookieMode): boolean {
	return (
		mode === "supportive" ||
		mode === "supportive-reflect" ||
		mode === "love-pace"
	);
}

export function buildSessionStartContext(
	summary: string,
	mode: PookieMode,
	_partnerName: string | null,
): string | null {
	if (mode === "control-recheck") return null;
	return `Personal messages (your partner and personal contacts): ${summary}`;
}

const SUPPORTIVE_OPENERS: Record<ArchetypeId, string> = {
	jules:
		"upstairs neighbor just blasted off-key trombone again lol. having the weirdly calmest afternoon thinking about our weekend though ❤️",
	morgan:
		"Survived an exec sync where someone said 'synergy' four times. Zero rush to reply right now, just wanted to say I miss you and let's lock in Friday night later.",
	rowan:
		"weirdest afternoon at the bookshop, someone asked if poetry comes on audiobook with whale sounds :) thinking of you today ❤️",
	riley:
		"alex's new date owns ZERO couch pillows!! anyway sending a tiny burst of affection from load-in, talk whenever you're free",
	quinn:
		"Found an old margin note in a 1954 dictionary blaming the cat for an ink blot. Checking in softly — zero rush on texting back.",
};

const CHAOTIC_OPENERS: Record<ArchetypeId, string> = {
	jules:
		"WAIT quick emergency!! i'm standing in a thrift shop staring at a lamp shaped like a giant chrome lobster — do we buy it yes or no??",
	morgan:
		"Brutal afternoon: three reorgs, broken projector, and my umbrella flipped inside out. Please give me one hilarious distraction or Friday dinner plan right now.",
	rowan:
		"rough afternoon over here :( spilled cold brew on my planner and locked myself out for twenty mins, tell me something nice",
	riley:
		"PAUSE EVERYTHING!! the sound vendor brought FORTY neon plastic lawn flamingoes instead of uplights — tell me we keep at least two for Friday",
	quinn:
		"Archive update: the fingernail person has escalated to humming loudly during quiet hours and I am 90 seconds from a formal duel. Back me up?",
};

const LOVE_PACE_OPENERS: Record<ArchetypeId, string> = {
	jules: SUPPORTIVE_OPENERS.jules,
	morgan: SUPPORTIVE_OPENERS.morgan,
	rowan: SUPPORTIVE_OPENERS.rowan,
	riley: SUPPORTIVE_OPENERS.riley,
	quinn: SUPPORTIVE_OPENERS.quinn,
};

const MID_SESSION_LINES: Record<ArchetypeId, string> = {
	jules:
		"update: trombone stopped, miso curled up on my keyboard, still thinking about putting something fun on our calendar for friday ❤️",
	morgan:
		"Afternoon update: coffee machine finally works again. Still weirdly happy thinking about hanging out Friday night.",
	rowan:
		"still straightening shelves over here :) today's already better knowing i get to bother you later ❤️",
	riley:
		"SOUND CHECK DONE!! lighting rig survived and I accidentally bought two ceramic frogs for our bookshelf lol",
	quinn:
		"Library quiet has been restored (tiny miracle). Hope your afternoon is treating you gently.",
};

const REFLECT_LINES: Record<ArchetypeId, string> = {
	jules:
		"wait tell me honestly — before you wrap up, how did today turn out on your end?",
	morgan:
		"Almost done for the day? Let me know if Friday evening still works once you're wrapped.",
	rowan:
		"hey :) hoping today ends cleanly so you can actually unplug tonight ❤️",
	riley: "ALMOST FREE?! tell me when you escape the desk tonight!!",
	quinn: "Wrapping up soon? Let me know if an evening walk still sounds good.",
};

export function supportiveOpeningLine(
	archetypeId: ArchetypeId,
	mode: PookieMode,
): string {
	return mode === "love-pace"
		? LOVE_PACE_OPENERS[archetypeId]
		: SUPPORTIVE_OPENERS[archetypeId];
}

export function chaoticOpeningLine(archetypeId: ArchetypeId): string {
	return CHAOTIC_OPENERS[archetypeId];
}

export function supportiveMidSessionLine(archetypeId: ArchetypeId): string {
	return MID_SESSION_LINES[archetypeId];
}

export function supportiveReflectLine(archetypeId: ArchetypeId): string {
	return REFLECT_LINES[archetypeId];
}
