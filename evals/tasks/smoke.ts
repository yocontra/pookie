import { runHiddenBunTest, writeFiles } from "./grade-utils.ts";
import type { EvalTask } from "./types.ts";

export const SMOKE_LRU_TTL_STARTER: Record<string, string> = {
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
		const expiresAt = ttlMs === undefined ? null : this.now() + ttlMs;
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
};

export const SMOKE_LRU_TTL_REFERENCE_CACHE = `import { type Clock, systemClock } from "./clock.ts";

interface Entry<V> {
	value: V;
	expiresAt: number | null;
}

export class LruTtlCache<K, V> {
	private map = new Map<K, Entry<V>>();
	private inflight = new Map<K, Promise<V>>();
	private maxSize: number;
	private now: Clock;

	constructor(maxSize: number, now: Clock = systemClock) {
		this.maxSize = Math.max(1, maxSize);
		this.now = now;
	}

	private isExpired(entry: Entry<V>): boolean {
		return entry.expiresAt !== null && entry.expiresAt <= this.now();
	}

	set(key: K, value: V, ttlMs?: number): void {
		if (ttlMs !== undefined && ttlMs <= 0) {
			this.map.delete(key);
			return;
		}
		const expiresAt = ttlMs === undefined ? null : this.now() + ttlMs;
		if (this.map.has(key)) {
			this.map.delete(key);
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
		if (this.isExpired(entry)) {
			this.map.delete(key);
			return undefined;
		}
		this.map.delete(key);
		this.map.set(key, entry);
		return entry.value;
	}

	peek(key: K): V | undefined {
		const entry = this.map.get(key);
		if (!entry) return undefined;
		if (this.isExpired(entry)) {
			this.map.delete(key);
			return undefined;
		}
		return entry.value;
	}

	async getOrSet(
		key: K,
		loader: () => Promise<V>,
		ttlMs?: number,
	): Promise<V> {
		const cached = this.get(key);
		if (cached !== undefined) return cached;
		const existing = this.inflight.get(key);
		if (existing) return existing;
		const promise = (async () => {
			try {
				const value = await loader();
				this.set(key, value, ttlMs);
				return value;
			} finally {
				this.inflight.delete(key);
			}
		})();
		this.inflight.set(key, promise);
		return promise;
	}

	prune(): number {
		const t = this.now();
		let removed = 0;
		for (const [k, v] of [...this.map.entries()]) {
			if (v.expiresAt !== null && v.expiresAt <= t) {
				this.map.delete(k);
				removed++;
			}
		}
		return removed;
	}

	get size(): number {
		this.prune();
		return this.map.size;
	}
}
`;

export const smokeLruTtlTask: EvalTask = {
	id: "smoke-lru-ttl",
	category: "debug",
	title: "LRU cache TTL, peek, prune, and getOrSet stampede bugs",
	seedArchetype: "morgan",
	prompt:
		"Fix all bugs in this LRU cache with per-entry TTL (`src/`). Requirements: `get` returns undefined and removes expired entries (including exact `expiresAt === now` and `ttlMs <= 0`); `set` refreshes recency and TTL on existing keys; `peek` reads non-expired values without changing LRU order; `prune` removes all expired entries cleanly; `getOrSet(key, loader, ttlMs?)` deduplicates concurrent loads for the same key (single-flight) and must not cache rejected promises so later calls retry cleanly. Run `bun test` when finished.",
	setup(dir) {
		writeFiles(dir, SMOKE_LRU_TTL_STARTER);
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
};

export const SMOKE_TASKS: EvalTask[] = [smokeLruTtlTask];
