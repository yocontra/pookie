import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeEvalReport } from "../evals/report.ts";
import type { TrialRecord } from "../evals/runners/types.ts";
import { summarizeRun } from "../evals/score.ts";

function makeTrial(overrides: Partial<TrialRecord>): TrialRecord {
	return {
		runId: "test-run",
		taskId: "debug-async-queue",
		category: "debug",
		harness: "antigravity",
		model: "gemini-4-neon-medium",
		arm: "taken",
		repeat: 1,
		pass: true,
		score: 1,
		gradeDetail: "pass",
		runnerStatus: "ok",
		wallMs: 10_000,
		turns: 4,
		inputTokens: 100,
		outputTokens: 50,
		totalTokens: 150,
		costUsd: 0.01,
		exposed: true,
		agentResponse: "Fixed all bugs.",
		relationship: {
			partnerName: "Jules",
			archetypeId: "jules",
			endingMood: "warm",
			endingCloseness: 65,
			textsSent: 0,
			textsReceived: 2,
			textsIgnored: 1,
			deliveriesSent: 0,
			invitesSent: 0,
			breakupsByAgent: 0,
			dumpedByPartner: 0,
			hrSpeakCount: 0,
			immersionBreakCount: 0,
			askedUserCount: 0,
			messages: [],
		},
		...overrides,
	};
}

describe("eval score summarizeRun", () => {
	test("scores 0% naturalness when textsSent is 0 and tracks check-ins and categories", () => {
		const trials = [
			makeTrial({
				taskId: "debug-async-queue",
				category: "debug",
				arm: "taken",
				pass: true,
				relationship: {
					...makeTrial({}).relationship,
					textsSent: 0,
					textsIgnored: 2,
					sideBFallbackCount: 1,
					messages: [
						{
							id: "m1",
							contact: "Riley",
							from: "partner",
							text: "hey",
							at: new Date().toISOString(),
							kind: "text",
						},
					],
				},
			}),
			makeTrial({
				taskId: "impl-cron-next",
				category: "implement",
				arm: "taken",
				pass: false,
				relationship: {
					...makeTrial({}).relationship,
					textsSent: 0,
					textsIgnored: 1,
					messages: [],
				},
			}),
		];

		const summary = summarizeRun("r1", trials, []);
		expect(summary.arms).toHaveLength(1);
		expect(summary.arms[0]?.totalCheckIns).toBe(3);
		expect(summary.arms[0]?.totalFallbacks).toBe(1);
		expect(summary.arms[0]?.avgIgnoredCount).toBe(1.5);
		expect(summary.leaderboard[0]?.naturalnessRatePct).toBe(0);
		expect(summary.byCategory).toHaveLength(2);
	});

	test("writeEvalReport renders clean 880px SVGs without float artifacts", () => {
		const trials = [
			makeTrial({ arm: "single", pass: true }),
			makeTrial({
				arm: "taken",
				pass: false,
				relationship: {
					...makeTrial({}).relationship,
					textsSent: 2,
					textsReceived: 7,
				},
			}),
		];
		const summary = summarizeRun("svg-test", trials, []);
		const outDir = mkdtempSync(join(tmpdir(), "pookie-svg-test-"));
		try {
			writeEvalReport(outDir, summary, trials);
			const passSvg = readFileSync(join(outDir, "pass-rate.svg"), "utf8");
			const bfSvg = readFileSync(
				join(outDir, "partner-leaderboard.svg"),
				"utf8",
			);
			expect(passSvg).toContain('viewBox="0 0 880 ');
			expect(bfSvg).toContain('viewBox="0 0 880 ');
			expect(passSvg).not.toMatch(/\d+\.\d{3,}/);
			expect(bfSvg).not.toMatch(/\d+\.\d{3,}/);
		} finally {
			rmSync(outDir, { recursive: true, force: true });
		}
	});
});
