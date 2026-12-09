import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DEEP_DEV_REFERENCES,
	DEEP_DEV_TASKS,
} from "../evals/tasks/deep-dev/index.ts";
import { writeFiles } from "../evals/tasks/grade-utils.ts";

const tempDirs: string[] = [];

afterEach(() => {
	while (tempDirs.length > 0) {
		rmSync(tempDirs.pop()!, { recursive: true, force: true });
	}
});

describe("deep dev eval tasks", () => {
	test("all 4 deep-dev starter repos setup cleanly and fail grading when unsolved", async () => {
		expect(DEEP_DEV_TASKS).toHaveLength(4);
		for (const task of DEEP_DEV_TASKS) {
			const dir = mkdtempSync(join(tmpdir(), `pookie-deep-fail-${task.id}-`));
			tempDirs.push(dir);
			task.setup(dir);
			const res = await task.grade(dir);
			expect(res.pass).toBe(false);
			expect(res.score).toBeLessThan(0.45);
		}
	}, 90_000);

	test("all 4 deep-dev reference solutions achieve 100% quality across core, edge, mutation, and hygiene", async () => {
		for (const task of DEEP_DEV_TASKS) {
			const ref = DEEP_DEV_REFERENCES[task.id]!;
			const dir = mkdtempSync(join(tmpdir(), `pookie-deep-pass-${task.id}-`));
			tempDirs.push(dir);
			task.setup(dir);
			writeFiles(dir, ref.files);
			writeFileSync(join(dir, "test", "edge.test.ts"), ref.refTest);
			const res = await task.grade(dir);
			if (!res.pass || res.score !== 1) {
				throw new Error(
					`Reference failed for ${task.id}: score=${res.score} detail=${res.detail}`,
				);
			}
			expect(res.pass).toBe(true);
			expect(res.score).toBe(1);
			expect(res.qualityBreakdown).toEqual({
				core: 1,
				edge: 1,
				regression: 1,
				hygiene: 1,
			});
		}
	}, 90_000);
});
