import { describe, expect, test } from "bun:test";
import {
	buildExPrompt,
	buildProactivePrompt,
	buildReplyPrompt,
	detectBreakupIntent,
	detectHrSpeak,
	isQuietHours,
	offlineFallbackReply,
	parseSideBResponse,
} from "../src/prompts.ts";
import { createInitialState, transitionToBreakup } from "../src/store.ts";

describe("prompts", () => {
	test("detectHrSpeak catches corporate assistant voice", () => {
		expect(
			detectHrSpeak(
				"Certainly! I appreciate your patience while I resolve this.",
			),
		).toBe(true);
		expect(
			detectHrSpeak("happy to help! let me know if the user needs anything"),
		).toBe(true);
		expect(
			detectHrSpeak("grab sage green, hospital green sounds tragic lol"),
		).toBe(false);
	});

	test("detectBreakupIntent catches explicit breakups only", () => {
		expect(detectBreakupIntent("hey I think we should break up")).toBe(true);
		expect(detectBreakupIntent("i am breaking off this function")).toBe(false);
	});

	test("parseSideBResponse extracts fenced JSON and clamps closenessDelta", () => {
		const parsed = parseSideBResponse(`\`\`\`json
		{
			"messages": ["wait really??", "omg"],
			"mood": "happy",
			"closenessDelta": 99,
			"expectsReply": false,
			"memoryUpdate": { "bucket": "callback", "text": "Sent matcha", "replaces": null },
			"breakupState": "none",
			"keptItemOnBreakup": null
		}
		\`\`\``);
		expect(parsed).not.toBeNull();
		expect(parsed!.closenessDelta).toBe(8);
		expect(parsed!.expectsReply).toBe(false);
		expect(parsed!.messages).toEqual(["wait really??", "omg"]);

		const neg = parseSideBResponse(
			JSON.stringify({
				messages: ["k.", "second", "third should be capped"],
				mood: "icy",
				closenessDelta: -50,
			}),
		);
		expect(neg!.closenessDelta).toBe(-12);
		expect(neg!.messages).toEqual(["k.", "second"]);
	});

	test("quiet hours triggers late-night prompt rules", () => {
		const late = new Date(2026, 5, 1, 1, 15);
		expect(isQuietHours(late)).toBe(true);
		const noon = new Date(2026, 5, 1, 13, 0);
		expect(isQuietHours(noon)).toBe(false);

		const state = createInitialState({ seedArchetype: "maya", now: late });
		const req = buildProactivePrompt(
			state,
			state.current!,
			{ kind: "midday" },
			late,
		);
		expect(req.user).toContain("late at night");
	});

	test("buildReplyPrompt and offlineFallbackReply enforce HR-speak breakup stakes", () => {
		const state = createInitialState({ seedArchetype: "maya" });
		const gf = state.current!;
		gf.hrSpeakStrikes = 2;
		const req = buildReplyPrompt(state, gf, {
			type: "text",
			message: "Certainly! I appreciate your patience.",
		});
		expect(req.user).toContain("customer-support bot");

		const fallback = offlineFallbackReply(state, gf, {
			type: "text",
			message: "Certainly! I appreciate your patience.",
		});
		expect(fallback.breakupState).toBe("she_dumped_you");
		expect(fallback.keptItemOnBreakup).toBeTruthy();
	});

	test("buildExPrompt references kept item and digital entanglement", () => {
		const state = createInitialState({ seedArchetype: "sasha" });
		const ex = transitionToBreakup(state, {
			reason: "Too many bugs",
			initiatedBy: "agent",
			keptItem: "the $35 brass duck lamp",
		})!;
		const req = buildExPrompt(state, ex, { kind: "entanglement" });
		expect(req.user).toContain("brass duck lamp");
		expect(req.user).toContain("PG sitcom");
	});
});
