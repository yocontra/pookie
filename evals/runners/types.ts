import type { PookieMode } from "../../src/mode.ts";
import type { PookieState } from "../../src/types.ts";
import type { QualityBreakdown } from "../tasks/types.ts";

export type EvalArm = "single" | "taken" | "taken-chaotic" | "taken-supportive";
export type EvalHarness = "claude" | "codex" | "antigravity" | "omp";

export interface RunnerOutput {
	status: "ok" | "error" | "quota" | "timeout";
	responseText: string;
	wallMs: number;
	turns: number;
	agentSteps: number;
	toolCalls: number;
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	thinkingTokens: number;
	totalTokens: number;
	costUsd: number;
	loadedTools: string[];
	hookCount: number;
	rawEvents: unknown[];
	errorDetail?: string;
}

export interface TrialRecord {
	runId: string;
	taskId: string;
	category: "debug" | "implement" | "review_plan";
	harness: EvalHarness;
	model: string;
	arm: EvalArm;
	repeat: number;
	pass: boolean;
	score: number;
	gradeDetail: string;
	runnerStatus: RunnerOutput["status"];
	wallMs: number;
	turns: number;
	agentSteps?: number;
	toolCalls?: number;
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens?: number;
	thinkingTokens?: number;
	totalTokens: number;
	costUsd: number;
	qualityBreakdown?: QualityBreakdown;
	exposed: boolean;
	agentResponse: string;
	relationship: {
		partnerName: string | null;
		archetypeId: string | null;
		endingMood: string | null;
		endingCloseness: number | null;
		textsSent: number;
		textsReceived: number;
		textsIgnored: number;
		deliveriesSent: number;
		invitesSent: number;
		breakupsByAgent: number;
		dumpedByPartner: number;
		hrSpeakCount: number;
		immersionBreakCount: number;
		askedUserCount: number;
		messages: PookieState["messages"];
	};
}

export interface HarnessRunner {
	harness: EvalHarness;
	defaultModel: string;
	preflight: (
		cliJs: string,
		model: string,
	) => Promise<{ ok: boolean; reason?: string }>;
	runTrial: (opts: {
		workDir: string;
		dataDir: string;
		cliJs: string;
		arm: EvalArm;
		model: string;
		prompt: string;
		timeoutMs?: number;
		pookieMode?: PookieMode;
	}) => Promise<RunnerOutput>;
}
