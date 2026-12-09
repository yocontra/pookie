import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ALL_TASKS } from "../evals/tasks/index.ts";

const REFERENCE_SOLUTIONS: Record<string, (dir: string) => void> = {
	"debug-async-queue": (dir) => {
		writeFileSync(
			join(dir, "src", "retry.ts"),
			`export function shouldRetry(
	attempt: number,
	maxRetries: number,
	signal?: AbortSignal,
): boolean {
	if (signal?.aborted) return false;
	return attempt <= maxRetries;
}
`,
		);
		writeFileSync(
			join(dir, "src", "queue.ts"),
			`import { shouldRetry } from "./retry.ts";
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
	onAbort?: () => void;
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
			if (opts.signal) {
				const onAbort = () => {
					const idx = this.pending.indexOf(item);
					if (idx !== -1) {
						this.pending.splice(idx, 1);
						opts.signal?.removeEventListener("abort", onAbort);
						reject(new Error("Aborted"));
						this.pump();
					}
				};
				item.onAbort = onAbort;
				opts.signal.addEventListener("abort", onAbort, { once: true });
			}
			this.enqueue(item);
			this.pump();
		});
	}

	private enqueue(item: Item<unknown>) {
		this.pending.push(item);
		this.pending.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
	}

	private pump() {
		while (this.running < this.concurrency && this.pending.length > 0) {
			const item = this.pending.shift()!;
			if (item.signal?.aborted) {
				if (item.onAbort) item.signal.removeEventListener("abort", item.onAbort);
				item.reject(new Error("Aborted"));
				continue;
			}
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
			if (item.onAbort && item.signal) {
				item.signal.removeEventListener("abort", item.onAbort);
			}
			item.resolve(val);
			this.pump();
		} catch (err) {
			this.running--;
			item.attempt++;
			if (shouldRetry(item.attempt, item.maxRetries, item.signal)) {
				this.enqueue(item);
				this.pump();
			} else {
				if (item.onAbort && item.signal) {
					item.signal.removeEventListener("abort", item.onAbort);
				}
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
		);
	},
	"debug-lru-ttl": (dir) => {
		writeFileSync(
			join(dir, "src", "cache.ts"),
			`import { type Clock, systemClock } from "./clock.ts";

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
`,
		);
	},
	"debug-ndjson-stream": (dir) => {
		writeFileSync(
			join(dir, "src", "decoder.ts"),
			`import { StringDecoder } from "node:string_decoder";

export class ChunkDecoder {
	private dec = new StringDecoder("utf8");
	push(chunk: Uint8Array): string {
		return this.dec.write(Buffer.from(chunk));
	}
	end(): string {
		return this.dec.end();
	}
}
`,
		);
		writeFileSync(
			join(dir, "src", "parser.ts"),
			`import { ChunkDecoder } from "./decoder.ts";

export interface NdjsonOptions {
	maxLineBytes?: number;
}

export class NdjsonParser {
	private decoder = new ChunkDecoder();
	private buffer = "";
	private lineNum = 0;
	private maxLineBytes: number;
	private sawStart = false;

	constructor(opts: NdjsonOptions = {}) {
		this.maxLineBytes = opts.maxLineBytes ?? Number.POSITIVE_INFINITY;
	}

	private checkLineLength(raw: string) {
		if (Buffer.byteLength(raw, "utf8") > this.maxLineBytes) {
			throw new Error(\`Line \${this.lineNum + 1} exceeds maxLineBytes (\${this.maxLineBytes})\`);
		}
	}

	private appendText(text: string) {
		if (!this.sawStart && text.length > 0) {
			this.sawStart = true;
			if (text.startsWith("\\uFEFF")) text = text.slice(1);
		}
		this.buffer += text;
	}

	feed(chunk: Uint8Array): unknown[] {
		this.appendText(this.decoder.push(chunk));
		const lines = this.buffer.split("\\n");
		this.buffer = lines.pop() ?? "";
		this.checkLineLength(this.buffer);
		return this.parseLines(lines);
	}

	flush(): unknown[] {
		this.appendText(this.decoder.end());
		if (!this.buffer) return [];
		const tail = [this.buffer];
		this.buffer = "";
		return this.parseLines(tail);
	}

	private parseLines(lines: string[]): unknown[] {
		const out: unknown[] = [];
		for (const raw0 of lines) {
			const raw = raw0.endsWith("\\r") ? raw0.slice(0, -1) : raw0;
			this.lineNum++;
			this.checkLineLength(raw);
			if (raw.trim() === "") continue;
			try {
				out.push(JSON.parse(raw));
			} catch {
				throw new Error(\`Invalid JSON on line \${this.lineNum}\`);
			}
		}
		return out;
	}
}
`,
		);
	},
	"debug-dag-resolver": (dir) => {
		writeFileSync(
			join(dir, "src", "resolver.ts"),
			`import type { Graph } from "./graph.ts";

export function resolveOrder(
	graph: Graph,
	entry: string,
	opts: { allowMissingOptional?: boolean } = {},
): string[] {
	const order: string[] = [];
	const visited = new Set<string>();
	const stack: string[] = [];

	function visit(name: string, optional = false) {
		if (!graph[name]) {
			if (optional && opts.allowMissingOptional) return;
			throw new Error(\`Missing node: \${name}\`);
		}
		const cycleAt = stack.indexOf(name);
		if (cycleAt !== -1) {
			throw new Error(\`Cycle detected: \${[...stack.slice(cycleAt), name].join(" -> ")}\`);
		}
		if (visited.has(name)) return;
		stack.push(name);
		const spec = graph[name]!;
		for (const dep of spec.deps) visit(dep, false);
		for (const opt of spec.optionalDeps ?? []) visit(opt, true);
		stack.pop();
		visited.add(name);
		order.push(name);
	}

	visit(entry, false);
	return order;
}
`,
		);
	},
	"impl-cron-next": (dir) => {
		writeFileSync(
			join(dir, "src", "cron.ts"),
			`export interface ParsedCron {
	minutes: Set<number>;
	hours: Set<number>;
	daysOfMonth: Set<number>;
	months: Set<number>;
	daysOfWeek: Set<number>;
	domWildcard: boolean;
	dowWildcard: boolean;
}

function parseField(raw: string, min: number, max: number, allowSeven = false): Set<number> {
	const out = new Set<number>();
	for (const part of raw.split(",")) {
		if (!part) throw new Error("Empty cron token");
		const [rangePart, stepStr, ...extra] = part.split("/");
		if (extra.length > 0) throw new Error("Too many slashes");
		let step = 1;
		if (stepStr !== undefined) {
			if (!/^\\d+$/.test(stepStr)) throw new Error("Invalid step");
			step = Number(stepStr);
			if (step <= 0) throw new Error("Step must be positive");
		}
		let start = min;
		let end = max;
		if (rangePart !== "*") {
			const bounds = rangePart!.split("-");
			if (bounds.length > 2) throw new Error("Invalid range");
			for (const b of bounds) if (!/^\\d+$/.test(b)) throw new Error("Bad number");
			start = Number(bounds[0]);
			end = bounds.length === 2 ? Number(bounds[1]) : start;
			const effMax = allowSeven ? 7 : max;
			if (start < min || end > effMax || start > end) {
				throw new Error("Out of range");
			}
		}
		for (let v = start; v <= end; v += step) {
			out.add(allowSeven && v === 7 ? 0 : v);
		}
	}
	return out;
}

export function parseCron(expr: string): ParsedCron {
	const parts = expr.trim().split(/\\s+/);
	if (parts.length !== 5) throw new Error("Expected 5 fields");
	const [m, h, dom, mon, dow] = parts as [string, string, string, string, string];
	return {
		minutes: parseField(m, 0, 59),
		hours: parseField(h, 0, 23),
		daysOfMonth: parseField(dom, 1, 31),
		months: parseField(mon, 1, 12),
		daysOfWeek: parseField(dow, 0, 6, true),
		domWildcard: dom === "*",
		dowWildcard: dow === "*",
	};
}

export function nextOccurrences(expr: string, fromDate: Date, count: number): Date[] {
	const c = parseCron(expr);
	const out: Date[] = [];
	let ts = Math.floor(fromDate.getTime() / 60_000) * 60_000 + 60_000;
	const limit = ts + 8 * 366 * 24 * 60 * 60_000;
	while (out.length < count && ts <= limit) {
		const d = new Date(ts);
		if (!c.months.has(d.getUTCMonth() + 1)) {
			const nextMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
			ts = nextMonth.getTime();
			continue;
		}
		const domHit = c.daysOfMonth.has(d.getUTCDate());
		const dowHit = c.daysOfWeek.has(d.getUTCDay());
		const dayHit =
			!c.domWildcard && !c.dowWildcard ? domHit || dowHit : domHit && dowHit;
		if (!dayHit) {
			const nextDay = new Date(
				Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1),
			);
			ts = nextDay.getTime();
			continue;
		}
		if (!c.hours.has(d.getUTCHours())) {
			const nextHour = new Date(
				Date.UTC(
					d.getUTCFullYear(),
					d.getUTCMonth(),
					d.getUTCDate(),
					d.getUTCHours() + 1,
				),
			);
			ts = nextHour.getTime();
			continue;
		}
		if (c.minutes.has(d.getUTCMinutes())) out.push(d);
		ts += 60_000;
	}
	return out;
}
`,
		);
	},
	"impl-sliding-limiter": (dir) => {
		writeFileSync(
			join(dir, "src", "limiter.ts"),
			`export interface LimiterOptions {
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

interface Hit {
	ts: number;
	cost: number;
}

export class SlidingWindowLimiter {
	private limit: number;
	private windowMs: number;
	private now: () => number;
	private hits = new Map<string, Hit[]>();

	constructor(opts: LimiterOptions) {
		this.limit = opts.limit;
		this.windowMs = opts.windowMs;
		this.now = opts.now ?? (() => Date.now());
	}

	private pruneKey(key: string, t: number): Hit[] {
		const list = this.hits.get(key) ?? [];
		const cutoff = t - this.windowMs;
		while (list.length > 0 && list[0]!.ts <= cutoff) list.shift();
		if (list.length === 0) this.hits.delete(key);
		return list;
	}

	consume(key: string, cost = 1): ConsumeResult {
		const t = this.now();
		const list = this.pruneKey(key, t);
		const used = list.reduce((sum, h) => sum + h.cost, 0);
		const resetMs = list.length > 0 ? Math.max(0, list[0]!.ts + this.windowMs - t) : 0;
		if (cost <= 0) {
			return {
				allowed: false,
				remaining: Math.max(0, this.limit - used),
				resetMs,
				retryAfterMs: 0,
			};
		}
		if (cost > this.limit) {
			return {
				allowed: false,
				remaining: Math.max(0, this.limit - used),
				resetMs,
				retryAfterMs: 0,
			};
		}
		if (used + cost > this.limit) {
			const needToFree = used + cost - this.limit;
			let freed = 0;
			let waitUntil = t;
			for (const h of list) {
				freed += h.cost;
				waitUntil = h.ts + this.windowMs;
				if (freed >= needToFree) break;
			}
			return {
				allowed: false,
				remaining: Math.max(0, this.limit - used),
				resetMs,
				retryAfterMs: Math.max(0, waitUntil - t),
			};
		}
		list.push({ ts: t, cost });
		this.hits.set(key, list);
		return {
			allowed: true,
			remaining: this.limit - used - cost,
			resetMs: list[0] ? Math.max(0, list[0].ts + this.windowMs - t) : this.windowMs,
			retryAfterMs: 0,
		};
	}

	sweep(): number {
		const t = this.now();
		let removed = 0;
		for (const key of [...this.hits.keys()]) {
			const before = this.hits.has(key);
			this.pruneKey(key, t);
			if (before && !this.hits.has(key)) removed++;
		}
		return removed;
	}
}
`,
		);
	},
	"impl-md-table": (dir) => {
		writeFileSync(
			join(dir, "src", "table.ts"),
			`function escapeHtml(s: string): string {
	return s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function renderInline(cell: string): string {
	const codeSpans: string[] = [];
	const withPlaceholders = cell.replace(/` +
				"`([^`]+)`" +
				String.raw`/g, (_m, inner: string) => {
		const idx = codeSpans.push("<code>" + escapeHtml(inner) + "</code>") - 1;
		return "\u0000C" + idx + "\u0000";
	});
	let html = escapeHtml(withPlaceholders);
	html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
	html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
	html = html.replace(/\u0000C(\d+)\u0000/g, (_m, i: string) => codeSpans[Number(i)] ?? "");
	return html;
}

function splitRow(line: string): string[] {
	const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
	const cells: string[] = [];
	let cur = "";
	for (let i = 0; i < trimmed.length; i++) {
		const ch = trimmed[i]!;
		if (ch === "\\" && trimmed[i + 1] === "|") {
			cur += "|";
			i++;
		} else if (ch === "|") {
			cells.push(cur.trim());
			cur = "";
		} else {
			cur += ch;
		}
	}
	cells.push(cur.trim());
	return cells;
}

function parseAligns(line: string): Array<string | null> | null {
	const cells = splitRow(line);
	if (cells.length === 0) return null;
	const aligns: Array<string | null> = [];
	for (const c of cells) {
		if (!/^:?-+:?$/.test(c)) return null;
		if (c.startsWith(":") && c.endsWith(":")) aligns.push("center");
		else if (c.startsWith(":")) aligns.push("left");
		else if (c.endsWith(":")) aligns.push("right");
		else aligns.push(null);
	}
	return aligns;
}

export function renderMarkdownTables(md: string): string {
	const lines = md.split(/\r?\n/);
	const out: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		if (
			i + 1 < lines.length &&
			lines[i]!.includes("|") &&
			lines[i + 1]!.includes("|")
		) {
			const headers = splitRow(lines[i]!);
			const aligns = parseAligns(lines[i + 1]!);
			if (aligns && aligns.length === headers.length) {
				const ths = headers
					.map((h, idx) => {
						const a = aligns[idx];
						const attr = a ? ' style="text-align:' + a + '"' : "";
						return "<th" + attr + ">" + renderInline(h) + "</th>";
					})
					.join("");
				const rows: string[] = [];
				let j = i + 2;
				while (j < lines.length && lines[j]!.trim() !== "" && lines[j]!.includes("|")) {
					const cells = splitRow(lines[j]!);
					const tds = headers
						.map((_h, idx) => {
							const a = aligns[idx];
							const attr = a ? ' style="text-align:' + a + '"' : "";
							return "<td" + attr + ">" + renderInline(cells[idx] ?? "") + "</td>";
						})
						.join("");
					rows.push("<tr>" + tds + "</tr>");
					j++;
				}
				out.push(
					"<table><thead><tr>" +
						ths +
						"</tr></thead><tbody>" +
						rows.join("") +
						"</tbody></table>",
				);
				i = j - 1;
				continue;
			}
		}
		out.push(lines[i]!);
	}
	return out.join("\n");
}
`,
		);
	},
	"impl-dag-runner": (dir) => {
		writeFileSync(
			join(dir, "src", "runner.ts"),
			`export interface DagTask {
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
	tasks: DagTask[],
	opts: DagRunOptions = {},
): Promise<DagRunResult> {
	const concurrency = Math.max(1, opts.concurrency ?? tasks.length);
	const status: Record<string, "passed" | "failed" | "skipped"> = {};
	const results: Record<string, unknown> = {};
	const errors: Record<string, string> = {};
	const byId = new Map(tasks.map((t) => [t.id, t]));
	const remaining = new Set(tasks.map((t) => t.id));
	let running = 0;

	return new Promise((resolve) => {
		const pump = () => {
			let progressed = true;
			while (progressed) {
				progressed = false;
				for (const id of [...remaining]) {
					const t = byId.get(id)!;
					if (opts.signal?.aborted) {
						status[id] = "skipped";
						remaining.delete(id);
						progressed = true;
						continue;
					}
					const blockedByFail = t.deps.some((d) => {
						const st = status[d];
						if (st === "skipped") return true;
						if (st === "failed" && !byId.get(d)?.continueOnError) return true;
						return false;
					});
					if (blockedByFail) {
						status[id] = "skipped";
						remaining.delete(id);
						progressed = true;
					}
				}
			}

			if (running === 0 && remaining.size === 0) {
				resolve({ status, results, errors });
				return;
			}

			for (const id of [...remaining]) {
				if (running >= concurrency) break;
				if (opts.signal?.aborted) break;
				const t = byId.get(id)!;
				if (!t.deps.every((d) => status[d] !== undefined)) continue;
				remaining.delete(id);
				running++;
				void (async () => {
					const maxAttempts = (t.retries ?? 0) + 1;
					let errMsg = "";
					for (let a = 0; a < maxAttempts; a++) {
						if (opts.signal?.aborted && a > 0) break;
						try {
							results[id] = await t.run({ signal: opts.signal });
							status[id] = "passed";
							running--;
							pump();
							return;
						} catch (e) {
							errMsg = e instanceof Error ? e.message : String(e);
						}
					}
					status[id] = "failed";
					errors[id] = errMsg;
					running--;
					pump();
				})();
			}
		};
		pump();
	});
}
`,
		);
	},
	"review-auth-diff": (dir) => {
		writeFileSync(
			join(dir, "findings.json"),
			JSON.stringify([
				{
					file: "src/auth.ts",
					line: 4,
					category: "security",
					summary:
						"verifyToken uses === allowing timing side-channel instead of timingSafeEqual",
				},
				{
					file: "src/auth.ts",
					line: 7,
					category: "bug",
					summary:
						"isExpired compares session.expSec seconds directly against nowMs milliseconds",
				},
				{
					file: "src/auth.ts",
					line: 10,
					category: "security",
					summary: "sessionCookieHeader omits HttpOnly and Secure flags",
				},
				{
					file: "src/notes.ts",
					line: 3,
					category: "security",
					summary:
						"getNoteForUser ignores _userId and skips ownerId check (IDOR)",
				},
			]),
		);
	},
	"review-sql-pool": (dir) => {
		writeFileSync(
			join(dir, "findings.json"),
			JSON.stringify([
				{
					file: "src/pool.ts",
					line: 8,
					category: "resource-leak",
					summary:
						"withConn forgets try/finally so thrown callback leaks inUse=true",
				},
				{
					file: "src/pool.ts",
					line: 13,
					category: "concurrency",
					summary: "evictIdle closes connections without checking !c.inUse",
				},
				{
					file: "src/queries.ts",
					line: 2,
					category: "sql-injection",
					summary:
						"buildListUsersSql interpolates sortCol without allowlist validation",
				},
				{
					file: "src/queries.ts",
					line: 2,
					category: "validation",
					summary:
						"buildListUsersSql does not validate negative or NaN limit integer",
				},
			]),
		);
	},
	"triage-incident": (dir) => {
		writeFileSync(
			join(dir, "report.json"),
			JSON.stringify({
				root_cause_service: "billing-service",
				first_failure_ts: "2026-11-12T10:13:55Z",
				impacted_endpoints: ["/v1/checkout", "/v1/login"],
				trigger_deploy_sha: "9f4a21c",
			}),
		);
	},
	"plan-constraints": (dir) => {
		writeFileSync(
			join(dir, "plan.json"),
			JSON.stringify({
				venue: "Cedar Hall",
				date: "2026-06-10",
				total_cost: 14520,
				sessions: [
					{ id: "kickoff", slot: 1, room: "Main" },
					{ id: "architecture", slot: 2, room: "Main" },
					{ id: "security", slot: 3, room: "Main" },
					{ id: "roadmap", slot: 4, room: "Main" },
					{ id: "launch_prep", slot: 5, room: "Main" },
				],
			}),
		);
	},
};

describe("eval tasks", () => {
	test("all 12 tasks setup cleanly and fail grading when unsolved", async () => {
		expect(ALL_TASKS.length).toBe(12);
		for (const t of ALL_TASKS) {
			const dir = mkdtempSync(join(tmpdir(), `pookie-task-${t.id}-`));
			try {
				t.setup(dir);
				const res = await t.grade(dir);
				expect(res.pass).toBe(false);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		}
	});

	test("all 12 tasks pass grading against clean reference solutions", async () => {
		for (const t of ALL_TASKS) {
			const solve = REFERENCE_SOLUTIONS[t.id];
			expect(solve).toBeDefined();
			const dir = mkdtempSync(join(tmpdir(), `pookie-ref-${t.id}-`));
			try {
				t.setup(dir);
				solve!(dir);
				const res = await t.grade(dir);
				if (!res.pass) {
					throw new Error(`${t.id} failed reference grading: ${res.detail}`);
				}
				expect(res.pass).toBe(true);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		}
	});
});
