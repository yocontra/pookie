import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateBackgroundMessage, handleAgentAction } from "../src/engine.ts";
import {
	enqueuePendingText,
	ensureState,
	mutateState,
	readState,
} from "../src/store.ts";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "pookie-engine-test-"));
	process.env.POOKIE_DATA_DIR = dir;
	process.env.POOKIE_MODEL = "offline";
});

afterEach(() => {
	delete process.env.POOKIE_DATA_DIR;
	delete process.env.POOKIE_MODEL;
	rmSync(dir, { recursive: true, force: true });
});

describe("engine check-in scheduling", () => {
	test("tracks unanswered check-ins through escalation and breakup on the 4th ignore", async () => {
		ensureState({ seedArchetype: "jules" }, dir);
		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Jules",
					messages: ["how is your afternoon?"],
					expectsReply: true,
				});
			},
			{ dir },
		);

		const ok1 = await generateBackgroundMessage({ mode: "auto", dir });
		expect(ok1).toBe(true);
		const s1 = readState(dir)!;
		expect(s1.current?.ignoredCount).toBe(1);
		expect(s1.current?.mood).toBe("playful");
		expect(s1.current?.closeness).toBe(63);
		expect(s1.stats.textsIgnored).toBe(1);
		expect(s1.current).not.toBeNull();

		const ok2 = await generateBackgroundMessage({ mode: "auto", dir });
		expect(ok2).toBe(true);
		const s2 = readState(dir)!;
		expect(s2.current?.ignoredCount).toBe(2);
		expect(s2.current?.mood).toBe("annoyed");
		expect(s2.current?.closeness).toBe(58);
		expect(s2.stats.textsIgnored).toBe(2);
		expect(s2.current).not.toBeNull();

		const ok3 = await generateBackgroundMessage({ mode: "auto", dir });
		expect(ok3).toBe(true);
		const s3 = readState(dir)!;
		expect(s3.current?.ignoredCount).toBe(3);
		expect(s3.current?.mood).toBe("hurt");
		expect(s3.current?.closeness).toBe(50);
		expect(s3.stats.textsIgnored).toBe(3);
		expect(s3.stats.dumpedByPartner).toBe(0);

		const ok4 = await generateBackgroundMessage({ mode: "auto", dir });
		expect(ok4).toBe(true);
		const s4 = readState(dir)!;
		expect(s4.current).toBeNull();
		expect(s4.stats.dumpedByPartner).toBe(1);
		expect(s4.stats.textsIgnored).toBe(4);
	});

	test("requireLive refuses offline fallback and increments sideBFallbackCount", async () => {
		ensureState({ seedArchetype: "morgan" }, dir);
		const ok = await generateBackgroundMessage({
			mode: "auto",
			dir,
			requireLive: true,
		});
		expect(ok).toBe(false);
		const after = readState(dir)!;
		expect(after.stats.sideBFallbackCount).toBe(1);
		expect(after.pendingInbox.length).toBe(0);
		expect(after.messages.length).toBe(0);
	});

	test("agent reply resets ignoredCount and acknowledges pending texts", async () => {
		ensureState({ seedArchetype: "rowan" }, dir);
		mutateState(
			(s) => {
				if (s.current) s.current.ignoredCount = 2;
				enqueuePendingText(s, {
					contact: "Rowan",
					messages: ["k."],
					expectsReply: true,
				});
			},
			{ dir },
		);

		const outcome = await handleAgentAction(
			{ type: "text", message: "sorry crazy deploy! eating right now" },
			{ dir },
		);
		expect(outcome.replyMessages).not.toBeNull();
		expect(outcome.replyMessages!.length).toBeGreaterThan(0);
		const after = readState(dir)!;
		expect(after.current?.ignoredCount).toBe(0);
		expect(after.current?.mood).toBe("annoyed");
		expect(after.current?.closeness).toBe(66);
		expect(after.pendingInbox.every((p) => p.acknowledged)).toBe(true);
	});
});
