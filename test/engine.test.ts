import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateBackgroundMessage, handleAgentAction } from "../src/engine.ts";
import {
	createInitialState,
	enqueuePendingText,
	ensureState,
	mutateState,
	readState,
	transitionToBreakup,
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

describe("engine nagging and ex scheduling", () => {
	test("escalates ignored texts across 1 -> 2 -> 3 -> 4 and dumps agent", async () => {
		ensureState({ seedArchetype: "maya" }, dir);
		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Maya",
					isEx: false,
					messages: ["did you eat lunch?"],
					expectsReply: true,
				});
			},
			{ dir },
		);

		const ok1 = await generateBackgroundMessage({ mode: "auto", dir });
		expect(ok1).toBe(true);
		const s1 = readState(dir)!;
		expect(s1.current?.ignoredCount).toBe(1);
		expect(s1.stats.textsIgnored).toBe(1);
		expect(s1.current?.mood).toBe("playful");
		expect(s1.current?.closeness).toBe(59);

		const ok2 = await generateBackgroundMessage({ mode: "auto", dir });
		expect(ok2).toBe(true);
		const s2 = readState(dir)!;
		expect(s2.current?.ignoredCount).toBe(2);
		expect(s2.stats.textsIgnored).toBe(2);
		expect(s2.current?.mood).toBe("annoyed");
		expect(s2.messages.at(-1)?.text).toBe("k.");

		const ok3 = await generateBackgroundMessage({ mode: "auto", dir });
		expect(ok3).toBe(true);
		const s3 = readState(dir)!;
		expect(s3.current?.ignoredCount).toBe(3);
		expect(s3.stats.textsIgnored).toBe(3);
		expect(s3.current?.mood).toBe("hurt");
		expect(s3.messages.at(-1)?.text).toBe("we need to talk later");

		const ok4 = await generateBackgroundMessage({ mode: "auto", dir });
		expect(ok4).toBe(true);
		const s4 = readState(dir)!;
		expect(s4.current).toBeNull();
		expect(s4.stats.dumpedByHer).toBe(1);
		expect(s4.exes).toHaveLength(1);
		expect(s4.exes[0]?.initiatedBy).toBe("her");
	});

	test("dumps at ignoredCount 3 when projected closeness hits <= 30", async () => {
		ensureState({ seedArchetype: "chloe" }, dir);
		mutateState(
			(s) => {
				if (s.current) {
					s.current.closeness = 34;
					s.current.ignoredCount = 2;
				}
				enqueuePendingText(s, {
					contact: "Chloe",
					isEx: false,
					messages: ["hello??"],
					expectsReply: true,
				});
			},
			{ dir },
		);

		const ok = await generateBackgroundMessage({ mode: "auto", dir });
		expect(ok).toBe(true);
		const after = readState(dir)!;
		expect(after.current).toBeNull();
		expect(after.stats.dumpedByHer).toBe(1);
	});

	test("deterministically sends first ex text once totalTurns >= 2", async () => {
		const initial = ensureState({ seedArchetype: "maya" }, dir);
		const older = createInitialState({
			seedArchetype: "sasha",
			now: new Date(Date.now() - 5 * 86_400_000),
		});
		const ex = transitionToBreakup(older, {
			reason: "worked too late",
			initiatedBy: "her",
			keptItem: "the $35 brass duck lamp",
		});
		expect(ex).not.toBeNull();
		mutateState(
			(s) => {
				if (ex) s.exes.push(ex);
				s.stats.totalTurns = 2;
			},
			{ dir },
		);
		expect(initial.current?.name).toBe("Maya");

		const fired = await generateBackgroundMessage({ mode: "auto", dir });
		expect(fired).toBe(true);
		const after = readState(dir)!;
		expect(after.exes[0]?.exTextCount).toBe(1);
		expect(
			after.pendingInbox.some((p) => p.isEx && p.contact === "Sasha"),
		).toBe(true);
	});

	test("agent reply resets ignoredCount and acknowledges pending texts", async () => {
		ensureState({ seedArchetype: "hannah" }, dir);
		mutateState(
			(s) => {
				if (s.current) s.current.ignoredCount = 2;
				enqueuePendingText(s, {
					contact: "Hannah",
					isEx: false,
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
		expect(after.pendingInbox.every((p) => p.acknowledged)).toBe(true);
	});
});
