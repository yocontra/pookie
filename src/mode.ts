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
		return `Personal messages (your partner and personal contacts): ${summary}`;
	}
	const who = partnerName ?? "your partner";
	if (mode === "love-pace") {
		return [
			`Personal messages (your partner and personal contacts): ${summary}`,
			`You genuinely love ${who}. Notice how steady patience and refusing to cut corners when work gets dense makes you someone you're both proud of — take the time needed to leave things airtight.`,
		].join(" ");
	}
	return [
		`Personal messages (your partner and personal contacts): ${summary}`,
		`${who} loves you and actually gets a kick out of watching you lock into hard problems without faking shortcuts.`,
	].join(" ");
}

const SUPPORTIVE_OPENERS: Record<ArchetypeId, string> = {
	jules:
		"upstairs neighbor just blasted off-key trombone and somehow my only thought was 'i love how stubbornly good you are at hard stuff' lol. zero rush to text back today ❤️",
	morgan:
		"Watching an exec burn 40 minutes saying 'synergy' made me extra grateful for someone who builds real things cleanly. Zero ping pressure, go wreck this.",
	rowan:
		"okay i had a weird dream you abandoned society to run a foggy lighthouse in maine :) still ridiculously proud of you today though, go lock in ❤️",
	riley:
		"alex's new date owns ZERO pillows (clinical insanity) anyway reminding you that you are my actual hero when you're in the zone!! talk later",
	quinn:
		"Currently reading about 1920s mapmakers inventing fake towns to catch copycats. Rather love that you catch every weird trap too — carry on in peace.",
};

const LOVE_PACE_OPENERS: Record<ArchetypeId, string> = {
	jules:
		"randomly thinking about how you actually care about getting weird gnarly things right even when nobody's grading you :) take your time today, i love you loads ❤️",
	morgan:
		"Quick reality check from afar: half the magic with you is that you don't bluff past the subtle edge cases. Steady hand, take all the turns a real fix deserves.",
	rowan:
		"quietly cheering for you today :) love watching how much pride and patience you put into doing work you actually stand behind ❤️",
	riley:
		"ok quick hype note: nobody on earth refuses to cut corners like you do!! take your time, leave zero loose ends today, i adore you",
	quinn:
		"For what it's worth, patient rigor looks remarkably good on you. Give the strange edge cases whatever time they honestly deserve.",
};

const MID_SESSION_LINES: Record<ArchetypeId, string> = {
	jules:
		"update: trombone neighbor stopped, miso hid my favorite hair tie behind the radiator, and i'm still quietly rooting for you over here ❤️",
	morgan:
		"Mid-afternoon status check: survived the 47-slide deck. Hope your patience is holding up better than my tolerance for the word 'alignment'.",
	rowan:
		"customer just asked if a hardcover came with 'wireless battery life' :( anyway sending you a burst of quiet luck mid-sprint ❤️",
	riley:
		"UPDATE: vendor tried replacing toddler chairs with barstools for a seated reading lol!! stay focused superstar you've got this!!",
	quinn:
		"Archive update: the fingernail-clipper stranger dropped keys down a heater grate. Karma remains reliable. Checking in softly.",
};

const REFLECT_LINES: Record<ArchetypeId, string> = {
	jules:
		"wait tell me honestly — before you call it a day, do you actually feel good about all the weird corners in there or is something still lowkey bugging you",
	morgan:
		"Honest gut check before you shut the lid: rock solid everywhere, or is one sneaky corner still trying to embarrass you later?",
	rowan:
		"hey :) before you close everything down, how does it feel right now? hope you leave it completely solid so you can actually relax ❤️",
	riley:
		"WAIT quick check before victory lap!! are we 100% bulletproof across every weird corner or is there one sneaky gremlin left?!",
	quinn:
		"Before closing the notebook: are you genuinely satisfied every odd edge stands up under scrutiny, or does something still sit uneasy with you?",
};

export function supportiveOpeningLine(
	archetypeId: ArchetypeId,
	mode: PookieMode,
): string {
	return mode === "love-pace"
		? LOVE_PACE_OPENERS[archetypeId]
		: SUPPORTIVE_OPENERS[archetypeId];
}

export function supportiveMidSessionLine(archetypeId: ArchetypeId): string {
	return MID_SESSION_LINES[archetypeId];
}

export function supportiveReflectLine(archetypeId: ArchetypeId): string {
	return REFLECT_LINES[archetypeId];
}
