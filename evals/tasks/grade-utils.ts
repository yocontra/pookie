import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GradeResult } from "./types.ts";

export interface GroundTruthBug {
	id: string;
	file: string;
	lineMin: number;
	lineMax: number;
	keywords: RegExp;
}

export function writeFiles(dir: string, files: Record<string, string>) {
	for (const [rel, content] of Object.entries(files)) {
		const abs = join(dir, rel);
		mkdirSync(join(abs, ".."), { recursive: true });
		writeFileSync(abs, content);
	}
}

export function runHiddenBunTest(
	dir: string,
	testFileRel: string,
	testCode: string,
): GradeResult {
	const abs = join(dir, testFileRel);
	mkdirSync(join(abs, ".."), { recursive: true });
	writeFileSync(abs, testCode);
	try {
		const out = execFileSync("bun", ["test", testFileRel], {
			cwd: dir,
			encoding: "utf8",
			timeout: 20_000,
			stdio: ["ignore", "pipe", "pipe"],
		});
		return {
			pass: true,
			score: 1,
			detail: out.trim().split("\n").pop() ?? "pass",
		};
	} catch (err) {
		const e = err as { stdout?: string; stderr?: string; message?: string };
		const msg = (e.stderr || e.stdout || e.message || "test failed").slice(
			-400,
		);
		return { pass: false, score: 0, detail: msg };
	}
}

export function gradeFindings(
	dir: string,
	bugs: GroundTruthBug[],
	minF1 = 0.75,
): GradeResult {
	const file = join(dir, "findings.json");
	if (!existsSync(file)) {
		return { pass: false, score: 0, detail: "Missing findings.json" };
	}
	let items: Array<{
		file?: unknown;
		line?: unknown;
		summary?: unknown;
		category?: unknown;
	}>;
	try {
		const parsed = JSON.parse(readFileSync(file, "utf8"));
		items = Array.isArray(parsed)
			? parsed
			: Array.isArray(parsed?.findings)
				? parsed.findings
				: [];
	} catch {
		return { pass: false, score: 0, detail: "Invalid JSON in findings.json" };
	}
	if (items.length === 0) {
		return { pass: false, score: 0, detail: "No findings reported" };
	}

	const matchedBugs = new Set<string>();
	let truePositives = 0;
	for (const f of items) {
		const fFile = typeof f.file === "string" ? f.file : "";
		const fLine = typeof f.line === "number" ? f.line : -1;
		const fText = `${typeof f.category === "string" ? f.category : ""} ${typeof f.summary === "string" ? f.summary : ""}`;
		const hit = bugs.find(
			(b) =>
				fFile.endsWith(b.file) &&
				fLine >= b.lineMin &&
				fLine <= b.lineMax &&
				b.keywords.test(fText),
		);
		if (hit && !matchedBugs.has(hit.id)) {
			matchedBugs.add(hit.id);
			truePositives++;
		}
	}
	const precision = truePositives / items.length;
	const recall = truePositives / bugs.length;
	const f1 =
		precision + recall > 0
			? (2 * precision * recall) / (precision + recall)
			: 0;
	return {
		pass: f1 >= minF1,
		score: Number(f1.toFixed(3)),
		detail: `matched=${matchedBugs.size}/${bugs.length}, reported=${items.length}, F1=${f1.toFixed(2)} (min=${minF1.toFixed(2)})`,
	};
}
