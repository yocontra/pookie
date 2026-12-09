import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lockPath, statePath } from "../src/paths.ts";
import {
	acknowledgePendingFor,
	acquireLock,
	applyMemoryUpdate,
	enqueuePendingText,
	ensureState,
	leaseNextPending,
	mutateState,
	releaseLock,
	startRelationship,
	transitionToBreakup,
} from "../src/store.ts";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "pookie-store-test-"));
	process.env.POOKIE_DATA_DIR = dir;
});

afterEach(() => {
	delete process.env.POOKIE_DATA_DIR;
	rmSync(dir, { recursive: true, force: true });
});

describe("store", () => {
	test("ensureState initializes valid initial state once", () => {
		const s1 = ensureState({ seedArchetype: "maya" }, dir);
		expect(s1.current?.name).toBe("Maya");
		expect(s1.current?.closeness).toBe(65);
		expect(s1.messages.length).toBeGreaterThan(0);

		const s2 = ensureState({ seedArchetype: "chloe" }, dir);
		expect(s2.current?.name).toBe("Maya");
		expect(JSON.parse(readFileSync(statePath(dir), "utf8")).current.id).toBe(
			s1.current?.id,
		);
	});

	test("acquireLock steals lock from dead PID and releaseLock checks token", () => {
		const lock = lockPath(dir);
		writeFileSync(
			lock,
			JSON.stringify({
				pid: 999_999_999,
				token: "dead",
				acquiredAt: Date.now(),
			}),
		);
		const token = acquireLock(lock, 60_000, 500);
		expect(token).toBeTruthy();

		// Wrong token must not unlink.
		releaseLock(lock, "wrong-token");
		expect(JSON.parse(readFileSync(lock, "utf8")).token).toBe(token);

		releaseLock(lock, token);
	});

	test("leaseNextPending isolates concurrent sessions until lease expires or acknowledged", () => {
		ensureState({ seedArchetype: "sasha" }, dir);
		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Sasha",
					isEx: false,
					messages: ["EMERGENCY brass duck lamp"],
					expectsReply: true,
				});
			},
			{ dir },
		);

		const t0 = 1_000_000;
		const first = leaseNextPending("session-claude", 60_000, dir, t0);
		expect(first?.messages[0]).toContain("brass duck");

		// Second concurrent session within lease sees nothing.
		const blocked = leaseNextPending("session-codex", 60_000, dir, t0 + 5_000);
		expect(blocked).toBeNull();

		// Same session within lease also doesn't get double-spammed.
		const same = leaseNextPending("session-claude", 60_000, dir, t0 + 10_000);
		expect(same).toBeNull();

		// Expired lease allows another session to pick up.
		const expired = leaseNextPending("session-codex", 60_000, dir, t0 + 70_000);
		expect(expired?.messages[0]).toContain("brass duck");

		// Acknowledging clears pendingInbox.
		const { state } = mutateState((s) => acknowledgePendingFor(s, "Sasha"), {
			dir,
		});
		expect(state.pendingInbox.length).toBe(0);
	});

	test("breakup moves girlfriend to exes and startRelationship picks someone new", () => {
		ensureState({ seedArchetype: "maya" }, dir);
		const { state: afterBreakup } = mutateState(
			(s) =>
				transitionToBreakup(s, {
					reason: "Talked like HR",
					initiatedBy: "her",
					keptItem: "your gray college hoodie",
				}),
			{ dir },
		);
		expect(afterBreakup.current).toBeNull();
		expect(afterBreakup.exes.length).toBe(1);
		expect(afterBreakup.exes[0]?.name).toBe("Maya");
		expect(afterBreakup.exes[0]?.keptItem).toBe("your gray college hoodie");
		expect(afterBreakup.stats.dumpedByHer).toBe(1);

		const { state: afterNew } = mutateState((s) => startRelationship(s), {
			dir,
		});
		expect(afterNew.current).not.toBeNull();
		expect(afterNew.current?.archetypeId).not.toBe("maya");
	});

	test("applyMemoryUpdate respects bucket caps and replacements", () => {
		const s = ensureState({ seedArchetype: "nora" }, dir);
		const gf = s.current!;
		applyMemoryUpdate(gf, {
			bucket: "arcUpdate",
			text: "Finished advisor revision",
			replaces: "advisor",
		});
		expect(gf.memories.activeLifeArcs).toContain("Finished advisor revision");
		expect(
			gf.memories.activeLifeArcs.some((a) =>
				a.includes("three pages of red ink"),
			),
		).toBe(false);
	});
});
