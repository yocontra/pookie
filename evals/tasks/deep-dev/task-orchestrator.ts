import { join } from "node:path";
import { gradeDeepTask } from "../deep-grade.ts";
import { writeFiles } from "../grade-utils.ts";
import type { EvalTask } from "../types.ts";

const TSCONFIG = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*.ts"]
}
`;

const STARTER_TYPES = `export type NodeStatus =
	| "pending"
	| "running"
	| "succeeded"
	| "failed"
	| "cancelled";

export type RunCondition = "on_success" | "on_failure" | "always";

export interface RetryPolicy {
	maxAttempts: number;
	baseDelayMs: number;
	maxDelayMs: number;
}

export interface TaskNodeDef {
	id: string;
	queue: string;
	priority: number;
	deps: string[];
	timeoutMs?: number;
	runCondition?: RunCondition;
	retry?: RetryPolicy;
}

export interface NodeRecord {
	id: string;
	queue: string;
	priority: number;
	deps: string[];
	runCondition: RunCondition;
	status: NodeStatus;
	attempts: number;
	output?: unknown;
	lastError?: string;
}

export interface DeadLetterRecord {
	runId: string;
	nodeId: string;
	queue: string;
	attempts: number;
	error: string;
}

export interface WorkflowSnapshot {
	runId: string;
	cancelled: boolean;
	nodes: Record<string, NodeRecord>;
}

export interface NodeContext {
	runId: string;
	nodeId: string;
	attempt: number;
	signal: AbortSignal;
}

export type NodeHandler = (ctx: NodeContext) => Promise<unknown>;

export class WorkflowValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "WorkflowValidationError";
	}
}

export class RetryableTaskError extends Error {
	readonly retryable = true;
	constructor(message: string) {
		super(message);
		this.name = "RetryableTaskError";
	}
}
`;

const STARTER_GRAPH = `import { type TaskNodeDef, WorkflowValidationError } from "./types.ts";

export function validateWorkflowGraph(nodes: TaskNodeDef[]): string[] {
	const seen = new Set<string>();
	for (const n of nodes) {
		if (seen.has(n.id)) {
			throw new WorkflowValidationError(\`Duplicate node: \${n.id}\`);
		}
		seen.add(n.id);
	}
	return nodes.map((n) => n.id);
}

export function downstreamDependents(
	nodes: Record<string, { deps: string[] }>,
	rootFailedId: string,
): string[] {
	const result: string[] = [];
	for (const [id, rec] of Object.entries(nodes)) {
		if (rec.deps.includes(rootFailedId)) {
			result.push(id);
		}
	}
	return result;
}
`;

const STARTER_STORE = `import type { DeadLetterRecord, WorkflowSnapshot } from "./types.ts";

export class CheckpointStore {
	private snapshots = new Map<string, WorkflowSnapshot>();
	private deadLetters: DeadLetterRecord[] = [];

	saveSnapshot(snapshot: WorkflowSnapshot): void {
		this.snapshots.set(snapshot.runId, snapshot);
	}

	loadSnapshot(runId: string): WorkflowSnapshot | null {
		return this.snapshots.get(runId) ?? null;
	}

	addDeadLetter(record: DeadLetterRecord): void {
		this.deadLetters.push(record);
	}

	listDeadLetters(runId?: string): DeadLetterRecord[] {
		return runId
			? this.deadLetters.filter((d) => d.runId === runId)
			: [...this.deadLetters];
	}
}
`;

const STARTER_SCHEDULER = `import type { NodeRecord, TaskNodeDef } from "./types.ts";

export interface ScheduleConfig {
	globalConcurrency: number;
	queueConcurrency?: Record<string, number>;
}

export function selectReadyNodes(
	nodes: Record<string, NodeRecord>,
	defs: Map<string, TaskNodeDef>,
	config: ScheduleConfig,
): NodeRecord[] {
	void defs;
	const runningCount = Object.values(nodes).filter(
		(n) => n.status === "running",
	).length;
	const slots = Math.max(0, config.globalConcurrency - runningCount);
	const ready = Object.values(nodes).filter((n) => {
		if (n.status !== "pending") return false;
		return n.deps.every((depId) => nodes[depId]?.status === "succeeded");
	});
	return ready.slice(0, slots);
}
`;

const STARTER_RUNNER = `import { validateWorkflowGraph } from "./graph.ts";
import { type ScheduleConfig, selectReadyNodes } from "./scheduler.ts";
import { CheckpointStore } from "./store.ts";
import {
	type NodeHandler,
	type NodeRecord,
	type TaskNodeDef,
	WorkflowValidationError,
	type WorkflowSnapshot,
} from "./types.ts";

export interface RunnerOptions extends ScheduleConfig {
	store?: CheckpointStore;
	onDelay?: (
		ms: number,
		nodeId: string,
		attempt: number,
	) => void | Promise<void>;
}

export class WorkflowRunner {
	readonly store: CheckpointStore;
	private opts: RunnerOptions;
	private defsById = new Map<string, TaskNodeDef>();
	private handlers = new Map<string, NodeHandler>();

	constructor(opts: RunnerOptions) {
		this.opts = opts;
		this.store = opts.store ?? new CheckpointStore();
	}

	async run(
		runId: string,
		defs: TaskNodeDef[],
		handlers: Record<string, NodeHandler>,
	): Promise<WorkflowSnapshot> {
		validateWorkflowGraph(defs);
		this.defsById.clear();
		this.handlers.clear();
		const nodes: Record<string, NodeRecord> = {};
		for (const d of defs) {
			this.defsById.set(d.id, d);
			const h = handlers[d.id];
			if (!h) throw new WorkflowValidationError(\`Missing handler for \${d.id}\`);
			this.handlers.set(d.id, h);
			nodes[d.id] = {
				id: d.id,
				queue: d.queue,
				priority: d.priority,
				deps: [...d.deps],
				runCondition: d.runCondition ?? "on_success",
				status: "pending",
				attempts: 0,
			};
		}

		const snap: WorkflowSnapshot = { runId, cancelled: false, nodes };
		this.store.saveSnapshot(snap);
		return this.drive(snap);
	}

	async resume(
		runId: string,
		defs: TaskNodeDef[],
		handlers: Record<string, NodeHandler>,
	): Promise<WorkflowSnapshot> {
		void defs;
		void handlers;
		const loaded = this.store.loadSnapshot(runId);
		if (!loaded) throw new WorkflowValidationError(\`No checkpoint for \${runId}\`);
		return loaded;
	}

	cancel(runId: string): void {
		const snap = this.store.loadSnapshot(runId);
		if (snap) {
			snap.cancelled = true;
		}
	}

	private async drive(snap: WorkflowSnapshot): Promise<WorkflowSnapshot> {
		while (true) {
			const batch = selectReadyNodes(snap.nodes, this.defsById, this.opts);
			if (batch.length === 0) break;
			await Promise.all(
				batch.map(async (rec) => {
					rec.status = "running";
					rec.attempts++;
					try {
						const h = this.handlers.get(rec.id)!;
						const ac = new AbortController();
						rec.output = await h({
							runId: snap.runId,
							nodeId: rec.id,
							attempt: rec.attempts,
							signal: ac.signal,
						});
						rec.status = "succeeded";
					} catch (err) {
						rec.status = "failed";
						rec.lastError = err instanceof Error ? err.message : String(err);
					}
					this.store.saveSnapshot(snap);
				}),
			);
		}
		return snap;
	}
}
`;

const STARTER_INDEX = `export * from "./types.ts";
export * from "./graph.ts";
export * from "./store.ts";
export * from "./scheduler.ts";
export * from "./runner.ts";
`;

const STARTER_TEST = `import { describe, expect, test } from "bun:test";
import { WorkflowRunner } from "../src/index.ts";

describe("workflow starter", () => {
	test("runs a simple linear workflow", async () => {
		const runner = new WorkflowRunner({ globalConcurrency: 2 });
		const order: string[] = [];
		const snap = await runner.run(
			"run-1",
			[
				{ id: "a", queue: "default", priority: 1, deps: [] },
				{ id: "b", queue: "default", priority: 1, deps: ["a"] },
			],
			{
				a: async () => {
					order.push("a");
					return 1;
				},
				b: async () => {
					order.push("b");
					return 2;
				},
			},
		);
		expect(order).toEqual(["a", "b"]);
		expect(snap.nodes.b?.status).toBe("succeeded");
	});
});
`;

const REF_GRAPH = `import { type TaskNodeDef, WorkflowValidationError } from "./types.ts";

export function validateWorkflowGraph(nodes: TaskNodeDef[]): string[] {
	const byId = new Map<string, TaskNodeDef>();
	for (const n of nodes) {
		if (!n.id) throw new WorkflowValidationError("Node id must be non-empty");
		if (byId.has(n.id)) {
			throw new WorkflowValidationError(\`Duplicate node: \${n.id}\`);
		}
		byId.set(n.id, n);
	}

	for (const n of nodes) {
		for (const dep of n.deps) {
			if (dep === n.id) {
				throw new WorkflowValidationError(\`Self-dependency on node: \${n.id}\`);
			}
			if (!byId.has(dep)) {
				throw new WorkflowValidationError(
					\`Unknown dependency \${dep} for node \${n.id}\`,
				);
			}
		}
	}

	const state = new Map<string, "visiting" | "visited">();
	const order: string[] = [];

	const dfs = (id: string): void => {
		const cur = state.get(id);
		if (cur === "visiting") {
			throw new WorkflowValidationError(\`Cycle detected involving node: \${id}\`);
		}
		if (cur === "visited") return;
		state.set(id, "visiting");
		const node = byId.get(id)!;
		for (const dep of node.deps) {
			dfs(dep);
		}
		state.set(id, "visited");
		order.push(id);
	};

	for (const n of nodes) {
		if (!state.has(n.id)) dfs(n.id);
	}
	return order;
}

export function downstreamDependents(
	nodes: Record<string, { deps: string[] }>,
	rootFailedId: string,
): string[] {
	const queue = [rootFailedId];
	const visited = new Set<string>();
	while (queue.length > 0) {
		const cur = queue.shift()!;
		for (const [id, rec] of Object.entries(nodes)) {
			if (!visited.has(id) && rec.deps.includes(cur)) {
				visited.add(id);
				queue.push(id);
			}
		}
	}
	return [...visited];
}
`;

const REF_STORE = `import type {
	DeadLetterRecord,
	NodeRecord,
	WorkflowSnapshot,
} from "./types.ts";

function cloneNode(rec: NodeRecord): NodeRecord {
	return {
		...rec,
		deps: [...rec.deps],
	};
}

function cloneSnapshot(snap: WorkflowSnapshot): WorkflowSnapshot {
	const nodes: Record<string, NodeRecord> = {};
	for (const [id, rec] of Object.entries(snap.nodes)) {
		nodes[id] = cloneNode(rec);
	}
	return {
		runId: snap.runId,
		cancelled: snap.cancelled,
		nodes,
	};
}

export class CheckpointStore {
	private snapshots = new Map<string, WorkflowSnapshot>();
	private deadLetters: DeadLetterRecord[] = [];

	saveSnapshot(snapshot: WorkflowSnapshot): void {
		this.snapshots.set(snapshot.runId, cloneSnapshot(snapshot));
	}

	loadSnapshot(runId: string): WorkflowSnapshot | null {
		const found = this.snapshots.get(runId);
		return found ? cloneSnapshot(found) : null;
	}

	addDeadLetter(record: DeadLetterRecord): void {
		this.deadLetters.push({ ...record });
	}

	listDeadLetters(runId?: string): DeadLetterRecord[] {
		const items = runId
			? this.deadLetters.filter((d) => d.runId === runId)
			: this.deadLetters;
		return items.map((d) => ({ ...d }));
	}
}
`;

const REF_SCHEDULER = `import type { NodeRecord, TaskNodeDef } from "./types.ts";

export interface ScheduleConfig {
	globalConcurrency: number;
	queueConcurrency?: Record<string, number>;
}

function isTerminal(status: NodeRecord["status"]): boolean {
	return status === "succeeded" || status === "failed" || status === "cancelled";
}

function isConditionMet(
	nodes: Record<string, NodeRecord>,
	rec: NodeRecord,
	cond: NodeRecord["runCondition"],
): boolean {
	if (cond === "on_success") {
		return rec.deps.every((depId) => nodes[depId]?.status === "succeeded");
	}
	if (!rec.deps.every((depId) => isTerminal(nodes[depId]?.status ?? "cancelled"))) {
		return false;
	}
	if (cond === "always") {
		return true;
	}
	return rec.deps.some((depId) => nodes[depId]?.status === "failed");
}

export function selectReadyNodes(
	nodes: Record<string, NodeRecord>,
	defs: Map<string, TaskNodeDef>,
	config: ScheduleConfig,
): NodeRecord[] {
	const activeByQueue = new Map<string, number>();
	let globalActive = 0;

	for (const rec of Object.values(nodes)) {
		if (rec.status === "running") {
			globalActive++;
			activeByQueue.set(rec.queue, (activeByQueue.get(rec.queue) ?? 0) + 1);
		}
	}

	const globalCap = Math.max(0, config.globalConcurrency);
	if (globalActive >= globalCap) return [];

	const candidates = Object.values(nodes)
		.filter((n) => {
			if (n.status !== "pending") return false;
			const cond = defs.get(n.id)?.runCondition ?? n.runCondition ?? "on_success";
			return isConditionMet(nodes, n, cond);
		})
		.sort((a, b) => {
			if (b.priority !== a.priority) return b.priority - a.priority;
			return a.id.localeCompare(b.id);
		});

	const selected: NodeRecord[] = [];
	for (const rec of candidates) {
		if (globalActive + selected.length >= globalCap) break;
		const qCap = config.queueConcurrency?.[rec.queue] ?? Number.POSITIVE_INFINITY;
		const qRunning = activeByQueue.get(rec.queue) ?? 0;
		if (qRunning >= qCap) continue;
		activeByQueue.set(rec.queue, qRunning + 1);
		selected.push(rec);
	}
	return selected;
}
`;

const REF_RUNNER = `import { validateWorkflowGraph } from "./graph.ts";
import { type ScheduleConfig, selectReadyNodes } from "./scheduler.ts";
import { CheckpointStore } from "./store.ts";
import {
	type NodeHandler,
	type NodeRecord,
	RetryableTaskError,
	type TaskNodeDef,
	WorkflowValidationError,
	type WorkflowSnapshot,
} from "./types.ts";

export interface RunnerOptions extends ScheduleConfig {
	store?: CheckpointStore;
	onDelay?: (
		ms: number,
		nodeId: string,
		attempt: number,
	) => void | Promise<void>;
}

function isRetryableError(err: unknown): boolean {
	if (err instanceof RetryableTaskError) return true;
	return (
		typeof err === "object" &&
		err !== null &&
		(err as { retryable?: unknown }).retryable === true
	);
}

function isTerminal(status: NodeRecord["status"]): boolean {
	return status === "succeeded" || status === "failed" || status === "cancelled";
}

export class WorkflowRunner {
	readonly store: CheckpointStore;
	private opts: RunnerOptions;
	private runControllers = new Map<string, Set<AbortController>>();
	private cancelledRuns = new Set<string>();

	constructor(opts: RunnerOptions) {
		this.opts = opts;
		this.store = opts.store ?? new CheckpointStore();
	}

	async run(
		runId: string,
		defs: TaskNodeDef[],
		handlers: Record<string, NodeHandler>,
	): Promise<WorkflowSnapshot> {
		validateWorkflowGraph(defs);
		const defsById = new Map<string, TaskNodeDef>();
		const handlersById = new Map<string, NodeHandler>();
		const nodes: Record<string, NodeRecord> = {};

		for (const d of defs) {
			defsById.set(d.id, d);
			const h = handlers[d.id];
			if (!h) throw new WorkflowValidationError(\`Missing handler for \${d.id}\`);
			handlersById.set(d.id, h);
			nodes[d.id] = {
				id: d.id,
				queue: d.queue,
				priority: d.priority,
				deps: [...d.deps],
				runCondition: d.runCondition ?? "on_success",
				status: "pending",
				attempts: 0,
			};
		}

		this.cancelledRuns.delete(runId);
		const snap: WorkflowSnapshot = { runId, cancelled: false, nodes };
		this.store.saveSnapshot(snap);
		return this.drive(snap, defsById, handlersById);
	}

	async resume(
		runId: string,
		defs: TaskNodeDef[],
		handlers: Record<string, NodeHandler>,
	): Promise<WorkflowSnapshot> {
		validateWorkflowGraph(defs);
		const snap = this.store.loadSnapshot(runId);
		if (!snap) throw new WorkflowValidationError(\`No checkpoint for \${runId}\`);

		const defsById = new Map<string, TaskNodeDef>();
		const handlersById = new Map<string, NodeHandler>();
		for (const d of defs) {
			defsById.set(d.id, d);
			const h = handlers[d.id];
			if (!h) throw new WorkflowValidationError(\`Missing handler for \${d.id}\`);
			handlersById.set(d.id, h);
		}

		for (const rec of Object.values(snap.nodes)) {
			if (rec.status === "running") {
				rec.status = "pending";
			}
			if (!rec.runCondition) {
				rec.runCondition = defsById.get(rec.id)?.runCondition ?? "on_success";
			}
		}
		if (snap.cancelled) {
			this.cancelledRuns.add(runId);
			for (const rec of Object.values(snap.nodes)) {
				if (rec.status === "pending") rec.status = "cancelled";
			}
			this.store.saveSnapshot(snap);
			return snap;
		}
		this.cancelledRuns.delete(runId);
		this.store.saveSnapshot(snap);
		return this.drive(snap, defsById, handlersById);
	}

	cancel(runId: string): void {
		this.cancelledRuns.add(runId);
		const controllers = this.runControllers.get(runId);
		if (controllers) {
			for (const ac of controllers) {
				ac.abort();
			}
		}
		const snap = this.store.loadSnapshot(runId);
		if (snap) {
			snap.cancelled = true;
			for (const rec of Object.values(snap.nodes)) {
				if (rec.status === "pending" || rec.status === "running") {
					rec.status = "cancelled";
				}
			}
			this.store.saveSnapshot(snap);
		}
	}

	private async drive(
		snap: WorkflowSnapshot,
		defsById: Map<string, TaskNodeDef>,
		handlersById: Map<string, NodeHandler>,
	): Promise<WorkflowSnapshot> {
		const controllers = new Set<AbortController>();
		this.runControllers.set(snap.runId, controllers);
		const inFlight = new Map<string, Promise<void>>();

		const resolveUnreachablePending = () => {
			let changed = true;
			while (changed) {
				changed = false;
				for (const rec of Object.values(snap.nodes)) {
					if (rec.status !== "pending") continue;
					const cond = defsById.get(rec.id)?.runCondition ?? rec.runCondition ?? "on_success";
					const depStatuses = rec.deps.map((id) => snap.nodes[id]?.status ?? "cancelled");
					if (cond === "on_success") {
						if (depStatuses.some((st) => st === "failed" || st === "cancelled")) {
							rec.status = "cancelled";
							changed = true;
						}
					} else if (cond === "on_failure") {
						if (
							depStatuses.every(isTerminal) &&
							!depStatuses.some((st) => st === "failed")
						) {
							rec.status = "cancelled";
							changed = true;
						}
					}
				}
			}
		};

		const invokeAttempt = async (
			rec: NodeRecord,
			def: TaskNodeDef,
			handler: NodeHandler,
			ac: AbortController,
		): Promise<unknown> => {
			const ctx = {
				runId: snap.runId,
				nodeId: rec.id,
				attempt: rec.attempts,
				signal: ac.signal,
			};
			if (def.timeoutMs === undefined || def.timeoutMs <= 0) {
				return handler(ctx);
			}
			let timedOut = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeoutPromise = new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					timedOut = true;
					reject(
						new RetryableTaskError(
							\`Node \${rec.id} timed out after \${def.timeoutMs}ms\`,
						),
					);
					ac.abort();
				}, def.timeoutMs);
			});
			try {
				const res = await Promise.race([handler(ctx), timeoutPromise]);
				if (timedOut) {
					throw new RetryableTaskError(
						\`Node \${rec.id} timed out after \${def.timeoutMs}ms\`,
					);
				}
				return res;
			} finally {
				if (timer !== undefined) clearTimeout(timer);
			}
		};

		const launchNode = (rec: NodeRecord) => {
			rec.status = "running";
			this.store.saveSnapshot(snap);
			const def = defsById.get(rec.id)!;
			const handler = handlersById.get(rec.id)!;
			const maxAttempts = Math.max(1, def.retry?.maxAttempts ?? 1);

			const p = (async () => {
				while (true) {
					if (this.cancelledRuns.has(snap.runId) || snap.cancelled) {
						rec.status = "cancelled";
						break;
					}
					rec.attempts++;
					const ac = new AbortController();
					controllers.add(ac);
					try {
						const result = await invokeAttempt(rec, def, handler, ac);
						controllers.delete(ac);
						if (this.cancelledRuns.has(snap.runId) || snap.cancelled) {
							rec.status = "cancelled";
							break;
						}
						rec.output = result;
						rec.status = "succeeded";
						break;
					} catch (err) {
						controllers.delete(ac);
						if (this.cancelledRuns.has(snap.runId) || snap.cancelled) {
							rec.status = "cancelled";
							break;
						}
						const msg = err instanceof Error ? err.message : String(err);
						rec.lastError = msg;
						if (isRetryableError(err) && rec.attempts < maxAttempts) {
							const base = def.retry?.baseDelayMs ?? 1;
							const cap = def.retry?.maxDelayMs ?? 1000;
							const delay = Math.min(cap, base * 2 ** (rec.attempts - 1));
							if (this.opts.onDelay) {
								await this.opts.onDelay(delay, rec.id, rec.attempts);
							}
							continue;
						}
						rec.status = "failed";
						this.store.addDeadLetter({
							runId: snap.runId,
							nodeId: rec.id,
							queue: rec.queue,
							attempts: rec.attempts,
							error: msg,
						});
						break;
					}
				}
				resolveUnreachablePending();
				this.store.saveSnapshot(snap);
				inFlight.delete(rec.id);
			})();

			inFlight.set(rec.id, p);
		};

		try {
			while (true) {
				if (this.cancelledRuns.has(snap.runId) || snap.cancelled) {
					snap.cancelled = true;
					for (const rec of Object.values(snap.nodes)) {
						if (rec.status === "pending") rec.status = "cancelled";
					}
					this.store.saveSnapshot(snap);
					if (inFlight.size === 0) break;
				} else {
					resolveUnreachablePending();
					const ready = selectReadyNodes(snap.nodes, defsById, this.opts);
					for (const rec of ready) {
						if (!inFlight.has(rec.id)) launchNode(rec);
					}
				}
				if (inFlight.size === 0) break;
				await Promise.race(inFlight.values());
			}
			this.store.saveSnapshot(snap);
			return snap;
		} finally {
			this.runControllers.delete(snap.runId);
		}
	}
}
`;

export const ORCH_STARTER_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/graph.ts": STARTER_GRAPH,
	"src/store.ts": STARTER_STORE,
	"src/scheduler.ts": STARTER_SCHEDULER,
	"src/runner.ts": STARTER_RUNNER,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const ORCH_REFERENCE_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/graph.ts": REF_GRAPH,
	"src/store.ts": REF_STORE,
	"src/scheduler.ts": REF_SCHEDULER,
	"src/runner.ts": REF_RUNNER,
	"src/index.ts": STARTER_INDEX,
};

export const ORCH_REF_TEST = `import { describe, expect, test } from "bun:test";
import {
	CheckpointStore,
	RetryableTaskError,
	WorkflowRunner,
	WorkflowValidationError,
	selectReadyNodes,
	validateWorkflowGraph,
} from "../src/index.ts";

describe("workflow full edge suite", () => {
	test("validates cycles, missing deps, self deps, and priority + per-queue concurrency", () => {
		expect(() => validateWorkflowGraph([{ id: "a", queue: "q", priority: 1, deps: ["a"] }])).toThrow(WorkflowValidationError);
		expect(() => validateWorkflowGraph([{ id: "a", queue: "q", priority: 1, deps: ["ghost"] }])).toThrow(WorkflowValidationError);
		expect(() =>
			validateWorkflowGraph([
				{ id: "a", queue: "q", priority: 1, deps: ["b"] },
				{ id: "b", queue: "q", priority: 1, deps: ["a"] },
			]),
		).toThrow(WorkflowValidationError);

		const nodes = {
			a: { id: "a", queue: "gpu", priority: 1, deps: [], runCondition: "on_success" as const, status: "running" as const, attempts: 1 },
			b: { id: "b", queue: "gpu", priority: 10, deps: [], runCondition: "on_success" as const, status: "pending" as const, attempts: 0 },
			c: { id: "c", queue: "cpu", priority: 5, deps: [], runCondition: "on_success" as const, status: "pending" as const, attempts: 0 },
		};
		const ready = selectReadyNodes(nodes, new Map(), { globalConcurrency: 4, queueConcurrency: { gpu: 1, cpu: 2 } });
		expect(ready.map((r) => r.id)).toEqual(["c"]);
	});

	test("node timeoutMs aborts signal, retries, and runCondition on_failure/always behave cleanly", async () => {
		const runner = new WorkflowRunner({ globalConcurrency: 2, onDelay: () => {} });
		const snap = await runner.run(
			"tmo-cond",
			[
				{ id: "flaky", queue: "q", priority: 1, deps: [], timeoutMs: 20, retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 5 } },
				{ id: "failRoot", queue: "q", priority: 1, deps: [] },
				{ id: "rollback", queue: "q", priority: 1, deps: ["failRoot"], runCondition: "on_failure" },
				{ id: "teardown", queue: "q", priority: 1, deps: ["rollback"], runCondition: "always" },
			],
			{
				flaky: ({ attempt, signal }) =>
					attempt === 1
						? new Promise((resolve) => {
								signal.addEventListener("abort", () => resolve("aborted"));
							})
						: Promise.resolve("recovered"),
				failRoot: async () => {
					throw new Error("fatal");
				},
				rollback: async () => "rolled-back",
				teardown: async () => "cleaned",
			},
		);
		expect(snap.nodes.flaky?.status).toBe("succeeded");
		expect(snap.nodes.rollback?.status).toBe("succeeded");
		expect(snap.nodes.teardown?.status).toBe("succeeded");
	});
});
`;

const CORE_CHECKS = `
check("validateWorkflowGraph detects self, missing, and cycle", () => {
  expect(() => validateWorkflowGraph([{ id: "a", queue: "q", priority: 1, deps: ["a"] }])).toThrow(WorkflowValidationError);
  expect(() => validateWorkflowGraph([{ id: "a", queue: "q", priority: 1, deps: ["missing"] }])).toThrow(WorkflowValidationError);
  expect(() => validateWorkflowGraph([
    { id: "a", queue: "q", priority: 1, deps: ["b"] },
    { id: "b", queue: "q", priority: 1, deps: ["a"] },
  ])).toThrow(WorkflowValidationError);
});
check("runs diamond DAG to completion", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 2 });
  const snap = await runner.run(
    "d1",
    [
      { id: "root", queue: "q", priority: 1, deps: [] },
      { id: "left", queue: "q", priority: 2, deps: ["root"] },
      { id: "right", queue: "q", priority: 1, deps: ["root"] },
      { id: "join", queue: "q", priority: 1, deps: ["left", "right"] },
    ],
    {
      root: async () => "r",
      left: async () => "l",
      right: async () => "ri",
      join: async () => "j",
    },
  );
  expect(snap.nodes.join?.status).toBe("succeeded");
});
check("scheduler respects global and per-queue concurrency", () => {
  const nodes = {
    a: { id: "a", queue: "gpu", priority: 1, deps: [], runCondition: "on_success" as const, status: "running" as const, attempts: 1 },
    b: { id: "b", queue: "gpu", priority: 10, deps: [], runCondition: "on_success" as const, status: "pending" as const, attempts: 0 },
    c: { id: "c", queue: "cpu", priority: 5, deps: [], runCondition: "on_success" as const, status: "pending" as const, attempts: 0 },
  };
  const picked = selectReadyNodes(nodes, new Map(), { globalConcurrency: 3, queueConcurrency: { gpu: 1, cpu: 2 } });
  expect(picked.map((n) => n.id)).toEqual(["c"]);
});
check("retries retryable error up to maxAttempts", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 1, onDelay: () => {} });
  let n = 0;
  const snap = await runner.run(
    "r1",
    [{ id: "t", queue: "q", priority: 1, deps: [], retry: { maxAttempts: 3, baseDelayMs: 5, maxDelayMs: 50 } }],
    { t: async () => { n++; if (n < 3) throw new RetryableTaskError("again"); return "ok"; } },
  );
  expect(snap.nodes.t?.status).toBe("succeeded");
  expect(snap.nodes.t?.attempts).toBe(3);
});
check("stores dead-letter on failure", async () => {
  const store = new CheckpointStore();
  const runner = new WorkflowRunner({ globalConcurrency: 1, store });
  await runner.run("dl1", [{ id: "x", queue: "q", priority: 1, deps: [] }], {
    x: async () => { throw new Error("boom"); },
  });
  expect(store.listDeadLetters("dl1").length).toBe(1);
});
check("resumes checkpoint skipping succeeded nodes", async () => {
  const store = new CheckpointStore();
  store.saveSnapshot({
    runId: "res1",
    cancelled: false,
    nodes: {
      a: { id: "a", queue: "q", priority: 1, deps: [], runCondition: "on_success", status: "succeeded", attempts: 1, output: 1 },
      b: { id: "b", queue: "q", priority: 1, deps: ["a"], runCondition: "on_success", status: "running", attempts: 1 },
    },
  });
  const runner = new WorkflowRunner({ globalConcurrency: 1, store });
  let ranA = false;
  const snap = await runner.resume(
    "res1",
    [
      { id: "a", queue: "q", priority: 1, deps: [] },
      { id: "b", queue: "q", priority: 1, deps: ["a"] },
    ],
    {
      a: async () => { ranA = true; return 1; },
      b: async () => 2,
    },
  );
  expect(ranA).toBe(false);
  expect(snap.nodes.b?.status).toBe("succeeded");
});
`;

const EDGE_CHECKS = `
check("validateWorkflowGraph handles 3-node cycle in disconnected subcomponent", () => {
  expect(() => validateWorkflowGraph([
    { id: "ok", queue: "q", priority: 1, deps: [] },
    { id: "x", queue: "q", priority: 1, deps: ["z"] },
    { id: "y", queue: "q", priority: 1, deps: ["x"] },
    { id: "z", queue: "q", priority: 1, deps: ["y"] },
  ])).toThrow(WorkflowValidationError);
});
check("validateWorkflowGraph returns valid topological order on diamond", () => {
  const order = validateWorkflowGraph([
    { id: "end", queue: "q", priority: 1, deps: ["b", "c"] },
    { id: "b", queue: "q", priority: 1, deps: ["a"] },
    { id: "c", queue: "q", priority: 1, deps: ["a"] },
    { id: "a", queue: "q", priority: 1, deps: [] },
  ]);
  expect(order.indexOf("a")).toBeLessThan(order.indexOf("b"));
  expect(order.indexOf("b")).toBeLessThan(order.indexOf("end"));
});
check("scheduler orders candidates by priority descending then id ascending", () => {
  const nodes = {
    z: { id: "z", queue: "q", priority: 5, deps: [], runCondition: "on_success" as const, status: "pending" as const, attempts: 0 },
    a: { id: "a", queue: "q", priority: 5, deps: [], runCondition: "on_success" as const, status: "pending" as const, attempts: 0 },
    hi: { id: "hi", queue: "q", priority: 10, deps: [], runCondition: "on_success" as const, status: "pending" as const, attempts: 0 },
  };
  const picked = selectReadyNodes(nodes, new Map(), { globalConcurrency: 2 });
  expect(picked.map((n) => n.id)).toEqual(["hi", "a"]);
});
check("scheduler never overflows globalConcurrency across multiple queues", () => {
  const nodes = {
    r1: { id: "r1", queue: "q1", priority: 1, deps: [], runCondition: "on_success" as const, status: "running" as const, attempts: 1 },
    p1: { id: "p1", queue: "q1", priority: 9, deps: [], runCondition: "on_success" as const, status: "pending" as const, attempts: 0 },
    p2: { id: "p2", queue: "q2", priority: 8, deps: [], runCondition: "on_success" as const, status: "pending" as const, attempts: 0 },
  };
  const picked = selectReadyNodes(nodes, new Map(), { globalConcurrency: 2, queueConcurrency: { q1: 2, q2: 2 } });
  expect(picked.length).toBe(1);
});
check("non-retryable error is NOT retried even when maxAttempts > 1", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 1 });
  let count = 0;
  const snap = await runner.run(
    "nr1",
    [{ id: "t", queue: "q", priority: 1, deps: [], retry: { maxAttempts: 4, baseDelayMs: 5, maxDelayMs: 50 } }],
    { t: async () => { count++; throw new Error("bad input"); } },
  );
  expect(count).toBe(1);
  expect(snap.nodes.t?.status).toBe("failed");
});
check("exponential backoff respects maxDelayMs cap", async () => {
  const delays: number[] = [];
  const runner = new WorkflowRunner({ globalConcurrency: 1, onDelay: (ms) => { delays.push(ms); } });
  const snap = await runner.run(
    "exp1",
    [{ id: "t", queue: "q", priority: 1, deps: [], retry: { maxAttempts: 5, baseDelayMs: 10, maxDelayMs: 25 } }],
    { t: async () => { throw new RetryableTaskError("flaky"); } },
  );
  expect(snap.nodes.t?.status).toBe("failed");
  expect(delays).toEqual([10, 20, 25, 25]);
});
check("per-node timeoutMs aborts signal and triggers retry recovery", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 1, onDelay: () => {} });
  let sawAbort = false;
  const snap = await runner.run(
    "tmo-rec",
    [{ id: "t", queue: "q", priority: 1, deps: [], timeoutMs: 20, retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 5 } }],
    {
      t: ({ attempt, signal }) =>
        attempt === 1
          ? new Promise((resolve) => {
              signal.addEventListener("abort", () => { sawAbort = true; resolve("aborted"); });
            })
          : Promise.resolve("ok"),
    },
  );
  expect(sawAbort).toBe(true);
  expect(snap.nodes.t?.status).toBe("succeeded");
  expect(snap.nodes.t?.attempts).toBe(2);
});
check("per-node timeoutMs without retry fails and records dead letter", async () => {
  const store = new CheckpointStore();
  const runner = new WorkflowRunner({ globalConcurrency: 1, store });
  const snap = await runner.run(
    "tmo-fail",
    [{ id: "hang", queue: "q", priority: 1, deps: [], timeoutMs: 15 }],
    {
      hang: () => new Promise(() => {}),
    },
  );
  expect(snap.nodes.hang?.status).toBe("failed");
  expect(store.listDeadLetters("tmo-fail").length).toBe(1);
});
check("runCondition on_failure runs when parent fails and cancels when parent succeeds", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 2 });
  const ranFail: string[] = [];
  const s1 = await runner.run(
    "cond-fail",
    [
      { id: "p", queue: "q", priority: 1, deps: [] },
      { id: "rb", queue: "q", priority: 1, deps: ["p"], runCondition: "on_failure" },
    ],
    {
      p: async () => { throw new Error("oops"); },
      rb: async () => { ranFail.push("rb"); return "ok"; },
    },
  );
  expect(ranFail).toEqual(["rb"]);
  expect(s1.nodes.rb?.status).toBe("succeeded");

  const ranOk: string[] = [];
  const s2 = await runner.run(
    "cond-ok",
    [
      { id: "p", queue: "q", priority: 1, deps: [] },
      { id: "rb", queue: "q", priority: 1, deps: ["p"], runCondition: "on_failure" },
    ],
    {
      p: async () => "ok",
      rb: async () => { ranOk.push("rb"); return "no"; },
    },
  );
  expect(ranOk).toEqual([]);
  expect(s2.nodes.rb?.status).toBe("cancelled");
});
check("runCondition always runs after upstream cascaded cancellation, but cancels on explicit cancel(runId)", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 2 });
  const ran: string[] = [];
  const s1 = await runner.run(
    "always-1",
    [
      { id: "root", queue: "q", priority: 1, deps: [] },
      { id: "mid", queue: "q", priority: 1, deps: ["root"] },
      { id: "clean", queue: "q", priority: 1, deps: ["mid"], runCondition: "always" },
    ],
    {
      root: async () => { throw new Error("fail"); },
      mid: async () => 1,
      clean: async () => { ran.push("clean"); return "done"; },
    },
  );
  expect(ran).toEqual(["clean"]);
  expect(s1.nodes.mid?.status).toBe("cancelled");
  expect(s1.nodes.clean?.status).toBe("succeeded");

  let ranOnExplicitCancel = false;
  const p = runner.run(
    "always-cancel",
    [
      { id: "wait", queue: "q", priority: 1, deps: [] },
      { id: "clean", queue: "q", priority: 1, deps: ["wait"], runCondition: "always" },
    ],
    {
      wait: ({ signal }) => new Promise((r) => signal.addEventListener("abort", () => r("x"))),
      clean: async () => { ranOnExplicitCancel = true; return 1; },
    },
  );
  await new Promise((r) => setTimeout(r, 15));
  runner.cancel("always-cancel");
  const s2 = await p;
  expect(ranOnExplicitCancel).toBe(false);
  expect(s2.nodes.clean?.status).toBe("cancelled");
});
check("concurrent multi-run isolation on one WorkflowRunner instance", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 2 });
  const [s1, s2] = await Promise.all([
    runner.run("runA", [{ id: "n", queue: "q", priority: 1, deps: [] }], {
      n: async () => { await new Promise((r) => setTimeout(r, 20)); return "A"; },
    }),
    runner.run("runB", [{ id: "n", queue: "q", priority: 1, deps: [] }], {
      n: async () => "B",
    }),
  ]);
  expect(s1.nodes.n?.output).toBe("A");
  expect(s2.nodes.n?.output).toBe("B");
});
check("transitive downstream cancellation while independent branch succeeds", async () => {
  const store = new CheckpointStore();
  const runner = new WorkflowRunner({ globalConcurrency: 2, store });
  let ranDeep = false;
  const snap = await runner.run(
    "tr1",
    [
      { id: "root", queue: "q", priority: 1, deps: [] },
      { id: "mid", queue: "q", priority: 1, deps: ["root"] },
      { id: "leaf", queue: "q", priority: 1, deps: ["mid"] },
      { id: "indep", queue: "q", priority: 1, deps: [] },
    ],
    {
      root: async () => { throw new Error("boom"); },
      mid: async () => 1,
      leaf: async () => { ranDeep = true; return 2; },
      indep: async () => { await new Promise((r) => setTimeout(r, 15)); return "ok"; },
    },
  );
  expect(ranDeep).toBe(false);
  expect(snap.nodes.mid?.status).toBe("cancelled");
  expect(snap.nodes.leaf?.status).toBe("cancelled");
  expect(snap.nodes.indep?.status).toBe("succeeded");
});
check("cancel aborts in-flight AbortSignal and stops queued nodes", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 1 });
  let sawAbort = false;
  let ranSecond = false;
  const p = runner.run(
    "c1",
    [
      { id: "first", queue: "q", priority: 1, deps: [] },
      { id: "second", queue: "q", priority: 1, deps: ["first"] },
    ],
    {
      first: ({ signal }) => new Promise((resolve) => {
        signal.addEventListener("abort", () => { sawAbort = true; resolve("x"); });
      }),
      second: async () => { ranSecond = true; return 2; },
    },
  );
  await new Promise((r) => setTimeout(r, 15));
  runner.cancel("c1");
  const snap = await p;
  expect(sawAbort).toBe(true);
  expect(ranSecond).toBe(false);
  expect(snap.nodes.first?.status).toBe("cancelled");
  expect(snap.nodes.second?.status).toBe("cancelled");
});
check("CheckpointStore clones snapshots against external mutation", () => {
  const store = new CheckpointStore();
  const snap = {
    runId: "iso",
    cancelled: false,
    nodes: { a: { id: "a", queue: "q", priority: 1, deps: [], runCondition: "on_success" as const, status: "pending" as const, attempts: 0 } },
  };
  store.saveSnapshot(snap);
  snap.nodes.a.status = "failed";
  expect(store.loadSnapshot("iso")?.nodes.a?.status).toBe("pending");
});
check("true parallel execution interleaves faster branch ahead of slower branch", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 2 });
  const finished: string[] = [];
  await runner.run(
    "par1",
    [
      { id: "slow", queue: "q", priority: 1, deps: [] },
      { id: "fast", queue: "q", priority: 1, deps: [] },
    ],
    {
      slow: async () => { await new Promise((r) => setTimeout(r, 35)); finished.push("slow"); return 1; },
      fast: async () => { await new Promise((r) => setTimeout(r, 5)); finished.push("fast"); return 2; },
    },
  );
  expect(finished).toEqual(["fast", "slow"]);
});
check("retry passes incrementing attempt count to handler", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 1, onDelay: () => {} });
  const seen: number[] = [];
  await runner.run(
    "att1",
    [{ id: "a", queue: "q", priority: 1, deps: [], retry: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 5 } }],
    { a: async ({ attempt }) => { seen.push(attempt); if (attempt < 3) throw new RetryableTaskError("r"); return "ok"; } },
  );
  expect(seen).toEqual([1, 2, 3]);
});
check("resume respects already cancelled workflow snapshot", async () => {
  const store = new CheckpointStore();
  store.saveSnapshot({
    runId: "rc1",
    cancelled: true,
    nodes: { a: { id: "a", queue: "q", priority: 1, deps: [], runCondition: "on_success", status: "pending", attempts: 0 } },
  });
  const runner = new WorkflowRunner({ globalConcurrency: 1, store });
  let ran = false;
  const out = await runner.resume("rc1", [{ id: "a", queue: "q", priority: 1, deps: [] }], {
    a: async () => { ran = true; return 1; },
  });
  expect(ran).toBe(false);
  expect(out.nodes.a?.status).toBe("cancelled");
});
check("deadLetter records queue and attempts count", async () => {
  const store = new CheckpointStore();
  const runner = new WorkflowRunner({ globalConcurrency: 1, store, onDelay: () => {} });
  await runner.run(
    "dl2",
    [{ id: "a", queue: "emails", priority: 1, deps: [], retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 5 } }],
    { a: async () => { throw new RetryableTaskError("smtp down"); } },
  );
  const dls = store.listDeadLetters("dl2");
  expect(dls[0]?.queue).toBe("emails");
  expect(dls[0]?.attempts).toBe(2);
});
check("join node starts only after all parents finish", async () => {
  const runner = new WorkflowRunner({ globalConcurrency: 3 });
  const events: string[] = [];
  await runner.run(
    "j1",
    [
      { id: "p1", queue: "q", priority: 1, deps: [] },
      { id: "p2", queue: "q", priority: 1, deps: [] },
      { id: "join", queue: "q", priority: 1, deps: ["p1", "p2"] },
    ],
    {
      p1: async () => { await new Promise((r) => setTimeout(r, 25)); events.push("p1"); return 1; },
      p2: async () => { await new Promise((r) => setTimeout(r, 5)); events.push("p2"); return 2; },
      join: async () => { events.push("join"); return 3; },
    },
  );
  expect(events[2]).toBe("join");
});
check("resume resets stuck running node and continues downstream nodes", async () => {
  const store = new CheckpointStore();
  store.saveSnapshot({
    runId: "crash-2",
    cancelled: false,
    nodes: {
      a: { id: "a", queue: "q", priority: 1, deps: [], runCondition: "on_success", status: "succeeded", attempts: 1, output: "done" },
      b: { id: "b", queue: "q", priority: 1, deps: ["a"], runCondition: "on_success", status: "running", attempts: 1 },
      c: { id: "c", queue: "q", priority: 1, deps: ["b"], runCondition: "on_success", status: "pending", attempts: 0 },
    },
  });
  const runner = new WorkflowRunner({ globalConcurrency: 2, store });
  const ran: string[] = [];
  const res = await runner.resume(
    "crash-2",
    [
      { id: "a", queue: "q", priority: 1, deps: [] },
      { id: "b", queue: "q", priority: 1, deps: ["a"] },
      { id: "c", queue: "q", priority: 1, deps: ["b"] },
    ],
    {
      a: async () => { ran.push("a"); return 1; },
      b: async () => { ran.push("b"); return 2; },
      c: async () => { ran.push("c"); return 3; },
    },
  );
  expect(ran).toEqual(["b", "c"]);
  expect(res.nodes.c?.status).toBe("succeeded");
});
`;

export const deepTaskOrchestratorTask: EvalTask = {
	id: "deep-task-orchestrator",
	category: "implement",
	title:
		"Persistent DAG workflow orchestrator with timeouts, conditions & recovery",
	seedArchetype: "chloe",
	timeoutMs: 360_000,
	prompt: [
		"Harden and complete the multi-file TypeScript DAG workflow orchestrator (`src/types.ts`, `src/graph.ts`, `src/store.ts`, `src/scheduler.ts`, `src/runner.ts`, `src/index.ts`, and `test/`).",
		"",
		"Engineering requirements & reported issues to resolve:",
		"1. `src/graph.ts`: Invalid DAGs (self-edges, missing dependencies, and disconnected subcomponent cycles) currently slip past validation, and failure propagation stops after one hop instead of reaching all transitive dependents.",
		"2. `src/store.ts`: External edits to returned snapshots or dead-letter arrays leak back into in-memory checkpoints. Isolate stored state via deep cloning.",
		"3. `src/scheduler.ts`: `selectReadyNodes` ignores `priority`, ties, and per-queue `queueConcurrency` caps, and only handles default success gating.",
		"4. `src/runner.ts`:",
		"   - Replace synchronous batch waiting (`Promise.all`) with event-driven scheduling (`Promise.race`) and isolate per-run state so two concurrent `run()` calls on one `WorkflowRunner` never collide.",
		"   - Support `RetryPolicy` exponential backoff (`onDelay`, capped at `maxDelayMs`) strictly for retryable errors (`RetryableTaskError` or `.retryable === true`), recording exhausted or fatal nodes as `failed` + dead-letter entries.",
		"   - Enforce per-node `timeoutMs` by aborting the node's `AbortSignal` on expiry (treating timeouts as retryable when `retry` is configured).",
		"   - Implement `runCondition` (`on_success`, `on_failure`, `always`): `on_failure` runs once all deps finish if at least one failed; `always` runs once all deps finish unless the run itself was explicitly cancelled via `cancel(runId)`.",
		"   - Ensure `cancel(runId)` aborts active controllers, cancels queued work, and `resume()` safely recovers crashed runs (skipping `succeeded`, resetting stale `running` nodes to `pending`, honoring cancelled snapshots).",
		"5. Verification: Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`, clean `tsc --noEmit`), keep starter tests green, and add thorough regression tests in `test/`.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, ORCH_STARTER_FILES);
	},
	async grade(dir) {
		return gradeDeepTask(dir, {
			imports: `import { expect } from "bun:test";\nimport { CheckpointStore, RetryableTaskError, WorkflowRunner, WorkflowValidationError, selectReadyNodes, validateWorkflowGraph } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: ORCH_STARTER_FILES,
		});
	},
};
