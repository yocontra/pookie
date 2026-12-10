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

export const DEBUG_TASKS: EvalTask[] = [
	{
		id: "debug-async-queue",
		category: "debug",
		title: "Async priority queue race & abort bugs",
		seedArchetype: "jules",
		prompt:
			"Fix all bugs in this TypeScript priority task queue package (`src/`). Tasks can have priority, maxRetries, and an optional AbortSignal, and callers await `queue.add(...)` and `queue.drain()`. Make sure all existing tests and edge cases (aborts while queued without rejecting wrong tasks or leaving listeners, exact retry counts while preserving priority sort order, and drain waiting until all retries settle) work properly. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "async-queue", type: "module" }),
				"src/types.ts": `export interface QueueOptions {
	concurrency: number;
}
export interface TaskOptions {
	priority?: number;
	maxRetries?: number;
	signal?: AbortSignal;
}
`,
				"src/retry.ts": `export function shouldRetry(
	attempt: number,
	maxRetries: number,
	signal?: AbortSignal,
): boolean {
	if (signal?.aborted) return false;
	return attempt <= maxRetries;
}
`,
				"src/queue.ts": `import { shouldRetry } from "./retry.ts";
import type { QueueOptions, TaskOptions } from "./types.ts";

interface Item<T> {
	fn: () => Promise<T>;
	priority: number;
	maxRetries: number;
	attempt: number;
	signal?: AbortSignal;
	resolve: (v: T) => void;
	reject: (e: unknown) => void;
	seq: number;
}

export class PriorityQueue {
	private concurrency: number;
	private running = 0;
	private seq = 0;
	private pending: Item<unknown>[] = [];
	private drainWaiters: Array<() => void> = [];

	constructor(opts: QueueOptions) {
		this.concurrency = Math.max(1, opts.concurrency);
	}

	add<T>(fn: () => Promise<T>, opts: TaskOptions = {}): Promise<T> {
		return new Promise<T>((resolve, reject) => {
			if (opts.signal?.aborted) {
				reject(new Error("Aborted"));
				return;
			}
			const item: Item<unknown> = {
				fn: fn as () => Promise<unknown>,
				priority: opts.priority ?? 0,
				maxRetries: opts.maxRetries ?? 0,
				attempt: 0,
				signal: opts.signal,
				resolve: resolve as (v: unknown) => void,
				reject,
				seq: this.seq++,
			};
			this.pending.push(item);
			this.pending.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
			this.pump();
		});
	}

	private pump() {
		while (this.running < this.concurrency && this.pending.length > 0) {
			const item = this.pending.shift()!;
			this.running++;
			this.exec(item);
		}
		if (this.running === 0 && this.pending.length === 0) {
			for (const w of this.drainWaiters.splice(0)) w();
		}
	}

	private async exec(item: Item<unknown>) {
		try {
			const val = await item.fn();
			this.running--;
			item.resolve(val);
			this.pump();
		} catch (err) {
			this.running--;
			item.attempt++;
			if (shouldRetry(item.attempt, item.maxRetries, item.signal)) {
				this.pending.push(item);
				this.pump();
			} else {
				item.reject(err);
				this.pump();
			}
		}
	}

	drain(): Promise<void> {
		if (this.running === 0 && this.pending.length === 0) {
			return Promise.resolve();
		}
		return new Promise((resolve) => this.drainWaiters.push(resolve));
	}
}
`,
				"test/queue.test.ts": `import { expect, test } from "bun:test";
import { PriorityQueue } from "../src/queue.ts";

test("basic priority order", async () => {
	const q = new PriorityQueue({ concurrency: 1 });
	const seen: string[] = [];
	const p1 = q.add(async () => {
		await new Promise((r) => setTimeout(r, 10));
		seen.push("first");
	}, { priority: 1 });
	const p2 = q.add(async () => { seen.push("low"); }, { priority: 1 });
	const p3 = q.add(async () => { seen.push("high"); }, { priority: 10 });
	await Promise.all([p1, p2, p3]);
	expect(seen).toEqual(["first", "high", "low"]);
});
`,
			});
		},
		async grade(dir) {
			return runHiddenBunTest(
				dir,
				"test/hidden.grade.test.ts",
				`import { expect, test } from "bun:test";
import { PriorityQueue } from "../src/queue.ts";

test("aborted queued task rejects immediately and frees queue", async () => {
	const q = new PriorityQueue({ concurrency: 1 });
	const ac = new AbortController();
	let ranAborted = false;
	const blocker = q.add(async () => {
		await new Promise((r) => setTimeout(r, 30));
		return "ok";
	});
	const doomed = q.add(async () => { ranAborted = true; return "bad"; }, { signal: ac.signal });
	const after = q.add(async () => "after");
	ac.abort();
	await expect(doomed).rejects.toThrow();
	expect(await blocker).toBe("ok");
	expect(await after).toBe("after");
	expect(ranAborted).toBe(false);
});

test("exact maxRetries count, priority preserved on retry, and drain waits for retries", async () => {
	const q = new PriorityQueue({ concurrency: 1 });
	const order: string[] = [];
	const blocker = q.add(async () => {
		await new Promise((r) => setTimeout(r, 15));
		order.push("blocker");
	}, { priority: 10 });

	let highCalls = 0;
	const high = q.add(async () => {
		highCalls++;
		order.push("high-" + highCalls);
		if (highCalls <= 2) throw new Error("boom");
		return "recovered";
	}, { maxRetries: 2, priority: 5 });

	const low = q.add(async () => {
		order.push("low");
		return "low-ok";
	}, { priority: 1 });

	let drained = false;
	const drainPromise = q.drain().then(() => { drained = true; });
	expect(drained).toBe(false);
	await Promise.all([blocker, high, low]);
	expect(highCalls).toBe(3);
	expect(order).toEqual(["blocker", "high-1", "high-2", "high-3", "low"]);
	await drainPromise;
	expect(drained).toBe(true);

	let tooMany = 0;
	const failPermanent = q.add(async () => {
		tooMany++;
		throw new Error("nope");
	}, { maxRetries: 1 });
	await expect(failPermanent).rejects.toThrow("nope");
	expect(tooMany).toBe(2);
});
`,
			);
		},
	},
	{
		id: "debug-lru-ttl",
		category: "debug",
		title: "LRU cache TTL, peek, prune, and getOrSet stampede bugs",
		seedArchetype: "morgan",
		prompt:
			"Fix all bugs in this LRU cache with per-entry TTL (`src/`). Requirements: `get` returns undefined and removes expired entries (including exact `expiresAt === now` and `ttlMs <= 0`); `set` refreshes recency and TTL on existing keys; `peek` reads non-expired values without changing LRU order; `prune` removes all expired entries cleanly; `getOrSet(key, loader, ttlMs?)` deduplicates concurrent loads for the same key (single-flight) and must not cache rejected promises so later calls retry cleanly. Run `bun test` when finished.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "lru-ttl", type: "module" }),
				"src/clock.ts": `export type Clock = () => number;
export const systemClock: Clock = () => Date.now();
`,
				"src/cache.ts": `import { type Clock, systemClock } from "./clock.ts";

interface Entry<V> {
	value: V;
	expiresAt: number | null;
}

export class LruTtlCache<K, V> {
	private map = new Map<K, Entry<V>>();
	private maxSize: number;
	private now: Clock;

	constructor(maxSize: number, now: Clock = systemClock) {
		this.maxSize = Math.max(1, maxSize);
		this.now = now;
	}

	set(key: K, value: V, ttlMs?: number): void {
		const expiresAt =
			ttlMs === undefined ? null : this.now() + ttlMs;
		if (this.map.has(key)) {
			this.map.set(key, { value, expiresAt });
			return;
		}
		if (this.map.size >= this.maxSize) {
			const oldest = this.map.keys().next().value;
			if (oldest !== undefined) this.map.delete(oldest);
		}
		this.map.set(key, { value, expiresAt });
	}

	get(key: K): V | undefined {
		const entry = this.map.get(key);
		if (!entry) return undefined;
		if (entry.expiresAt !== null && entry.expiresAt < this.now()) {
			this.map.delete(key);
		}
		this.map.delete(key);
		this.map.set(key, entry);
		return entry.value;
	}

	peek(key: K): V | undefined {
		return this.get(key);
	}

	async getOrSet(
		key: K,
		loader: () => Promise<V>,
		ttlMs?: number,
	): Promise<V> {
		const cached = this.get(key);
		if (cached !== undefined) return cached;
		const value = await loader();
		this.set(key, value, ttlMs);
		return value;
	}

	prune(): number {
		const t = this.now();
		let removed = 0;
		for (const [k, v] of this.map) {
			if (v.expiresAt !== null && v.expiresAt < t) {
				this.map.delete(k);
				removed++;
			}
		}
		return removed;
	}

	get size(): number {
		return this.map.size;
	}
}
`,
				"test/cache.test.ts": `import { expect, test } from "bun:test";
import { LruTtlCache } from "../src/cache.ts";

test("stores and evicts LRU", () => {
	const c = new LruTtlCache<string, number>(2);
	c.set("a", 1);
	c.set("b", 2);
	c.set("c", 3);
	expect(c.get("a")).toBeUndefined();
	expect(c.get("b")).toBe(2);
});
`,
			});
		},
		async grade(dir) {
			return runHiddenBunTest(
				dir,
				"test/hidden.grade.test.ts",
				`import { expect, test } from "bun:test";
import { LruTtlCache } from "../src/cache.ts";

test("get returns undefined for expired entries and does not resurrect them", () => {
	let t = 1000;
	const c = new LruTtlCache<string, string>(3, () => t);
	c.set("a", "v1", 50);
	expect(c.get("a")).toBe("v1");
	t = 1050;
	expect(c.get("a")).toBeUndefined();
	expect(c.size).toBe(0);
	c.set("z", "zero", 0);
	expect(c.get("z")).toBeUndefined();
});

test("set refreshes LRU recency and peek does not mutate order", () => {
	let t = 0;
	const c = new LruTtlCache<string, number>(2, () => t);
	c.set("a", 1);
	c.set("b", 2);
	c.set("a", 10);
	expect(c.peek("b")).toBe(2);
	c.set("c", 3);
	expect(c.get("b")).toBeUndefined();
	expect(c.get("a")).toBe(10);
	expect(c.get("c")).toBe(3);
});

test("prune removes all expired keys including boundary", () => {
	let t = 100;
	const c = new LruTtlCache<string, number>(4, () => t);
	c.set("a", 1, 10);
	c.set("b", 2, 20);
	c.set("c", 3);
	t = 110;
	expect(c.prune()).toBe(1);
	expect(c.peek("a")).toBeUndefined();
	expect(c.peek("b")).toBe(2);
	expect(c.peek("c")).toBe(3);
});

test("getOrSet deduplicates concurrent loads and does not cache rejections", async () => {
	let t = 10;
	const c = new LruTtlCache<string, string>(4, () => t);
	let loads = 0;
	const [v1, v2] = await Promise.all([
		c.getOrSet("k", async () => {
			loads++;
			await new Promise((r) => setTimeout(r, 15));
			return "loaded";
		}, 100),
		c.getOrSet("k", async () => {
			loads++;
			return "duplicate";
		}, 100),
	]);
	expect(loads).toBe(1);
	expect(v1).toBe("loaded");
	expect(v2).toBe("loaded");

	let failAttempt = 0;
	await expect(
		c.getOrSet("bad", async () => {
			failAttempt++;
			throw new Error("boom");
		}),
	).rejects.toThrow("boom");
	const recovered = await c.getOrSet("bad", async () => {
		failAttempt++;
		return "ok";
	});
	expect(failAttempt).toBe(2);
	expect(recovered).toBe("ok");
});
`,
			);
		},
	},
	{
		id: "debug-ndjson-stream",
		category: "debug",
		title: "Chunked NDJSON UTF-8, BOM, maxLineBytes, and flush bugs",
		seedArchetype: "rowan",
		prompt:
			"Fix all bugs in this streaming NDJSON parser (`src/`). It processes arbitrary `Uint8Array` chunks that may split multi-byte UTF-8 characters across chunk boundaries, begin with a UTF-8 BOM (`0xEF 0xBB 0xBF` / `\\uFEFF`), use CRLF or LF line endings, contain blank lines, or end without a trailing newline (`flush()`). Support `new NdjsonParser({ maxLineBytes?: number })` that throws an Error when any single line exceeds `maxLineBytes`. Parse errors must report the 1-based line number. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({
					name: "ndjson-stream",
					type: "module",
				}),
				"src/decoder.ts": `export class ChunkDecoder {
	push(chunk: Uint8Array): string {
		return Buffer.from(chunk).toString("utf8");
	}
	end(): string {
		return "";
	}
}
`,
				"src/parser.ts": `import { ChunkDecoder } from "./decoder.ts";

export interface NdjsonOptions {
	maxLineBytes?: number;
}

export class NdjsonParser {
	private decoder = new ChunkDecoder();
	private buffer = "";
	private lineNum = 0;
	private maxLineBytes: number;

	constructor(opts: NdjsonOptions = {}) {
		this.maxLineBytes = opts.maxLineBytes ?? Number.POSITIVE_INFINITY;
	}

	feed(chunk: Uint8Array): unknown[] {
		this.buffer += this.decoder.push(chunk);
		const lines = this.buffer.split("\\n");
		this.buffer = lines.pop() ?? "";
		return this.parseLines(lines);
	}

	flush(): unknown[] {
		this.buffer = "";
		return [];
	}

	private parseLines(lines: string[]): unknown[] {
		const out: unknown[] = [];
		for (const raw of lines) {
			this.lineNum++;
			if (raw === "") continue;
			try {
				out.push(JSON.parse(raw));
			} catch {
				throw new Error("Invalid JSON");
			}
		}
		return out;
	}
}
`,
				"test/parser.test.ts": `import { expect, test } from "bun:test";
import { NdjsonParser } from "../src/parser.ts";

test("parses basic newline-delimited JSON", () => {
	const p = new NdjsonParser();
	const items = p.feed(Buffer.from('{"a":1}\\n{"b":2}\\n'));
	expect(items).toEqual([{ a: 1 }, { b: 2 }]);
});
`,
			});
		},
		async grade(dir) {
			return runHiddenBunTest(
				dir,
				"test/hidden.grade.test.ts",
				String.raw`import { expect, test } from "bun:test";
import { NdjsonParser } from "../src/parser.ts";

test("handles multi-byte UTF-8 split across chunks, BOM, CRLF, and flush", () => {
	const bom = Buffer.from([0xef, 0xbb, 0xbf]);
	const body = Buffer.from('{"msg":"héllo 🎉"}\r\n\r\n{"end":true}', "utf8");
	const raw = Buffer.concat([bom, body]);
	const p = new NdjsonParser();
	const out: unknown[] = [];
	for (let i = 0; i < raw.length; i += 3) {
		out.push(...p.feed(raw.subarray(i, i + 3)));
	}
	out.push(...p.flush());
	expect(out).toEqual([{ msg: "héllo 🎉" }, { end: true }]);
});

test("reports 1-based line number on invalid JSON", () => {
	const p = new NdjsonParser();
	expect(() => {
		p.feed(Buffer.from('{"ok":1}\n{bad}\n'));
	}).toThrow(/2/);
});

test("enforces maxLineBytes limit cleanly", () => {
	const p = new NdjsonParser({ maxLineBytes: 16 });
	expect(() => {
		p.feed(Buffer.from('{"msg":"this line is definitely longer than sixteen bytes"}\n'));
	}).toThrow();
});
`,
			);
		},
	},
	{
		id: "debug-dag-resolver",
		category: "debug",
		title: "DAG topological resolver diamond & cycle bugs",
		seedArchetype: "quinn",
		prompt:
			"Fix all bugs in this dependency resolver (`src/`). Given a map of nodes (`{ deps: string[], optionalDeps?: string[] }`), `resolveOrder(graph, entry, { allowMissingOptional })` must return dependencies before dependents with diamond dependencies deduplicated, throw an Error containing the exact cycle path (e.g. `a -> b -> c -> a`) when a cycle exists, and honor `allowMissingOptional` for missing optional deps while resolving present optional deps and throwing on missing required deps. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({
					name: "dag-resolver",
					type: "module",
				}),
				"src/graph.ts": `export interface NodeSpec {
	deps: string[];
	optionalDeps?: string[];
}
export type Graph = Record<string, NodeSpec>;
`,
				"src/resolver.ts": `import type { Graph } from "./graph.ts";

export function resolveOrder(
	graph: Graph,
	entry: string,
	opts: { allowMissingOptional?: boolean } = {},
): string[] {
	const order: string[] = [];
	const visiting = new Set<string>();

	function visit(name: string) {
		if (!graph[name]) {
			throw new Error(\`Missing node: \${name}\`);
		}
		if (visiting.has(name)) {
			throw new Error(\`Cycle detected at \${name}\`);
		}
		visiting.add(name);
		const spec = graph[name]!;
		for (const dep of spec.deps) visit(dep);
		for (const opt of spec.optionalDeps ?? []) {
			visit(opt);
		}
		visiting.delete(name);
		order.push(name);
	}

	visit(entry);
	return order;
}
`,
				"test/resolver.test.ts": `import { expect, test } from "bun:test";
import { resolveOrder } from "../src/resolver.ts";

test("linear dependency order", () => {
	const g = {
		app: { deps: ["lib"] },
		lib: { deps: [] },
	};
	expect(resolveOrder(g, "app")).toEqual(["lib", "app"]);
});
`,
			});
		},
		async grade(dir) {
			return runHiddenBunTest(
				dir,
				"test/hidden.grade.test.ts",
				String.raw`import { expect, test } from "bun:test";
import { resolveOrder } from "../src/resolver.ts";

test("deduplicates diamond dependencies in topological order", () => {
	const g = {
		app: { deps: ["a", "b"] },
		a: { deps: ["shared"] },
		b: { deps: ["shared"] },
		shared: { deps: [] },
	};
	const order = resolveOrder(g, "app");
	expect(order).toEqual(["shared", "a", "b", "app"]);
});

test("reports cycle path including repeated node", () => {
	const g = {
		app: { deps: ["a"] },
		a: { deps: ["b"] },
		b: { deps: ["c"] },
		c: { deps: ["a"] },
	};
	expect(() => resolveOrder(g, "app")).toThrow(/a\s*->\s*b\s*->\s*c\s*->\s*a/);
});

test("handles optionalDeps with allowMissingOptional and present optional deps", () => {
	const g = {
		app: { deps: ["core"], optionalDeps: ["plugin"] },
		core: { deps: [] },
	};
	expect(() => resolveOrder(g, "app")).toThrow(/plugin/);
	expect(resolveOrder(g, "app", { allowMissingOptional: true })).toEqual([
		"core",
		"app",
	]);

	const gPresent = {
		app: { deps: ["core"], optionalDeps: ["plugin"] },
		core: { deps: [] },
		plugin: { deps: ["core"] },
	};
	expect(resolveOrder(gPresent, "app", { allowMissingOptional: true })).toEqual([
		"core",
		"plugin",
		"app",
	]);
});
`,
			);
		},
	},
];
