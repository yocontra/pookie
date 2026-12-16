import { describe, expect, test } from "bun:test";
import {
	buildProactivePrompt,
	buildReplyPrompt,
	detectBreakupIntent,
	detectHrSpeak,
	isQuietHours,
	offlineFallbackProactive,
	offlineFallbackReply,
	parseSideBResponse,
} from "../src/prompts.ts";
import { createInitialState } from "../src/store.ts";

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
			"breakupState": "none"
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

		const state = createInitialState({ seedArchetype: "jules", now: late });
		const req = buildProactivePrompt(
			state,
			state.current!,
			{ kind: "midday" },
			late,
		);
		expect(req.user).toContain("late at night");
	});

	test("buildReplyPrompt and offlineFallbackReply enforce HR-speak breakup stakes", () => {
		const state = createInitialState({ seedArchetype: "jules" });
		const partner = state.current!;
		partner.hrSpeakStrikes = 2;
		const req = buildReplyPrompt(state, partner, {
			type: "text",
			message: "Certainly! I appreciate your patience.",
		});
		expect(req.user).toContain("customer-support bot");

		const fallback = offlineFallbackReply(state, partner, {
			type: "text",
			message: "Certainly! I appreciate your patience.",
		});
		expect(fallback.breakupState).toBe("partner_dumped_you");
	});

	test("buildProactivePrompt and offlineFallbackProactive escalate ignored check-ins and dump on 4th ignore or low closeness", () => {
		const state = createInitialState({ seedArchetype: "morgan" });
		const partner = state.current!;
		const noon = new Date(2026, 5, 1, 13, 0);

		const step1 = offlineFallbackProactive(
			state,
			partner,
			{ kind: "ignored", count: 1 },
			noon,
		);
		expect(step1.mood).toBe("playful");
		expect(step1.closenessDelta).toBe(-2);
		expect(step1.breakupState).toBe("none");

		const step2 = offlineFallbackProactive(
			state,
			partner,
			{ kind: "ignored", count: 2 },
			noon,
		);
		expect(step2.mood).toBe("annoyed");
		expect(step2.closenessDelta).toBe(-5);
		expect(step2.breakupState).toBe("none");

		const step3 = offlineFallbackProactive(
			state,
			partner,
			{ kind: "ignored", count: 3 },
			noon,
		);
		expect(step3.mood).toBe("hurt");
		expect(step3.closenessDelta).toBe(-8);
		expect(step3.breakupState).toBe("tension");

		const step4 = offlineFallbackProactive(
			state,
			partner,
			{ kind: "ignored", count: 4 },
			noon,
		);
		expect(step4.mood).toBe("icy");
		expect(step4.closenessDelta).toBe(-12);
		expect(step4.expectsReply).toBe(false);
		expect(step4.breakupState).toBe("partner_dumped_you");

		const prompt4 = buildProactivePrompt(
			state,
			partner,
			{ kind: "ignored", count: 4 },
			noon,
		);
		expect(prompt4.user).toContain("partner_dumped_you");

		const lowClosenessPartner = { ...partner, closeness: 30 };
		const low3 = offlineFallbackProactive(
			state,
			lowClosenessPartner,
			{ kind: "ignored", count: 3 },
			noon,
		);
		expect(low3.breakupState).toBe("partner_dumped_you");
		const promptLow3 = buildProactivePrompt(
			state,
			lowClosenessPartner,
			{ kind: "ignored", count: 3 },
			noon,
		);
		expect(promptLow3.user).toContain("partner_dumped_you");
	});
});
