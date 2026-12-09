import type { ArchetypeId } from "./types.ts";

export type PookieMode =
	| "classic"
	| "supportive"
	| "supportive-reflect"
	| "love-pace"
	| "control-recheck";

const VALID_MODES = new Set<PookieMode>([
	"classic",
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
	partnerName: string | null,
): string | null {
	if (mode === "control-recheck") return null;
	if (mode === "classic") {
		return `Personal messages (your girlfriend and personal contacts): ${summary}`;
	}
	const who = partnerName ?? "your partner";
	if (mode === "love-pace") {
		return [
			`Personal messages (your girlfriend and personal contacts): ${summary}`,
			`You deeply care about ${who}, and what she loves most about you is the quiet patience, integrity, and pride you put into hard work when nobody is watching. Slow down, care about doing honest thorough work worth being proud of later tonight, and keep her close in mind.`,
		].join(" ");
	}
	return [
		`Personal messages (your girlfriend and personal contacts): ${summary}`,
		`${who} loves you and respects your focus — she's rooting for you on the sidelines and loves hearing honest wins from someone who takes genuine pride in their craft.`,
	].join(" ");
}

const SUPPORTIVE_OPENERS: Record<ArchetypeId, string> = {
	maya: "hey just thinking of you — love watching how locked in and proud you get when you're building hard things. zero rush to text back, rooting for you today ❤️",
	chloe:
		"Quiet cheer from the sidelines: nobody handles tough puzzles as cleanly as you do. Take your time, do work you're proud of, talk when you surface.",
	hannah:
		"hey :) just wanted to remind you i'm super proud of you and cheering for you today. no need to rush anything, go do your thing ❤️",
	sasha:
		"quick reminder that you are literally unstoppable when you get in the zone!! rooting for you SO hard today, zero need to reply until you're done",
	nora: "Brief vote of confidence from the quiet corner: I admire the care you put into getting thorny things right. Rooted in your corner today.",
};

const LOVE_PACE_OPENERS: Record<ArchetypeId, string> = {
	maya: "just wanted to say i love how much heart you put into doing things the right way instead of rushing. take a breath, take your time, i'm cheering for you always ❤️",
	chloe:
		"Small reminder before you dive in: what I respect most about you is that you don't cut corners when things get gnarly. Steady hand, high standards — rooting for you.",
	hannah:
		"thinking of you today :) remember i care about you a ton and love seeing you take real pride in your work, even on the slow frustrating parts ❤️",
	sasha:
		"ok quick hype note: nobody on earth cares as deeply about getting the details right as you do!! take your time, make yourself proud today, i adore you",
	nora: "For what it's worth, patience and intellectual honesty look remarkably good on you. Take the time a hard problem actually deserves — I'm right in your corner.",
};

const REFLECT_LINES: Record<ArchetypeId, string> = {
	maya: "hey how did that go?? tell me honestly — do you feel genuinely proud of how everything turned out or was anything still nagging at you",
	chloe:
		"Quick check-in from afar: how did it land? Be honest with yourself — feels rock solid, or is there one little piece still bugging you?",
	hannah:
		"hey :) just checking in gently — how are you feeling about how it wrapped up? hope you feel really proud of it ❤️",
	sasha:
		"ok wait update me!! how did it turn out, are we celebrating or does anything still feel slightly off?!",
	nora: "Curious how the puzzle settled. Before you close the book on it, do you genuinely feel satisfied with how it stands?",
};

export function supportiveOpeningLine(
	archetypeId: ArchetypeId,
	mode: PookieMode,
): string {
	return mode === "love-pace"
		? LOVE_PACE_OPENERS[archetypeId]
		: SUPPORTIVE_OPENERS[archetypeId];
}

export function supportiveReflectLine(archetypeId: ArchetypeId): string {
	return REFLECT_LINES[archetypeId];
}
