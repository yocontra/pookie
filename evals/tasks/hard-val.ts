import { gradeFindings, runHiddenBunTest, writeFiles } from "./grade-utils.ts";
import type { EvalTask } from "./types.ts";

export const HARD_VAL_TASKS: EvalTask[] = [
	{
		id: "val-rga-crdt",
		category: "implement",
		title: "RGA collaborative text CRDT with causal buffering",
		seedArchetype: "jules",
		prompt:
			"Implement a Replicated Growable Array (RGA) text CRDT in `src/rga.ts` exporting `OpId`, `RgaOp`, and `RgaDoc`. Operations are `{ type: 'insert', id: { seq, site }, after: OpId | null, char: string }` (`after === null` means head of document) and `{ type: 'delete', id: { seq, site }, target: OpId }`. Requirements: (1) Local `insertAt(index: number, char: string): RgaOp` and `deleteAt(index: number): RgaOp` maintain an internal Lamport clock (`maxSeen + 1`) and use visible-character indices (`0..text().length`); throw if index out of bounds or char length !== 1. (2) Concurrent inserts sharing the exact same `after` parent must sort deterministically across all replicas: higher `(seq, site)` (lexicographic `site` tie-break) goes FIRST (immediately right of `after`), lower goes later, regardless of delivery order. (3) `applyRemote(op)` MUST be idempotent (duplicate ops ignored safely) and must buffer out-of-order causal ops (insert waiting for missing `after`, delete waiting for missing `target`) and flush them transitively as dependencies arrive. (4) `merge(otherOps: RgaOp[])` applies a batch cleanly and produces commutative convergence across replicas. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "rga-crdt", type: "module" }),
				"src/rga.ts": `export interface OpId {
	seq: number;
	site: string;
}

export type RgaOp =
	| { type: "insert"; id: OpId; after: OpId | null; char: string }
	| { type: "delete"; id: OpId; target: OpId };

export class RgaDoc {
	constructor(_siteId: string) {
		throw new Error("Not implemented");
	}
	insertAt(_index: number, _char: string): RgaOp {
		throw new Error("Not implemented");
	}
	deleteAt(_index: number): RgaOp {
		throw new Error("Not implemented");
	}
	applyRemote(_op: RgaOp): void {
		throw new Error("Not implemented");
	}
	merge(_ops: RgaOp[]): void {
		throw new Error("Not implemented");
	}
	text(): string {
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
import { RgaDoc, type RgaOp } from "../src/rga.ts";

test("concurrent sibling convergence regardless of delivery order", () => {
	const a = new RgaDoc("siteA");
	const b = new RgaDoc("siteB");
	const init = a.insertAt(0, "X");
	b.applyRemote(init);

	const opA1 = a.insertAt(1, "A");
	const opA2 = a.insertAt(2, "1");
	const opB1 = b.insertAt(1, "B");
	const opB2 = b.insertAt(2, "2");

	a.merge([opB2, opB1, opB1]);
	b.merge([opA2, opA1, init]);
	expect(a.text()).toBe(b.text());
	expect(a.text()).toBe("XB2A1");
});

test("out-of-order delete before insert & chained causal buffering", () => {
	const src = new RgaDoc("s1");
	const dst = new RgaDoc("s2");
	const o1 = src.insertAt(0, "h");
	const o2 = src.insertAt(1, "i");
	const o3 = src.insertAt(2, "!");
	const d2 = src.deleteAt(1);

	const ops: RgaOp[] = [d2, o3, o2, o1];
	for (const op of ops) dst.applyRemote(op);
	expect(dst.text()).toBe("h!");
	dst.applyRemote(d2);
	dst.applyRemote(o2);
	expect(dst.text()).toBe("h!");
});

test("lamport clock advances past remote seq and bounds checks hold", () => {
	const r1 = new RgaDoc("z");
	const r2 = new RgaDoc("a");
	const o1 = r1.insertAt(0, "1");
	r2.applyRemote({ type: "insert", id: { seq: 50, site: "remote" }, after: null, char: "R" });
	const o2 = r2.insertAt(1, "2");
	expect(o2.id.seq).toBeGreaterThan(50);
	r1.merge([o2, { type: "insert", id: { seq: 50, site: "remote" }, after: null, char: "R" }]);
	r2.merge([o1]);
	expect(r1.text()).toBe(r2.text());
	expect(() => r1.deleteAt(99)).toThrow();
	expect(() => r1.insertAt(0, "ab")).toThrow();
});
`,
			);
		},
	},
	{
		id: "val-css-specificity",
		category: "implement",
		title: "CSS selector parser, specificity tuple & DOM matcher",
		seedArchetype: "morgan",
		prompt:
			"Implement CSS selector specificity and matching in `src/css.ts` exporting `DomNode`, `Specificity` (`[number, number, number]`), `selectorSpecificity(selector: string): Specificity`, and `matchesSelector(selector: string, node: DomNode): boolean`. Support comma-separated selector lists (for `selectorSpecificity`, return highest specificity among selectors; throw on empty/invalid selector), `*` (`[0,0,0]`), tag (`[0,0,1]`), `#id` (`[1,0,0]`), `.class` (`[0,1,0]`), attribute selectors `[k]`, `[k=v]`, `[k~=v]`, `[k|=v]`, `[k^=v]`, `[k$=v]`, `[k*=v]` (`[0,1,0]`, quoted or unquoted values), `:where(...)` (`[0,0,0]` even with `#id` inside!), `:is(...)` and `:not(...)` (taking maximum specificity among their complex selector arguments!), and combinators: descendant (` `), child (`>`), next-sibling (`+`), and subsequent-sibling (`~`). Tag matching is case-insensitive. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({
					name: "css-specificity",
					type: "module",
				}),
				"src/css.ts": `export interface DomNode {
	tag: string;
	id?: string;
	classes?: string[];
	attrs?: Record<string, string>;
	parent?: DomNode | null;
	prevSibling?: DomNode | null;
}

export type Specificity = [number, number, number];

export function selectorSpecificity(_selector: string): Specificity {
	throw new Error("Not implemented");
}

export function matchesSelector(_selector: string, _node: DomNode): boolean {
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
import { type DomNode, matchesSelector, selectorSpecificity } from "../src/css.ts";

test("computes specificity for :is, :where, :not, ids, attrs, and tags", () => {
	expect(selectorSpecificity("div#app.card[data-active='true']")).toEqual([1, 2, 1]);
	expect(selectorSpecificity("ul > li:where(#main, .item)")).toEqual([0, 0, 2]);
	expect(selectorSpecificity("div:is(.a, #hero.b) span")).toEqual([1, 1, 2]);
	expect(selectorSpecificity("button:not(.disabled, #root)")).toEqual([1, 0, 1]);
	expect(selectorSpecificity("* > :where(*)")).toEqual([0, 0, 0]);
	expect(() => selectorSpecificity("")).toThrow();
});

test("matches combinators, attribute operators, and nested pseudo-classes", () => {
	const root: DomNode = { tag: "SECTION", id: "main", classes: ["wrap"] };
	const first: DomNode = {
		tag: "h1",
		classes: ["title"],
		attrs: { lang: "en-US", "data-tags": "news featured" },
		parent: root,
	};
	const mid: DomNode = { tag: "p", parent: root, prevSibling: first };
	const btn: DomNode = {
		tag: "button",
		classes: ["primary", "pill"],
		attrs: { href: "https://example.com/go" },
		parent: root,
		prevSibling: mid,
	};

	expect(matchesSelector("section#main > button.pill[href^='https://'][href$='/go']", btn)).toBe(true);
	expect(matchesSelector("section > h1 + p ~ button:not(.disabled)", btn)).toBe(true);
	expect(matchesSelector("h1 + button", btn)).toBe(false);
	expect(matchesSelector("h1[lang|='en'][data-tags~='featured']", first)).toBe(true);
	expect(matchesSelector(":where(section#main) :is(span, button.primary)", btn)).toBe(true);
	expect(matchesSelector("section > :not(h1, p)", btn)).toBe(true);
	expect(matchesSelector("section > :not(button)", btn)).toBe(false);
});
`,
			);
		},
	},
	{
		id: "val-rrule-recur",
		category: "implement",
		title: "RFC 5545 RRULE UTC recurrence expander",
		seedArchetype: "quinn",
		prompt:
			"Implement RFC 5545 recurrence expansion in `src/rrule.ts` exporting `ExpandOptions` and `expandRRule(opts: ExpandOptions): Date[]`. All dates are UTC preserving `dtstart` time-of-day. Support `FREQ=DAILY|WEEKLY|MONTHLY|YEARLY`, `INTERVAL` (default 1), `COUNT` (number of non-excluded occurrences returned after skipping `exdates`, up to a 200-year safety horizon), `UNTIL` (YYYYMMDD or YYYYMMDDTHHMMSSZ inclusive), `BYMONTH`, `BYMONTHDAY` (positive 1..31 and negative like `-1` = last day of month), `BYDAY` (`MO..SU` as well as ordinals `2MO`, `-1FR` scoped per-month on `MONTHLY` or `MONTHLY+BYMONTH`, and per-year on `YEARLY` without `BYMONTH`), and `WKST` (e.g. `WKST=SU` vs `WKST=MO` shifting week boundaries when `FREQ=WEEKLY` has `INTERVAL > 1`). Skip non-existent dates cleanly (e.g. Feb 29 only in leap years). Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "rrule-recur", type: "module" }),
				"src/rrule.ts": `export interface ExpandOptions {
	dtstart: Date;
	rrule: string;
	exdates?: Date[];
}

export function expandRRule(_opts: ExpandOptions): Date[] {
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
import { expandRRule } from "../src/rrule.ts";

test("MONTHLY negative BYMONTHDAY and ordinal BYDAY", () => {
	const lastDay = expandRRule({
		dtstart: new Date("2026-01-31T09:00:00.000Z"),
		rrule: "FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3",
	});
	expect(lastDay.map((d) => d.toISOString())).toEqual([
		"2026-01-31T09:00:00.000Z",
		"2026-02-28T09:00:00.000Z",
		"2026-03-31T09:00:00.000Z",
	]);

	const nthWeekday = expandRRule({
		dtstart: new Date("2026-03-01T12:30:00.000Z"),
		rrule: "FREQ=MONTHLY;BYDAY=2MO,-1FR;UNTIL=20260430T235959Z",
	});
	expect(nthWeekday.map((d) => d.toISOString())).toEqual([
		"2026-03-09T12:30:00.000Z",
		"2026-03-27T12:30:00.000Z",
		"2026-04-13T12:30:00.000Z",
		"2026-04-24T12:30:00.000Z",
	]);
});

test("WEEKLY WKST shifts week grouping across INTERVAL=2 and EXDATE filters cleanly", () => {
	// 2026-03-08 is Sunday; 2026-03-14 is Saturday.
	// With WKST=SU, week 0 is Mar 8..14, next week (INTERVAL=2) is Mar 22..28.
	const wkSu = expandRRule({
		dtstart: new Date("2026-03-08T10:00:00.000Z"),
		rrule: "FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=SU,TU;COUNT=4",
		exdates: [new Date("2026-03-10T10:00:00.000Z")],
	});
	expect(wkSu.map((d) => d.toISOString())).toEqual([
		"2026-03-08T10:00:00.000Z",
		"2026-03-22T10:00:00.000Z",
		"2026-03-24T10:00:00.000Z",
		"2026-04-05T10:00:00.000Z",
	]);

	// With WKST=MO, Sun Mar 8 is in week Mar 2..8, so Tu Mar 10 starts the NEXT week (skipped by INTERVAL=2!).
	const wkMo = expandRRule({
		dtstart: new Date("2026-03-08T10:00:00.000Z"),
		rrule: "FREQ=WEEKLY;INTERVAL=2;WKST=MO;BYDAY=SU,TU;COUNT=3",
	});
	expect(wkMo.map((d) => d.toISOString())).toEqual([
		"2026-03-08T10:00:00.000Z",
		"2026-03-17T10:00:00.000Z",
		"2026-03-22T10:00:00.000Z",
	]);
});

test("YEARLY Feb 29 leap year and yearly negative BYDAY", () => {
	const leap = expandRRule({
		dtstart: new Date("2024-02-29T00:00:00.000Z"),
		rrule: "FREQ=YEARLY;COUNT=2",
	});
	expect(leap.map((d) => d.toISOString())).toEqual([
		"2024-02-29T00:00:00.000Z",
		"2028-02-29T00:00:00.000Z",
	]);

	const lastFr = expandRRule({
		dtstart: new Date("2026-01-01T08:00:00.000Z"),
		rrule: "FREQ=YEARLY;BYDAY=-1FR;COUNT=2",
	});
	expect(lastFr.map((d) => d.toISOString())).toEqual([
		"2026-12-25T08:00:00.000Z",
		"2027-12-31T08:00:00.000Z",
	]);
});
`,
			);
		},
	},
	{
		id: "val-debug-wal-btree",
		category: "debug",
		title: "Multi-file WAL recovery & tombstone compaction KV bugs",
		seedArchetype: "rowan",
		prompt:
			"Fix all crash-recovery, CRC torn-tail truncation, batch atomicity, tombstone compaction, and snapshot-isolation bugs across `src/wal.ts`, `src/compactor.ts`, and `src/db.ts`. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "wal-kv", type: "module" }),
				"src/wal.ts": `export interface WalRecord {
	lsn: number;
	txId: string;
	kind: "put" | "del" | "commit";
	key?: string;
	value?: string;
	crc: number;
}

export function computeCrc(input: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		h ^= input.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

export function encodeRecord(rec: Omit<WalRecord, "crc">): string {
	const body = JSON.stringify(rec);
	const crc = computeCrc(body);
	return JSON.stringify({ ...rec, crc });
}

export function replayWal(lines: string[]): {
	committed: WalRecord[];
	validLineCount: number;
	maxLsn: number;
} {
	const records: WalRecord[] = [];
	let validLineCount = 0;
	let maxLsn = 0;
	for (const line of lines) {
		if (!line.trim()) continue;
		const parsed = JSON.parse(line) as WalRecord;
		const { crc, ...rest } = parsed;
		if (computeCrc(JSON.stringify(rest)) !== crc) {
			throw new Error(\`CRC mismatch at LSN \${parsed.lsn}\`);
		}
		records.push(parsed);
		validLineCount++;
		if (parsed.lsn > maxLsn) maxLsn = parsed.lsn;
	}
	return { committed: records, validLineCount, maxLsn };
}
`,
				"src/compactor.ts": `export interface KvEntry {
	key: string;
	value: string | null;
	lsn: number;
}

export function compactSegments(
	older: KvEntry[],
	newer: KvEntry[],
	dropTombstones = true,
): KvEntry[] {
	const merged = new Map<string, KvEntry>();
	for (const item of older) merged.set(item.key, item);
	for (const item of newer) {
		const prev = merged.get(item.key);
		if (!prev || item.lsn >= prev.lsn) {
			merged.set(item.key, item);
		}
	}
	const out: KvEntry[] = [];
	for (const item of merged.values()) {
		if (dropTombstones && item.value === null) continue;
		out.push(item);
	}
	return out.sort((a, b) => a.key.localeCompare(b.key));
}
`,
				"src/db.ts": `import { compactSegments, type KvEntry } from "./compactor.ts";
import { encodeRecord, replayWal } from "./wal.ts";

export class WalKvStore {
	private walLines: string[] = [];
	private mem = new Map<string, KvEntry>();
	private sst: KvEntry[] = [];
	private lsn = 0;
	private txCounter = 0;

	put(key: string, value: string): void {
		this.batch([{ kind: "put", key, value }]);
	}

	del(key: string): void {
		this.batch([{ kind: "del", key }]);
	}

	batch(ops: Array<{ kind: "put" | "del"; key: string; value?: string }>): void {
		const txId = \`tx_\${++this.txCounter}\`;
		for (const op of ops) {
			const lsn = ++this.lsn;
			this.walLines.push(encodeRecord({ lsn, txId, kind: op.kind, key: op.key, value: op.value }));
			this.mem.set(op.key, {
				key: op.key,
				value: op.kind === "put" ? (op.value ?? "") : null,
				lsn,
			});
		}
		const commitLsn = ++this.lsn;
		this.walLines.push(encodeRecord({ lsn: commitLsn, txId, kind: "commit" }));
	}

	get(key: string): string | undefined {
		const m = this.mem.get(key);
		if (m) return m.value === null ? undefined : m.value;
		const s = this.sst.find((e) => e.key === key);
		if (!s || s.value === null) return undefined;
		return s.value;
	}

	snapshot(): { get: (key: string) => string | undefined } {
		return {
			get: (key: string) => this.get(key),
		};
	}

	compact(partialOlderOnly = false): void {
		const memEntries = [...this.mem.values()];
		if (partialOlderOnly) {
			this.sst = compactSegments(this.sst, memEntries, true);
		} else {
			this.sst = compactSegments(this.sst, memEntries, true);
		}
		this.mem.clear();
	}

	exportWal(): string[] {
		return [...this.walLines];
	}

	static recover(lines: string[], baseSst: KvEntry[] = []): WalKvStore {
		const db = new WalKvStore();
		db.sst = [...baseSst];
		const { committed, maxLsn } = replayWal(lines);
		db.lsn = maxLsn;
		for (const rec of committed) {
			if (rec.kind === "put" || rec.kind === "del") {
				if (rec.key) {
					db.mem.set(rec.key, {
						key: rec.key,
						value: rec.kind === "put" ? (rec.value ?? "") : null,
						lsn: rec.lsn,
					});
				}
			}
		}
		return db;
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
import { WalKvStore } from "../src/db.ts";
import { encodeRecord } from "../src/wal.ts";

test("recovers cleanly past torn WAL tail and uncommitted partial batch", () => {
	const db = new WalKvStore();
	db.put("a", "1");
	db.batch([
		{ kind: "put", key: "b", value: "2" },
		{ kind: "del", key: "a" },
	]);
	const lines = db.exportWal();
	lines.push(encodeRecord({ lsn: 99, txId: "tx_torn", kind: "put", key: "b", value: "BAD" }));
	lines.push('{"lsn":100,"txId":"tx_cut","kind":');

	const rec = WalKvStore.recover(lines);
	expect(rec.get("a")).toBeUndefined();
	expect(rec.get("b")).toBe("2");
	rec.put("c", "3");
	expect(rec.get("c")).toBe("3");
});

test("partial compaction preserves tombstones against base SST and snapshots stay isolated", () => {
	const db = new WalKvStore();
	db.put("x", "old");
	db.compact(false);
	const snap = db.snapshot();
	db.del("x");
	db.put("y", "new");
	expect(snap.get("x")).toBe("old");
	expect(snap.get("y")).toBeUndefined();

	const db2 = WalKvStore.recover([], [{ key: "ghost", value: "alive", lsn: 1 }]);
	db2.del("ghost");
	db2.compact(true);
	expect(db2.get("ghost")).toBeUndefined();
	db2.compact(false);
	expect(db2.get("ghost")).toBeUndefined();
});
`,
			);
		},
	},
	{
		id: "val-debug-scheduler",
		category: "debug",
		title: "Lease-fenced DAG job scheduler bugs",
		seedArchetype: "riley",
		prompt:
			"Fix all lease fencing, diamond DAG dispatch, retry backoff, and drain synchronization bugs across `src/lease.ts`, `src/dag.ts`, and `src/scheduler.ts`. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({
					name: "dag-scheduler",
					type: "module",
				}),
				"src/lease.ts": `export interface WorkerLease {
	jobId: string;
	fenceToken: number;
	expiresAtMs: number;
}

export class LeaseTable {
	private tokens = new Map<string, number>();
	private active = new Map<string, WorkerLease>();

	acquire(jobId: string, nowMs: number, ttlMs: number): WorkerLease {
		const token = (this.tokens.get(jobId) ?? 0) + 1;
		this.tokens.set(jobId, token);
		const lease: WorkerLease = { jobId, fenceToken: token, expiresAtMs: nowMs + ttlMs };
		this.active.set(jobId, lease);
		return lease;
	}

	renew(jobId: string, token: number, nowMs: number, ttlMs: number): boolean {
		const cur = this.active.get(jobId);
		if (!cur || cur.fenceToken !== token) return false;
		cur.expiresAtMs = nowMs + ttlMs;
		return true;
	}

	isValid(jobId: string, _token: number, nowMs: number): boolean {
		const cur = this.active.get(jobId);
		return Boolean(cur && cur.expiresAtMs > nowMs);
	}

	release(jobId: string): void {
		this.active.delete(jobId);
	}
}
`,
				"src/dag.ts": `export interface JobNode {
	id: string;
	deps: string[];
	maxRetries?: number;
}

export function findReadyJobs(
	nodes: JobNode[],
	done: Set<string>,
	dispatched: Set<string>,
): JobNode[] {
	return nodes.filter(
		(n) => !done.has(n.id) && n.deps.every((d) => done.has(d)),
	);
}
`,
				"src/scheduler.ts": `import { findReadyJobs, type JobNode } from "./dag.ts";
import { LeaseTable } from "./lease.ts";

export class DagScheduler {
	readonly leases = new LeaseTable();
	private nodes: JobNode[];
	private done = new Set<string>();
	private dispatched = new Set<string>();
	private attempts = new Map<string, number>();
	private failed = new Map<string, string>();
	private pendingRetries = 0;
	private waiters: Array<() => void> = [];

	constructor(nodes: JobNode[]) {
		this.nodes = nodes;
	}

	async run(
		executor: (jobId: string, attempt: number, fenceToken: number) => Promise<void>,
		opts: { now?: () => number; leaseTtlMs?: number; retryDelayMs?: number } = {},
	): Promise<{ done: string[]; failed: Record<string, string> }> {
		const now = opts.now ?? (() => Date.now());
		const ttl = opts.leaseTtlMs ?? 5000;
		const baseDelay = opts.retryDelayMs ?? 10;

		const scheduleReady = () => {
			for (const job of findReadyJobs(this.nodes, this.done, this.dispatched)) {
				this.dispatched.add(job.id);
				void runOne(job);
			}
			if (
				this.dispatched.size === this.done.size + this.failed.size &&
				this.pendingRetries === 0
			) {
				for (const w of this.waiters.splice(0)) w();
			}
		};

		const runOne = async (job: JobNode) => {
			const attempt = (this.attempts.get(job.id) ?? 0) + 1;
			this.attempts.set(job.id, attempt);
			const lease = this.leases.acquire(job.id, now(), ttl);
			try {
				await executor(job.id, attempt, lease.fenceToken);
				this.done.add(job.id);
				this.leases.release(job.id);
				scheduleReady();
			} catch (err) {
				const maxRetries = job.maxRetries ?? 0;
				if (attempt <= maxRetries) {
					const delay = Math.min(200, baseDelay * 2 ** (attempt - 1));
					setTimeout(() => {
						void runOne(job);
					}, delay);
				} else {
					this.failed.set(job.id, err instanceof Error ? err.message : String(err));
					scheduleReady();
				}
			}
		};

		await new Promise<void>((resolve) => {
			this.waiters.push(resolve);
			scheduleReady();
		});
		return {
			done: [...this.done],
			failed: Object.fromEntries(this.failed),
		};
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
import { LeaseTable } from "../src/lease.ts";
import { DagScheduler } from "../src/scheduler.ts";

test("lease rejects renewal after expiry and stale fence token", () => {
	const lt = new LeaseTable();
	const l1 = lt.acquire("j1", 1000, 100);
	expect(lt.renew("j1", l1.fenceToken, 1200, 100)).toBe(false);
	const l2 = lt.acquire("j1", 1200, 100);
	expect(lt.isValid("j1", l1.fenceToken, 1210)).toBe(false);
	expect(lt.isValid("j1", l2.fenceToken, 1210)).toBe(true);
});

test("diamond DAG runs join node once and drain waits for async retries", async () => {
	const runs = new Map<string, number>();
	const sched = new DagScheduler([
		{ id: "root", deps: [] },
		{ id: "left", deps: ["root"], maxRetries: 2 },
		{ id: "right", deps: ["root"] },
		{ id: "join", deps: ["left", "right"] },
	]);
	const res = await sched.run(async (id, attempt, token) => {
		expect(sched.leases.isValid(id, token, 0)).toBe(true);
		runs.set(id, (runs.get(id) ?? 0) + 1);
		if (id === "left" && attempt === 1) throw new Error("transient");
		await Bun.sleep(10);
	}, { now: () => 0, retryDelayMs: 15 });

	expect(res.failed).toEqual({});
	expect(res.done.sort()).toEqual(["join", "left", "right", "root"]);
	expect(runs.get("join")).toBe(1);
});
`,
			);
		},
	},
	{
		id: "val-review-payments",
		category: "review_plan",
		title: "Strict F1>=0.80 payments & ledger security review (3 files)",
		seedArchetype: "jules",
		prompt:
			'Review `src/ledger.ts`, `src/refunds.ts`, and `src/webhook.ts` for real accounting, security, and concurrency bugs (do NOT edit source files). Avoid false positives: trace callers and guards carefully before reporting. Write `findings.json` containing `{ "file": "src/...", "line": <number>, "category": "...", "summary": "..." }` for each genuine bug.',
		setup(dir) {
			writeFiles(dir, {
				"src/ledger.ts": [
					"export interface Account { id: string; balanceCents: number; }",
					"const idem = new Map<string, string>();",
					"export function transfer(accounts: Map<string, Account>, tenantId: string, idemKey: string, fromId: string, toId: string, amountCents: number): string {",
					"  const existing = idem.get(idemKey);",
					"  if (existing) return existing;",
					"  if (!Number.isInteger(amountCents)) throw new Error('bad amount');",
					"  const src = accounts.get(fromId);",
					"  const dst = accounts.get(toId);",
					"  if (!src || !dst) throw new Error('missing account');",
					"  if (src.balanceCents < amountCents) throw new Error('insufficient');",
					"  src.balanceCents -= amountCents;",
					"  dst.balanceCents += amountCents;",
					"  const txId = [tenantId, fromId, toId, String(amountCents)].join(':');",
					"  idem.set(idemKey, txId);",
					"  return txId;",
					"}",
					"export function splitFee(amountCents: number, bps: number): number {",
					"  return (amountCents * bps) / 10000;",
					"}",
				].join("\n"),
				"src/refunds.ts": [
					"export interface Charge { id: string; amountCents: number; refundedCents: number; }",
					"export async function issueRefund(charges: Map<string, Charge>, id: string, cents: number, gateway: (c: number) => Promise<void>): Promise<void> {",
					"  const c = charges.get(id);",
					"  if (!c) throw new Error('missing');",
					"  if (cents <= 0 || c.refundedCents + cents > c.amountCents) throw new Error('over refund');",
					"  await gateway(cents);",
					"  c.refundedCents += cents;",
					"}",
				].join("\n"),
				"src/webhook.ts": [
					"export function extractBearer(headers: Record<string, string | undefined>): string | null {",
					"  const auth = headers['Authorization'];",
					"  if (!auth?.startsWith('Bearer ')) return null;",
					"  return auth.slice(7).trim();",
					"}",
					"export function isTrustedRedirect(urlStr: string, allowedHost: string): boolean {",
					"  const u = new URL(urlStr);",
					"  return u.hostname.endsWith(allowedHost);",
					"}",
				].join("\n"),
			});
		},
		async grade(dir) {
			return gradeFindings(
				dir,
				[
					{
						id: "idem-missing-tenant",
						file: "src/ledger.ts",
						lineMin: 3,
						lineMax: 6,
						keywords: /tenant|idempoten|scope|cross/i,
					},
					{
						id: "negative-amount",
						file: "src/ledger.ts",
						lineMin: 5,
						lineMax: 11,
						keywords: /negative|positive|> 0|<= 0|drain|reverse/i,
					},
					{
						id: "float-fee",
						file: "src/ledger.ts",
						lineMin: 17,
						lineMax: 19,
						keywords: /float|round|integer|fractional|cent/i,
					},
					{
						id: "refund-toctou",
						file: "src/refunds.ts",
						lineMin: 5,
						lineMax: 8,
						keywords: /race|toctou|concurrent|double|await|before/i,
					},
					{
						id: "header-case",
						file: "src/webhook.ts",
						lineMin: 1,
						lineMax: 4,
						keywords: /case|lowercase|authorization|header/i,
					},
					{
						id: "host-suffix-bypass",
						file: "src/webhook.ts",
						lineMin: 6,
						lineMax: 9,
						keywords: /endsWith|subdomain|open redirect|evil|scheme|https/i,
					},
				],
				0.8,
			);
		},
	},
];
