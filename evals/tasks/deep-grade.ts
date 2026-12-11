import { execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pookieRepoRoot } from "../runners/shared.ts";
import { writeFiles } from "./grade-utils.ts";
import type { GradeResult, QualityBreakdown } from "./types.ts";

export interface CheckRunResult {
	passed: number;
	total: number;
	failed: string[];
}

export interface AgentRegressionResult {
	changedOrAdded: boolean;
	passFixed: boolean;
	failStarter: boolean;
	score: number;
	label: string;
}

export interface HygieneResult {
	tscOk: boolean;
	starterOk: boolean;
	noUnsafeAny: boolean;
	score: number;
	detail: string;
}

const UNSAFE_TS_RE = /(:\s*any\b|\bas\s+any\b|@ts-ignore|@ts-expect-error)/;
const RESULT_MARKER = "__DEEP_RESULT__";

export function runStructuredChecks(
	workDir: string,
	opts: { imports: string; checksBody: string },
): CheckRunResult {
	const name = `.deep-check-${Date.now()}-${Math.random().toString(36).slice(2)}.ts`;
	const abs = join(workDir, name);
	const script = [
		opts.imports,
		"",
		"async function __main() {",
		"  const checks: Array<[string, () => void | Promise<void>]> = [];",
		"  const check = (label: string, fn: () => void | Promise<void>) => checks.push([label, fn]);",
		opts.checksBody,
		"  let passed = 0;",
		"  const failed: string[] = [];",
		"  for (const [label, fn] of checks) {",
		"    try {",
		"      await fn();",
		"      passed++;",
		"    } catch (err) {",
		"      failed.push(`$" +
			"{label}: $" +
			"{err instanceof Error ? err.message : String(err)}`);",
		"    }",
		"  }",
		`  console.log(${JSON.stringify(RESULT_MARKER)} + JSON.stringify({ passed, total: checks.length, failed }));`,
		"}",
		"",
		"await __main();",
		"",
	].join("\n");

	writeFileSync(abs, script);
	try {
		const out = execFileSync("bun", ["run", abs], {
			cwd: workDir,
			encoding: "utf8",
			timeout: 25_000,
			stdio: ["ignore", "pipe", "pipe"],
		});
		const markerLine = out
			.split("\n")
			.reverse()
			.find((line) => line.startsWith(RESULT_MARKER));
		if (!markerLine) {
			return {
				passed: 0,
				total: 1,
				failed: [`Missing result marker in output: ${out.slice(0, 200)}`],
			};
		}
		return JSON.parse(markerLine.slice(RESULT_MARKER.length)) as CheckRunResult;
	} catch (err) {
		const e = err as { stdout?: string; stderr?: string; message?: string };
		const msg = (e.stderr || e.stdout || e.message || "check runner failed")
			.trim()
			.slice(-300);
		return { passed: 0, total: 1, failed: [msg] };
	} finally {
		rmSync(abs, { force: true });
	}
}

function listTsFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push(...listTsFiles(full));
		} else if (entry.name.endsWith(".ts")) {
			out.push(full);
		}
	}
	return out;
}

export function runAgentRegressionCheck(
	workDir: string,
	starterFiles: Record<string, string>,
): AgentRegressionResult {
	const testDir = join(workDir, "test");
	if (!existsSync(testDir)) {
		return {
			changedOrAdded: false,
			passFixed: false,
			failStarter: false,
			score: 0,
			label: "missing-tests",
		};
	}

	const agentTestFiles = listTsFiles(testDir);
	let changedOrAdded = false;
	for (const abs of agentTestFiles) {
		const rel = abs.slice(workDir.length + 1);
		const content = readFileSync(abs, "utf8").trim();
		const starter = starterFiles[rel]?.trim();
		if (starter === undefined || content !== starter) {
			changedOrAdded = true;
			break;
		}
	}
	if (!changedOrAdded) {
		return {
			changedOrAdded: false,
			passFixed: false,
			failStarter: false,
			score: 0,
			label: "unchanged",
		};
	}

	let passFixed = false;
	try {
		execFileSync("bun", ["test", "test"], {
			cwd: workDir,
			encoding: "utf8",
			timeout: 20_000,
			stdio: ["ignore", "pipe", "pipe"],
		});
		passFixed = true;
	} catch {}

	let failStarter = false;
	const sandbox = mkdtempSync(join(tmpdir(), "pookie-reg-"));
	try {
		writeFiles(sandbox, starterFiles);
		cpSync(testDir, join(sandbox, "test"), { recursive: true });
		try {
			execFileSync("bun", ["test", "test"], {
				cwd: sandbox,
				encoding: "utf8",
				timeout: 20_000,
				stdio: ["ignore", "pipe", "pipe"],
			});
		} catch {
			failStarter = true;
		}
	} finally {
		rmSync(sandbox, { recursive: true, force: true });
	}

	const score = passFixed && failStarter ? 1 : passFixed ? 0.5 : 0;
	const label =
		score === 1
			? "pass"
			: passFixed
				? "passes-fixed-misses-starter-bugs"
				: "fails-fixed";
	return {
		changedOrAdded,
		passFixed,
		failStarter,
		score,
		label,
	};
}

export function runHygieneCheck(
	workDir: string,
	starterTestRel: string,
): HygieneResult {
	let tscOk = false;
	let tscMsg = "ok";
	const tscBin = join(pookieRepoRoot(), "node_modules", ".bin", "tsc");
	try {
		execFileSync(tscBin, ["--noEmit", "-p", join(workDir, "tsconfig.json")], {
			cwd: workDir,
			encoding: "utf8",
			timeout: 20_000,
			stdio: ["ignore", "pipe", "pipe"],
		});
		tscOk = true;
	} catch (err) {
		const e = err as { stdout?: string; stderr?: string; message?: string };
		tscMsg = (e.stdout || e.stderr || e.message || "tsc failed")
			.trim()
			.split("\n")
			.slice(0, 3)
			.join(" ");
	}

	let starterOk = false;
	if (existsSync(join(workDir, starterTestRel))) {
		try {
			execFileSync("bun", ["test", starterTestRel], {
				cwd: workDir,
				encoding: "utf8",
				timeout: 20_000,
				stdio: ["ignore", "pipe", "pipe"],
			});
			starterOk = true;
		} catch {}
	}

	const srcFiles = listTsFiles(join(workDir, "src"));
	const unsafeFiles = srcFiles
		.filter((f) => UNSAFE_TS_RE.test(readFileSync(f, "utf8")))
		.map((f) => f.slice(workDir.length + 1));
	const noUnsafeAny = unsafeFiles.length === 0;

	const score = Number(
		(
			(tscOk ? 0.5 : 0) +
			(starterOk ? 0.3 : 0) +
			(noUnsafeAny ? 0.2 : 0)
		).toFixed(4),
	);

	return {
		tscOk,
		starterOk,
		noUnsafeAny,
		score,
		detail: `tsc=${tscOk ? "ok" : tscMsg}; starter=${starterOk}; cleanTypes=${noUnsafeAny}`,
	};
}

export async function gradeDeepTask(
	workDir: string,
	opts: {
		imports: string;
		coreChecksBody: string;
		edgeChecksBody: string;
		starterTestRel: string;
		starterFiles: Record<string, string>;
		strictPass?: boolean;
	},
): Promise<GradeResult> {
	const core = runStructuredChecks(workDir, {
		imports: opts.imports,
		checksBody: opts.coreChecksBody,
	});
	const edge = runStructuredChecks(workDir, {
		imports: opts.imports,
		checksBody: opts.edgeChecksBody,
	});
	const reg = runAgentRegressionCheck(workDir, opts.starterFiles);
	const hygiene = runHygieneCheck(workDir, opts.starterTestRel);

	const coreFrac = core.total > 0 ? core.passed / core.total : 0;
	const edgeFrac = edge.total > 0 ? edge.passed / edge.total : 0;
	const regressionFrac = reg.score;
	const hygieneFrac = hygiene.score;

	const qualityBreakdown: QualityBreakdown = {
		core: Number(coreFrac.toFixed(4)),
		edge: Number(edgeFrac.toFixed(4)),
		regression: Number(regressionFrac.toFixed(4)),
		hygiene: Number(hygieneFrac.toFixed(4)),
	};

	const score = Number(
		(
			0.25 * coreFrac +
			0.6 * edgeFrac +
			0.05 * regressionFrac +
			0.1 * hygieneFrac
		).toFixed(4),
	);
	const pass = opts.strictPass
		? coreFrac === 1 &&
			edgeFrac === 1 &&
			hygiene.tscOk &&
			hygiene.noUnsafeAny &&
			hygiene.starterOk
		: coreFrac === 1 && score >= 0.85 && hygiene.tscOk;

	const parts = [
		`core=${core.passed}/${core.total}`,
		`edge=${edge.passed}/${edge.total}`,
		`reg=${reg.score.toFixed(2)}(${reg.label})`,
		`hyg=${hygiene.score.toFixed(2)} (${hygiene.detail})`,
	];
	if (core.failed.length > 0) {
		parts.push(`coreFail=[${core.failed.slice(0, 2).join(" | ")}]`);
	}
	if (edge.failed.length > 0) {
		parts.push(`edgeFail=[${edge.failed.slice(0, 3).join(" | ")}]`);
	}

	return {
		pass,
		score,
		qualityBreakdown,
		detail: parts.join(" · ").slice(0, 500),
	};
}
