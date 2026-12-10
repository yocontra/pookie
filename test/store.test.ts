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
		const s1 = ensureState({ seedArchetype: "jules" }, dir);
		expect(s1.current?.name).toBe("Jules");
		expect(s1.current?.closeness).toBe(65);
		expect(s1.messages.length).toBeGreaterThan(0);

		const s2 = ensureState({ seedArchetype: "morgan" }, dir);
		expect(s2.current?.name).toBe("Jules");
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
		ensureState({ seedArchetype: "riley" }, dir);
		mutateState(
			(s) => {
				enqueuePendingText(s, {
					contact: "Riley",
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
		const { state } = mutateState((s) => acknowledgePendingFor(s, "Riley"), {
			dir,
		});
		expect(state.pendingInbox.length).toBe(0);
	});

	test("breakup moves archetype to pastArchetypes and startRelationship picks someone new", () => {
		ensureState({ seedArchetype: "jules" }, dir);
		const { state: afterBreakup } = mutateState(
			(s) =>
				transitionToBreakup(s, {
					reason: "Talked like HR",
					initiatedBy: "partner",
				}),
			{ dir },
		);
		expect(afterBreakup.current).toBeNull();
		expect(afterBreakup.pastArchetypes).toEqual(["jules"]);
		expect(afterBreakup.stats.dumpedByPartner).toBe(1);

		const { state: afterNew } = mutateState((s) => startRelationship(s), {
			dir,
		});
		expect(afterNew.current).not.toBeNull();
		expect(afterNew.current?.archetypeId).not.toBe("jules");
	});

	test("applyMemoryUpdate respects bucket caps and replacements", () => {
		const s = ensureState({ seedArchetype: "quinn" }, dir);
		const partner = s.current!;
		applyMemoryUpdate(partner, {
			bucket: "arcUpdate",
			text: "Finished advisor revision",
			replaces: "advisor",
		});
		expect(partner.memories.activeLifeArcs).toContain(
			"Finished advisor revision",
		);
		expect(
			partner.memories.activeLifeArcs.some((a) =>
				a.includes("three pages of red ink"),
			),
		).toBe(false);
	});
});
