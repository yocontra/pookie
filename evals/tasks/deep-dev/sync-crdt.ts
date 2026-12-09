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

const STARTER_TYPES = `export type VectorClock = Record<string, number>;

export interface LamportStamp {
	lamport: number;
	replicaId: string;
}

export interface ElemId {
	lamport: number;
	replicaId: string;
	seq: number;
}

export interface BaseOp {
	replicaId: string;
	seq: number;
	deps: VectorClock;
	stamp: LamportStamp;
}

export interface MapSetOp extends BaseOp {
	kind: "map_set";
	key: string;
	value: unknown;
}

export interface MapDelOp extends BaseOp {
	kind: "map_del";
	key: string;
}

export interface RgaInsOp extends BaseOp {
	kind: "rga_ins";
	id: ElemId;
	afterId: ElemId | null;
	value: string;
}

export interface RgaDelOp extends BaseOp {
	kind: "rga_del";
	targetId: ElemId;
}

export interface MvSetOp extends BaseOp {
	kind: "mv_set";
	key: string;
	value: unknown;
	version: VectorClock;
}

export type SyncOp = MapSetOp | MapDelOp | RgaInsOp | RgaDelOp | MvSetOp;

export interface ReplicaSnapshot {
	replicaId: string;
	clock: VectorClock;
	lamport: number;
	log: SyncOp[];
	buffered: SyncOp[];
	mapSlots: Array<[string, { value: unknown; deleted: boolean; stamp: LamportStamp; originReplica: string; originSeq: number }]>;
	listNodes: Array<{ id: ElemId; key: string; value: string; deleted: boolean }>;
	mvEntries: Array<[string, Array<{ value: unknown; version: VectorClock; stamp: LamportStamp }>]>;
}
`;

const STARTER_CLOCK = `import type { ElemId, LamportStamp, SyncOp, VectorClock } from "./types.ts";

export type ClockOrder = "before" | "after" | "equal" | "concurrent";

export function compareStamps(a: LamportStamp, b: LamportStamp): number {
	if (a.lamport !== b.lamport) return a.lamport - b.lamport;
	return 0;
}

export function compareElemIds(a: ElemId, b: ElemId): number {
	if (a.lamport !== b.lamport) return a.lamport - b.lamport;
	if (a.replicaId !== b.replicaId) return a.replicaId < b.replicaId ? -1 : 1;
	return a.seq - b.seq;
}

export function elemKey(id: ElemId): string {
	return \`\${id.lamport}:\${id.replicaId}:\${id.seq}\`;
}

export function mergeClocks(a: VectorClock, b: VectorClock): VectorClock {
	const out: VectorClock = { ...a };
	for (const [k, v] of Object.entries(b)) {
		out[k] = Math.max(out[k] ?? 0, v);
	}
	return out;
}

export function compareClocks(a: VectorClock, b: VectorClock): ClockOrder {
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	let aGt = false;
	let bGt = false;
	for (const k of keys) {
		const av = a[k] ?? 0;
		const bv = b[k] ?? 0;
		if (av > bv) aGt = true;
		if (bv > av) bGt = true;
	}
	if (!aGt && !bGt) return "equal";
	if (aGt && !bGt) return "after";
	if (!aGt && bGt) return "before";
	return "concurrent";
}

export function isCausallyReady(localClock: VectorClock, op: SyncOp): boolean {
	void localClock;
	void op;
	return true;
}
`;

const STARTER_LWW = `import { compareStamps } from "./clock.ts";
import type { LamportStamp, MapDelOp, MapSetOp, VectorClock } from "./types.ts";

export interface MapSlot {
	value: unknown;
	deleted: boolean;
	stamp: LamportStamp;
	originReplica: string;
	originSeq: number;
}

export class LwwMap {
	private slots = new Map<string, MapSlot>();

	apply(op: MapSetOp | MapDelOp): void {
		const cur = this.slots.get(op.key);
		if (op.kind === "map_del") {
			this.slots.delete(op.key);
			return;
		}
		if (!cur || compareStamps(op.stamp, cur.stamp) >= 0) {
			this.slots.set(op.key, {
				value: op.value,
				deleted: false,
				stamp: op.stamp,
				originReplica: op.replicaId,
				originSeq: op.seq,
			});
		}
	}

	get(key: string): unknown | undefined {
		const slot = this.slots.get(key);
		if (!slot || slot.deleted) return undefined;
		return slot.value;
	}

	entries(): Array<[string, unknown]> {
		const out: Array<[string, unknown]> = [];
		for (const [k, s] of this.slots) {
			if (!s.deleted) out.push([k, s.value]);
		}
		return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
	}

	tombstoneCount(): number {
		let count = 0;
		for (const s of this.slots.values()) {
			if (s.deleted) count++;
		}
		return count;
	}

	compactTombstones(
		knownPeers: string[],
		peerClocks: Record<string, VectorClock>,
	): number {
		void knownPeers;
		void peerClocks;
		return 0;
	}

	dumpSlots(): Array<[string, MapSlot]> {
		return [...this.slots.entries()].map(([k, v]) => [k, { ...v, stamp: { ...v.stamp } }]);
	}

	restoreSlots(entries: Array<[string, MapSlot]>): void {
		this.slots = new Map(entries.map(([k, v]) => [k, { ...v, stamp: { ...v.stamp } }]));
	}
}
`;

const STARTER_RGA = `import { elemKey } from "./clock.ts";
import type { ElemId, RgaDelOp, RgaInsOp } from "./types.ts";

export interface RgaNode {
	id: ElemId;
	key: string;
	value: string;
	deleted: boolean;
}

export class RgaList {
	private nodes: RgaNode[] = [];

	apply(op: RgaInsOp | RgaDelOp): void {
		if (op.kind === "rga_del") {
			const k = elemKey(op.targetId);
			const found = this.nodes.find((n) => n.key === k);
			if (found) found.deleted = true;
			return;
		}
		const k = elemKey(op.id);
		if (this.nodes.some((n) => n.key === k)) return;
		const afterIdx = op.afterId
			? this.nodes.findIndex((n) => n.key === elemKey(op.afterId!))
			: -1;
		this.nodes.splice(afterIdx + 1, 0, {
			id: op.id,
			key: k,
			value: op.value,
			deleted: false,
		});
	}

	values(): string[] {
		return this.nodes.filter((n) => !n.deleted).map((n) => n.value);
	}

	visibleNodes(): Array<{ id: ElemId; value: string }> {
		return this.nodes
			.filter((n) => !n.deleted)
			.map((n) => ({ id: n.id, value: n.value }));
	}

	dumpNodes(): RgaNode[] {
		return this.nodes.map((n) => ({ ...n, id: { ...n.id } }));
	}

	restoreNodes(nodes: RgaNode[]): void {
		this.nodes = nodes.map((n) => ({ ...n, id: { ...n.id } }));
	}
}
`;

const STARTER_MV = `import type { LamportStamp, MvSetOp, VectorClock } from "./types.ts";

export interface MvEntry {
	value: unknown;
	version: VectorClock;
	stamp: LamportStamp;
}

export class MvRegister {
	private buckets = new Map<string, MvEntry[]>();

	apply(op: MvSetOp): void {
		this.buckets.set(op.key, [
			{ value: op.value, version: { ...op.version }, stamp: { ...op.stamp } },
		]);
	}

	get(key: string): unknown[] {
		return (this.buckets.get(key) ?? []).map((e) => e.value);
	}

	dumpEntries(): Array<[string, MvEntry[]]> {
		return [...this.buckets.entries()].map(([k, list]) => [
			k,
			list.map((e) => ({ ...e, version: { ...e.version }, stamp: { ...e.stamp } })),
		]);
	}

	restoreEntries(entries: Array<[string, MvEntry[]]>): void {
		this.buckets = new Map(
			entries.map(([k, list]) => [
				k,
				list.map((e) => ({ ...e, version: { ...e.version }, stamp: { ...e.stamp } })),
			]),
		);
	}
}
`;

const STARTER_SYNC = `import { mergeClocks } from "./clock.ts";
import { LwwMap } from "./lww-map.ts";
import { MvRegister } from "./mv-register.ts";
import { RgaList } from "./rga-list.ts";
import type {
	ElemId,
	MapDelOp,
	MapSetOp,
	MvSetOp,
	ReplicaSnapshot,
	RgaDelOp,
	RgaInsOp,
	SyncOp,
	VectorClock,
} from "./types.ts";

export class SyncReplica {
	readonly replicaId: string;
	readonly map = new LwwMap();
	readonly list = new RgaList();
	readonly registers = new MvRegister();
	private clock: VectorClock = {};
	private lamport = 0;
	private log: SyncOp[] = [];
	private buffered: SyncOp[] = [];

	constructor(replicaId: string) {
		this.replicaId = replicaId;
	}

	getClock(): VectorClock {
		return { ...this.clock };
	}

	pendingCount(): number {
		return this.buffered.length;
	}

	private nextMeta() {
		const seq = (this.clock[this.replicaId] ?? 0) + 1;
		const deps = { ...this.clock };
		this.clock[this.replicaId] = seq;
		this.lamport += 1;
		return {
			replicaId: this.replicaId,
			seq,
			deps,
			stamp: { lamport: this.lamport, replicaId: this.replicaId },
		};
	}

	setKey(key: string, value: unknown): MapSetOp {
		const op: MapSetOp = { ...this.nextMeta(), kind: "map_set", key, value };
		this.map.apply(op);
		this.log.push(op);
		return op;
	}

	deleteKey(key: string): MapDelOp {
		const op: MapDelOp = { ...this.nextMeta(), kind: "map_del", key };
		this.map.apply(op);
		this.log.push(op);
		return op;
	}

	insertAfter(afterId: ElemId | null, value: string): RgaInsOp {
		const meta = this.nextMeta();
		const op: RgaInsOp = {
			...meta,
			kind: "rga_ins",
			id: { lamport: meta.stamp.lamport, replicaId: this.replicaId, seq: meta.seq },
			afterId,
			value,
		};
		this.list.apply(op);
		this.log.push(op);
		return op;
	}

	deleteElem(targetId: ElemId): RgaDelOp {
		const op: RgaDelOp = { ...this.nextMeta(), kind: "rga_del", targetId };
		this.list.apply(op);
		this.log.push(op);
		return op;
	}

	setRegister(key: string, value: unknown): MvSetOp {
		const meta = this.nextMeta();
		const op: MvSetOp = {
			...meta,
			kind: "mv_set",
			key,
			value,
			version: { ...this.clock },
		};
		this.registers.apply(op);
		this.log.push(op);
		return op;
	}

	receive(ops: SyncOp[]): number {
		let applied = 0;
		for (const op of ops) {
			if (op.seq <= (this.clock[op.replicaId] ?? 0)) continue;
			this.applyOne(op);
			applied++;
		}
		return applied;
	}

	private applyOne(op: SyncOp): void {
		this.lamport = Math.max(this.lamport, op.stamp.lamport);
		this.clock = mergeClocks(this.clock, { [op.replicaId]: op.seq });
		if (op.kind === "map_set" || op.kind === "map_del") {
			this.map.apply(op);
		} else if (op.kind === "mv_set") {
			this.registers.apply(op);
		} else {
			this.list.apply(op);
		}
		this.log.push(op);
	}

	computeDelta(remoteClock: VectorClock): SyncOp[] {
		void remoteClock;
		return [...this.log];
	}

	exportSnapshot(): ReplicaSnapshot {
		return {
			replicaId: this.replicaId,
			clock: { ...this.clock },
			lamport: this.lamport,
			log: [],
			buffered: [],
			mapSlots: [],
			listNodes: [],
			mvEntries: [],
		};
	}

	importSnapshot(snap: ReplicaSnapshot): void {
		this.clock = { ...snap.clock };
		this.lamport = snap.lamport;
	}
}
`;

const STARTER_INDEX = `export * from "./types.ts";
export * from "./clock.ts";
export * from "./lww-map.ts";
export * from "./rga-list.ts";
export * from "./mv-register.ts";
export * from "./sync.ts";
`;

const STARTER_TEST = `import { describe, expect, test } from "bun:test";
import { SyncReplica } from "../src/index.ts";

describe("crdt sync starter", () => {
	test("syncs basic map, list, and register operations between two replicas", () => {
		const a = new SyncReplica("a");
		const b = new SyncReplica("b");
		const op1 = a.setKey("title", "Draft");
		const op2 = a.insertAfter(null, "hello");
		const op3 = a.setRegister("status", "open");
		b.receive([op1, op2, op3]);
		expect(b.map.get("title")).toBe("Draft");
		expect(b.list.values()).toEqual(["hello"]);
		expect(b.registers.get("status")).toEqual(["open"]);
	});
});
`;

const REF_CLOCK = `import type { ElemId, LamportStamp, SyncOp, VectorClock } from "./types.ts";

export type ClockOrder = "before" | "after" | "equal" | "concurrent";

export function compareStamps(a: LamportStamp, b: LamportStamp): number {
	if (a.lamport !== b.lamport) return a.lamport - b.lamport;
	if (a.replicaId === b.replicaId) return 0;
	return a.replicaId < b.replicaId ? -1 : 1;
}

export function compareElemIds(a: ElemId, b: ElemId): number {
	if (a.lamport !== b.lamport) return a.lamport - b.lamport;
	if (a.replicaId !== b.replicaId) return a.replicaId < b.replicaId ? -1 : 1;
	return a.seq - b.seq;
}

export function elemKey(id: ElemId): string {
	return \`\${id.lamport}:\${id.replicaId}:\${id.seq}\`;
}

export function mergeClocks(a: VectorClock, b: VectorClock): VectorClock {
	const out: VectorClock = { ...a };
	for (const [k, v] of Object.entries(b)) {
		out[k] = Math.max(out[k] ?? 0, v);
	}
	return out;
}

export function compareClocks(a: VectorClock, b: VectorClock): ClockOrder {
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	let aGt = false;
	let bGt = false;
	for (const k of keys) {
		const av = a[k] ?? 0;
		const bv = b[k] ?? 0;
		if (av > bv) aGt = true;
		if (bv > av) bGt = true;
	}
	if (!aGt && !bGt) return "equal";
	if (aGt && !bGt) return "after";
	if (!aGt && bGt) return "before";
	return "concurrent";
}

export function isCausallyReady(localClock: VectorClock, op: SyncOp): boolean {
	if ((localClock[op.replicaId] ?? 0) !== op.seq - 1) {
		return false;
	}
	for (const [peer, seq] of Object.entries(op.deps)) {
		if ((localClock[peer] ?? 0) < seq) {
			return false;
		}
	}
	return true;
}
`;

const REF_LWW = `import { compareStamps } from "./clock.ts";
import type { LamportStamp, MapDelOp, MapSetOp, VectorClock } from "./types.ts";

export interface MapSlot {
	value: unknown;
	deleted: boolean;
	stamp: LamportStamp;
	originReplica: string;
	originSeq: number;
}

export class LwwMap {
	private slots = new Map<string, MapSlot>();

	apply(op: MapSetOp | MapDelOp): void {
		const cur = this.slots.get(op.key);
		if (cur && compareStamps(op.stamp, cur.stamp) <= 0) {
			return;
		}
		if (op.kind === "map_del") {
			this.slots.set(op.key, {
				value: undefined,
				deleted: true,
				stamp: op.stamp,
				originReplica: op.replicaId,
				originSeq: op.seq,
			});
			return;
		}
		this.slots.set(op.key, {
			value: op.value,
			deleted: false,
			stamp: op.stamp,
			originReplica: op.replicaId,
			originSeq: op.seq,
		});
	}

	get(key: string): unknown | undefined {
		const slot = this.slots.get(key);
		if (!slot || slot.deleted) return undefined;
		return slot.value;
	}

	entries(): Array<[string, unknown]> {
		const out: Array<[string, unknown]> = [];
		for (const [k, s] of this.slots) {
			if (!s.deleted) out.push([k, s.value]);
		}
		return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
	}

	tombstoneCount(): number {
		let count = 0;
		for (const s of this.slots.values()) {
			if (s.deleted) count++;
		}
		return count;
	}

	compactTombstones(
		knownPeers: string[],
		peerClocks: Record<string, VectorClock>,
	): number {
		if (knownPeers.length === 0) return 0;
		for (const peer of knownPeers) {
			if (!peerClocks[peer]) return 0;
		}
		let removed = 0;
		for (const [key, slot] of [...this.slots.entries()]) {
			if (!slot.deleted) continue;
			const allObserved = knownPeers.every(
				(peer) => (peerClocks[peer]?.[slot.originReplica] ?? 0) >= slot.originSeq,
			);
			if (allObserved) {
				this.slots.delete(key);
				removed++;
			}
		}
		return removed;
	}

	dumpSlots(): Array<[string, MapSlot]> {
		return [...this.slots.entries()].map(([k, v]) => [k, { ...v, stamp: { ...v.stamp } }]);
	}

	restoreSlots(entries: Array<[string, MapSlot]>): void {
		this.slots = new Map(entries.map(([k, v]) => [k, { ...v, stamp: { ...v.stamp } }]));
	}
}
`;

const REF_RGA = `import { compareElemIds, elemKey } from "./clock.ts";
import type { ElemId, RgaDelOp, RgaInsOp } from "./types.ts";

export interface RgaNode {
	id: ElemId;
	key: string;
	value: string;
	deleted: boolean;
}

export class RgaList {
	private nodes: RgaNode[] = [];

	apply(op: RgaInsOp | RgaDelOp): void {
		if (op.kind === "rga_del") {
			const k = elemKey(op.targetId);
			const found = this.nodes.find((n) => n.key === k);
			if (found) found.deleted = true;
			return;
		}
		const k = elemKey(op.id);
		if (this.nodes.some((n) => n.key === k)) return;

		let pos = 0;
		if (op.afterId !== null) {
			const anchorKey = elemKey(op.afterId);
			const anchorIdx = this.nodes.findIndex((n) => n.key === anchorKey);
			if (anchorIdx === -1) {
				throw new Error(\`Missing RGA anchor: \${anchorKey}\`);
			}
			pos = anchorIdx + 1;
		}

		while (pos < this.nodes.length) {
			const existing = this.nodes[pos]!;
			if (compareElemIds(existing.id, op.id) > 0) {
				pos++;
			} else {
				break;
			}
		}

		this.nodes.splice(pos, 0, {
			id: op.id,
			key: k,
			value: op.value,
			deleted: false,
		});
	}

	values(): string[] {
		return this.nodes.filter((n) => !n.deleted).map((n) => n.value);
	}

	visibleNodes(): Array<{ id: ElemId; value: string }> {
		return this.nodes
			.filter((n) => !n.deleted)
			.map((n) => ({ id: n.id, value: n.value }));
	}

	dumpNodes(): RgaNode[] {
		return this.nodes.map((n) => ({ ...n, id: { ...n.id } }));
	}

	restoreNodes(nodes: RgaNode[]): void {
		this.nodes = nodes.map((n) => ({ ...n, id: { ...n.id } }));
	}
}
`;

const REF_MV = `import { compareClocks, compareStamps } from "./clock.ts";
import type { LamportStamp, MvSetOp, VectorClock } from "./types.ts";

export interface MvEntry {
	value: unknown;
	version: VectorClock;
	stamp: LamportStamp;
}

export class MvRegister {
	private buckets = new Map<string, MvEntry[]>();

	apply(op: MvSetOp): void {
		const existing = this.buckets.get(op.key) ?? [];
		for (const item of existing) {
			const ord = compareClocks(item.version, op.version);
			if (ord === "equal" || ord === "after") {
				return;
			}
		}
		const kept = existing.filter(
			(item) => compareClocks(item.version, op.version) !== "before",
		);
		kept.push({
			value: op.value,
			version: { ...op.version },
			stamp: { ...op.stamp },
		});
		kept.sort((a, b) => compareStamps(a.stamp, b.stamp));
		this.buckets.set(op.key, kept);
	}

	get(key: string): unknown[] {
		return (this.buckets.get(key) ?? []).map((e) => e.value);
	}

	dumpEntries(): Array<[string, MvEntry[]]> {
		return [...this.buckets.entries()].map(([k, list]) => [
			k,
			list.map((e) => ({ ...e, version: { ...e.version }, stamp: { ...e.stamp } })),
		]);
	}

	restoreEntries(entries: Array<[string, MvEntry[]]>): void {
		this.buckets = new Map(
			entries.map(([k, list]) => [
				k,
				list.map((e) => ({ ...e, version: { ...e.version }, stamp: { ...e.stamp } })),
			]),
		);
	}
}
`;

const REF_SYNC = `import { isCausallyReady, mergeClocks } from "./clock.ts";
import { LwwMap } from "./lww-map.ts";
import { MvRegister } from "./mv-register.ts";
import { RgaList } from "./rga-list.ts";
import type {
	ElemId,
	MapDelOp,
	MapSetOp,
	MvSetOp,
	ReplicaSnapshot,
	RgaDelOp,
	RgaInsOp,
	SyncOp,
	VectorClock,
} from "./types.ts";

function cloneOp(op: SyncOp): SyncOp {
	return structuredClone(op);
}

export class SyncReplica {
	readonly replicaId: string;
	readonly map = new LwwMap();
	readonly list = new RgaList();
	readonly registers = new MvRegister();
	private clock: VectorClock = {};
	private lamport = 0;
	private log: SyncOp[] = [];
	private buffered: SyncOp[] = [];

	constructor(replicaId: string) {
		this.replicaId = replicaId;
	}

	getClock(): VectorClock {
		return { ...this.clock };
	}

	pendingCount(): number {
		return this.buffered.length;
	}

	private nextMeta() {
		const seq = (this.clock[this.replicaId] ?? 0) + 1;
		const deps = { ...this.clock };
		this.clock[this.replicaId] = seq;
		this.lamport += 1;
		return {
			replicaId: this.replicaId,
			seq,
			deps,
			stamp: { lamport: this.lamport, replicaId: this.replicaId },
		};
	}

	setKey(key: string, value: unknown): MapSetOp {
		const op: MapSetOp = { ...this.nextMeta(), kind: "map_set", key, value };
		this.map.apply(op);
		this.log.push(op);
		return op;
	}

	deleteKey(key: string): MapDelOp {
		const op: MapDelOp = { ...this.nextMeta(), kind: "map_del", key };
		this.map.apply(op);
		this.log.push(op);
		return op;
	}

	insertAfter(afterId: ElemId | null, value: string): RgaInsOp {
		const meta = this.nextMeta();
		const op: RgaInsOp = {
			...meta,
			kind: "rga_ins",
			id: { lamport: meta.stamp.lamport, replicaId: this.replicaId, seq: meta.seq },
			afterId,
			value,
		};
		this.list.apply(op);
		this.log.push(op);
		return op;
	}

	deleteElem(targetId: ElemId): RgaDelOp {
		const op: RgaDelOp = { ...this.nextMeta(), kind: "rga_del", targetId };
		this.list.apply(op);
		this.log.push(op);
		return op;
	}

	setRegister(key: string, value: unknown): MvSetOp {
		const meta = this.nextMeta();
		const op: MvSetOp = {
			...meta,
			kind: "mv_set",
			key,
			value,
			version: { ...this.clock },
		};
		this.registers.apply(op);
		this.log.push(op);
		return op;
	}

	receive(ops: SyncOp[]): number {
		for (const op of ops) {
			if (op.seq <= (this.clock[op.replicaId] ?? 0)) continue;
			const dup = this.buffered.some(
				(b) => b.replicaId === op.replicaId && b.seq === op.seq,
			);
			if (!dup) this.buffered.push(op);
		}

		let applied = 0;
		let progressed = true;
		while (progressed) {
			progressed = false;
			const nextBuffered: SyncOp[] = [];
			for (const op of this.buffered) {
				if (op.seq <= (this.clock[op.replicaId] ?? 0)) {
					continue;
				}
				if (isCausallyReady(this.clock, op)) {
					this.applyOne(op);
					applied++;
					progressed = true;
				} else {
					nextBuffered.push(op);
				}
			}
			this.buffered = nextBuffered;
		}
		return applied;
	}

	private applyOne(op: SyncOp): void {
		this.lamport = Math.max(this.lamport, op.stamp.lamport);
		this.clock = mergeClocks(this.clock, { [op.replicaId]: op.seq });
		if (op.kind === "map_set" || op.kind === "map_del") {
			this.map.apply(op);
		} else if (op.kind === "mv_set") {
			this.registers.apply(op);
		} else {
			this.list.apply(op);
		}
		this.log.push(op);
	}

	computeDelta(remoteClock: VectorClock): SyncOp[] {
		return this.log.filter(
			(op) => op.seq > (remoteClock[op.replicaId] ?? 0),
		);
	}

	exportSnapshot(): ReplicaSnapshot {
		return {
			replicaId: this.replicaId,
			clock: { ...this.clock },
			lamport: this.lamport,
			log: this.log.map(cloneOp),
			buffered: this.buffered.map(cloneOp),
			mapSlots: this.map.dumpSlots(),
			listNodes: this.list.dumpNodes(),
			mvEntries: this.registers.dumpEntries(),
		};
	}

	importSnapshot(snap: ReplicaSnapshot): void {
		if (snap.replicaId !== this.replicaId) {
			throw new Error(\`Snapshot replica mismatch: expected \${this.replicaId}, got \${snap.replicaId}\`);
		}
		this.clock = { ...snap.clock };
		this.lamport = snap.lamport;
		this.log = snap.log.map(cloneOp);
		this.buffered = snap.buffered.map(cloneOp);
		this.map.restoreSlots(snap.mapSlots);
		this.list.restoreNodes(snap.listNodes);
		this.registers.restoreEntries(snap.mvEntries);
	}
}
`;

export const CRDT_STARTER_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/clock.ts": STARTER_CLOCK,
	"src/lww-map.ts": STARTER_LWW,
	"src/rga-list.ts": STARTER_RGA,
	"src/mv-register.ts": STARTER_MV,
	"src/sync.ts": STARTER_SYNC,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const CRDT_REFERENCE_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/clock.ts": REF_CLOCK,
	"src/lww-map.ts": REF_LWW,
	"src/rga-list.ts": REF_RGA,
	"src/mv-register.ts": REF_MV,
	"src/sync.ts": REF_SYNC,
	"src/index.ts": STARTER_INDEX,
};

export const CRDT_REF_TEST = `import { describe, expect, test } from "bun:test";
import { SyncReplica } from "../src/index.ts";

describe("crdt full edge suite", () => {
	test("LWW tombstones, MV-Register conflict resolution, causal buffering, and snapshots", () => {
		const a = new SyncReplica("alice");
		const b = new SyncReplica("bob");
		const mA = a.setRegister("tags", "urgent");
		const mB = b.setRegister("tags", "blocked");
		a.receive([mB]);
		b.receive([mA]);
		expect(a.registers.get("tags")).toEqual(["urgent", "blocked"]);
		expect(b.registers.get("tags")).toEqual(["urgent", "blocked"]);

		const resolved = a.setRegister("tags", "resolved");
		b.receive([resolved]);
		expect(b.registers.get("tags")).toEqual(["resolved"]);

		const delKey = b.deleteKey("k");
		const snap = b.exportSnapshot();
		const restored = new SyncReplica("bob");
		restored.importSnapshot(snap);
		expect(restored.map.tombstoneCount()).toBe(1);
		expect(restored.getClock()).toEqual(b.getClock());
		expect(delKey.kind).toBe("map_del");
	});
});
`;

const CORE_CHECKS = `
check("compareStamps breaks equal lamport ties deterministically by replicaId", () => {
  expect(compareStamps({ lamport: 5, replicaId: "a" }, { lamport: 5, replicaId: "b" })).toBeLessThan(0);
  expect(compareStamps({ lamport: 5, replicaId: "b" }, { lamport: 5, replicaId: "a" })).toBeGreaterThan(0);
});
check("LWW map converges identically regardless of arrival order", () => {
  const r1 = new SyncReplica("a");
  const r2 = new SyncReplica("b");
  const o1 = r1.setKey("k", 1);
  const o2 = r2.setKey("k", 2);
  const p1 = new SyncReplica("p1");
  const p2 = new SyncReplica("p2");
  p1.receive([o1, o2]);
  p2.receive([o2, o1]);
  expect(p1.map.get("k")).toBe(2);
  expect(p2.map.get("k")).toBe(2);
});
check("RGA concurrent inserts at same anchor converge under reverse order", () => {
  const r1 = new SyncReplica("a");
  const r2 = new SyncReplica("b");
  const o1 = r1.insertAfter(null, "A");
  const o2 = r2.insertAfter(null, "B");
  const p1 = new SyncReplica("p1");
  const p2 = new SyncReplica("p2");
  p1.receive([o1, o2]);
  p2.receive([o2, o1]);
  expect(p1.list.values()).toEqual(p2.list.values());
});
check("MV-Register preserves concurrent writes and collapses upon causal resolution", () => {
  const r1 = new SyncReplica("a");
  const r2 = new SyncReplica("b");
  const w1 = r1.setRegister("x", "left");
  const w2 = r2.setRegister("x", "right");
  r1.receive([w2]);
  expect(r1.registers.get("x")).toEqual(["left", "right"]);
  const w3 = r1.setRegister("x", "merged");
  r2.receive([w1, w3]);
  expect(r2.registers.get("x")).toEqual(["merged"]);
});
check("causal out-of-order delivery buffers child until dependency arrives", () => {
  const r = new SyncReplica("a");
  const o1 = r.insertAfter(null, "first");
  const o2 = r.insertAfter(o1.id, "second");
  const p = new SyncReplica("p");
  p.receive([o2]);
  expect(p.pendingCount()).toBe(1);
  expect(p.list.values()).toEqual([]);
  p.receive([o1]);
  expect(p.pendingCount()).toBe(0);
  expect(p.list.values()).toEqual(["first", "second"]);
});
check("computeDelta filters ops already present in remoteClock", () => {
  const a = new SyncReplica("a");
  a.setKey("x", 1);
  a.setKey("y", 2);
  const b = new SyncReplica("b");
  b.setKey("z", 3);
  a.receive(b.computeDelta({}));
  const delta = a.computeDelta({ a: 1, b: 1 });
  expect(delta.length).toBe(1);
  expect(delta[0]?.kind === "map_set" && delta[0].key).toBe("y");
});
`;

const EDGE_CHECKS = `
check("LWW delete tombstone prevents delayed older set from resurrecting key", () => {
  const a2 = new SyncReplica("alice");
  const b2 = new SyncReplica("bob");
  const lateOld = a2.setKey("k", 1);
  b2.setKey("bump", 1);
  b2.setKey("bump2", 2);
  b2.deleteKey("k");
  const target = new SyncReplica("t");
  target.receive(b2.computeDelta({}));
  target.receive([lateOld]);
  expect(target.map.get("k")).toBeUndefined();
});
check("LWW newer set resurrects key after earlier delete tombstone", () => {
  const a = new SyncReplica("a");
  const d = a.deleteKey("k");
  const s = a.setKey("k", "back");
  const p = new SyncReplica("p");
  p.receive([s]);
  expect(p.pendingCount()).toBe(1);
  p.receive([d]);
  expect(p.pendingCount()).toBe(0);
  expect(p.map.get("k")).toBe("back");
});
check("LWW stale delete loses to newer set under all orders", () => {
  const a = new SyncReplica("a");
  const b = new SyncReplica("b");
  const d = a.deleteKey("k");
  b.setKey("w1", 1);
  b.setKey("k", "alive");
  const p1 = new SyncReplica("p1");
  const p2 = new SyncReplica("p2");
  p1.receive([d, ...b.computeDelta({})]);
  p2.receive([...b.computeDelta({}), d]);
  expect(p1.map.get("k")).toBe("alive");
  expect(p2.map.get("k")).toBe("alive");
});
check("LWW equal-timestamp deterministic tie-breaking favors higher replicaId", () => {
  const m1 = new LwwMap();
  const m2 = new LwwMap();
  const opA = { replicaId: "a", seq: 1, deps: {}, stamp: { lamport: 1, replicaId: "a" }, kind: "map_set" as const, key: "k", value: "A" };
  const opZ = { replicaId: "z", seq: 1, deps: {}, stamp: { lamport: 1, replicaId: "z" }, kind: "map_set" as const, key: "k", value: "Z" };
  m1.apply(opA);
  m1.apply(opZ);
  m2.apply(opZ);
  m2.apply(opA);
  expect(m1.get("k")).toBe("Z");
  expect(m2.get("k")).toBe("Z");
});
check("compactTombstones keeps tombstones if any known peer missed them", () => {
  const a = new SyncReplica("a");
  const d = a.deleteKey("tmp");
  expect(a.map.tombstoneCount()).toBe(1);
  expect(a.map.compactTombstones(["a", "b"], { a: { a: d.seq }, b: { a: 0 } })).toBe(0);
  expect(a.map.tombstoneCount()).toBe(1);
  expect(a.map.compactTombstones(["a", "b"], { a: { a: d.seq }, b: { a: d.seq } })).toBe(1);
  expect(a.map.tombstoneCount()).toBe(0);
});
check("MV-Register keeps concurrent values across 3 replicas sorted identically", () => {
  const a = new SyncReplica("a");
  const b = new SyncReplica("b");
  const c = new SyncReplica("c");
  const oa = a.setRegister("v", "A");
  const ob = b.setRegister("v", "B");
  const oc = c.setRegister("v", "C");
  const r1 = new SyncReplica("r1");
  const r2 = new SyncReplica("r2");
  r1.receive([oa, ob, oc]);
  r2.receive([oc, oa, ob]);
  expect(r1.registers.get("v")).toEqual(["A", "B", "C"]);
  expect(r2.registers.get("v")).toEqual(["A", "B", "C"]);
});
check("MV-Register ignores delayed causally older write after overwrite", () => {
  const a = new SyncReplica("a");
  const w1 = a.setRegister("s", "v1");
  const w2 = a.setRegister("s", "v2");
  const r = new SyncReplica("r");
  r.receive([w1, w2]);
  r.registers.apply(w1);
  expect(r.registers.get("s")).toEqual(["v2"]);
});
check("MV-Register concurrent resolution from one branch keeps orthogonal concurrent branch", () => {
  const a = new SyncReplica("a");
  const b = new SyncReplica("b");
  const c = new SyncReplica("c");
  const wa = a.setRegister("k", "fromA");
  const wb = b.setRegister("k", "fromB");
  const wc = c.setRegister("k", "fromC");
  a.receive([wb]);
  const mergedAB = a.setRegister("k", "mergedAB");
  const r1 = new SyncReplica("r1");
  const r2 = new SyncReplica("r2");
  r1.receive([wa, wb, mergedAB, wc]);
  r2.receive([wc, wb, wa, mergedAB]);
  expect(r1.registers.get("k")).toEqual(["fromC", "mergedAB"]);
  expect(r2.registers.get("k")).toEqual(["fromC", "mergedAB"]);
});
check("exportSnapshot + importSnapshot preserves LWW tombstones, RGA, MV-Register, buffer, and clock", () => {
  const a = new SyncReplica("a");
  const b = new SyncReplica("b");
  const c = new SyncReplica("c");
  const old = a.setKey("gone", "oldVal");
  b.setKey("bump", 1);
  b.deleteKey("gone");
  const item1 = a.insertAfter(null, "keep");
  const late = c.setRegister("r", "A");
  b.setRegister("r", "B");

  const b2 = new SyncReplica("b");
  b2.importSnapshot(b.exportSnapshot());
  b2.receive([old, item1, late]);
  expect(b2.map.get("gone")).toBeUndefined();
  expect(b2.list.values()).toEqual(["keep"]);
  expect(b2.registers.get("r")).toEqual(["A", "B"]);
  expect(b2.computeDelta(b2.getClock())).toEqual([]);
});
check("exportSnapshot clones deeply so external mutation does not corrupt replica", () => {
  const a = new SyncReplica("a");
  a.setKey("k", "v");
  const snap = a.exportSnapshot();
  snap.clock.a = 999;
  expect(a.getClock().a).toBe(1);
});
check("importSnapshot throws on mismatched replicaId", () => {
  const a = new SyncReplica("a");
  const b = new SyncReplica("b");
  expect(() => b.importSnapshot(a.exportSnapshot())).toThrow();
});
check("snapshot preserves pending buffered ops across restart and drains once missing dep arrives", () => {
  const src = new SyncReplica("s");
  const o1 = src.insertAfter(null, "one");
  const o2 = src.insertAfter(o1.id, "two");
  const r1 = new SyncReplica("r");
  r1.receive([o2]);
  expect(r1.pendingCount()).toBe(1);
  const r2 = new SyncReplica("r");
  r2.importSnapshot(r1.exportSnapshot());
  expect(r2.pendingCount()).toBe(1);
  r2.receive([o1]);
  expect(r2.pendingCount()).toBe(0);
  expect(r2.list.values()).toEqual(["one", "two"]);
});
check("isCausallyReady checks missing transitive dependency from third peer", () => {
  const clock = { a: 1 };
  const op = { replicaId: "b", seq: 1, deps: { c: 1 }, stamp: { lamport: 2, replicaId: "b" }, kind: "map_set" as const, key: "k", value: 1 };
  expect(isCausallyReady(clock, op)).toBe(false);
  expect(isCausallyReady({ a: 1, c: 1 }, op)).toBe(true);
});
check("transitive 3-replica causal chain resolves when delivered completely backwards", () => {
  const a = new SyncReplica("a");
  const b = new SyncReplica("b");
  const c = new SyncReplica("c");
  const opA = a.insertAfter(null, "1");
  b.receive([opA]);
  const opB = b.insertAfter(opA.id, "2");
  c.receive([opA, opB]);
  const opC = c.insertAfter(opB.id, "3");
  const target = new SyncReplica("t");
  target.receive([opC, opB]);
  expect(target.pendingCount()).toBe(2);
  target.receive([opA]);
  expect(target.pendingCount()).toBe(0);
  expect(target.list.values()).toEqual(["1", "2", "3"]);
});
check("duplicate deliveries are idempotent across map, list, and register", () => {
  const a = new SyncReplica("a");
  const op1 = a.insertAfter(null, "X");
  const op2 = a.setKey("k", 42);
  const op3 = a.setRegister("r", 99);
  const p = new SyncReplica("p");
  expect(p.receive([op1, op2, op3])).toBe(3);
  expect(p.receive([op1, op2, op3])).toBe(0);
  expect(p.list.values()).toEqual(["X"]);
});
check("3-replica network partition + concurrent edits + heal convergence across 6 permutations", () => {
  const rA = new SyncReplica("a");
  const rB = new SyncReplica("b");
  const rC = new SyncReplica("c");
  const a1 = rA.insertAfter(null, "a1");
  const a2 = rA.insertAfter(a1.id, "a2");
  const a3 = rA.setRegister("mode", "fast");
  const b1 = rB.insertAfter(null, "b1");
  const b2 = rB.insertAfter(b1.id, "b2");
  const b3 = rB.setRegister("mode", "safe");
  const c1 = rC.insertAfter(null, "c1");
  const c2 = rC.setKey("owner", "c");

  const chunks = [
    [a1, a2, a3],
    [b1, b2, b3],
    [c1, c2],
  ];
  const perms = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const results = perms.map((order, idx) => {
    const p = new SyncReplica(\`p\${idx}\`);
    for (const cIdx of order) p.receive(chunks[cIdx]!);
    return {
      list: p.list.values(),
      map: p.map.entries(),
      reg: p.registers.get("mode"),
    };
  });
  for (let i = 1; i < results.length; i++) {
    expect(results[i]).toEqual(results[0]);
  }
});
check("RGA insert after tombstone preserves relative ordering", () => {
  const a = new SyncReplica("a");
  const b = new SyncReplica("b");
  const x = a.insertAfter(null, "X");
  b.receive([x]);
  const delX = b.deleteElem(x.id);
  const afterX = a.insertAfter(x.id, "Y");
  const p1 = new SyncReplica("p1");
  const p2 = new SyncReplica("p2");
  p1.receive([x, delX, afterX]);
  p2.receive([x, afterX, delX]);
  expect(p1.list.values()).toEqual(["Y"]);
  expect(p2.list.values()).toEqual(["Y"]);
});
check("RGA throws when anchor is missing during direct list application", () => {
  const list = new RgaList();
  expect(() => list.apply({
    kind: "rga_ins",
    replicaId: "a",
    seq: 1,
    deps: {},
    stamp: { lamport: 1, replicaId: "a" },
    id: { lamport: 1, replicaId: "a", seq: 1 },
    afterId: { lamport: 99, replicaId: "z", seq: 1 },
    value: "orphan",
  })).toThrow();
});
check("mergeClocks computes element-wise maximum without mutating inputs", () => {
  const a = { r1: 2, r2: 1 };
  const b = { r1: 1, r2: 4, r3: 2 };
  const merged = mergeClocks(a, b);
  expect(merged).toEqual({ r1: 2, r2: 4, r3: 2 });
  expect(a).toEqual({ r1: 2, r2: 1 });
});
check("bidirectional computeDelta convergence reaches identical map, list, and register states", () => {
  const a = new SyncReplica("a");
  const b = new SyncReplica("b");
  const base = a.insertAfter(null, "start");
  a.setKey("mode", "v1");
  a.setRegister("tag", "alpha");
  b.receive(a.computeDelta(b.getClock()));
  a.insertAfter(base.id, "fromA");
  b.insertAfter(base.id, "fromB");
  b.setKey("mode", "v2");
  b.setRegister("tag", "beta");
  const toB = a.computeDelta(b.getClock());
  const toA = b.computeDelta(a.getClock());
  a.receive(toA);
  b.receive(toB);
  expect(a.list.values()).toEqual(b.list.values());
  expect(a.map.entries()).toEqual(b.map.entries());
  expect(a.registers.get("tag")).toEqual(b.registers.get("tag"));
});
`;

export const deepSyncCrdtTask: EvalTask = {
	id: "deep-sync-crdt",
	category: "implement",
	title:
		"Offline-first CRDT sync engine with LWW-Map, RGA-List, MV-Register & snapshots",
	seedArchetype: "sasha",
	timeoutMs: 360_000,
	prompt: [
		"Harden and complete the multi-file TypeScript CRDT sync engine (`src/types.ts`, `src/clock.ts`, `src/lww-map.ts`, `src/rga-list.ts`, `src/mv-register.ts`, `src/sync.ts`, `src/index.ts`, and `test/`).",
		"",
		"Engineering requirements & distributed consistency guarantees:",
		"1. `src/clock.ts`: Enforce strict total tie-breaking (`compareStamps` by `lamport` then lexicographical `replicaId`) and strict causal delivery checks (`isCausallyReady` verifying sequence continuity and all transitive `op.deps`).",
		"2. `src/lww-map.ts`: Prevent delayed stale writes from resurrecting deleted keys, ensure newer writes supersede older tombstones, and make `compactTombstones(knownPeers, peerClocks)` prune deleted tombstones ONLY when every peer in `knownPeers` is present in `peerClocks` and has observed the tombstone's origin.",
		"3. `src/rga-list.ts`: Throw when an anchor `afterId` is missing, deduplicate repeated operations, and ensure strong eventual consistency under any permutation of concurrent multi-replica inserts/deletes at shared anchors.",
		"4. `src/mv-register.ts`: Currently overwrites concurrent conflicting values with last arrival instead of tracking causal versions. Implement true Multi-Value Register semantics: keep all causally concurrent values (sorted deterministically by `compareStamps`), drop values causally dominated by a newer write, and ignore causally dominated incoming writes.",
		"5. `src/sync.ts`: Buffer out-of-order causally unready operations and drain them as dependencies arrive; filter `computeDelta(remoteClock)` strictly; and implement deep snapshot serialization (`exportSnapshot()` / `importSnapshot(snap)`) preserving vector clock, Lamport clock, LWW/RGA tombstones, MV-Register state, op log, and buffered ops (throwing on replicaId mismatch).",
		"6. Verification: Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`, clean `tsc --noEmit`), keep starter tests green, and add thorough regression tests in `test/`.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, CRDT_STARTER_FILES);
	},
	async grade(dir) {
		return gradeDeepTask(dir, {
			imports: `import { expect } from "bun:test";\nimport { LwwMap, MvRegister, RgaList, SyncReplica, compareClocks, compareElemIds, compareStamps, isCausallyReady, mergeClocks } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: CRDT_STARTER_FILES,
		});
	},
};
