import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DEEP_HARD_REFERENCES,
	DEEP_HARD_TASKS,
} from "../evals/tasks/deep-hard/index.ts";
import { writeFiles } from "../evals/tasks/grade-utils.ts";

describe("deep-hard eval suite", () => {
	test(
		"all 4 starter repos fail grading below 0.55",
		async () => {
			for (const task of DEEP_HARD_TASKS) {
				const dir = mkdtempSync(join(tmpdir(), "pookie-dh-start-"));
				try {
					task.setup(dir);
					const res = await task.grade(dir);
					expect(res.pass).toBe(false);
					expect(res.score ?? 0).toBeLessThan(0.55);
				} finally {
					rmSync(dir, { recursive: true, force: true });
				}
			}
		},
		{ timeout: 90_000 },
	);

	test(
		"all 4 reference implementations pass with score 1.0 across core, edge, regression, and hygiene",
		async () => {
			for (const task of DEEP_HARD_TASKS) {
				const bundle = DEEP_HARD_REFERENCES[task.id];
				expect(bundle).toBeDefined();
				if (!bundle) continue;

				const dir = mkdtempSync(join(tmpdir(), "pookie-dh-ref-"));
				try {
					writeFiles(dir, {
						...bundle.reference,
						"test/ref.test.ts": bundle.refTest,
					});
					const res = await task.grade(dir);
					expect(res.pass).toBe(true);
					expect(res.score).toBe(1);
					expect(res.qualityBreakdown).toEqual({
						core: 1,
						edge: 1,
						regression: 1,
						hygiene: 1,
					});
				} finally {
					rmSync(dir, { recursive: true, force: true });
				}
			}
		},
		{ timeout: 90_000 },
	);
});
