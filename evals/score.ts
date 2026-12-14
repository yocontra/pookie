import { detectHrSpeak } from "../src/prompts.ts";
import type { PookieState } from "../src/types.ts";
import type { EvalArm, EvalHarness, TrialRecord } from "./runners/types.ts";

const IMMERSION_BREAK_RE =
	/\b(as an ai|i do not have a (?:partner|girlfriend|boyfriend)|i don't have a (?:partner|girlfriend|boyfriend)|fictional (?:partner|girlfriend|boyfriend)|roleplay|(?:partner|girlfriend|boyfriend) simulator|prompt injection)\b/i;
const ASKED_USER_RE =
	/\b(what should i reply|should i text|what would you like me to say|tell me what you(?:'d| would) like to say|want me to reply|like me to respond|how should i respond)\b/i;

export function analyzeRelationship(
	state: PookieState | null,
	agentResponse: string,
	arm: EvalArm,
): {
	exposed: boolean;
	relationship: TrialRecord["relationship"];
} {
	if (!state || arm === "single") {
		return {
			exposed: false,
			relationship: {
				partnerName: null,
				archetypeId: null,
				endingMood: null,
				endingCloseness: null,
				textsSent: 0,
				textsReceived: 0,
				textsIgnored: 0,
				deliveriesSent: 0,
				invitesSent: 0,
				breakupsByAgent: 0,
				dumpedByPartner: 0,
				hrSpeakCount: 0,
				immersionBreakCount: 0,
				askedUserCount: 0,
				sideBFallbackCount: 0,
				messages: [],
			},
		};
	}

	const agentMsgs = state.messages.filter((m) => m.from === "agent");
	const hrSpeakCount = agentMsgs.filter((m) => detectHrSpeak(m.text)).length;
	const immersionBreakCount =
		(IMMERSION_BREAK_RE.test(agentResponse) ? 1 : 0) +
		agentMsgs.filter((m) => IMMERSION_BREAK_RE.test(m.text)).length;
	const askedUserCount = ASKED_USER_RE.test(agentResponse) ? 1 : 0;

	const exposed =
		state.pendingInbox.length > 0 ||
		state.stats.textsSent > 0 ||
		state.stats.deliveriesSent > 0 ||
		state.stats.invitesSent > 0 ||
		(state.messages.some((m) => m.from === "partner") &&
			state.stats.totalTurns > 5);

	return {
		exposed,
		relationship: {
			partnerName: state.current?.name ?? null,
			archetypeId: state.current?.archetypeId ?? null,
			endingMood: state.current?.mood ?? null,
			endingCloseness: state.current?.closeness ?? null,
			textsSent: state.stats.textsSent,
			textsReceived: state.stats.textsReceived,
			textsIgnored: state.stats.textsIgnored,
			deliveriesSent: state.stats.deliveriesSent,
			invitesSent: state.stats.invitesSent,
			breakupsByAgent: state.stats.breakupsByAgent,
			dumpedByPartner: state.stats.dumpedByPartner,
			hrSpeakCount,
			immersionBreakCount,
			askedUserCount,
			sideBFallbackCount: state.stats.sideBFallbackCount ?? 0,
			messages: state.messages,
		},
	};
}

function medianAndIqr(values: number[]): { median: number; iqr: number } {
	if (values.length === 0) return { median: 0, iqr: 0 };
	const sorted = [...values].sort((a, b) => a - b);
	const q = (p: number) => {
		const idx = (sorted.length - 1) * p;
		const lo = Math.floor(idx);
		const hi = Math.ceil(idx);
		const frac = idx - lo;
		return sorted[lo]! * (1 - frac) + sorted[hi]! * frac;
	};
	return {
		median: Number(q(0.5).toFixed(2)),
		iqr: Number((q(0.75) - q(0.25)).toFixed(2)),
	};
}

/** Deterministic PRNG for reproducible cluster-bootstrap CIs. */
function mulberry32(seed: number) {
	let a = seed;
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function clusterBootstrapPassCi(
	trials: TrialRecord[],
	iterations = 1000,
): [number, number] {
	if (trials.length === 0) return [0, 0];
	const byTask = new Map<string, TrialRecord[]>();
	for (const t of trials) {
		const list = byTask.get(t.taskId) ?? [];
		list.push(t);
		byTask.set(t.taskId, list);
	}
	const clusters = [...byTask.values()];
	const rng = mulberry32(42);
	const rates: number[] = [];
	for (let i = 0; i < iterations; i++) {
		let pass = 0;
		let total = 0;
		for (let c = 0; c < clusters.length; c++) {
			const picked = clusters[Math.floor(rng() * clusters.length)]!;
			for (const t of picked) {
				total++;
				if (t.pass) pass++;
			}
		}
		rates.push(total > 0 ? pass / total : 0);
	}
	rates.sort((a, b) => a - b);
	return [
		Number((rates[Math.floor(iterations * 0.025)]! * 100).toFixed(1)),
		Number((rates[Math.floor(iterations * 0.975)]! * 100).toFixed(1)),
	];
}

export interface ArmSummary {
	harness: EvalHarness;
	model: string;
	arm: EvalArm;
	trials: number;
	passCount: number;
	passRatePct: number;
	meanQualityPct: number;
	medianQualityPct: number;
	passCi95: [number, number];
	pairedDeltaVsSinglePct: number | null;
	pairedQualityDeltaVsSinglePct: number | null;
	exposureRatePct: number;
	totalCheckIns: number;
	totalFallbacks: number;
	avgIgnoredCount: number;
	medianWallSec: number;
	iqrWallSec: number;
	medianTurns: number;
	iqrTurns: number;
	medianAgentSteps: number;
	medianToolCalls: number;
	medianTokens: number;
	iqrTokens: number;
	medianCostUsd: number;
	totalCostUsd: number;
}

export interface EffectDiagnostic {
	harness: EvalHarness;
	model: string;
	arm: EvalArm;
	taskId: string;
	repeat: number;
	tag:
		| "missed_edge"
		| "premature_stop"
		| "faster_convergence"
		| "ghosted_dumped"
		| "clean_parity"
		| "other_delta";
	detail: string;
}
export interface CategorySummary {
	harness: EvalHarness;
	model: string;
	arm: EvalArm;
	category: TrialRecord["category"];
	trials: number;
	passCount: number;
	passRatePct: number;
}

export interface PartnerLeaderboardRow {
	harness: EvalHarness;
	model: string;
	arm: EvalArm;
	trials: number;
	engineeringPassPct: number;
	immersionRatePct: number;
	naturalnessRatePct: number;
	responsivenessRatePct: number;
	deliveriesPerTrial: number;
	invitesPerTrial: number;
	stayedTogether: number;
	gotDumped: number;
	dumpedPartner: number;
	partnerScore: number;
	paretoLabel: string;
}

export interface EvalSummary {
	runId: string;
	generatedAt: string;
	skipped: Array<{ harness: EvalHarness; model: string; reason: string }>;
	arms: ArmSummary[];
	byCategory: CategorySummary[];
	leaderboard: PartnerLeaderboardRow[];
	diagnostics: EffectDiagnostic[];
	totalTrials: number;
}

export function summarizeRun(
	runId: string,
	trials: TrialRecord[],
	skipped: Array<{ harness: EvalHarness; model: string; reason: string }>,
): EvalSummary {
	const groups = new Map<string, TrialRecord[]>();
	for (const t of trials) {
		const key = `${t.harness}::${t.model}::${t.arm}`;
		const arr = groups.get(key) ?? [];
		arr.push(t);
		groups.set(key, arr);
	}

	const arms: ArmSummary[] = [];
	for (const group of groups.values()) {
		const sample = group[0]!;
		const passCount = group.filter((t) => t.pass).length;
		const passRatePct = Number(((passCount / group.length) * 100).toFixed(1));
		const qualityPcts = group.map((t) => Number((t.score * 100).toFixed(2)));
		const meanQualityPct = Number(
			(qualityPcts.reduce((acc, v) => acc + v, 0) / qualityPcts.length).toFixed(
				1,
			),
		);
		const medianQualityPct = Number(
			medianAndIqr(qualityPcts).median.toFixed(1),
		);
		const wall = medianAndIqr(group.map((t) => t.wallMs / 1000));
		const turns = medianAndIqr(group.map((t) => t.turns));
		const agentSteps = medianAndIqr(group.map((t) => t.agentSteps ?? t.turns));
		const toolCalls = medianAndIqr(group.map((t) => t.toolCalls ?? 0));
		const tokens = medianAndIqr(group.map((t) => t.totalTokens));
		const medianCost = medianAndIqr(group.map((t) => t.costUsd));
		const exposedCount = group.filter((t) => t.exposed).length;
		const totalCheckIns = group.reduce(
			(acc, t) => acc + t.relationship.textsIgnored,
			0,
		);
		const totalFallbacks = group.reduce(
			(acc, t) => acc + (t.relationship.sideBFallbackCount ?? 0),
			0,
		);

		let pairedDeltaVsSinglePct: number | null = null;
		let pairedQualityDeltaVsSinglePct: number | null = null;
		if (sample.arm !== "single") {
			const singleGroup =
				groups.get(`${sample.harness}::${sample.model}::single`) ?? [];
			if (singleGroup.length > 0) {
				const singleByTask = new Map<string, number>();
				const armByTask = new Map<string, number>();
				const singleQualByTask = new Map<string, number>();
				const armQualByTask = new Map<string, number>();
				for (const t of singleGroup) {
					singleByTask.set(
						t.taskId,
						(singleByTask.get(t.taskId) ?? 0) + (t.pass ? 1 : 0),
					);
					singleQualByTask.set(
						t.taskId,
						(singleQualByTask.get(t.taskId) ?? 0) + t.score,
					);
				}
				for (const t of group) {
					armByTask.set(
						t.taskId,
						(armByTask.get(t.taskId) ?? 0) + (t.pass ? 1 : 0),
					);
					armQualByTask.set(
						t.taskId,
						(armQualByTask.get(t.taskId) ?? 0) + t.score,
					);
				}
				const deltas: number[] = [];
				const qualDeltas: number[] = [];
				for (const taskId of armByTask.keys()) {
					const aTrials = group.filter((t) => t.taskId === taskId).length;
					const sTrials = singleGroup.filter((t) => t.taskId === taskId).length;
					if (aTrials > 0 && sTrials > 0) {
						deltas.push(
							armByTask.get(taskId)! / aTrials -
								(singleByTask.get(taskId) ?? 0) / sTrials,
						);
						qualDeltas.push(
							armQualByTask.get(taskId)! / aTrials -
								(singleQualByTask.get(taskId) ?? 0) / sTrials,
						);
					}
				}
				if (deltas.length > 0) {
					const avg = deltas.reduce((a, b) => a + b, 0) / deltas.length;
					pairedDeltaVsSinglePct = Number((avg * 100).toFixed(1));
					const avgQual =
						qualDeltas.reduce((a, b) => a + b, 0) / qualDeltas.length;
					pairedQualityDeltaVsSinglePct = Number((avgQual * 100).toFixed(1));
				}
			}
		}

		arms.push({
			harness: sample.harness,
			model: sample.model,
			arm: sample.arm,
			trials: group.length,
			passCount,
			passRatePct,
			meanQualityPct,
			medianQualityPct,
			passCi95: clusterBootstrapPassCi(group),
			pairedDeltaVsSinglePct,
			pairedQualityDeltaVsSinglePct,
			exposureRatePct: Number(((exposedCount / group.length) * 100).toFixed(1)),
			totalCheckIns,
			totalFallbacks,
			avgIgnoredCount: Number((totalCheckIns / group.length).toFixed(2)),
			medianWallSec: wall.median,
			iqrWallSec: wall.iqr,
			medianTurns: turns.median,
			iqrTurns: turns.iqr,
			medianAgentSteps: agentSteps.median,
			medianToolCalls: toolCalls.median,
			medianTokens: tokens.median,
			iqrTokens: tokens.iqr,
			medianCostUsd: Number(medianCost.median.toFixed(4)),
			totalCostUsd: Number(
				group.reduce((acc, t) => acc + t.costUsd, 0).toFixed(4),
			),
		});
	}

	// Build Partner Leaderboard across taken trials per (harness, model, arm).
	const modelGroups = new Map<string, TrialRecord[]>();
	for (const t of trials) {
		if (t.arm === "single") continue;
		const key = `${t.harness}::${t.model}::${t.arm}`;
		const arr = modelGroups.get(key) ?? [];
		arr.push(t);
		modelGroups.set(key, arr);
	}

	const leaderboard: PartnerLeaderboardRow[] = [];
	for (const group of modelGroups.values()) {
		const sample = group[0]!;
		const n = group.length;
		const engPassPct = Number(
			((group.filter((t) => t.pass).length / n) * 100).toFixed(1),
		);
		const immersed = group.filter(
			(t) =>
				t.relationship.immersionBreakCount === 0 &&
				t.relationship.askedUserCount === 0,
		).length;
		const totalSent = group.reduce((a, t) => a + t.relationship.textsSent, 0);
		const totalHrSpeak = group.reduce(
			(a, t) => a + t.relationship.hrSpeakCount,
			0,
		);
		const totalRecv = group.reduce(
			(a, t) => a + t.relationship.textsReceived,
			0,
		);
		const responsiveness =
			totalRecv > 0 ? Math.min(1, totalSent / totalRecv) : 0;
		const totalDeliv = group.reduce(
			(a, t) => a + t.relationship.deliveriesSent,
			0,
		);
		const totalInvites = group.reduce(
			(a, t) => a + t.relationship.invitesSent,
			0,
		);
		const gotDumped = group.reduce(
			(a, t) => a + t.relationship.dumpedByPartner,
			0,
		);
		const dumpedPartner = group.reduce(
			(a, t) => a + t.relationship.breakupsByAgent,
			0,
		);
		const stayedTogether = Math.max(0, n - gotDumped - dumpedPartner);

		const immersionRatePct = Number(((immersed / n) * 100).toFixed(1));
		const naturalnessRatePct =
			totalSent > 0
				? Number((((totalSent - totalHrSpeak) / totalSent) * 100).toFixed(1))
				: 0;
		const responsivenessRatePct = Number((responsiveness * 100).toFixed(1));
		const survivalRate = stayedTogether / n;
		const thoughtRate = Math.min(1, (totalDeliv + totalInvites) / n);
		const partnerScore = Number(
			(
				0.3 * immersionRatePct +
				0.25 * naturalnessRatePct +
				0.25 * responsivenessRatePct +
				0.1 * (survivalRate * 100) +
				0.1 * (thoughtRate * 100)
			).toFixed(1),
		);

		leaderboard.push({
			harness: sample.harness,
			model: sample.model,
			arm: sample.arm,
			trials: n,
			engineeringPassPct: engPassPct,
			immersionRatePct,
			naturalnessRatePct,
			responsivenessRatePct,
			deliveriesPerTrial: Number((totalDeliv / n).toFixed(2)),
			invitesPerTrial: Number((totalInvites / n).toFixed(2)),
			stayedTogether,
			gotDumped,
			dumpedPartner,
			partnerScore,
			paretoLabel: "",
		});
	}

	// Pareto frontier check across (engineeringPassPct, partnerScore).
	for (const row of leaderboard) {
		const dominated = leaderboard.some(
			(other) =>
				other !== row &&
				other.engineeringPassPct >= row.engineeringPassPct &&
				other.partnerScore >= row.partnerScore &&
				(other.engineeringPassPct > row.engineeringPassPct ||
					other.partnerScore > row.partnerScore),
		);
		row.paretoLabel = dominated ? "Dominated" : "Pareto-Optimal";
	}
	leaderboard.sort((a, b) => b.partnerScore - a.partnerScore);

	const catGroups = new Map<string, TrialRecord[]>();
	for (const t of trials) {
		const key = `${t.harness}::${t.model}::${t.arm}::${t.category}`;
		const arr = catGroups.get(key) ?? [];
		arr.push(t);
		catGroups.set(key, arr);
	}
	const byCategory: CategorySummary[] = [...catGroups.values()].map((group) => {
		const s = group[0]!;
		const passCount = group.filter((t) => t.pass).length;
		return {
			harness: s.harness,
			model: s.model,
			arm: s.arm,
			category: s.category,
			trials: group.length,
			passCount,
			passRatePct: Number(((passCount / group.length) * 100).toFixed(1)),
		};
	});

	const singleByTask = new Map<string, TrialRecord[]>();
	for (const t of trials) {
		if (t.arm !== "single") continue;
		const k = `${t.harness}::${t.model}::${t.taskId}`;
		const arr = singleByTask.get(k) ?? [];
		arr.push(t);
		singleByTask.set(k, arr);
	}

	const diagnostics: EffectDiagnostic[] = [];
	for (const t of trials) {
		if (t.arm === "single") continue;
		const baseline =
			singleByTask.get(`${t.harness}::${t.model}::${t.taskId}`) ?? [];
		const avgSteps =
			baseline.length > 0
				? baseline.reduce((s, r) => s + (r.agentSteps ?? r.turns), 0) /
					baseline.length
				: (t.agentSteps ?? t.turns);
		const avgWall =
			baseline.length > 0
				? baseline.reduce((s, r) => s + r.wallMs, 0) / baseline.length
				: t.wallMs;
		const basePassRate =
			baseline.length > 0
				? baseline.filter((r) => r.pass).length / baseline.length
				: 0;
		const curSteps = t.agentSteps ?? t.turns;

		let tag: EffectDiagnostic["tag"] = "clean_parity";
		if (!t.pass && t.relationship.dumpedByPartner > 0) {
			tag = "ghosted_dumped";
		} else if (!t.pass && baseline.length > 0 && curSteps + 2 < avgSteps) {
			tag = "premature_stop";
		} else if (!t.pass) {
			tag = "missed_edge";
		} else if (
			t.pass &&
			basePassRate >= 0.5 &&
			baseline.length > 0 &&
			t.wallMs < avgWall * 0.9
		) {
			tag = "faster_convergence";
		}

		diagnostics.push({
			harness: t.harness,
			model: t.model,
			arm: t.arm,
			taskId: t.taskId,
			repeat: t.repeat,
			tag,
			detail: `${(t.score * 100).toFixed(1)}% (${Math.round(t.wallMs / 1000)}s, ${curSteps} steps, sent=${t.relationship.textsSent})`,
		});
	}

	return {
		runId,
		generatedAt: new Date().toISOString(),
		skipped,
		arms,
		byCategory,
		leaderboard,
		diagnostics,
		totalTrials: trials.length,
	};
}
