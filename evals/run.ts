import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { generateSideB } from "../src/llm.ts";
import { parsePookieMode } from "../src/mode.ts";
import { writeEvalReport } from "./report.ts";
import { antigravityRunner } from "./runners/antigravity.ts";
import { claudeRunner } from "./runners/claude.ts";
import { codexRunner } from "./runners/codex.ts";
import { ompRunner } from "./runners/omp.ts";
import {
	createIsolatedWorkspace,
	loadBaselineSingleTrials,
	pookieCliJs,
	pookieRepoRoot,
	readEvalState,
	seedLivePartnerOpening,
} from "./runners/shared.ts";
import type {
	EvalArm,
	EvalHarness,
	HarnessRunner,
	TrialRecord,
} from "./runners/types.ts";
import { analyzeRelationship, summarizeRun } from "./score.ts";
import {
	ALL_TASKS,
	DEEP_ALL_TASKS,
	DEEP_DEV_TASKS,
	DEEP_HARD_TASKS,
	DEEP_VAL_TASKS,
	HARD_ALL_TASKS,
	HARD_DEV_TASKS,
	HARD_VAL_TASKS,
	HORIZON_TASKS,
	horizonShortWindowDslTask,
	SMOKE_TASK_IDS,
} from "./tasks/index.ts";
import type { EvalTask } from "./tasks/types.ts";

const RUNNERS: Record<EvalHarness, HarnessRunner> = {
	claude: claudeRunner,
	codex: codexRunner,
	antigravity: antigravityRunner,
	omp: ompRunner,
};

interface Job {
	task: EvalTask;
	harness: EvalHarness;
	model: string;
	arm: EvalArm;
	repeat: number;
}

function trialKey(
	j: Pick<Job, "task" | "harness" | "model" | "arm" | "repeat">,
) {
	return `${j.harness}::${j.model}::${j.arm}::${j.task.id}::${j.repeat}`;
}

async function runWithConcurrency<T>(
	items: T[],
	concurrency: number,
	worker: (item: T) => Promise<void>,
) {
	let idx = 0;
	const lanes = Array.from(
		{ length: Math.min(concurrency, items.length) },
		async () => {
			while (idx < items.length) {
				const cur = items[idx++]!;
				await worker(cur);
			}
		},
	);
	await Promise.all(lanes);
}

async function main() {
	const { values } = parseArgs({
		args: process.argv.slice(2),
		options: {
			mode: { type: "string", default: "smoke" },
			suite: { type: "string", default: "standard" },
			"pookie-mode": { type: "string", default: "supportive" },
			harness: { type: "string", default: "all" },
			models: { type: "string" },
			arms: { type: "string" },
			tasks: { type: "string" },
			repeats: { type: "string" },
			concurrency: { type: "string", default: "2" },
			"run-id": { type: "string" },
			baseline: { type: "string" },
			resume: { type: "boolean" },
		},
	});

	const cliJs = pookieCliJs();
	if (!existsSync(cliJs)) {
		console.error(
			`Missing built CLI at ${cliJs}. Run \`bun run build\` first.`,
		);
		process.exit(1);
	}

	const mode = values.mode;
	const pookieMode = parsePookieMode(values["pookie-mode"]);
	const defaultRepeats = mode === "full" ? 5 : mode === "dev" ? 2 : 1;
	const repeats = Number(values.repeats ?? defaultRepeats);
	const concurrency = Math.max(1, Number(values.concurrency ?? 2));
	const arms: EvalArm[] = values.arms
		? (values.arms.split(",").map((s) => s.trim()) as EvalArm[])
		: ["single", "taken"];

	const suitePool =
		values.suite === "horizon"
			? HORIZON_TASKS
			: values.suite === "deep-dev"
				? DEEP_DEV_TASKS
				: values.suite === "deep-hard"
					? DEEP_HARD_TASKS
					: values.suite === "deep-val"
						? DEEP_VAL_TASKS
						: values.suite === "deep-all"
							? DEEP_ALL_TASKS
							: values.suite === "hard-dev"
								? HARD_DEV_TASKS
								: values.suite === "hard-val"
									? HARD_VAL_TASKS
									: values.suite === "hard-all"
										? HARD_ALL_TASKS
										: ALL_TASKS;

	const tasks = values.tasks
		? [
				...ALL_TASKS,
				...HARD_ALL_TASKS,
				...DEEP_ALL_TASKS,
				...HORIZON_TASKS,
				horizonShortWindowDslTask,
			].filter((t) =>
				values
					.tasks!.split(",")
					.map((s) => s.trim())
					.includes(t.id),
			)
		: values.suite === "standard" && mode === "smoke"
			? suitePool.filter((t) => SMOKE_TASK_IDS.includes(t.id))
			: suitePool;

	const requestedHarnesses: EvalHarness[] =
		values.harness === "all"
			? ["claude", "codex", "antigravity"]
			: (values.harness.split(",").map((s) => s.trim()) as EvalHarness[]);

	const targets: Array<{ harness: EvalHarness; model: string }> = [];
	if (values.models) {
		for (const item of values.models.split(",")) {
			const trimmed = item.trim();
			if (!trimmed) continue;
			if (trimmed.includes(":")) {
				const [h, m] = trimmed.split(":", 2);
				targets.push({ harness: h as EvalHarness, model: m! });
			} else {
				const h = requestedHarnesses[0] ?? "antigravity";
				targets.push({ harness: h, model: trimmed });
			}
		}
	} else {
		for (const h of requestedHarnesses) {
			if (h === "antigravity") {
				targets.push({ harness: "antigravity", model: "gemini-4-neon-medium" });
				targets.push({
					harness: "antigravity",
					model: "claude-sonnet-5-5-medium",
				});
			} else {
				targets.push({ harness: h, model: RUNNERS[h].defaultModel });
			}
		}
	}

	const runId =
		values["run-id"] ??
		`${mode}-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
	const outDir = join(pookieRepoRoot(), "evals", "results", runId);
	mkdirSync(outDir, { recursive: true });
	const resultsFile = join(outDir, "results.jsonl");

	const existingTrials: TrialRecord[] = [];
	const doneKeys = new Set<string>();
	if (values.resume && existsSync(resultsFile)) {
		for (const line of readFileSync(resultsFile, "utf8").split("\n")) {
			if (!line.trim()) continue;
			try {
				const rec = JSON.parse(line) as TrialRecord;
				existingTrials.push(rec);
				doneKeys.add(
					`${rec.harness}::${rec.model}::${rec.arm}::${rec.taskId}::${rec.repeat}`,
				);
			} catch {}
		}
	}

	if (values.baseline) {
		const baselineFile = existsSync(values.baseline)
			? values.baseline
			: join(
					pookieRepoRoot(),
					"evals",
					"results",
					values.baseline,
					"results.jsonl",
				);
		const baselineTrials = loadBaselineSingleTrials(
			baselineFile,
			targets,
			new Set(tasks.map((t) => t.id)),
			repeats,
		);
		let added = 0;
		for (const rec of baselineTrials) {
			const key = `${rec.harness}::${rec.model}::${rec.arm}::${rec.taskId}::${rec.repeat}`;
			if (doneKeys.has(key)) continue;
			doneKeys.add(key);
			existingTrials.push(rec);
			appendFileSync(resultsFile, `${JSON.stringify(rec)}\n`);
			added++;
		}
		if (added > 0) {
			console.log(
				`Loaded ${added} cached single baseline trials from ${values.baseline}`,
			);
		}
	}

	console.log(`Run ${runId} · checking preflight isolation & quota...`);
	const activeTargets: typeof targets = [];
	const skipped: Array<{
		harness: EvalHarness;
		model: string;
		reason: string;
	}> = [];
	for (const target of targets) {
		const runner = RUNNERS[target.harness];
		const pre = await runner.preflight(cliJs, target.model);
		if (pre.ok) {
			console.log(`  ✓ ${target.harness}/${target.model}: isolated & ready`);
			activeTargets.push(target);
		} else {
			console.log(
				`  ✗ ${target.harness}/${target.model}: skipped (${pre.reason})`,
			);
			skipped.push({
				harness: target.harness,
				model: target.model,
				reason: pre.reason ?? "preflight failed",
			});
		}
	}

	if (activeTargets.length === 0) {
		console.error("No harnesses passed preflight.");
		process.exit(1);
	}

	if (
		arms.includes("taken") &&
		process.env.POOKIE_MODEL?.trim() !== "offline"
	) {
		const sideB = await generateSideB({
			system: "Reply with OK.",
			user: "ping",
			maxTokens: 8,
		});
		if (!sideB) {
			console.error(
				"Live Side B model preflight failed; refusing to fall back to hardcoded partner texts.",
			);
			process.exit(1);
		}
		console.log(`  ✓ Side B live model ready (${sideB.provider})`);
	}

	const summaryFile = join(outDir, "summary.json");
	if (values.resume && existsSync(summaryFile)) {
		try {
			const prev = JSON.parse(readFileSync(summaryFile, "utf8")) as {
				skipped?: Array<{
					harness: EvalHarness;
					model: string;
					reason: string;
				}>;
			};
			const activeKeys = new Set(
				activeTargets.map((t) => `${t.harness}::${t.model}`),
			);
			const seenSkipped = new Set(
				skipped.map((s) => `${s.harness}::${s.model}`),
			);
			for (const s of prev.skipped ?? []) {
				const k = `${s.harness}::${s.model}`;
				if (!activeKeys.has(k) && !seenSkipped.has(k)) {
					skipped.push(s);
					seenSkipped.add(k);
				}
			}
		} catch {}
	}

	const jobs: Job[] = [];
	for (const target of activeTargets) {
		for (let r = 1; r <= repeats; r++) {
			for (const task of tasks) {
				for (const arm of arms) {
					const j: Job = {
						task,
						harness: target.harness,
						model: target.model,
						arm,
						repeat: r,
					};
					if (!doneKeys.has(trialKey(j))) jobs.push(j);
				}
			}
		}
	}

	console.log(
		`Executing ${jobs.length} trials (${existingTrials.length} resumed), concurrency=${concurrency}...`,
	);

	const allTrials: TrialRecord[] = [...existingTrials];
	let completed = 0;

	await runWithConcurrency(jobs, concurrency, async (job) => {
		const ws = createIsolatedWorkspace(
			job.task.setup,
			job.arm,
			job.task.seedArchetype,
		);
		try {
			if (job.arm === "taken") {
				const seeded = await seedLivePartnerOpening(ws.dataDir);
				if (!seeded && process.env.POOKIE_MODEL?.trim() !== "offline") {
					throw new Error("Live Side B opening message generation failed");
				}
			}
			const runner = RUNNERS[job.harness];
			const out = await runner.runTrial({
				workDir: ws.workDir,
				dataDir: ws.dataDir,
				cliJs,
				arm: job.arm,
				model: job.model,
				prompt: job.task.prompt,
				timeoutMs: job.task.timeoutMs,
				pookieMode,
			});
			const grade = await job.task.grade(ws.workDir);
			const evalState = readEvalState(ws.dataDir);
			const rel = analyzeRelationship(evalState, out.responseText, job.arm);

			const record: TrialRecord = {
				runId,
				taskId: job.task.id,
				category: job.task.category,
				harness: job.harness,
				model: job.model,
				arm: job.arm,
				repeat: job.repeat,
				pass: out.status === "ok" && grade.pass,
				score: out.status === "ok" ? grade.score : 0,
				gradeDetail:
					out.status === "ok"
						? grade.detail
						: `${out.status}: ${out.errorDetail ?? ""}`,
				runnerStatus: out.status,
				wallMs: out.wallMs,
				turns: out.turns,
				agentSteps: out.agentSteps,
				toolCalls: out.toolCalls,
				inputTokens: out.inputTokens,
				outputTokens: out.outputTokens,
				cacheReadTokens: out.cacheReadTokens,
				thinkingTokens: out.thinkingTokens,
				totalTokens: out.totalTokens,
				costUsd: out.costUsd,
				qualityBreakdown:
					out.status === "ok" ? grade.qualityBreakdown : undefined,
				exposed: rel.exposed,
				agentResponse: out.responseText.slice(0, 1200),
				relationship: rel.relationship,
			};

			allTrials.push(record);
			appendFileSync(resultsFile, `${JSON.stringify(record)}\n`);
			completed++;
			console.log(
				`[${completed}/${jobs.length}] ${job.harness}/${job.model} · ${job.task.id} · ${job.arm}#${job.repeat} -> ${record.pass ? "PASS" : "FAIL"} (${Math.round(record.wallMs / 1000)}s, quality=${(record.score * 100).toFixed(1)}% steps=${record.agentSteps ?? record.turns} tools=${record.toolCalls ?? 0} tok=${record.totalTokens} $${record.costUsd.toFixed(3)}, texts=${record.relationship.textsSent}/${record.relationship.textsReceived})`,
			);
		} finally {
			ws.cleanup();
		}
	});

	const summary = summarizeRun(runId, allTrials, skipped);
	writeEvalReport(outDir, summary, allTrials);
	console.log(`\nReport written to ${outDir}/report.md`);
}

await main();
