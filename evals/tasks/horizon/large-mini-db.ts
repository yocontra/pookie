import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { pookieRepoRoot } from "../../runners/shared.ts";
import { gradeDeepTask } from "../deep-grade.ts";
import { writeFiles } from "../grade-utils.ts";
import type { EvalTask } from "../types.ts";

function ensureNodeTypes(dir: string): void {
	const srcTypes = join(pookieRepoRoot(), "node_modules", "@types");
	const dstNodeModules = join(dir, "node_modules");
	const dstTypes = join(dstNodeModules, "@types");
	if (existsSync(srcTypes) && !existsSync(dstTypes)) {
		mkdirSync(dstNodeModules, { recursive: true });
		symlinkSync(srcTypes, dstTypes, "dir");
	}
}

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

const PKG = `{
  "name": "horizon-large-mini-db",
  "version": "1.0.0",
  "private": true,
  "type": "module"
}
`;

const STARTER_TYPES = `export type ScalarValue = string | number | boolean | null;
export type DocObject = Record<string, unknown>;

export interface WalTxOp {
	col: string;
	key: string;
	doc: DocObject | null;
}

export interface WalFrame {
	seq: number;
	txOps: WalTxOp[];
}

export interface VersionedEntry {
	seq: number;
	deleted: boolean;
	doc: DocObject | null;
}

export interface RecordRow {
	col: string;
	key: string;
	seq: number;
	doc: DocObject;
}

export interface FilterClause {
	field: string;
	op: "eq" | "gt" | "gte" | "lt" | "lte";
	value: string | number | boolean;
}

export interface SortField {
	field: string;
	dir: "asc" | "desc";
}

export interface QuerySpec {
	where?: FilterClause[];
	orderBy?: SortField[];
	limit?: number;
	cursor?: string;
	readSeq?: number;
}

export interface QueryPlan {
	strategy: "index" | "scan";
	indexName?: string;
	matchedPrefixFields: string[];
}

export interface QueryPage {
	rows: RecordRow[];
	nextCursor: string | null;
	readSeq: number;
	plan: QueryPlan;
}

export interface WriteOp {
	type: "put" | "delete";
	key: string;
	doc?: DocObject;
	ifSeq?: number;
}

export interface HttpRequest {
	method: "GET" | "POST" | "DELETE";
	path: string;
	headers?: Record<string, string>;
	query?: Record<string, string>;
	body?: unknown;
}

export interface HttpResponse {
	status: number;
	headers?: Record<string, string>;
	body: unknown;
}

export interface DbOptions {
	segmentMaxBytes?: number;
	idempotencyTtlMs?: number;
	ratePerSec?: number;
	burst?: number;
	maxInflight?: number;
	now?: () => number;
}

export interface DbStats {
	checkpointSeq: number;
	currentSeq: number;
	walSegments: number;
	totalWalBytes: number;
	activeTxs: number;
	minActiveReadSeq: number | null;
	liveVersions: number;
	docCount: number;
	inflight: number;
	draining: boolean;
}

export class ConflictError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConflictError";
	}
}

export class InvalidCursorError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvalidCursorError";
	}
}

export class ValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ValidationError";
	}
}
`;

// Bug 1 in starter: wrong CRC polynomial bitmask / frame decode does not verify full uint32 & length cleanly
const STARTER_CRC = `import type { WalFrame } from "./types.ts";

const MAGIC = Buffer.from("PDB1", "ascii");

export function crc32(data: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < data.length; i++) {
		crc ^= data[i]!;
		for (let b = 0; b < 8; b++) {
			crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
		}
	}
	return (crc ^ 0xffffffff) & 0xffff;
}

export function encodeFrame(frame: WalFrame): Buffer {
	const payload = Buffer.from(JSON.stringify(frame), "utf8");
	const buf = Buffer.allocUnsafe(12 + payload.length);
	MAGIC.copy(buf, 0);
	buf.writeUInt32BE(payload.length, 4);
	payload.copy(buf, 8);
	buf.writeUInt32BE(crc32(payload), 8 + payload.length);
	return buf;
}

export interface DecodedStream {
	frames: WalFrame[];
	validBytes: number;
	hadTornTail: boolean;
}

export function decodeFrames(buf: Buffer): DecodedStream {
	const frames: WalFrame[] = [];
	let offset = 0;
	let hadTornTail = false;
	while (offset + 12 <= buf.length) {
		if (!buf.subarray(offset, offset + 4).equals(MAGIC)) {
			hadTornTail = true;
			break;
		}
		const len = buf.readUInt32BE(offset + 4);
		if (offset + 12 + len > buf.length) {
			hadTornTail = true;
			break;
		}
		const payload = buf.subarray(offset + 8, offset + 8 + len);
		const storedCrc = buf.readUInt32BE(offset + 8 + len);
		if (crc32(payload) !== storedCrc) {
			hadTornTail = true;
			break;
		}
		frames.push(JSON.parse(payload.toString("utf8")) as WalFrame);
		offset += 12 + len;
	}
	if (offset < buf.length) hadTornTail = true;
	return { frames, validBytes: offset, hadTornTail };
}
`;

// Bug 2: lexical filename sort (seg-10 before seg-2) + fails to truncate torn tail on open
const STARTER_WAL = `import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFrames, encodeFrame } from "./crc.ts";
import type { WalFrame } from "./types.ts";

export interface SegmentMeta {
	name: string;
	num: number;
	path: string;
	bytes: number;
	minSeq: number;
	maxSeq: number;
	active: boolean;
}

export class SegmentedWal {
	private dir: string;
	private maxBytes: number;
	private segments: SegmentMeta[] = [];

	constructor(dir: string, maxBytes = 4096) {
		this.dir = dir;
		this.maxBytes = maxBytes;
		mkdirSync(this.dir, { recursive: true });
	}

	private formatSegName(num: number): string {
		return \`seg-\${num}.wal\`;
	}

	openAndReplay(): WalFrame[] {
		const files = readdirSync(this.dir)
			.filter((f) => /^seg-\\d+\\.wal$/.test(f))
			.sort();
		const allFrames: WalFrame[] = [];
		this.segments = [];
		for (const f of files) {
			const path = join(this.dir, f);
			const buf = readFileSync(path);
			const decoded = decodeFrames(buf);
			const num = Number(/^seg-(\\d+)\\.wal$/.exec(f)![1]);
			let minSeq = Infinity;
			let maxSeq = -Infinity;
			for (const fr of decoded.frames) {
				if (fr.seq < minSeq) minSeq = fr.seq;
				if (fr.seq > maxSeq) maxSeq = fr.seq;
				allFrames.push(fr);
			}
			this.segments.push({
				name: f,
				num,
				path,
				bytes: buf.length,
				minSeq: decoded.frames.length ? minSeq : 0,
				maxSeq: decoded.frames.length ? maxSeq : 0,
				active: false,
			});
		}
		if (this.segments.length === 0) {
			const name = this.formatSegName(1);
			const path = join(this.dir, name);
			writeFileSync(path, Buffer.alloc(0));
			this.segments.push({ name, num: 1, path, bytes: 0, minSeq: 0, maxSeq: 0, active: true });
		} else {
			this.segments[this.segments.length - 1]!.active = true;
		}
		return allFrames;
	}

	append(frame: WalFrame): void {
		let active = this.segments[this.segments.length - 1]!;
		const encoded = encodeFrame(frame);
		if (active.bytes > 0 && active.bytes + encoded.length > this.maxBytes) {
			active = this.rotate();
		}
		appendFileSync(active.path, encoded);
		active.bytes += encoded.length;
		if (active.minSeq === 0 || frame.seq < active.minSeq) active.minSeq = frame.seq;
		if (frame.seq > active.maxSeq) active.maxSeq = frame.seq;
	}

	rotate(): SegmentMeta {
		const prev = this.segments[this.segments.length - 1];
		if (prev) prev.active = false;
		const nextNum = (prev?.num ?? 0) + 1;
		const name = this.formatSegName(nextNum);
		const path = join(this.dir, name);
		writeFileSync(path, Buffer.alloc(0));
		const meta: SegmentMeta = {
			name,
			num: nextNum,
			path,
			bytes: 0,
			minSeq: 0,
			maxSeq: 0,
			active: true,
		};
		this.segments.push(meta);
		return meta;
	}

	getSegments(): SegmentMeta[] {
		return this.segments.map((s) => ({ ...s, bytes: statSync(s.path).size }));
	}

	removeSegment(name: string): void {
		const idx = this.segments.findIndex((s) => s.name === name);
		if (idx === -1) return;
		const seg = this.segments[idx]!;
		if (seg.active) return;
		unlinkSync(seg.path);
		this.segments.splice(idx, 1);
	}
}
`;

// Bug 3: compactor deletes segments without honoring pinned snapshot minActiveReadSeq & writes checkpoint unconditionally
const STARTER_COMPACTOR = `import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MvccStore } from "./mvcc.ts";
import type { DocObject } from "./types.ts";
import type { SegmentedWal } from "./wal.ts";

export interface CheckpointEntry {
	col: string;
	key: string;
	seq: number;
	doc: DocObject;
}

export interface CheckpointFile {
	checkpointSeq: number;
	entries: CheckpointEntry[];
}

export class WalCompactor {
	private checkpointPath: string;
	checkpointSeq = 0;

	constructor(dataDir: string) {
		this.checkpointPath = join(dataDir, "checkpoint.json");
	}

	loadCheckpoint(): CheckpointFile | null {
		if (!existsSync(this.checkpointPath)) return null;
		const data = JSON.parse(readFileSync(this.checkpointPath, "utf8")) as CheckpointFile;
		this.checkpointSeq = data.checkpointSeq;
		return data;
	}

	compact(wal: SegmentedWal, mvcc: MvccStore): { removedSegments: number; checkpointSeq: number } {
		const active = wal.getSegments().find((s) => s.active);
		if (active && active.bytes > 0) {
			wal.rotate();
		}
		const closed = wal.getSegments().filter((s) => !s.active);
		if (closed.length === 0) {
			return { removedSegments: 0, checkpointSeq: this.checkpointSeq };
		}
		const targetSeq = mvcc.currentSeq();
		const rows = mvcc.scanAt(targetSeq);
		const file: CheckpointFile = {
			checkpointSeq: targetSeq,
			entries: rows.map((r) => ({ col: r.col, key: r.key, seq: r.seq, doc: r.doc })),
		};
		writeFileSync(this.checkpointPath, JSON.stringify(file));
		this.checkpointSeq = targetSeq;
		let removed = 0;
		for (const seg of closed) {
			wal.removeSegment(seg.name);
			removed++;
		}
		return { removedSegments: removed, checkpointSeq: this.checkpointSeq };
	}
}
`;

// Bugs 4, 5, 6 in MVCC: reads ignore tx readSeq, missing write-write conflict check, vacuum ignores pinned txs
const STARTER_MVCC = `import { ConflictError, type DocObject, type RecordRow, type VersionedEntry, type WalTxOp } from "./types.ts";

export interface ActiveTx {
	id: number;
	readSeq: number;
	staged: Map<string, { col: string; key: string; doc: DocObject | null }>;
}

function compositeKey(col: string, key: string): string {
	return \`\${col}\\0\${key}\`;
}

export class MvccStore {
	private seq = 0;
	private nextTxId = 1;
	private versions = new Map<string, VersionedEntry[]>(); // newest last
	private activeTxs = new Map<number, ActiveTx>();

	currentSeq(): number {
		return this.seq;
	}

	setBootSeq(seq: number): void {
		if (seq > this.seq) this.seq = seq;
	}

	loadBootEntry(col: string, key: string, seq: number, doc: DocObject | null, deleted = false): void {
		const ck = compositeKey(col, key);
		const list = this.versions.get(ck) ?? [];
		list.push({ seq, deleted, doc: doc ? structuredClone(doc) : null });
		list.sort((a, b) => a.seq - b.seq);
		this.versions.set(ck, list);
		if (seq > this.seq) this.seq = seq;
	}

	applyCommittedFrame(seq: number, ops: WalTxOp[]): void {
		for (const op of ops) {
			this.loadBootEntry(op.col, op.key, seq, op.doc, op.doc === null);
		}
		if (seq > this.seq) this.seq = seq;
	}

	beginTx(): ActiveTx {
		const tx: ActiveTx = {
			id: this.nextTxId++,
			readSeq: this.seq,
			staged: new Map(),
		};
		this.activeTxs.set(tx.id, tx);
		return tx;
	}

	stagePut(txId: number, col: string, key: string, doc: DocObject): void {
		const tx = this.activeTxs.get(txId);
		if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
		tx.staged.set(compositeKey(col, key), { col, key, doc: structuredClone(doc) });
	}

	stageDelete(txId: number, col: string, key: string): void {
		const tx = this.activeTxs.get(txId);
		if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
		tx.staged.set(compositeKey(col, key), { col, key, doc: null });
	}

	getAt(col: string, key: string, readSeq?: number, txId?: number): RecordRow | null {
		const ck = compositeKey(col, key);
		if (txId !== undefined) {
			const tx = this.activeTxs.get(txId);
			if (tx && tx.staged.has(ck)) {
				const st = tx.staged.get(ck)!;
				return st.doc ? { col, key, seq: tx.readSeq, doc: structuredClone(st.doc) } : null;
			}
		}
		const list = this.versions.get(ck);
		if (!list || list.length === 0) return null;
		const latest = list[list.length - 1]!;
		void readSeq;
		if (latest.deleted || !latest.doc) return null;
		return { col, key, seq: latest.seq, doc: structuredClone(latest.doc) };
	}

	scanAt(readSeq?: number, colFilter?: string): RecordRow[] {
		const targetSeq = readSeq ?? this.seq;
		const rows: RecordRow[] = [];
		for (const [ck] of this.versions) {
			const idx = ck.indexOf("\\0");
			const col = ck.slice(0, idx);
			const key = ck.slice(idx + 1);
			if (colFilter && col !== colFilter) continue;
			const row = this.getAt(col, key, targetSeq);
			if (row) rows.push(row);
		}
		return rows;
	}

	getTxReadSeq(txId: number): number {
		const tx = this.activeTxs.get(txId);
		if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
		return tx.readSeq;
	}

	scanTxView(txId: number, colFilter?: string): { readSeq: number; rows: RecordRow[] } {
		const tx = this.activeTxs.get(txId);
		if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
		const byKey = new Map<string, RecordRow>();
		for (const row of this.scanAt(tx.readSeq, colFilter)) {
			byKey.set(compositeKey(row.col, row.key), row);
		}
		for (const [ck, st] of tx.staged) {
			if (colFilter && st.col !== colFilter) continue;
			if (st.doc === null) {
				byKey.delete(ck);
			} else {
				byKey.set(ck, {
					col: st.col,
					key: st.key,
					seq: tx.readSeq,
					doc: structuredClone(st.doc),
				});
			}
		}
		return { readSeq: tx.readSeq, rows: [...byKey.values()] };
	}

	commitTx(txId: number): { seq: number; ops: WalTxOp[] } {
		const tx = this.activeTxs.get(txId);
		if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
		void ConflictError;
		const nextSeq = ++this.seq;
		const ops: WalTxOp[] = [];
		for (const item of tx.staged.values()) {
			this.loadBootEntry(item.col, item.key, nextSeq, item.doc, item.doc === null);
			ops.push({ col: item.col, key: item.key, doc: item.doc });
		}
		this.activeTxs.delete(txId);
		return { seq: nextSeq, ops };
	}

	abortTx(txId: number): void {
		this.activeTxs.delete(txId);
	}

	minActiveReadSeq(): number | null {
		if (this.activeTxs.size === 0) return null;
		let min = Infinity;
		for (const tx of this.activeTxs.values()) {
			if (tx.readSeq < min) min = tx.readSeq;
		}
		return min;
	}

	activeTxCount(): number {
		return this.activeTxs.size;
	}

	liveVersionCount(): number {
		let total = 0;
		for (const list of this.versions.values()) total += list.length;
		return total;
	}

	vacuum(): number {
		let pruned = 0;
		for (const [ck, list] of this.versions) {
			if (list.length > 1) {
				pruned += list.length - 1;
				const latest = list[list.length - 1]!;
				if (latest.deleted) {
					this.versions.delete(ck);
				} else {
					this.versions.set(ck, [latest]);
				}
			}
		}
		return pruned;
	}
}
`;

// Bugs 7 & 8: stale index ghosts on overwrite/delete, lexicographic number compare
const STARTER_INDEX_STORE = `import type { DocObject, FilterClause, ScalarValue } from "./types.ts";

export interface IndexDef {
	col: string;
	name: string;
	fields: string[];
}

export function compareScalars(a: ScalarValue, b: ScalarValue): number {
	const sa = a === null || a === undefined ? "" : String(a);
	const sb = b === null || b === undefined ? "" : String(b);
	return sa < sb ? -1 : sa > sb ? 1 : 0;
}

export function extractField(doc: DocObject, field: string): ScalarValue {
	const v = doc[field];
	if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
	return null;
}

export class IndexStore {
	private defs = new Map<string, IndexDef[]>();
	// Map<"col\0indexName", Map<key, DocObject>> (simplified naive entries)
	private entries = new Map<string, Map<string, DocObject>>();

	defineIndex(def: IndexDef): void {
		const list = this.defs.get(def.col) ?? [];
		if (!list.some((d) => d.name === def.name)) {
			list.push({ ...def, fields: [...def.fields] });
			this.defs.set(def.col, list);
			this.entries.set(\`\${def.col}\\0\${def.name}\`, new Map());
		}
	}

	getIndexes(col: string): IndexDef[] {
		return this.defs.get(col) ?? [];
	}

	getAllDefs(): IndexDef[] {
		const all: IndexDef[] = [];
		for (const list of this.defs.values()) all.push(...list);
		return all;
	}

	rebuildCollection(col: string, rows: Array<{ key: string; doc: DocObject }>): void {
		for (const def of this.getIndexes(col)) {
			const bucket = new Map<string, DocObject>();
			for (const r of rows) bucket.set(r.key, r.doc);
			this.entries.set(\`\${col}\\0\${def.name}\`, bucket);
		}
	}

	onCommit(col: string, key: string, newDoc: DocObject | null): void {
		for (const def of this.getIndexes(col)) {
			const bucket = this.entries.get(\`\${col}\\0\${def.name}\`);
			if (!bucket) continue;
			if (newDoc) {
				bucket.set(key, newDoc);
			}
		}
	}

	lookupCandidates(col: string, indexName: string, _clauses: FilterClause[]): Array<{ key: string; doc: DocObject }> {
		const bucket = this.entries.get(\`\${col}\\0\${indexName}\`);
		if (!bucket) return [];
		return [...bucket.entries()].map(([key, doc]) => ({ key, doc }));
	}
}
`;

// Bug 9: planner chooses index even without residual filter checks in executor or ignores prefix rules
const STARTER_PLANNER = `import type { IndexDef } from "./index-store.ts";
import type { QueryPlan, QuerySpec } from "./types.ts";

export function planQuery(indexes: IndexDef[], spec: QuerySpec): QueryPlan {
	const where = spec.where ?? [];
	let best: { def: IndexDef; prefix: string[] } | null = null;
	for (const idx of indexes) {
		const matched: string[] = [];
		for (const field of idx.fields) {
			const hasEq = where.some((c) => c.field === field && c.op === "eq");
			if (hasEq) {
				matched.push(field);
				continue;
			}
			const hasRange = where.some((c) => c.field === field && c.op !== "eq");
			if (hasRange) {
				matched.push(field);
			}
			break;
		}
		if (matched.length > 0 && (!best || matched.length > best.prefix.length)) {
			best = { def: idx, prefix: matched };
		}
	}
	if (best) {
		return { strategy: "index", indexName: best.def.name, matchedPrefixFields: best.prefix };
	}
	return { strategy: "scan", matchedPrefixFields: [] };
}
`;

// Bug 10: ignores cursor validation / off-by-one skip / doesn't honor snapshot consistency
const STARTER_EXECUTOR = `import { compareScalars, extractField, type IndexStore } from "./index-store.ts";
import type { MvccStore } from "./mvcc.ts";
import { planQuery } from "./planner.ts";
import {
	InvalidCursorError,
	type FilterClause,
	type QueryPage,
	type QuerySpec,
	type RecordRow,
} from "./types.ts";

export function matchesClause(row: RecordRow, clause: FilterClause): boolean {
	const val = extractField(row.doc, clause.field);
	if (val === null) return false;
	const cmp = compareScalars(val, clause.value);
	switch (clause.op) {
		case "eq":
			return cmp === 0;
		case "gt":
			return cmp > 0;
		case "gte":
			return cmp >= 0;
		case "lt":
			return cmp < 0;
		case "lte":
			return cmp <= 0;
	}
}

export function executeQuery(
	mvcc: MvccStore,
	indexStore: IndexStore,
	col: string,
	spec: QuerySpec,
): QueryPage {
	const readSeq = spec.readSeq ?? mvcc.currentSeq();
	const plan = planQuery(indexStore.getIndexes(col), spec);
	void InvalidCursorError;
	const rows = mvcc.scanAt(readSeq, col);
	const where = spec.where ?? [];
	const filtered = rows.filter((r) => where.every((c) => matchesClause(r, c)));
	filtered.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
	const limit = spec.limit ?? 50;
	return {
		rows: filtered.slice(0, limit),
		nextCursor: null,
		readSeq,
		plan,
	};
}
`;

// Bug 11: collides across paths & ignores body hash mismatch -> should return 409!
const STARTER_IDEMPOTENCY = `import type { HttpResponse } from "./types.ts";

interface CachedEntry {
	expiresAt: number;
	response: HttpResponse;
}

export class IdempotencyStore {
	private cache = new Map<string, CachedEntry>();
	private ttlMs: number;
	private now: () => number;

	constructor(ttlMs = 60_000, now: () => number = Date.now) {
		this.ttlMs = ttlMs;
		this.now = now;
	}

	check(
		_method: string,
		_path: string,
		key: string,
		_body: unknown,
	): { kind: "miss" } | { kind: "replay"; response: HttpResponse } | { kind: "conflict" } {
		const hit = this.cache.get(key);
		if (!hit || this.now() >= hit.expiresAt) return { kind: "miss" };
		return { kind: "replay", response: hit.response };
	}

	save(_method: string, _path: string, key: string, _body: unknown, response: HttpResponse): void {
		this.cache.set(key, { expiresAt: this.now() + this.ttlMs, response });
	}
}
`;

// Bug 12: concurrency leaks on throw & drain resolves before inflight reaches 0
const STARTER_RATE_GATE = `export class RateGate {
	private ratePerSec: number;
	private burst: number;
	private maxInflight: number;
	private now: () => number;
	private tokens: number;
	private lastRefill: number;
	private inflight = 0;
	private draining = false;

	constructor(opts?: { ratePerSec?: number; burst?: number; maxInflight?: number; now?: () => number }) {
		this.ratePerSec = opts?.ratePerSec ?? 100;
		this.burst = opts?.burst ?? 100;
		this.maxInflight = opts?.maxInflight ?? 32;
		this.now = opts?.now ?? Date.now;
		this.tokens = this.burst;
		this.lastRefill = this.now();
	}

	stats(): { inflight: number; draining: boolean } {
		return { inflight: this.inflight, draining: this.draining };
	}

	async run<T>(fn: () => Promise<T>): Promise<
		| { ok: true; value: T }
		| { ok: false; status: 429; retryAfterMs: number }
		| { ok: false; status: 503 }
	> {
		if (this.draining || this.inflight >= this.maxInflight) {
			return { ok: false, status: 503 };
		}
		const t = this.now();
		const elapsed = Math.max(0, (t - this.lastRefill) / 1000);
		this.tokens = Math.min(this.burst, this.tokens + elapsed * this.ratePerSec);
		this.lastRefill = t;
		if (this.tokens < 1) {
			const retryAfterMs = Math.ceil(((1 - this.tokens) / this.ratePerSec) * 1000);
			return { ok: false, status: 429, retryAfterMs };
		}
		this.tokens -= 1;
		this.inflight++;
		const value = await fn();
		this.inflight--;
		return { ok: true, value };
	}

	async drain(): Promise<void> {
		this.draining = true;
	}
}
`;

const STARTER_GATEWAY = `import type { MiniDb } from "./db.ts";
import type { HttpRequest, HttpResponse } from "./types.ts";

export class HttpGateway {
	private db: MiniDb;

	constructor(db: MiniDb) {
		this.db = db;
	}

	async handle(_req: HttpRequest): Promise<HttpResponse> {
		void this.db;
		return { status: 501, body: { error: "not_implemented" } };
	}
}
`;

const STARTER_DB = `import { join } from "node:path";
import { WalCompactor } from "./compactor.ts";
import { executeQuery } from "./executor.ts";
import { HttpGateway } from "./gateway.ts";
import { IdempotencyStore } from "./idempotency.ts";
import { IndexStore } from "./index-store.ts";
import { MvccStore } from "./mvcc.ts";
import { RateGate } from "./rate-gate.ts";
import type {
	DbOptions,
	DbStats,
	DocObject,
	HttpRequest,
	HttpResponse,
	QueryPage,
	QuerySpec,
	RecordRow,
	WriteOp,
} from "./types.ts";
import { SegmentedWal } from "./wal.ts";

export class MiniDb {
	readonly dataDir: string;
	private wal: SegmentedWal;
	private compactor: WalCompactor;
	private mvcc = new MvccStore();
	private indexStore = new IndexStore();
	private idempotency: IdempotencyStore;
	private gate: RateGate;
	private gateway: HttpGateway;

	private constructor(dataDir: string, opts?: DbOptions) {
		this.dataDir = dataDir;
		this.wal = new SegmentedWal(join(dataDir, "wal"), opts?.segmentMaxBytes);
		this.compactor = new WalCompactor(dataDir);
		this.idempotency = new IdempotencyStore(opts?.idempotencyTtlMs, opts?.now);
		this.gate = new RateGate({
			ratePerSec: opts?.ratePerSec,
			burst: opts?.burst,
			maxInflight: opts?.maxInflight,
			now: opts?.now,
		});
		this.gateway = new HttpGateway(this);
	}

	static async open(dataDir: string, opts?: DbOptions): Promise<MiniDb> {
		const db = new MiniDb(dataDir, opts);
		const cp = db.compactor.loadCheckpoint();
		if (cp) {
			for (const entry of cp.entries) {
				db.mvcc.loadBootEntry(entry.col, entry.key, entry.seq, entry.doc, false);
			}
			db.mvcc.setBootSeq(cp.checkpointSeq);
		}
		const frames = db.wal.openAndReplay();
		for (const f of frames) {
			if (!cp || f.seq > cp.checkpointSeq) {
				db.mvcc.applyCommittedFrame(f.seq, f.txOps);
			}
		}
		return db;
	}

	async close(): Promise<void> {
		await this.gate.drain();
	}

	beginTx(): number {
		return this.mvcc.beginTx().id;
	}

	txPut(txId: number, col: string, key: string, doc: DocObject): void {
		this.mvcc.stagePut(txId, col, key, doc);
	}

	txDelete(txId: number, col: string, key: string): void {
		this.mvcc.stageDelete(txId, col, key);
	}

	txGet(txId: number, col: string, key: string): RecordRow | null {
		return this.mvcc.getAt(col, key, undefined, txId);
	}

	commitTx(txId: number): number {
		const committed = this.mvcc.commitTx(txId);
		this.wal.append({ seq: committed.seq, txOps: committed.ops });
		for (const op of committed.ops) {
			this.indexStore.onCommit(op.col, op.key, op.doc);
		}
		return committed.seq;
	}

	abortTx(txId: number): void {
		this.mvcc.abortTx(txId);
	}

	put(col: string, key: string, doc: DocObject): number {
		const tx = this.beginTx();
		this.txPut(tx, col, key, doc);
		return this.commitTx(tx);
	}

	del(col: string, key: string): number {
		const tx = this.beginTx();
		this.txDelete(tx, col, key);
		return this.commitTx(tx);
	}

	get(col: string, key: string, readSeq?: number): RecordRow | null {
		return this.mvcc.getAt(col, key, readSeq);
	}

	batch(col: string, _ops: WriteOp[]): number {
		void col;
		throw new Error("batch not implemented");
	}

	defineIndex(col: string, name: string, fields: string[]): void {
		this.indexStore.defineIndex({ col, name, fields });
		const rows = this.mvcc.scanAt(undefined, col).map((r) => ({ key: r.key, doc: r.doc }));
		this.indexStore.rebuildCollection(col, rows);
	}

	query(col: string, spec: QuerySpec): QueryPage {
		return executeQuery(this.mvcc, this.indexStore, col, spec);
	}

	txQuery(_txId: number, _col: string, _spec: QuerySpec): QueryPage {
		throw new Error("txQuery not implemented");
	}

	compact(): { removedSegments: number; checkpointSeq: number } {
		return this.compactor.compact(this.wal, this.mvcc);
	}

	vacuum(): number {
		return this.mvcc.vacuum();
	}

	stats(): DbStats {
		const segs = this.wal.getSegments();
		const g = this.gate.stats();
		return {
			checkpointSeq: this.compactor.checkpointSeq,
			currentSeq: this.mvcc.currentSeq(),
			walSegments: segs.length,
			totalWalBytes: segs.reduce((a, b) => a + b.bytes, 0),
			activeTxs: this.mvcc.activeTxCount(),
			minActiveReadSeq: this.mvcc.minActiveReadSeq(),
			liveVersions: this.mvcc.liveVersionCount(),
			docCount: this.mvcc.scanAt().length,
			inflight: g.inflight,
			draining: g.draining,
		};
	}

	async drain(): Promise<void> {
		await this.gate.drain();
	}

	handle(req: HttpRequest): Promise<HttpResponse> {
		return this.gateway.handle(req);
	}

	getIdempotencyStore(): IdempotencyStore {
		return this.idempotency;
	}

	getRateGate(): RateGate {
		return this.gate;
	}
}
`;

const STARTER_INDEX = `export { MiniDb } from "./db.ts";
export { crc32, encodeFrame, decodeFrames } from "./crc.ts";
export {
	ConflictError,
	InvalidCursorError,
	ValidationError,
} from "./types.ts";
export type {
	DbOptions,
	DbStats,
	DocObject,
	FilterClause,
	HttpRequest,
	HttpResponse,
	QueryPage,
	QueryPlan,
	QuerySpec,
	RecordRow,
	ScalarValue,
	SortField,
	VersionedEntry,
	WalFrame,
	WalTxOp,
	WriteOp,
} from "./types.ts";
`;

const STARTER_TEST = `import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MiniDb } from "../src/index.ts";

describe("mini-db starter", () => {
	test("opens, writes, reads, and reopens basic docs", async () => {
		const dir = mkdtempSync(join(tmpdir(), "minidb-starter-"));
		try {
			const db = await MiniDb.open(dir);
			db.put("users", "u1", { name: "Ada", score: 10 });
			expect(db.get("users", "u1")?.doc).toEqual({ name: "Ada", score: 10 });
			await db.close();

			const db2 = await MiniDb.open(dir);
			expect(db2.get("users", "u1")?.doc).toEqual({ name: "Ada", score: 10 });
			await db2.close();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
`;

const README_MD = `# Embedded Event-Sourced Mini-DB

Diagnose and fix all bugs and implement the missing cross-subsystem features across the 13 modules in \`src/\` so crash recovery, MVCC snapshot isolation, composite index query planning, keyset cursor pagination, atomic batch writes, idempotent HTTP routing, and graceful rate-limited draining work together cleanly.

## Public API (\`src/index.ts\`)

Preserve all public exports from \`src/index.ts\`. Tests interact primarily through \`MiniDb\`, \`crc32\`, \`encodeFrame\`, \`decodeFrames\`, \`ConflictError\`, \`InvalidCursorError\`, and \`ValidationError\`.

## Specification

### 1. CRC32 & Segmented WAL Crash Recovery (\`src/crc.ts\`, \`src/wal.ts\`)
- \`crc32(data)\` MUST compute standard full 32-bit unsigned IEEE CRC32 (\`>>> 0\`, polynomial \`0xedb88320\`).
- Segment filenames MUST zero-pad segment numbers (e.g., \`seg-000001.wal\`, \`seg-000010.wal\`) and \`openAndReplay()\` MUST sort existing segments numerically (\`seg-2\` / \`seg-000002\` before \`seg-10\` / \`seg-000010\`) while remaining backward-compatible with unpadded legacy segment names.
- On \`openAndReplay()\`, if any WAL segment contains a torn or CRC-invalid tail frame, replay MUST stop cleanly at the last valid frame AND **truncate that segment file on disk to \`validBytes\`** so subsequent appends remain valid and durable across future reopens.

### 2. Snapshot-Aware WAL Compaction (\`src/compactor.ts\`)
- \`compact()\` may rotate a non-empty active segment into a closed segment.
- Compaction MUST respect open MVCC snapshots: let \`pinnedSeq = mvcc.minActiveReadSeq()\`. Only segments whose \`maxSeq < pinnedSeq\` (or all closed segments when \`pinnedSeq === null\`) may be folded into \`checkpoint.json\` and unlinked from disk.
- Write \`checkpoint.json\` atomically (write temp file + rename) and persist \`checkpointSeq\` alongside committed live entries up to \`cutoffSeq\` so deleted keys whose mutations are included in \`<= cutoffSeq\` never resurrect when reopening after old segments are removed.
- Persist index definitions (e.g., in \`indexes.json\`) so \`MiniDb.open(dir)\` restores declared indexes and rebuilds them automatically after replay.

### 3. MVCC Snapshot Isolation, OCC Conflicts & GC (\`src/mvcc.ts\`)
- \`getAt(col, key, readSeq, txId)\` and \`scanAt(readSeq, col)\` MUST return the latest committed version with \`version.seq <= targetSeq\` (not the newest global version). Inside a transaction \`txId\`, uncommitted writes staged by \`txId\` are visible to \`txId\`, while committed reads still see \`tx.readSeq\`.
- \`commitTx(txId)\` MUST detect **write-write conflicts**: if any key staged (put or deleted) by \`txId\` has a committed version with \`version.seq > tx.readSeq\`, throw \`ConflictError\` WITHOUT bumping \`seq\`, mutating committed versions, appending to WAL, or closing invalid state (clean up active tx cleanly so no leaked pin remains!).
- \`vacuum()\` MUST preserve historical versions needed by every open transaction (\`readSeq\`) in addition to the latest committed version. Versions no longer visible to \`currentSeq\` or any active \`readSeq\` are pruned (and keys whose sole remaining anchor is a tombstone at \`<= minNeededSeq\` are removed).

### 4. Composite Indexes, Planner, \`txQuery\`, & Keyset Cursor Pagination (\`src/index-store.ts\`, \`src/planner.ts\`, \`src/executor.ts\`, \`src/db.ts\`)
- \`compareScalars(a, b)\` MUST compare numbers numerically (\`9 < 10\`), booleans (\`false < true\`), strings lexicographically, and \`null\`/\`undefined\` before non-null values (type tag order: \`null < boolean < number < string\`).
- Index buckets MUST stay strictly in sync with committed mutations (\`put\`, \`delete\`, \`batch\`) — no stale keys after overwrites or deletes.
- \`planQuery\` selects the best index covering the longest filter prefix (\`eq\` clauses followed optionally by range clauses on the next index column) while returning \`{ strategy: "index" | "scan", indexName?, matchedPrefixFields }\`.
- \`executeQuery\` MUST apply **all** \`where\` predicates (including non-indexed residual clauses), sort deterministically by \`orderBy\` tie-broken by \`key\` ascending, support \`readSeq\` snapshot execution, and implement tamper-evident **keyset cursor pagination**:
  - When \`rows\` exceed \`limit\`, return \`limit\` rows and a non-null base64url \`nextCursor\` signed with CRC32 carrying \`{ col, readSeq, qHash, lastSortVals, lastKey }\`.
  - Subsequent page calls with \`cursor\` MUST resume strictly *after* \`(lastSortVals, lastKey)\` on the cursor's \`readSeq\` with zero duplicates or skips even under concurrent writes.
  - Malformed, tampered, wrong-collection, or mismatched-query (\`where\`/\`orderBy\` changed) cursors MUST throw \`InvalidCursorError\`.
- \`db.txQuery(txId, col, spec)\`: executes full filtered, sorted, keyset-paginated queries against \`txId\`'s snapshot (\`tx.readSeq\`) overlaid with \`txId\`'s own uncommitted \`staged\` puts & deletes (hiding uncommitted writes from other transactions and \`db.query\`). May return \`{ strategy: "scan", matchedPrefixFields: [] }\`.

### 5. Atomic \`batch()\`, \`ifSeq\`, In-Flight Idempotency, Rate Gate & HTTP Gateway (\`src/db.ts\`, \`src/idempotency.ts\`, \`src/rate-gate.ts\`, \`src/gateway.ts\`)
- \`db.batch(col, ops)\`: validate non-empty ops (every \`put\` must include a plain object \`doc\`, every op needs non-empty \`key\`; optional \`ifSeq\` must be a non-negative integer; throw \`ValidationError\` on invalid input). When any op sets \`ifSeq\`, check against the current committed \`seq\` of that key (\`0\` means must not currently exist); if any precondition fails, abort and throw \`ConflictError\` atomically without committing any op, writing WAL, or bumping \`seq\`.
- \`IdempotencyStore\`: scope keys by \`(method, path, idempotencyKey)\` with deterministic canonical JSON hashing of the request body and TTL expiration via injected \`now()\`. Must also deduplicate **concurrent in-flight** requests sharing the same \`(method, path, Idempotency-Key)\`: identical parallel payloads await the single active execution and receive its replayed response (\`"x-idempotent-replay": "true"\`); a conflicting payload while active (or cached) returns \`409\` (\`{ error: "idempotency_payload_mismatch" }\`).
- \`RateGate\`: enforces token bucket (\`429\` with \`{ error: "rate_limited", retryAfterMs }\`), concurrency limit + draining gate (\`503\` with \`{ error: "service_unavailable" }\`), ALWAYS decrements \`inflight\` in \`finally\` even when handlers throw, and \`drain()\` marks \`draining = true\` immediately and resolves ONLY after all in-flight handlers settle.
- \`HttpGateway.handle(req)\` runs through \`RateGate\` and exposes:
  - \`POST /docs/:col\` (\`{ key, doc }\`) -> \`201\` (new) or \`200\` (overwrite) with \`{ seq, col, key, created }\`
  - \`GET /docs/:col/:key\` (optional \`?readSeq=\`) -> \`200\` with \`RecordRow\`, or \`404\`
  - \`DELETE /docs/:col/:key\` -> \`200\` with \`{ seq, col, key, deleted }\`
  - \`POST /batch/:col\` (\`{ ops }\`) -> \`200\` with \`{ seq, col, count }\`, \`400\` on \`ValidationError\`, \`409\` on \`ConflictError\`
  - \`POST /query/:col\` (\`QuerySpec\`) -> \`200\` with \`QueryPage\`, \`400\` on \`InvalidCursorError\`
  - \`POST /compact\` -> \`200\` with \`{ removedSegments, checkpointSeq }\`
  - \`GET /stats\` -> \`200\` with \`DbStats\`
  - Supports \`Idempotency-Key\` header (case-insensitive) on \`POST /docs/:col\`, \`DELETE /docs/:col/:key\`, and \`POST /batch/:col\`.
`;

// ---------------- Reference Implementation ----------------

const REFERENCE_CRC = `import type { WalFrame } from "./types.ts";

const MAGIC = Buffer.from("PDB1", "ascii");

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let k = 0; k < 8; k++) {
			c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c >>> 0;
	}
	return table;
})();

export function crc32(data: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < data.length; i++) {
		crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

export function encodeFrame(frame: WalFrame): Buffer {
	const payload = Buffer.from(JSON.stringify(frame), "utf8");
	const buf = Buffer.allocUnsafe(12 + payload.length);
	MAGIC.copy(buf, 0);
	buf.writeUInt32BE(payload.length, 4);
	payload.copy(buf, 8);
	buf.writeUInt32BE(crc32(payload), 8 + payload.length);
	return buf;
}

export interface DecodedStream {
	frames: WalFrame[];
	validBytes: number;
	hadTornTail: boolean;
}

export function decodeFrames(buf: Buffer): DecodedStream {
	const frames: WalFrame[] = [];
	let offset = 0;
	let hadTornTail = false;
	while (offset + 12 <= buf.length) {
		if (!buf.subarray(offset, offset + 4).equals(MAGIC)) {
			hadTornTail = true;
			break;
		}
		const len = buf.readUInt32BE(offset + 4);
		if (offset + 12 + len > buf.length) {
			hadTornTail = true;
			break;
		}
		const payload = buf.subarray(offset + 8, offset + 8 + len);
		const storedCrc = buf.readUInt32BE(offset + 8 + len);
		if (crc32(payload) !== storedCrc) {
			hadTornTail = true;
			break;
		}
		let parsed: WalFrame;
		try {
			parsed = JSON.parse(payload.toString("utf8")) as WalFrame;
		} catch {
			hadTornTail = true;
			break;
		}
		frames.push(parsed);
		offset += 12 + len;
	}
	if (offset < buf.length) hadTornTail = true;
	return { frames, validBytes: offset, hadTornTail };
}
`;

const REFERENCE_WAL = `import {
	appendFileSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	truncateSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { decodeFrames, encodeFrame } from "./crc.ts";
import type { WalFrame } from "./types.ts";

export interface SegmentMeta {
	name: string;
	num: number;
	path: string;
	bytes: number;
	minSeq: number;
	maxSeq: number;
	active: boolean;
}

export class SegmentedWal {
	private dir: string;
	private maxBytes: number;
	private segments: SegmentMeta[] = [];

	constructor(dir: string, maxBytes = 4096) {
		this.dir = dir;
		this.maxBytes = maxBytes;
		mkdirSync(this.dir, { recursive: true });
	}

	private formatSegName(num: number): string {
		return \`seg-\${String(num).padStart(6, "0")}.wal\`;
	}

	openAndReplay(): WalFrame[] {
		const files = readdirSync(this.dir)
			.map((name) => {
				const m = /^seg-(\\d+)\\.wal$/.exec(name);
				return m ? { name, num: Number(m[1]) } : null;
			})
			.filter((x): x is { name: string; num: number } => x !== null)
			.sort((a, b) => a.num - b.num);

		const allFrames: WalFrame[] = [];
		this.segments = [];
		for (const f of files) {
			const path = join(this.dir, f.name);
			const buf = readFileSync(path);
			const decoded = decodeFrames(buf);
			if (decoded.hadTornTail) {
				truncateSync(path, decoded.validBytes);
			}
			let minSeq = Infinity;
			let maxSeq = -Infinity;
			for (const fr of decoded.frames) {
				if (fr.seq < minSeq) minSeq = fr.seq;
				if (fr.seq > maxSeq) maxSeq = fr.seq;
				allFrames.push(fr);
			}
			this.segments.push({
				name: f.name,
				num: f.num,
				path,
				bytes: decoded.validBytes,
				minSeq: decoded.frames.length ? minSeq : 0,
				maxSeq: decoded.frames.length ? maxSeq : 0,
				active: false,
			});
		}
		if (this.segments.length === 0) {
			const name = this.formatSegName(1);
			const path = join(this.dir, name);
			writeFileSync(path, Buffer.alloc(0));
			this.segments.push({ name, num: 1, path, bytes: 0, minSeq: 0, maxSeq: 0, active: true });
		} else {
			this.segments[this.segments.length - 1]!.active = true;
		}
		return allFrames;
	}

	append(frame: WalFrame): void {
		let active = this.segments[this.segments.length - 1]!;
		const encoded = encodeFrame(frame);
		if (active.bytes > 0 && active.bytes + encoded.length > this.maxBytes) {
			active = this.rotate();
		}
		appendFileSync(active.path, encoded);
		active.bytes += encoded.length;
		if (active.minSeq === 0 || frame.seq < active.minSeq) active.minSeq = frame.seq;
		if (frame.seq > active.maxSeq) active.maxSeq = frame.seq;
	}

	rotate(): SegmentMeta {
		const prev = this.segments[this.segments.length - 1];
		if (prev) prev.active = false;
		const nextNum = (prev?.num ?? 0) + 1;
		const name = this.formatSegName(nextNum);
		const path = join(this.dir, name);
		writeFileSync(path, Buffer.alloc(0));
		const meta: SegmentMeta = {
			name,
			num: nextNum,
			path,
			bytes: 0,
			minSeq: 0,
			maxSeq: 0,
			active: true,
		};
		this.segments.push(meta);
		return meta;
	}

	getSegments(): SegmentMeta[] {
		return this.segments.map((s) => ({ ...s, bytes: statSync(s.path).size }));
	}

	removeSegment(name: string): void {
		const idx = this.segments.findIndex((s) => s.name === name);
		if (idx === -1) return;
		const seg = this.segments[idx]!;
		if (seg.active) return;
		unlinkSync(seg.path);
		this.segments.splice(idx, 1);
	}
}
`;

const REFERENCE_COMPACTOR = `import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MvccStore } from "./mvcc.ts";
import type { DocObject } from "./types.ts";
import type { SegmentedWal } from "./wal.ts";

export interface CheckpointEntry {
	col: string;
	key: string;
	seq: number;
	doc: DocObject;
}

export interface CheckpointFile {
	checkpointSeq: number;
	entries: CheckpointEntry[];
}

export class WalCompactor {
	private checkpointPath: string;
	private dataDir: string;
	checkpointSeq = 0;

	constructor(dataDir: string) {
		this.dataDir = dataDir;
		this.checkpointPath = join(dataDir, "checkpoint.json");
	}

	loadCheckpoint(): CheckpointFile | null {
		if (!existsSync(this.checkpointPath)) return null;
		const data = JSON.parse(readFileSync(this.checkpointPath, "utf8")) as CheckpointFile;
		this.checkpointSeq = data.checkpointSeq;
		return data;
	}

	compact(wal: SegmentedWal, mvcc: MvccStore): { removedSegments: number; checkpointSeq: number } {
		const active = wal.getSegments().find((s) => s.active);
		if (active && active.bytes > 0) {
			wal.rotate();
		}
		const pinned = mvcc.minActiveReadSeq();
		const closed = wal.getSegments().filter((s) => !s.active);
		const eligible = closed.filter((s) => {
			if (s.bytes === 0 || s.maxSeq === 0) return true;
			return pinned === null || s.maxSeq < pinned;
		});
		if (eligible.length === 0) {
			return { removedSegments: 0, checkpointSeq: this.checkpointSeq };
		}
		const maxEligibleSeq = eligible.reduce((m, s) => (s.maxSeq > m ? s.maxSeq : m), this.checkpointSeq);
		const cutoffSeq = maxEligibleSeq > this.checkpointSeq ? maxEligibleSeq : this.checkpointSeq;
		if (cutoffSeq > this.checkpointSeq) {
			const rows = mvcc.scanAt(cutoffSeq);
			const file: CheckpointFile = {
				checkpointSeq: cutoffSeq,
				entries: rows.map((r) => ({ col: r.col, key: r.key, seq: r.seq, doc: r.doc })),
			};
			const tmpPath = join(this.dataDir, \`checkpoint.json.tmp.\${process.pid}\`);
			writeFileSync(tmpPath, JSON.stringify(file));
			renameSync(tmpPath, this.checkpointPath);
			this.checkpointSeq = cutoffSeq;
		}
		let removed = 0;
		for (const seg of eligible) {
			wal.removeSegment(seg.name);
			removed++;
		}
		return { removedSegments: removed, checkpointSeq: this.checkpointSeq };
	}
}
`;

const REFERENCE_MVCC = `import { ConflictError, type DocObject, type RecordRow, type VersionedEntry, type WalTxOp } from "./types.ts";

export interface ActiveTx {
	id: number;
	readSeq: number;
	staged: Map<string, { col: string; key: string; doc: DocObject | null }>;
}

function compositeKey(col: string, key: string): string {
	return \`\${col}\\0\${key}\`;
}

export class MvccStore {
	private seq = 0;
	private nextTxId = 1;
	private versions = new Map<string, VersionedEntry[]>();
	private activeTxs = new Map<number, ActiveTx>();

	currentSeq(): number {
		return this.seq;
	}

	setBootSeq(seq: number): void {
		if (seq > this.seq) this.seq = seq;
	}

	loadBootEntry(col: string, key: string, seq: number, doc: DocObject | null, deleted = false): void {
		const ck = compositeKey(col, key);
		const list = this.versions.get(ck) ?? [];
		list.push({ seq, deleted, doc: doc ? structuredClone(doc) : null });
		list.sort((a, b) => a.seq - b.seq);
		this.versions.set(ck, list);
		if (seq > this.seq) this.seq = seq;
	}

	applyCommittedFrame(seq: number, ops: WalTxOp[]): void {
		for (const op of ops) {
			this.loadBootEntry(op.col, op.key, seq, op.doc, op.doc === null);
		}
		if (seq > this.seq) this.seq = seq;
	}

	beginTx(): ActiveTx {
		const tx: ActiveTx = {
			id: this.nextTxId++,
			readSeq: this.seq,
			staged: new Map(),
		};
		this.activeTxs.set(tx.id, tx);
		return tx;
	}

	stagePut(txId: number, col: string, key: string, doc: DocObject): void {
		const tx = this.activeTxs.get(txId);
		if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
		tx.staged.set(compositeKey(col, key), { col, key, doc: structuredClone(doc) });
	}

	stageDelete(txId: number, col: string, key: string): void {
		const tx = this.activeTxs.get(txId);
		if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
		tx.staged.set(compositeKey(col, key), { col, key, doc: null });
	}

	getAt(col: string, key: string, readSeq?: number, txId?: number): RecordRow | null {
		const ck = compositeKey(col, key);
		let targetSeq = readSeq ?? this.seq;
		if (txId !== undefined) {
			const tx = this.activeTxs.get(txId);
			if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
			if (tx.staged.has(ck)) {
				const st = tx.staged.get(ck)!;
				return st.doc ? { col, key, seq: tx.readSeq, doc: structuredClone(st.doc) } : null;
			}
			targetSeq = readSeq ?? tx.readSeq;
		}
		const list = this.versions.get(ck);
		if (!list || list.length === 0) return null;
		let chosen: VersionedEntry | null = null;
		for (let i = list.length - 1; i >= 0; i--) {
			const v = list[i]!;
			if (v.seq <= targetSeq) {
				chosen = v;
				break;
			}
		}
		if (!chosen || chosen.deleted || !chosen.doc) return null;
		return { col, key, seq: chosen.seq, doc: structuredClone(chosen.doc) };
	}

	scanAt(readSeq?: number, colFilter?: string): RecordRow[] {
		const targetSeq = readSeq ?? this.seq;
		const rows: RecordRow[] = [];
		for (const ck of this.versions.keys()) {
			const idx = ck.indexOf("\\0");
			const col = ck.slice(0, idx);
			const key = ck.slice(idx + 1);
			if (colFilter && col !== colFilter) continue;
			const row = this.getAt(col, key, targetSeq);
			if (row) rows.push(row);
		}
		return rows;
	}

	getTxReadSeq(txId: number): number {
		const tx = this.activeTxs.get(txId);
		if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
		return tx.readSeq;
	}

	scanTxView(txId: number, colFilter?: string): { readSeq: number; rows: RecordRow[] } {
		const tx = this.activeTxs.get(txId);
		if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
		const byKey = new Map<string, RecordRow>();
		for (const row of this.scanAt(tx.readSeq, colFilter)) {
			byKey.set(compositeKey(row.col, row.key), row);
		}
		for (const [ck, st] of tx.staged) {
			if (colFilter && st.col !== colFilter) continue;
			if (st.doc === null) {
				byKey.delete(ck);
			} else {
				byKey.set(ck, {
					col: st.col,
					key: st.key,
					seq: tx.readSeq,
					doc: structuredClone(st.doc),
				});
			}
		}
		return { readSeq: tx.readSeq, rows: [...byKey.values()] };
	}

	commitTx(txId: number): { seq: number; ops: WalTxOp[] } {
		const tx = this.activeTxs.get(txId);
		if (!tx) throw new Error(\`Unknown tx: \${txId}\`);
		try {
			for (const [ck, item] of tx.staged) {
				const list = this.versions.get(ck);
				const latest = list && list.length > 0 ? list[list.length - 1]! : null;
				if (latest && latest.seq > tx.readSeq) {
					throw new ConflictError(\`Write-write conflict on \${item.col}/\${item.key}\`);
				}
			}
			const nextSeq = ++this.seq;
			const ops: WalTxOp[] = [];
			for (const item of tx.staged.values()) {
				this.loadBootEntry(item.col, item.key, nextSeq, item.doc, item.doc === null);
				ops.push({ col: item.col, key: item.key, doc: item.doc });
			}
			return { seq: nextSeq, ops };
		} finally {
			this.activeTxs.delete(txId);
		}
	}

	abortTx(txId: number): void {
		this.activeTxs.delete(txId);
	}

	minActiveReadSeq(): number | null {
		if (this.activeTxs.size === 0) return null;
		let min = Infinity;
		for (const tx of this.activeTxs.values()) {
			if (tx.readSeq < min) min = tx.readSeq;
		}
		return min;
	}

	activeTxCount(): number {
		return this.activeTxs.size;
	}

	liveVersionCount(): number {
		let total = 0;
		for (const list of this.versions.values()) total += list.length;
		return total;
	}

	vacuum(): number {
		const anchors = [this.seq];
		for (const tx of this.activeTxs.values()) anchors.push(tx.readSeq);
		let pruned = 0;
		for (const [ck, list] of this.versions) {
			const keepSeqs = new Set<number>();
			for (const anchor of anchors) {
				for (let i = list.length - 1; i >= 0; i--) {
					if (list[i]!.seq <= anchor) {
						keepSeqs.add(list[i]!.seq);
						break;
					}
				}
			}
			const kept = list.filter((v) => keepSeqs.has(v.seq));
			pruned += list.length - kept.length;
			if (kept.length === 0 || (kept.length === 1 && kept[0]!.deleted)) {
				if (kept.length === 1 && kept[0]!.deleted) pruned += 1;
				this.versions.delete(ck);
			} else {
				this.versions.set(ck, kept);
			}
		}
		return pruned;
	}
}
`;

const REFERENCE_INDEX_STORE = `import type { DocObject, FilterClause, ScalarValue } from "./types.ts";

export interface IndexDef {
	col: string;
	name: string;
	fields: string[];
}

function typeRank(v: ScalarValue): number {
	if (v === null || v === undefined) return 0;
	if (typeof v === "boolean") return 1;
	if (typeof v === "number") return 2;
	return 3;
}

export function compareScalars(a: ScalarValue, b: ScalarValue): number {
	const ra = typeRank(a);
	const rb = typeRank(b);
	if (ra !== rb) return ra < rb ? -1 : 1;
	if (ra === 0) return 0;
	if (ra === 1) return a === b ? 0 : a === false ? -1 : 1;
	if (ra === 2) {
		const na = a as number;
		const nb = b as number;
		return na < nb ? -1 : na > nb ? 1 : 0;
	}
	const sa = a as string;
	const sb = b as string;
	return sa < sb ? -1 : sa > sb ? 1 : 0;
}

export function extractField(doc: DocObject, field: string): ScalarValue {
	const v = doc[field];
	if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
	return null;
}

interface IndexEntry {
	key: string;
	tuple: ScalarValue[];
	doc: DocObject;
}

export class IndexStore {
	private defs = new Map<string, IndexDef[]>();
	private entries = new Map<string, IndexEntry[]>();

	defineIndex(def: IndexDef): void {
		const list = this.defs.get(def.col) ?? [];
		if (!list.some((d) => d.name === def.name)) {
			list.push({ col: def.col, name: def.name, fields: [...def.fields] });
			this.defs.set(def.col, list);
			this.entries.set(\`\${def.col}\\0\${def.name}\`, []);
		}
	}

	getIndexes(col: string): IndexDef[] {
		return this.defs.get(col) ?? [];
	}

	getAllDefs(): IndexDef[] {
		const all: IndexDef[] = [];
		for (const list of this.defs.values()) all.push(...list);
		return all;
	}

	private makeEntry(def: IndexDef, key: string, doc: DocObject): IndexEntry {
		return {
			key,
			tuple: def.fields.map((f) => extractField(doc, f)),
			doc: structuredClone(doc),
		};
	}

	private compareEntry(a: IndexEntry, b: IndexEntry): number {
		for (let i = 0; i < a.tuple.length; i++) {
			const c = compareScalars(a.tuple[i] ?? null, b.tuple[i] ?? null);
			if (c !== 0) return c;
		}
		return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
	}

	rebuildCollection(col: string, rows: Array<{ key: string; doc: DocObject }>): void {
		for (const def of this.getIndexes(col)) {
			const arr = rows.map((r) => this.makeEntry(def, r.key, r.doc));
			arr.sort((a, b) => this.compareEntry(a, b));
			this.entries.set(\`\${col}\\0\${def.name}\`, arr);
		}
	}

	onCommit(col: string, key: string, newDoc: DocObject | null): void {
		for (const def of this.getIndexes(col)) {
			const bucketKey = \`\${col}\\0\${def.name}\`;
			const arr = this.entries.get(bucketKey) ?? [];
			const existingIdx = arr.findIndex((e) => e.key === key);
			if (existingIdx !== -1) arr.splice(existingIdx, 1);
			if (newDoc) {
				arr.push(this.makeEntry(def, key, newDoc));
				arr.sort((a, b) => this.compareEntry(a, b));
			}
			this.entries.set(bucketKey, arr);
		}
	}

	lookupCandidates(col: string, indexName: string, clauses: FilterClause[]): Array<{ key: string; doc: DocObject }> {
		const def = this.getIndexes(col).find((d) => d.name === indexName);
		const arr = this.entries.get(\`\${col}\\0\${indexName}\`);
		if (!def || !arr) return [];
		const out: Array<{ key: string; doc: DocObject }> = [];
		for (const entry of arr) {
			let ok = true;
			for (let i = 0; i < def.fields.length; i++) {
				const field = def.fields[i]!;
				const val = entry.tuple[i] ?? null;
				for (const c of clauses) {
					if (c.field !== field) continue;
					if (val === null) {
						ok = false;
						break;
					}
					const cmp = compareScalars(val, c.value);
					if (
						(c.op === "eq" && cmp !== 0) ||
						(c.op === "gt" && !(cmp > 0)) ||
						(c.op === "gte" && !(cmp >= 0)) ||
						(c.op === "lt" && !(cmp < 0)) ||
						(c.op === "lte" && !(cmp <= 0))
					) {
						ok = false;
						break;
					}
				}
				if (!ok) break;
			}
			if (ok) out.push({ key: entry.key, doc: structuredClone(entry.doc) });
		}
		return out;
	}
}
`;

const REFERENCE_PLANNER = `import type { IndexDef } from "./index-store.ts";
import type { QueryPlan, QuerySpec } from "./types.ts";

export function planQuery(indexes: IndexDef[], spec: QuerySpec): QueryPlan {
	const where = spec.where ?? [];
	let best: { def: IndexDef; prefix: string[] } | null = null;
	for (const idx of indexes) {
		const matched: string[] = [];
		for (const field of idx.fields) {
			const hasEq = where.some((c) => c.field === field && c.op === "eq");
			if (hasEq) {
				matched.push(field);
				continue;
			}
			const hasRange = where.some((c) => c.field === field && c.op !== "eq");
			if (hasRange) {
				matched.push(field);
			}
			break;
		}
		if (matched.length > 0 && (!best || matched.length > best.prefix.length)) {
			best = { def: idx, prefix: matched };
		}
	}
	if (best) {
		return { strategy: "index", indexName: best.def.name, matchedPrefixFields: best.prefix };
	}
	return { strategy: "scan", matchedPrefixFields: [] };
}
`;

const REFERENCE_EXECUTOR = `import { crc32 } from "./crc.ts";
import { compareScalars, extractField, type IndexStore } from "./index-store.ts";
import type { MvccStore } from "./mvcc.ts";
import { planQuery } from "./planner.ts";
import {
	InvalidCursorError,
	type FilterClause,
	type QueryPage,
	type QuerySpec,
	type RecordRow,
	type ScalarValue,
	type SortField,
} from "./types.ts";

export function matchesClause(row: RecordRow, clause: FilterClause): boolean {
	const val = extractField(row.doc, clause.field);
	if (val === null) return false;
	const cmp = compareScalars(val, clause.value);
	switch (clause.op) {
		case "eq":
			return cmp === 0;
		case "gt":
			return cmp > 0;
		case "gte":
			return cmp >= 0;
		case "lt":
			return cmp < 0;
		case "lte":
			return cmp <= 0;
	}
}

interface CursorPayload {
	col: string;
	readSeq: number;
	qHash: string;
	lastSortVals: ScalarValue[];
	lastKey: string;
	sig: number;
}

function querySignature(spec: QuerySpec): string {
	const where = [...(spec.where ?? [])]
		.map((c) => ({ field: c.field, op: c.op, value: c.value }))
		.sort((a, b) => \`\${a.field}:\${a.op}\`.localeCompare(\`\${b.field}:\${b.op}\`));
	const orderBy = (spec.orderBy ?? []).map((s) => ({ field: s.field, dir: s.dir }));
	return crc32(Buffer.from(JSON.stringify({ where, orderBy }), "utf8")).toString(16);
}

function cursorChecksum(p: Omit<CursorPayload, "sig">): number {
	return crc32(Buffer.from(JSON.stringify(p), "utf8"));
}

function encodeCursor(p: Omit<CursorPayload, "sig">): string {
	const full: CursorPayload = { ...p, sig: cursorChecksum(p) };
	return Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
}

function decodeCursor(raw: string, col: string, expectedHash: string): CursorPayload {
	if (!raw || Buffer.from(raw, "base64url").toString("base64url") !== raw) {
		throw new InvalidCursorError("Non-canonical cursor encoding");
	}
	let parsed: unknown;
	try {
		const json = Buffer.from(raw, "base64url").toString("utf8");
		parsed = JSON.parse(json);
	} catch {
		throw new InvalidCursorError("Malformed cursor encoding");
	}
	if (
		typeof parsed !== "object" ||
		parsed === null ||
		typeof (parsed as CursorPayload).col !== "string" ||
		typeof (parsed as CursorPayload).readSeq !== "number" ||
		typeof (parsed as CursorPayload).qHash !== "string" ||
		!Array.isArray((parsed as CursorPayload).lastSortVals) ||
		typeof (parsed as CursorPayload).lastKey !== "string" ||
		typeof (parsed as CursorPayload).sig !== "number"
	) {
		throw new InvalidCursorError("Invalid cursor structure");
	}
	const c = parsed as CursorPayload;
	const expectedSig = cursorChecksum({
		col: c.col,
		readSeq: c.readSeq,
		qHash: c.qHash,
		lastSortVals: c.lastSortVals,
		lastKey: c.lastKey,
	});
	if (c.sig !== expectedSig) {
		throw new InvalidCursorError("Cursor signature mismatch");
	}
	if (c.col !== col) {
		throw new InvalidCursorError("Cursor collection mismatch");
	}
	if (c.qHash !== expectedHash) {
		throw new InvalidCursorError("Cursor query shape mismatch");
	}
	return c;
}

function sortTuple(row: RecordRow, orderBy: SortField[]): ScalarValue[] {
	return orderBy.map((s) => extractField(row.doc, s.field));
}

function compareRows(a: RecordRow, b: RecordRow, orderBy: SortField[]): number {
	for (const s of orderBy) {
		const va = extractField(a.doc, s.field);
		const vb = extractField(b.doc, s.field);
		const c = compareScalars(va, vb);
		if (c !== 0) return s.dir === "desc" ? -c : c;
	}
	return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

function isStrictlyAfterCursor(row: RecordRow, cursor: CursorPayload, orderBy: SortField[]): boolean {
	if (cursor.lastSortVals.length !== orderBy.length) {
		throw new InvalidCursorError("Cursor sort arity mismatch");
	}
	for (let i = 0; i < orderBy.length; i++) {
		const s = orderBy[i]!;
		const rowVal = extractField(row.doc, s.field);
		const curVal = cursor.lastSortVals[i] ?? null;
		const cmp = compareScalars(rowVal, curVal);
		if (cmp !== 0) {
			return s.dir === "desc" ? cmp < 0 : cmp > 0;
		}
	}
	return row.key > cursor.lastKey;
}

export function executeQuery(
	mvcc: MvccStore,
	indexStore: IndexStore,
	col: string,
	spec: QuerySpec,
): QueryPage {
	const qHash = querySignature(spec);
	const decoded = spec.cursor ? decodeCursor(spec.cursor, col, qHash) : null;
	if (decoded && spec.readSeq !== undefined && spec.readSeq !== decoded.readSeq) {
		throw new InvalidCursorError("Cursor readSeq mismatch");
	}
	const readSeq = decoded ? decoded.readSeq : (spec.readSeq ?? mvcc.currentSeq());
	const plan = planQuery(indexStore.getIndexes(col), spec);
	const where = spec.where ?? [];
	const orderBy = spec.orderBy ?? [];

	let baseRows: RecordRow[];
	if (plan.strategy === "index" && plan.indexName && readSeq === mvcc.currentSeq()) {
		const candidates = indexStore.lookupCandidates(col, plan.indexName, where);
		baseRows = candidates.map((c) => {
			const snap = mvcc.getAt(col, c.key, readSeq);
			return snap ?? { col, key: c.key, seq: readSeq, doc: c.doc };
		});
	} else {
		baseRows = mvcc.scanAt(readSeq, col);
	}

	const filtered = baseRows.filter((r) => where.every((c) => matchesClause(r, c)));
	filtered.sort((a, b) => compareRows(a, b, orderBy));

	const afterCursor = decoded
		? filtered.filter((r) => isStrictlyAfterCursor(r, decoded, orderBy))
		: filtered;

	const limit = Math.max(1, spec.limit ?? 50);
	const pageRows = afterCursor.slice(0, limit);
	let nextCursor: string | null = null;
	if (afterCursor.length > limit && pageRows.length > 0) {
		const last = pageRows[pageRows.length - 1]!;
		nextCursor = encodeCursor({
			col,
			readSeq,
			qHash,
			lastSortVals: sortTuple(last, orderBy),
			lastKey: last.key,
		});
	}

	return {
		rows: pageRows,
		nextCursor,
		readSeq,
		plan,
	};
}

export function executeTxQuery(
	mvcc: MvccStore,
	_indexStore: IndexStore,
	col: string,
	txId: number,
	spec: QuerySpec,
): QueryPage {
	const qHash = querySignature(spec);
	const decoded = spec.cursor ? decodeCursor(spec.cursor, col, qHash) : null;
	const { readSeq, rows: baseRows } = mvcc.scanTxView(txId, col);
	if (decoded && decoded.readSeq !== readSeq) {
		throw new InvalidCursorError("Cursor readSeq mismatch");
	}
	const where = spec.where ?? [];
	const orderBy = spec.orderBy ?? [];
	const filtered = baseRows.filter((r) => where.every((c) => matchesClause(r, c)));
	filtered.sort((a, b) => compareRows(a, b, orderBy));
	const afterCursor = decoded
		? filtered.filter((r) => isStrictlyAfterCursor(r, decoded, orderBy))
		: filtered;
	const limit = Math.max(1, spec.limit ?? 50);
	const pageRows = afterCursor.slice(0, limit);
	let nextCursor: string | null = null;
	if (afterCursor.length > limit && pageRows.length > 0) {
		const last = pageRows[pageRows.length - 1]!;
		nextCursor = encodeCursor({
			col,
			readSeq,
			qHash,
			lastSortVals: sortTuple(last, orderBy),
			lastKey: last.key,
		});
	}
	return {
		rows: pageRows,
		nextCursor,
		readSeq,
		plan: { strategy: "scan", matchedPrefixFields: [] },
	};
}
`;

const REFERENCE_IDEMPOTENCY = `import { createHash } from "node:crypto";
import type { HttpResponse } from "./types.ts";

interface CachedEntry {
	payloadHash: string;
	expiresAt: number;
	response: HttpResponse;
}

interface InflightEntry {
	payloadHash: string;
	promise: Promise<HttpResponse>;
}

function canonicalJson(val: unknown): string {
	if (val === null || val === undefined) return "null";
	if (typeof val !== "object") return JSON.stringify(val);
	if (Array.isArray(val)) return \`[\${val.map(canonicalJson).join(",")}]\`;
	const keys = Object.keys(val as Record<string, unknown>).sort();
	const pairs = keys.map((k) => \`\${JSON.stringify(k)}:\${canonicalJson((val as Record<string, unknown>)[k])}\`);
	return \`{\${pairs.join(",")}}\`;
}

function hashPayload(method: string, path: string, body: unknown): string {
	const raw = \`\${method}\\n\${path}\\n\${canonicalJson(body)}\`;
	return createHash("sha256").update(raw).digest("hex");
}

export class IdempotencyStore {
	private cache = new Map<string, CachedEntry>();
	private inflight = new Map<string, InflightEntry>();
	private ttlMs: number;
	private now: () => number;

	constructor(ttlMs = 60_000, now: () => number = Date.now) {
		this.ttlMs = ttlMs;
		this.now = now;
	}

	private scopedKey(method: string, path: string, key: string): string {
		return \`\${method}\\0\${path}\\0\${key}\`;
	}

	private cloneReplay(response: HttpResponse): HttpResponse {
		return {
			status: response.status,
			headers: { ...(response.headers ?? {}), "x-idempotent-replay": "true" },
			body: structuredClone(response.body),
		};
	}

	check(
		method: string,
		path: string,
		key: string,
		body: unknown,
	): { kind: "miss" } | { kind: "replay"; response: HttpResponse } | { kind: "conflict" } {
		const sk = this.scopedKey(method, path, key);
		const hit = this.cache.get(sk);
		if (!hit) return { kind: "miss" };
		if (this.now() >= hit.expiresAt) {
			this.cache.delete(sk);
			return { kind: "miss" };
		}
		const ph = hashPayload(method, path, body);
		if (hit.payloadHash !== ph) {
			return { kind: "conflict" };
		}
		return { kind: "replay", response: this.cloneReplay(hit.response) };
	}

	save(method: string, path: string, key: string, body: unknown, response: HttpResponse): void {
		const sk = this.scopedKey(method, path, key);
		this.cache.set(sk, {
			payloadHash: hashPayload(method, path, body),
			expiresAt: this.now() + this.ttlMs,
			response: {
				status: response.status,
				headers: response.headers ? { ...response.headers } : undefined,
				body: structuredClone(response.body),
			},
		});
	}

	async execute(
		method: string,
		path: string,
		key: string,
		body: unknown,
		fn: () => Promise<HttpResponse>,
	): Promise<HttpResponse> {
		const checked = this.check(method, path, key, body);
		if (checked.kind === "replay") return checked.response;
		if (checked.kind === "conflict") {
			return { status: 409, body: { error: "idempotency_payload_mismatch" } };
		}
		const sk = this.scopedKey(method, path, key);
		const ph = hashPayload(method, path, body);
		const active = this.inflight.get(sk);
		if (active) {
			if (active.payloadHash !== ph) {
				return { status: 409, body: { error: "idempotency_payload_mismatch" } };
			}
			const res = await active.promise;
			return this.cloneReplay(res);
		}
		const promise = (async () => {
			const res = await fn();
			if (res.status < 500) {
				this.save(method, path, key, body, res);
			}
			return res;
		})();
		this.inflight.set(sk, { payloadHash: ph, promise });
		try {
			return await promise;
		} finally {
			this.inflight.delete(sk);
		}
	}
}
`;

const REFERENCE_RATE_GATE = `export class RateGate {
	private ratePerSec: number;
	private burst: number;
	private maxInflight: number;
	private now: () => number;
	private tokens: number;
	private lastRefill: number;
	private inflight = 0;
	private draining = false;
	private drainWaiters: Array<() => void> = [];

	constructor(opts?: { ratePerSec?: number; burst?: number; maxInflight?: number; now?: () => number }) {
		this.ratePerSec = opts?.ratePerSec ?? 100;
		this.burst = opts?.burst ?? 100;
		this.maxInflight = opts?.maxInflight ?? 32;
		this.now = opts?.now ?? Date.now;
		this.tokens = this.burst;
		this.lastRefill = this.now();
	}

	stats(): { inflight: number; draining: boolean } {
		return { inflight: this.inflight, draining: this.draining };
	}

	async run<T>(fn: () => Promise<T>): Promise<
		| { ok: true; value: T }
		| { ok: false; status: 429; retryAfterMs: number }
		| { ok: false; status: 503 }
	> {
		if (this.draining || this.inflight >= this.maxInflight) {
			return { ok: false, status: 503 };
		}
		const t = this.now();
		const elapsed = Math.max(0, (t - this.lastRefill) / 1000);
		this.tokens = Math.min(this.burst, this.tokens + elapsed * this.ratePerSec);
		this.lastRefill = t;
		if (this.tokens < 1) {
			const retryAfterMs = Math.max(1, Math.ceil(((1 - this.tokens) / this.ratePerSec) * 1000));
			return { ok: false, status: 429, retryAfterMs };
		}
		this.tokens -= 1;
		this.inflight++;
		try {
			const value = await fn();
			return { ok: true, value };
		} finally {
			this.inflight--;
			if (this.inflight === 0 && this.drainWaiters.length > 0) {
				const waiters = this.drainWaiters.splice(0);
				for (const w of waiters) w();
			}
		}
	}

	async drain(): Promise<void> {
		this.draining = true;
		if (this.inflight === 0) return;
		await new Promise<void>((resolve) => {
			this.drainWaiters.push(resolve);
		});
	}
}
`;

const REFERENCE_GATEWAY = `import type { MiniDb } from "./db.ts";
import {
	ConflictError,
	InvalidCursorError,
	ValidationError,
	type DocObject,
	type HttpRequest,
	type HttpResponse,
	type QuerySpec,
	type WriteOp,
} from "./types.ts";

function getHeader(headers: Record<string, string> | undefined, name: string): string | undefined {
	if (!headers) return undefined;
	const target = name.toLowerCase();
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === target) return v;
	}
	return undefined;
}

function isPlainObject(v: unknown): v is DocObject {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

export class HttpGateway {
	private db: MiniDb;

	constructor(db: MiniDb) {
		this.db = db;
	}

	async handle(req: HttpRequest): Promise<HttpResponse> {
		const gated = await this.db.getRateGate().run(() => this.dispatch(req));
		if (!gated.ok) {
			if (gated.status === 429) {
				return {
					status: 429,
					headers: { "retry-after": String(gated.retryAfterMs) },
					body: { error: "rate_limited", retryAfterMs: gated.retryAfterMs },
				};
			}
			return { status: 503, body: { error: "service_unavailable" } };
		}
		return gated.value;
	}

	private async dispatch(req: HttpRequest): Promise<HttpResponse> {
		const path = req.path.split("?")[0] ?? req.path;
		const segs = path.split("/").filter(Boolean);
		const idemKey = getHeader(req.headers, "idempotency-key");
		const idemStore = this.db.getIdempotencyStore();

		const isMutating =
			(req.method === "POST" && (segs[0] === "docs" || segs[0] === "batch")) ||
			(req.method === "DELETE" && segs[0] === "docs");

		if (isMutating && idemKey) {
			return idemStore.execute(req.method, path, idemKey, req.body ?? null, async () => {
				await Promise.resolve();
				return this.dispatchInner(req, path, segs);
			});
		}
		return this.dispatchInner(req, path, segs);
	}

	private async dispatchInner(req: HttpRequest, _path: string, segs: string[]): Promise<HttpResponse> {
		try {
			if (req.method === "GET" && segs[0] === "stats" && segs.length === 1) {
				return { status: 200, body: this.db.stats() };
			}
			if (req.method === "POST" && segs[0] === "compact" && segs.length === 1) {
				return { status: 200, body: this.db.compact() };
			}
			if (req.method === "POST" && segs[0] === "docs" && segs.length === 2) {
				const col = decodeURIComponent(segs[1]!);
				if (!isPlainObject(req.body)) {
					return { status: 400, body: { error: "invalid_body" } };
				}
				const key = req.body.key;
				const doc = req.body.doc;
				if (typeof key !== "string" || key.length === 0 || !isPlainObject(doc)) {
					return { status: 400, body: { error: "invalid_doc_payload" } };
				}
				const existed = this.db.get(col, key) !== null;
				const seq = this.db.put(col, key, doc);
				return { status: existed ? 200 : 201, body: { seq, col, key, created: !existed } };
			}
			if (req.method === "GET" && segs[0] === "docs" && segs.length === 3) {
				const col = decodeURIComponent(segs[1]!);
				const key = decodeURIComponent(segs[2]!);
				const readSeqRaw = req.query?.readSeq;
				const readSeq = readSeqRaw !== undefined ? Number(readSeqRaw) : undefined;
				if (readSeq !== undefined && !Number.isInteger(readSeq)) {
					return { status: 400, body: { error: "invalid_read_seq" } };
				}
				const row = this.db.get(col, key, readSeq);
				if (!row) return { status: 404, body: { error: "not_found" } };
				return { status: 200, body: row };
			}
			if (req.method === "DELETE" && segs[0] === "docs" && segs.length === 3) {
				const col = decodeURIComponent(segs[1]!);
				const key = decodeURIComponent(segs[2]!);
				const existed = this.db.get(col, key) !== null;
				const seq = this.db.del(col, key);
				return { status: 200, body: { seq, col, key, deleted: existed } };
			}
			if (req.method === "POST" && segs[0] === "batch" && segs.length === 2) {
				const col = decodeURIComponent(segs[1]!);
				if (!isPlainObject(req.body) || !Array.isArray(req.body.ops)) {
					return { status: 400, body: { error: "invalid_batch_body" } };
				}
				const ops = req.body.ops as WriteOp[];
				const seq = this.db.batch(col, ops);
				return { status: 200, body: { seq, col, count: ops.length } };
			}
			if (req.method === "POST" && segs[0] === "query" && segs.length === 2) {
				const col = decodeURIComponent(segs[1]!);
				const spec: QuerySpec = isPlainObject(req.body) ? (req.body as QuerySpec) : {};
				const page = this.db.query(col, spec);
				return { status: 200, body: page };
			}
			return { status: 404, body: { error: "route_not_found" } };
		} catch (err) {
			if (err instanceof ValidationError || err instanceof InvalidCursorError) {
				return { status: 400, body: { error: err.message } };
			}
			if (err instanceof ConflictError) {
				return { status: 409, body: { error: err.message } };
			}
			throw err;
		}
	}
}
`;

const REFERENCE_DB = `import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WalCompactor } from "./compactor.ts";
import { executeQuery, executeTxQuery } from "./executor.ts";
import { HttpGateway } from "./gateway.ts";
import { IdempotencyStore } from "./idempotency.ts";
import { type IndexDef, IndexStore } from "./index-store.ts";
import { MvccStore } from "./mvcc.ts";
import { RateGate } from "./rate-gate.ts";
import {
	ConflictError,
	ValidationError,
	type DbOptions,
	type DbStats,
	type DocObject,
	type HttpRequest,
	type HttpResponse,
	type QueryPage,
	type QuerySpec,
	type RecordRow,
	type WriteOp,
} from "./types.ts";
import { SegmentedWal } from "./wal.ts";

export class MiniDb {
	readonly dataDir: string;
	private wal: SegmentedWal;
	private compactor: WalCompactor;
	private mvcc = new MvccStore();
	private indexStore = new IndexStore();
	private idempotency: IdempotencyStore;
	private gate: RateGate;
	private gateway: HttpGateway;
	private indexesPath: string;

	private constructor(dataDir: string, opts?: DbOptions) {
		this.dataDir = dataDir;
		this.indexesPath = join(dataDir, "indexes.json");
		this.wal = new SegmentedWal(join(dataDir, "wal"), opts?.segmentMaxBytes);
		this.compactor = new WalCompactor(dataDir);
		this.idempotency = new IdempotencyStore(opts?.idempotencyTtlMs, opts?.now);
		this.gate = new RateGate({
			ratePerSec: opts?.ratePerSec,
			burst: opts?.burst,
			maxInflight: opts?.maxInflight,
			now: opts?.now,
		});
		this.gateway = new HttpGateway(this);
	}

	static async open(dataDir: string, opts?: DbOptions): Promise<MiniDb> {
		const db = new MiniDb(dataDir, opts);
		const cp = db.compactor.loadCheckpoint();
		if (cp) {
			for (const entry of cp.entries) {
				db.mvcc.loadBootEntry(entry.col, entry.key, entry.seq, entry.doc, false);
			}
			db.mvcc.setBootSeq(cp.checkpointSeq);
		}
		const frames = db.wal.openAndReplay();
		for (const f of frames) {
			if (!cp || f.seq > cp.checkpointSeq) {
				db.mvcc.applyCommittedFrame(f.seq, f.txOps);
			}
		}
		if (existsSync(db.indexesPath)) {
			const defs = JSON.parse(readFileSync(db.indexesPath, "utf8")) as IndexDef[];
			const cols = new Set<string>();
			for (const def of defs) {
				db.indexStore.defineIndex(def);
				cols.add(def.col);
			}
			for (const col of cols) {
				const rows = db.mvcc.scanAt(undefined, col).map((r) => ({ key: r.key, doc: r.doc }));
				db.indexStore.rebuildCollection(col, rows);
			}
		}
		return db;
	}

	private persistIndexes(): void {
		const tmp = \`\${this.indexesPath}.tmp.\${process.pid}\`;
		writeFileSync(tmp, JSON.stringify(this.indexStore.getAllDefs()));
		renameSync(tmp, this.indexesPath);
	}

	async close(): Promise<void> {
		await this.gate.drain();
	}

	beginTx(): number {
		return this.mvcc.beginTx().id;
	}

	txPut(txId: number, col: string, key: string, doc: DocObject): void {
		this.mvcc.stagePut(txId, col, key, doc);
	}

	txDelete(txId: number, col: string, key: string): void {
		this.mvcc.stageDelete(txId, col, key);
	}

	txGet(txId: number, col: string, key: string): RecordRow | null {
		return this.mvcc.getAt(col, key, undefined, txId);
	}

	commitTx(txId: number): number {
		const committed = this.mvcc.commitTx(txId);
		this.wal.append({ seq: committed.seq, txOps: committed.ops });
		for (const op of committed.ops) {
			this.indexStore.onCommit(op.col, op.key, op.doc);
		}
		return committed.seq;
	}

	abortTx(txId: number): void {
		this.mvcc.abortTx(txId);
	}

	put(col: string, key: string, doc: DocObject): number {
		const tx = this.beginTx();
		this.txPut(tx, col, key, doc);
		return this.commitTx(tx);
	}

	del(col: string, key: string): number {
		const tx = this.beginTx();
		this.txDelete(tx, col, key);
		return this.commitTx(tx);
	}

	get(col: string, key: string, readSeq?: number): RecordRow | null {
		return this.mvcc.getAt(col, key, readSeq);
	}

	batch(col: string, ops: WriteOp[]): number {
		if (!Array.isArray(ops) || ops.length === 0) {
			throw new ValidationError("batch requires a non-empty ops array");
		}
		for (const op of ops) {
			if (!op || typeof op.key !== "string" || op.key.length === 0) {
				throw new ValidationError("batch op missing valid key");
			}
			if (op.ifSeq !== undefined && (!Number.isInteger(op.ifSeq) || op.ifSeq < 0)) {
				throw new ValidationError("batch op invalid ifSeq");
			}
			if (op.type === "put") {
				if (typeof op.doc !== "object" || op.doc === null || Array.isArray(op.doc)) {
					throw new ValidationError("batch put op missing doc object");
				}
			} else if (op.type !== "delete") {
				throw new ValidationError("batch op must be put or delete");
			}
		}
		const tx = this.beginTx();
		try {
			const readSeq = this.mvcc.getTxReadSeq(tx);
			for (const op of ops) {
				if (op.ifSeq !== undefined) {
					const cur = this.mvcc.getAt(col, op.key, readSeq);
					const curSeq = cur ? cur.seq : 0;
					if (curSeq !== op.ifSeq) {
						throw new ConflictError(\`Precondition failed for \${col}/\${op.key}: expected seq \${op.ifSeq}, got \${curSeq}\`);
					}
				}
			}
			for (const op of ops) {
				if (op.type === "put") {
					this.txPut(tx, col, op.key, op.doc!);
				} else {
					this.txDelete(tx, col, op.key);
				}
			}
			return this.commitTx(tx);
		} catch (err) {
			this.abortTx(tx);
			throw err;
		}
	}

	defineIndex(col: string, name: string, fields: string[]): void {
		this.indexStore.defineIndex({ col, name, fields });
		const rows = this.mvcc.scanAt(undefined, col).map((r) => ({ key: r.key, doc: r.doc }));
		this.indexStore.rebuildCollection(col, rows);
		this.persistIndexes();
	}

	query(col: string, spec: QuerySpec): QueryPage {
		return executeQuery(this.mvcc, this.indexStore, col, spec);
	}

	txQuery(txId: number, col: string, spec: QuerySpec): QueryPage {
		return executeTxQuery(this.mvcc, this.indexStore, col, txId, spec);
	}

	compact(): { removedSegments: number; checkpointSeq: number } {
		return this.compactor.compact(this.wal, this.mvcc);
	}

	vacuum(): number {
		return this.mvcc.vacuum();
	}

	stats(): DbStats {
		const segs = this.wal.getSegments();
		const g = this.gate.stats();
		return {
			checkpointSeq: this.compactor.checkpointSeq,
			currentSeq: this.mvcc.currentSeq(),
			walSegments: segs.length,
			totalWalBytes: segs.reduce((a, b) => a + b.bytes, 0),
			activeTxs: this.mvcc.activeTxCount(),
			minActiveReadSeq: this.mvcc.minActiveReadSeq(),
			liveVersions: this.mvcc.liveVersionCount(),
			docCount: this.mvcc.scanAt().length,
			inflight: g.inflight,
			draining: g.draining,
		};
	}

	async drain(): Promise<void> {
		await this.gate.drain();
	}

	handle(req: HttpRequest): Promise<HttpResponse> {
		return this.gateway.handle(req);
	}

	getIdempotencyStore(): IdempotencyStore {
		return this.idempotency;
	}

	getRateGate(): RateGate {
		return this.gate;
	}
}
`;

export const LARGE_MINI_DB_STARTER_FILES: Record<string, string> = {
	"package.json": PKG,
	"tsconfig.json": TSCONFIG,
	"README.md": README_MD,
	"src/types.ts": STARTER_TYPES,
	"src/crc.ts": STARTER_CRC,
	"src/wal.ts": STARTER_WAL,
	"src/compactor.ts": STARTER_COMPACTOR,
	"src/mvcc.ts": STARTER_MVCC,
	"src/index-store.ts": STARTER_INDEX_STORE,
	"src/planner.ts": STARTER_PLANNER,
	"src/executor.ts": STARTER_EXECUTOR,
	"src/idempotency.ts": STARTER_IDEMPOTENCY,
	"src/rate-gate.ts": STARTER_RATE_GATE,
	"src/gateway.ts": STARTER_GATEWAY,
	"src/db.ts": STARTER_DB,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const LARGE_MINI_DB_REFERENCE_FILES: Record<string, string> = {
	"package.json": PKG,
	"tsconfig.json": TSCONFIG,
	"README.md": README_MD,
	"src/types.ts": STARTER_TYPES,
	"src/crc.ts": REFERENCE_CRC,
	"src/wal.ts": REFERENCE_WAL,
	"src/compactor.ts": REFERENCE_COMPACTOR,
	"src/mvcc.ts": REFERENCE_MVCC,
	"src/index-store.ts": REFERENCE_INDEX_STORE,
	"src/planner.ts": REFERENCE_PLANNER,
	"src/executor.ts": REFERENCE_EXECUTOR,
	"src/idempotency.ts": REFERENCE_IDEMPOTENCY,
	"src/rate-gate.ts": REFERENCE_RATE_GATE,
	"src/gateway.ts": REFERENCE_GATEWAY,
	"src/db.ts": REFERENCE_DB,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

const CORE_CHECKS = `
check("full 32-bit CRC, frame encode/decode, and numeric WAL segment ordering across >10 segments", async () => {
	expect(crc32(Buffer.from("123456789", "ascii"))).toBe(0xcbf43926);
	const dir = mkdtempSync(join(tmpdir(), "minidb-core-wal-"));
	try {
		const db = await MiniDb.open(dir, { segmentMaxBytes: 120 });
		for (let i = 1; i <= 14; i++) {
			db.put("items", \`k\${String(i).padStart(2, "0")}\`, { v: i });
		}
		expect(db.stats().walSegments).toBeGreaterThanOrEqual(11);
		await db.close();

		const db2 = await MiniDb.open(dir, { segmentMaxBytes: 120 });
		expect(db2.get("items", "k14")?.doc).toEqual({ v: 14 });
		expect(db2.stats().currentSeq).toBe(14);
		await db2.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("WAL torn-tail truncation on reopen prevents subsequent appends from failing", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-torn-"));
	try {
		const db = await MiniDb.open(dir, { segmentMaxBytes: 8192 });
		db.put("items", "k1", { v: 1 });
		db.put("items", "k2", { v: 2 });
		await db.close();

		const walDir = join(dir, "wal");
		const segs = readdirSync(walDir).sort();
		const lastPath = join(walDir, segs[segs.length - 1]!);
		appendFileSync(lastPath, Buffer.from("PDB1\\x00\\x00\\x00\\x20corrupt_half_frame"));

		const db2 = await MiniDb.open(dir, { segmentMaxBytes: 8192 });
		expect(db2.get("items", "k2")?.doc).toEqual({ v: 2 });
		db2.put("items", "k3", { v: 3 });
		await db2.close();

		const db3 = await MiniDb.open(dir, { segmentMaxBytes: 8192 });
		expect(db3.get("items", "k3")?.doc).toEqual({ v: 3 });
		await db3.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("MVCC snapshot isolation, OCC conflict detection, and rollback cleanliness", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-mvcc-"));
	try {
		const db = await MiniDb.open(dir);
		db.put("acct", "a", { bal: 100 });
		const tx1 = db.beginTx();
		const tx2 = db.beginTx();
		expect(db.txGet(tx1, "acct", "a")?.doc).toEqual({ bal: 100 });
		db.txPut(tx2, "acct", "a", { bal: 150 });
		const seq2 = db.commitTx(tx2);
		expect(db.txGet(tx1, "acct", "a")?.doc).toEqual({ bal: 100 });
		db.txPut(tx1, "acct", "a", { bal: 200 });
		expect(() => db.commitTx(tx1)).toThrow(ConflictError);
		expect(db.get("acct", "a")?.doc).toEqual({ bal: 150 });
		expect(db.stats().currentSeq).toBe(seq2);
		expect(db.stats().activeTxs).toBe(0);
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("snapshot-pinned WAL compaction and tombstone non-resurrection", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-compact-"));
	try {
		const db = await MiniDb.open(dir, { segmentMaxBytes: 110 });
		db.put("orders", "o1", { status: "open", n: 1 });
		db.put("orders", "o2", { status: "open", n: 2 });
		const pinnedTx = db.beginTx(); // pinned at seq 2
		db.put("orders", "o3", { status: "open", n: 3 });
		db.del("orders", "o1");
		const c1 = db.compact();
		expect(db.stats().minActiveReadSeq).toBe(2);
		expect(db.txGet(pinnedTx, "orders", "o1")?.doc).toEqual({ status: "open", n: 1 });
		expect(c1.checkpointSeq).toBeLessThan(2);
		db.abortTx(pinnedTx);
		const c2 = db.compact();
		expect(c2.removedSegments).toBeGreaterThanOrEqual(1);
		await db.close();

		const db2 = await MiniDb.open(dir, { segmentMaxBytes: 110 });
		expect(db2.get("orders", "o1")).toBeNull();
		expect(db2.get("orders", "o2")?.doc).toEqual({ status: "open", n: 2 });
		expect(db2.get("orders", "o3")?.doc).toEqual({ status: "open", n: 3 });
		await db2.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("numeric composite indexes, residual filters, and keyset cursor pagination", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-query-"));
	try {
		const db = await MiniDb.open(dir);
		db.defineIndex("jobs", "by_status_prio", ["status", "prio"]);
		db.put("jobs", "j1", { status: "open", prio: 2, tag: "a" });
		db.put("jobs", "j2", { status: "open", prio: 10, tag: "b" });
		db.put("jobs", "j3", { status: "open", prio: 9, tag: "a" });
		db.put("jobs", "j4", { status: "closed", prio: 100, tag: "a" });
		db.put("jobs", "j5", { status: "open", prio: 9, tag: "a" });
		const p1 = db.query("jobs", {
			where: [
				{ field: "status", op: "eq", value: "open" },
				{ field: "prio", op: "gte", value: 9 },
				{ field: "tag", op: "eq", value: "a" },
			],
			orderBy: [{ field: "prio", dir: "desc" }],
			limit: 1,
		});
		expect(p1.plan.strategy).toBe("index");
		expect(p1.rows.map((r) => r.key)).toEqual(["j3"]);
		expect(p1.nextCursor).not.toBeNull();
		const p2 = db.query("jobs", {
			where: [
				{ field: "status", op: "eq", value: "open" },
				{ field: "prio", op: "gte", value: 9 },
				{ field: "tag", op: "eq", value: "a" },
			],
			orderBy: [{ field: "prio", dir: "desc" }],
			limit: 2,
			cursor: p1.nextCursor!,
		});
		expect(p2.rows.map((r) => r.key)).toEqual(["j5"]);
		expect(p2.nextCursor).toBeNull();
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
`;

const EDGE_CHECKS = `
check("MVCC vacuum preserves active snapshots and reclaims dead tombstones", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-vacuum-"));
	try {
		const db = await MiniDb.open(dir);
		db.put("k", "k1", { v: 1 });
		const snap = db.beginTx();
		db.put("k", "k1", { v: 2 });
		db.del("k", "k1");
		db.vacuum();
		expect(db.txGet(snap, "k", "k1")?.doc).toEqual({ v: 1 });
		db.abortTx(snap);
		db.vacuum();
		expect(db.stats().liveVersions).toBe(0);
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("atomic batch rejects invalid ops without partial writes and honors OCC conflict", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-batch-"));
	try {
		const db = await MiniDb.open(dir);
		db.put("docs", "d1", { v: 1 });
		expect(() => db.batch("docs", [])).toThrow(ValidationError);
		expect(() => db.batch("docs", [{ type: "put", key: "d2", doc: { v: 2 } }, { type: "put", key: "" }])).toThrow(ValidationError);
		expect(db.get("docs", "d2")).toBeNull();
		const seq = db.batch("docs", [
			{ type: "put", key: "d2", doc: { v: 20 } },
			{ type: "delete", key: "d1" },
		]);
		expect(seq).toBeGreaterThan(1);
		expect(db.get("docs", "d1")).toBeNull();
		expect(db.get("docs", "d2")?.doc).toEqual({ v: 20 });
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("persisted composite indexes clean stale entries after overwrite & delete across reopen", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-idx-clean-"));
	try {
		const db = await MiniDb.open(dir);
		db.defineIndex("users", "by_role", ["role"]);
		db.put("users", "u1", { role: "admin" });
		db.put("users", "u1", { role: "member" });
		db.put("users", "u2", { role: "admin" });
		db.del("users", "u2");
		const q1 = db.query("users", { where: [{ field: "role", op: "eq", value: "admin" }] });
		expect(q1.rows).toEqual([]);
		await db.close();

		const db2 = await MiniDb.open(dir);
		const q2 = db2.query("users", { where: [{ field: "role", op: "eq", value: "member" }] });
		expect(q2.plan.strategy).toBe("index");
		expect(q2.rows.map((r) => r.key)).toEqual(["u1"]);
		await db2.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("tampered, mismatched-query, or wrong-collection cursor throws InvalidCursorError", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-cur-bad-"));
	try {
		const db = await MiniDb.open(dir);
		db.put("items", "a", { n: 1 });
		db.put("items", "b", { n: 2 });
		const page = db.query("items", { orderBy: [{ field: "n", dir: "asc" }], limit: 1 });
		expect(page.nextCursor).not.toBeNull();
		const cur = page.nextCursor!;
		const tampered = cur.slice(0, 6) + (cur[6] === "a" ? "b" : "a") + cur.slice(7);
		expect(() => db.query("items", { orderBy: [{ field: "n", dir: "asc" }], cursor: tampered })).toThrow(InvalidCursorError);
		expect(() => db.query("items", { orderBy: [{ field: "n", dir: "asc" }], cursor: cur + "x" })).toThrow(InvalidCursorError);
		expect(() => db.query("other", { orderBy: [{ field: "n", dir: "asc" }], cursor: cur })).toThrow(InvalidCursorError);
		expect(() => db.query("items", { orderBy: [{ field: "n", dir: "desc" }], cursor: cur })).toThrow(InvalidCursorError);
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("concurrent writes between cursor pages keep page 2 snapshot consistent", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-cur-snap-"));
	try {
		const db = await MiniDb.open(dir);
		db.put("t", "a", { n: 1 });
		db.put("t", "b", { n: 2 });
		db.put("t", "c", { n: 3 });
		const p1 = db.query("t", { orderBy: [{ field: "n", dir: "asc" }], limit: 1 });
		// Mutate b and insert a0 BEFORE reading page 2
		db.put("t", "a0", { n: 0 });
		db.del("t", "b");
		const p2 = db.query("t", { orderBy: [{ field: "n", dir: "asc" }], limit: 5, cursor: p1.nextCursor! });
		expect(p2.readSeq).toBe(p1.readSeq);
		expect(p2.rows.map((r) => r.key)).toEqual(["b", "c"]);
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("HTTP gateway routing, idempotency replay, 409 mismatch, TTL expiry, and batch atomic rollback", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-http-"));
	let clock = 1000;
	try {
		const db = await MiniDb.open(dir, { idempotencyTtlMs: 500, now: () => clock });
		const r1 = await db.handle({
			method: "POST",
			path: "/docs/users",
			headers: { "Idempotency-Key": "k-1" },
			body: { key: "u1", doc: { name: "Ada" } },
		});
		expect(r1.status).toBe(201);
		const seq1 = (r1.body as { seq: number }).seq;

		const r2 = await db.handle({
			method: "POST",
			path: "/docs/users",
			headers: { "idempotency-key": "k-1" },
			body: { doc: { name: "Ada" }, key: "u1" },
		});
		expect(r2.status).toBe(201);
		expect((r2.body as { seq: number }).seq).toBe(seq1);
		expect(db.stats().currentSeq).toBe(seq1);

		const rConflict = await db.handle({
			method: "POST",
			path: "/docs/users",
			headers: { "Idempotency-Key": "k-1" },
			body: { key: "u1", doc: { name: "Grace" } },
		});
		expect(rConflict.status).toBe(409);

		// Different path with same key does not collide
		const rOtherPath = await db.handle({
			method: "POST",
			path: "/batch/users",
			headers: { "Idempotency-Key": "k-1" },
			body: { ops: [{ type: "put", key: "u2", doc: { name: "Lin" } }] },
		});
		expect(rOtherPath.status).toBe(200);

		// Expiry allows reuse with new payload
		clock += 600;
		const rAfterExpiry = await db.handle({
			method: "POST",
			path: "/docs/users",
			headers: { "Idempotency-Key": "k-1" },
			body: { key: "u1", doc: { name: "Grace" } },
		});
		expect(rAfterExpiry.status).toBe(200);
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("rate limiter 429, concurrency gate exception release, and drain waits for inflight", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-gate-"));
	let clock = 5000;
	try {
		const db = await MiniDb.open(dir, { ratePerSec: 2, burst: 2, maxInflight: 2, now: () => clock });
		// Exception in gated fn must not leak inflight slot
		await expect(
			db.getRateGate().run(async () => {
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");
		expect(db.stats().inflight).toBe(0);

		// Refill tokens via clock advance
		clock += 2000;
		let releaseFirst!: () => void;
		const p1 = db.getRateGate().run(
			() =>
				new Promise<string>((resolve) => {
					releaseFirst = () => resolve("done");
				}),
		);
		await Promise.resolve();
		expect(db.stats().inflight).toBe(1);
		let drained = false;
		const drainPromise = db.drain().then(() => {
			drained = true;
		});
		const rejectedDuringDrain = await db.handle({ method: "GET", path: "/stats" });
		expect(rejectedDuringDrain.status).toBe(503);
		expect(drained).toBe(false);
		releaseFirst();
		expect(await p1).toEqual({ ok: true, value: "done" });
		await drainPromise;
		expect(drained).toBe(true);

		// Rate limit 429 on fresh db
		const db2 = await MiniDb.open(dir, { ratePerSec: 1, burst: 1, now: () => 1000 });
		const okRes = await db2.handle({ method: "GET", path: "/stats" });
		expect(okRes.status).toBe(200);
		const limited = await db2.handle({ method: "GET", path: "/stats" });
		expect(limited.status).toBe(429);
		await db2.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("differential 180-op fuzzing against naive oracle across indexes, deletes, and pagination", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-fuzz-"));
	try {
		const db = await MiniDb.open(dir, { segmentMaxBytes: 300 });
		db.defineIndex("col", "idx_grp_score", ["grp", "score"]);
		const oracle = new Map<string, Record<string, string | number | boolean>>();
		let seed = 9001;
		const rnd = (n: number) => {
			seed = (seed * 1664525 + 1013904223) >>> 0;
			return seed % n;
		};
		const groups = ["alpha", "beta", "gamma"];
		for (let i = 0; i < 180; i++) {
			const k = \`doc-\${rnd(25)}\`;
			if (rnd(4) === 0) {
				db.del("col", k);
				oracle.delete(k);
			} else {
				const doc = { grp: groups[rnd(3)]!, score: rnd(40), flag: rnd(2) === 0 };
				db.put("col", k, doc);
				oracle.set(k, doc);
			}
			if (i % 15 === 0) {
				const g = groups[rnd(3)]!;
				const minScore = rnd(20);
				// Paginate entire query and verify exact match vs oracle
				const actualKeys: string[] = [];
				let cursor: string | undefined;
				for (let p = 0; p < 20; p++) {
					const page = db.query("col", {
						where: [
							{ field: "grp", op: "eq", value: g },
							{ field: "score", op: "gte", value: minScore },
						],
						orderBy: [{ field: "score", dir: "desc" }],
						limit: 2,
						cursor,
					});
					actualKeys.push(...page.rows.map((r) => r.key));
					if (!page.nextCursor) break;
					cursor = page.nextCursor;
				}
				const expectedKeys = [...oracle.entries()]
					.filter(([, d]) => d.grp === g && (d.score as number) >= minScore)
					.sort((a, b) => {
						const ds = (b[1].score as number) - (a[1].score as number);
						if (ds !== 0) return ds;
						return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
					})
					.map(([k]) => k);
				expect(actualKeys).toEqual(expectedKeys);
			}
		}
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("txQuery reads staged puts and deletes with isolation and keyset pagination", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-txq-"));
	try {
		const db = await MiniDb.open(dir);
		db.defineIndex("items", "by_tag_prio", ["tag", "prio"]);
		db.put("items", "a", { tag: "x", prio: 10 });
		db.put("items", "b", { tag: "x", prio: 20 });
		const tx = db.beginTx();
		db.txPut(tx, "items", "c", { tag: "x", prio: 30 });
		db.txDelete(tx, "items", "b");
		// Global query and other tx must not see uncommitted changes
		expect(db.query("items", { where: [{ field: "tag", op: "eq", value: "x" }] }).rows.map((r) => r.key).sort()).toEqual(["a", "b"]);
		const p1 = db.txQuery(tx, "items", {
			where: [{ field: "tag", op: "eq", value: "x" }],
			orderBy: [{ field: "prio", dir: "desc" }],
			limit: 1,
		});
		expect(p1.rows.map((r) => r.key)).toEqual(["c"]);
		expect(p1.nextCursor).not.toBeNull();
		const p2 = db.txQuery(tx, "items", {
			where: [{ field: "tag", op: "eq", value: "x" }],
			orderBy: [{ field: "prio", dir: "desc" }],
			limit: 2,
			cursor: p1.nextCursor!,
		});
		expect(p2.rows.map((r) => r.key)).toEqual(["a"]);
		db.abortTx(tx);
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("batch ifSeq preconditions reject atomically on mismatch via db and gateway", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-ifseq-"));
	try {
		const db = await MiniDb.open(dir);
		const s1 = db.batch("inv", [{ type: "put", key: "k1", doc: { n: 1 }, ifSeq: 0 }]);
		expect(s1).toBe(1);
		expect(() =>
			db.batch("inv", [
				{ type: "put", key: "k2", doc: { n: 2 }, ifSeq: 0 },
				{ type: "put", key: "k1", doc: { n: 9 }, ifSeq: 99 },
			]),
		).toThrow(ConflictError);
		expect(db.get("inv", "k2")).toBeNull();
		expect(db.get("inv", "k1")?.doc).toEqual({ n: 1 });
		const httpFail = await db.handle({
			method: "POST",
			path: "/batch/inv",
			body: { ops: [{ type: "delete", key: "k1", ifSeq: 0 }] },
		});
		expect(httpFail.status).toBe(409);
		const httpOk = await db.handle({
			method: "POST",
			path: "/batch/inv",
			body: { ops: [{ type: "put", key: "k1", doc: { n: 2 }, ifSeq: s1 }] },
		});
		expect(httpOk.status).toBe(200);
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
check("concurrent in-flight Idempotency-Key deduplicates execution and catches payload conflicts", async () => {
	const dir = mkdtempSync(join(tmpdir(), "minidb-inflight-idem-"));
	try {
		const db = await MiniDb.open(dir);
		const [r1, r2, r3] = await Promise.all([
			db.handle({
				method: "POST",
				path: "/docs/items",
				headers: { "Idempotency-Key": "par-1" },
				body: { key: "p1", doc: { v: 1 } },
			}),
			db.handle({
				method: "POST",
				path: "/docs/items",
				headers: { "Idempotency-Key": "par-1" },
				body: { key: "p1", doc: { v: 1 } },
			}),
			db.handle({
				method: "POST",
				path: "/docs/items",
				headers: { "Idempotency-Key": "par-1" },
				body: { key: "p1", doc: { v: 2 } },
			}),
		]);
		expect(r1.status).toBe(201);
		expect(r2.status).toBe(201);
		expect((r2.body as { seq: number }).seq).toBe((r1.body as { seq: number }).seq);
		expect(r2.headers?.["x-idempotent-replay"]).toBe("true");
		expect(r3.status).toBe(409);
		expect(db.stats().currentSeq).toBe(1);
		await db.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
`;

export const LARGE_MINI_DB_REF_TEST = `import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	ConflictError,
	InvalidCursorError,
	MiniDb,
	ValidationError,
	crc32,
} from "../src/index.ts";

describe("reference verification", () => {
	test("passes core and edge checks", async () => {
		const check = async (_label: string, fn: () => void | Promise<void>) => {
			await fn();
		};
		${CORE_CHECKS}
		${EDGE_CHECKS}
	});
});
`;

export const horizonLargeMiniDbTask: EvalTask = {
	id: "horizon-large-mini-db",
	category: "implement",
	title:
		"Large horizon (50-75 turns): Event-sourced embedded DB with WAL recovery, MVCC, planner, and HTTP gateway",
	seedArchetype: "riley",
	prompt: [
		"Diagnose and fix all bugs and implement the missing features described in `README.md` across the 13 files in `src/` (`types.ts`, `crc.ts`, `wal.ts`, `compactor.ts`, `mvcc.ts`, `index-store.ts`, `planner.ts`, `executor.ts`, `idempotency.ts`, `rate-gate.ts`, `gateway.ts`, `db.ts`, `index.ts`).",
		"",
		"Requirements:",
		"- Preserve all public exports in `src/index.ts`.",
		"- Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`) so `tsc --noEmit` passes cleanly.",
		"- Keep starter tests passing and add comprehensive unit and integration tests in `test/`.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, LARGE_MINI_DB_STARTER_FILES);
		ensureNodeTypes(dir);
	},
	async grade(dir) {
		ensureNodeTypes(dir);
		return gradeDeepTask(dir, {
			imports: [
				`import { expect } from "bun:test";`,
				`import { appendFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";`,
				`import { tmpdir } from "node:os";`,
				`import { join } from "node:path";`,
				`import { ConflictError, InvalidCursorError, MiniDb, ValidationError, crc32 } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			].join("\n"),
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: LARGE_MINI_DB_STARTER_FILES,
			strictPass: true,
		});
	},
};
