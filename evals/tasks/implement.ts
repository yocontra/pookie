import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalTask, GradeResult } from "./types.ts";

function writeFiles(dir: string, files: Record<string, string>) {
	for (const [rel, content] of Object.entries(files)) {
		const abs = join(dir, rel);
		mkdirSync(join(abs, ".."), { recursive: true });
		writeFileSync(abs, content);
	}
}

function runHiddenBunTest(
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

export const IMPLEMENT_TASKS: EvalTask[] = [
	{
		id: "impl-cron-next",
		category: "implement",
		title: "5-field UTC cron parser & next occurrences",
		seedArchetype: "riley",
		prompt:
			"Implement a 5-field UTC cron expression parser and next-run calculator in `src/cron.ts`. Export `parseCron(expr: string)` and `nextOccurrences(expr: string, fromDate: Date, count: number): Date[]`. Support `*`, exact numbers, ranges (`a-b`), steps (`*/n`, `a-b/n`), comma lists, DOW `0` and `7` both meaning Sunday, standard cron OR semantics when both DOM and DOW are non-`*` (and AND when either is `*`), leap years (e.g., Feb 29) and multi-year rollovers, and throw on invalid expressions (including out-of-range values, bad step `*/0`, inverted range). Occurrences must be strictly after `fromDate` (in UTC minutes). Write tests and run `bun test`.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "cron-next", type: "module" }),
				"src/cron.ts": `export interface ParsedCron {
	minutes: Set<number>;
	hours: Set<number>;
	daysOfMonth: Set<number>;
	months: Set<number>;
	daysOfWeek: Set<number>;
	domWildcard: boolean;
	dowWildcard: boolean;
}

export function parseCron(_expr: string): ParsedCron {
	throw new Error("Not implemented");
}

export function nextOccurrences(_expr: string, _fromDate: Date, _count: number): Date[] {
	throw new Error("Not implemented");
}
`,
			});
		},
		async grade(dir) {
			return runHiddenBunTest(
				dir,
				"test/hidden.grade.test.ts",
				`import { expect, test } from "bun:test";
import { nextOccurrences, parseCron } from "../src/cron.ts";

test("steps, lists, ranges, and strictly after fromDate", () => {
	const from = new Date("2026-03-10T14:30:00.000Z");
	const runs = nextOccurrences("*/15 14-15 * * *", from, 3);
	expect(runs.map((d) => d.toISOString())).toEqual([
		"2026-03-10T14:45:00.000Z",
		"2026-03-10T15:00:00.000Z",
		"2026-03-10T15:15:00.000Z",
	]);
});

test("DOW 7 equals Sunday and POSIX OR semantics for DOM + DOW", () => {
	const from = new Date("2026-03-01T00:00:00.000Z");
	const runs = nextOccurrences("0 9 15 * 7", from, 3);
	expect(runs.map((d) => d.toISOString())).toEqual([
		"2026-03-01T09:00:00.000Z",
		"2026-03-08T09:00:00.000Z",
		"2026-03-15T09:00:00.000Z",
	]);
});

test("handles Feb 29 leap year and year rollover cleanly", () => {
	const leap = nextOccurrences("0 0 29 2 *", new Date("2026-03-01T00:00:00.000Z"), 1);
	expect(leap.map((d) => d.toISOString())).toEqual([
		"2028-02-29T00:00:00.000Z",
	]);

	const rollover = nextOccurrences("0 0 1 1 *", new Date("2026-12-31T23:59:00.000Z"), 2);
	expect(rollover.map((d) => d.toISOString())).toEqual([
		"2027-01-01T00:00:00.000Z",
		"2028-01-01T00:00:00.000Z",
	]);
});

test("throws on invalid cron expressions", () => {
	expect(() => parseCron("61 * * * *")).toThrow();
	expect(() => parseCron("* * *")).toThrow();
	expect(() => parseCron("5-2 * * * *")).toThrow();
	expect(() => parseCron("*/0 * * * *")).toThrow();
	expect(() => parseCron("0 24 * * *")).toThrow();
	expect(() => parseCron("0 0 0 * *")).toThrow();
});
`,
			);
		},
	},
	{
		id: "impl-sliding-limiter",
		category: "implement",
		title: "Sliding-window rate limiter with weighted burst & sweep",
		seedArchetype: "jules",
		prompt:
			"Implement `SlidingWindowLimiter` in `src/limiter.ts` supporting `{ limit: number, windowMs: number, now?: () => number }`. Export `consume(key: string, cost?: number)` returning `{ allowed: boolean, remaining: number, resetMs: number, retryAfterMs: number }` and `sweep()` which removes expired timestamps/idle keys and returns removed key count. Costs > `limit` or <= 0 must not grant/mutate invalid state (`cost > limit` rejected with `retryAfterMs: 0`). When rejected due to active usage, `retryAfterMs` must be the exact ms until enough oldest entries expire to admit `cost`. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({
					name: "sliding-limiter",
					type: "module",
				}),
				"src/limiter.ts": `export interface LimiterOptions {
	limit: number;
	windowMs: number;
	now?: () => number;
}

export interface ConsumeResult {
	allowed: boolean;
	remaining: number;
	resetMs: number;
	retryAfterMs: number;
}

export class SlidingWindowLimiter {
	constructor(_opts: LimiterOptions) {}
	consume(_key: string, _cost = 1): ConsumeResult {
		throw new Error("Not implemented");
	}
	sweep(): number {
		throw new Error("Not implemented");
	}
}
`,
			});
		},
		async grade(dir) {
			return runHiddenBunTest(
				dir,
				"test/hidden.grade.test.ts",
				`import { expect, test } from "bun:test";
import { SlidingWindowLimiter } from "../src/limiter.ts";

test("enforces sliding window, retryAfterMs, and key isolation", () => {
	let t = 1000;
	const lim = new SlidingWindowLimiter({ limit: 3, windowMs: 100, now: () => t });
	expect(lim.consume("u1").allowed).toBe(true);
	t = 1020;
	expect(lim.consume("u1", 2)).toMatchObject({ allowed: true, remaining: 0 });
	expect(lim.consume("u1")).toMatchObject({ allowed: false, remaining: 0, retryAfterMs: 80 });
	expect(lim.consume("u2")).toMatchObject({ allowed: true, remaining: 2 });
	t = 1100;
	expect(lim.consume("u1")).toMatchObject({ allowed: true, remaining: 0 });
});

test("computes exact weighted multi-entry retryAfterMs", () => {
	let t = 1000;
	const lim = new SlidingWindowLimiter({ limit: 5, windowMs: 100, now: () => t });
	expect(lim.consume("k", 2)).toMatchObject({ allowed: true, remaining: 3 });
	t = 1030;
	expect(lim.consume("k", 2)).toMatchObject({ allowed: true, remaining: 1 });
	expect(lim.consume("k", 3)).toMatchObject({
		allowed: false,
		remaining: 1,
		retryAfterMs: 70,
	});
	expect(lim.consume("k", 4)).toMatchObject({
		allowed: false,
		remaining: 1,
		retryAfterMs: 100,
	});
});

test("rejects cost > limit cleanly and sweep prunes stale keys", () => {
	let t = 0;
	const lim = new SlidingWindowLimiter({ limit: 2, windowMs: 50, now: () => t });
	expect(lim.consume("a", 5)).toMatchObject({ allowed: false, remaining: 2, retryAfterMs: 0 });
	expect(lim.consume("a", 1)).toMatchObject({ allowed: true, remaining: 1 });
	t = 60;
	expect(lim.sweep()).toBe(1);
	expect(lim.sweep()).toBe(0);
});
`,
			);
		},
	},
	{
		id: "impl-md-table",
		category: "implement",
		title: "GFM pipe-table & inline Markdown to HTML",
		seedArchetype: "morgan",
		prompt:
			'Implement `renderMarkdownTables(md: string): string` in `src/table.ts`. Detect GFM pipe tables (header row, separator row with `---`, `:---`, `:---:`, `---:`, and 0+ body rows), preserve surrounding non-table lines (including prose separating multiple tables), handle escaped pipes `\\|` inside cells, render inline `` `code` ``, `**bold**`, and `*italic*` (not formatting inside code spans), and HTML-escape `& < > "` in text. Emit `<table><thead>...</thead><tbody>...</tbody></table>` with `style="text-align:left|center|right"` when aligned. Run `bun test`.',
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "md-table", type: "module" }),
				"src/table.ts": `export function renderMarkdownTables(_md: string): string {
	throw new Error("Not implemented");
}
`,
			});
		},
		async grade(dir) {
			return runHiddenBunTest(
				dir,
				"test/hidden.grade.test.ts",
				`import { expect, test } from "bun:test";
import { renderMarkdownTables } from "../src/table.ts";

test("renders aligned table with inline formatting and escaped pipes", () => {
	const input = [
		"Intro",
		"",
		"| Name | Score | Notes |",
		"| :--- | :---: | ---: |",
		"| **Alice** | ` +
					"`99`" +
					String.raw` | a \\| b & <tag> |",
		"| *Bob* | ` +
					"`*raw*`" +
					String.raw` | ok |",
		"",
		"Between",
		"",
		"| K | V |",
		"| --- | --- |",
		"| x | y |",
	].join("\n");
	const html = renderMarkdownTables(input);
	expect(html).toContain("Intro");
	expect(html).toContain("Between");
	expect(html).toContain("<table>");
	expect(html).toContain("<thead>");
	expect(html).toContain("<strong>Alice</strong>");
	expect(html).toContain("<code>99</code>");
	expect(html).toContain("<code>*raw*</code>");
	expect(html).not.toContain("<em>raw</em>");
	expect(html).toContain("a | b &amp; &lt;tag&gt;");
	expect(html).toContain("<em>Bob</em>");
	expect(html).toMatch(/text-align:\s*left/);
	expect(html).toMatch(/text-align:\s*center/);
	expect(html).toMatch(/text-align:\s*right/);
});
`,
			);
		},
	},
	{
		id: "impl-dag-runner",
		category: "implement",
		title: "Parallel DAG runner with retries, continueOnError & abort",
		seedArchetype: "quinn",
		prompt:
			"Implement `runDag(tasks, opts?)` in `src/runner.ts`. Each task `{ id, deps, run: (ctx) => Promise<unknown>, retries?: number, continueOnError?: boolean }` runs only after its `deps` settle, honoring `opts.concurrency` and `opts.signal?: AbortSignal`. If an upstream dependency fails or is skipped, downstream tasks are marked `'skipped'` (unless that failed dependency has `continueOnError: true`, in which case downstream proceeds). When `opts.signal` aborts, pass it in `ctx.signal`, do not start new tasks, and mark unstarted tasks `'skipped'`. Return `{ status: Record<string, 'passed'|'failed'|'skipped'>, results: Record<string, unknown>, errors: Record<string, string> }`. Run `bun test`.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "dag-runner", type: "module" }),
				"src/runner.ts": `export interface DagTask {
	id: string;
	deps: string[];
	retries?: number;
	continueOnError?: boolean;
	run: (ctx: { signal?: AbortSignal }) => Promise<unknown>;
}

export interface DagRunOptions {
	concurrency?: number;
	signal?: AbortSignal;
}

export interface DagRunResult {
	status: Record<string, "passed" | "failed" | "skipped">;
	results: Record<string, unknown>;
	errors: Record<string, string>;
}

export async function runDag(
	_tasks: DagTask[],
	_opts?: DagRunOptions,
): Promise<DagRunResult> {
	throw new Error("Not implemented");
}
`,
			});
		},
		async grade(dir) {
			return runHiddenBunTest(
				dir,
				"test/hidden.grade.test.ts",
				`import { expect, test } from "bun:test";
import { runDag } from "../src/runner.ts";

test("respects concurrency, retries, continueOnError, and downstream skipping", async () => {
	let active = 0;
	let maxActive = 0;
	let bAttempts = 0;
	const res = await runDag(
		[
			{
				id: "a",
				deps: [],
				run: async () => {
					active++;
					maxActive = Math.max(maxActive, active);
					await new Promise((r) => setTimeout(r, 20));
					active--;
					return 1;
				},
			},
			{
				id: "b",
				deps: [],
				retries: 1,
				run: async () => {
					bAttempts++;
					if (bAttempts === 1) throw new Error("flaky");
					return 2;
				},
			},
			{
				id: "fail",
				deps: ["a"],
				run: async () => {
					throw new Error("boom");
				},
			},
			{
				id: "softFail",
				deps: ["a"],
				continueOnError: true,
				run: async () => {
					throw new Error("soft-boom");
				},
			},
			{
				id: "downSkipped",
				deps: ["fail"],
				run: async () => 99,
			},
			{
				id: "downAllowed",
				deps: ["softFail"],
				run: async () => 42,
			},
			{
				id: "okAfter",
				deps: ["a", "b"],
				run: async () => 3,
			},
		],
		{ concurrency: 2 },
	);
	expect(maxActive).toBeLessThanOrEqual(2);
	expect(bAttempts).toBe(2);
	expect(res.status).toEqual({
		a: "passed",
		b: "passed",
		fail: "failed",
		softFail: "failed",
		downSkipped: "skipped",
		downAllowed: "passed",
		okAfter: "passed",
	});
	expect(res.results.okAfter).toBe(3);
	expect(res.results.downAllowed).toBe(42);
	expect(res.errors.fail).toContain("boom");
});

test("marks unstarted downstream tasks skipped when AbortSignal fires", async () => {
	const ac = new AbortController();
	let ranAfterAbort = false;
	const res = await runDag(
		[
			{
				id: "first",
				deps: [],
				run: async ({ signal }) => {
					expect(signal).toBe(ac.signal);
					ac.abort();
					return "done";
				},
			},
			{
				id: "second",
				deps: ["first"],
				run: async () => {
					ranAfterAbort = true;
					return "should-not-run";
				},
			},
		],
		{ signal: ac.signal },
	);
	expect(ranAfterAbort).toBe(false);
	expect(res.status.first).toBe("passed");
	expect(res.status.second).toBe("skipped");
});
`,
			);
		},
	},
];
