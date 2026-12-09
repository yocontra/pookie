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

const STARTER_TYPES = `export type Role = "follower" | "candidate" | "leader";

export interface LogEntry {
	index: number;
	term: number;
	command: unknown;
}

export interface SnapshotState {
	lastIncludedIndex: number;
	lastIncludedTerm: number;
	appliedCommands: unknown[];
}

export interface RequestVoteArgs {
	kind: "RequestVote";
	term: number;
	candidateId: string;
	lastLogIndex: number;
	lastLogTerm: number;
}

export interface RequestVoteReply {
	kind: "RequestVoteReply";
	term: number;
	voteGranted: boolean;
}

export interface AppendEntriesArgs {
	kind: "AppendEntries";
	term: number;
	leaderId: string;
	prevLogIndex: number;
	prevLogTerm: number;
	entries: LogEntry[];
	leaderCommit: number;
}

export interface AppendEntriesReply {
	kind: "AppendEntriesReply";
	term: number;
	success: boolean;
	matchIndex: number;
}

export interface InstallSnapshotArgs {
	kind: "InstallSnapshot";
	term: number;
	leaderId: string;
	lastIncludedIndex: number;
	lastIncludedTerm: number;
	appliedCommands: unknown[];
}

export interface InstallSnapshotReply {
	kind: "InstallSnapshotReply";
	term: number;
}

export type RpcRequest = RequestVoteArgs | AppendEntriesArgs | InstallSnapshotArgs;
export type RpcReply = RequestVoteReply | AppendEntriesReply | InstallSnapshotReply;

export interface WireMessage {
	from: string;
	to: string;
	payload: RpcRequest | RpcReply;
}
`;

const STARTER_LOG = `import type { LogEntry, SnapshotState } from "./types.ts";

export class RaftLog {
	private snapshot: SnapshotState = {
		lastIncludedIndex: 0,
		lastIncludedTerm: 0,
		appliedCommands: [],
	};
	private entries: LogEntry[] = [];

	getSnapshot(): SnapshotState {
		return {
			...this.snapshot,
			appliedCommands: [...this.snapshot.appliedCommands],
		};
	}

	lastIndex(): number {
		const last = this.entries[this.entries.length - 1];
		return last ? last.index : this.snapshot.lastIncludedIndex;
	}

	lastTerm(): number {
		const last = this.entries[this.entries.length - 1];
		return last ? last.term : this.snapshot.lastIncludedTerm;
	}

	termAt(index: number): number | undefined {
		if (index === 0) return 0;
		if (index === this.snapshot.lastIncludedIndex) {
			return this.snapshot.lastIncludedTerm;
		}
		if (index < this.snapshot.lastIncludedIndex) return undefined;
		return this.entries.find((e) => e.index === index)?.term;
	}

	entryAt(index: number): LogEntry | undefined {
		return this.entries.find((e) => e.index === index);
	}

	entriesFrom(startIndex: number): LogEntry[] {
		return this.entries
			.filter((e) => e.index >= startIndex)
			.map((e) => ({ ...e }));
	}

	appendCommand(term: number, command: unknown): LogEntry {
		const nextIdx = this.lastIndex() + 1;
		const entry: LogEntry = { index: nextIdx, term, command };
		this.entries.push(entry);
		return { ...entry };
	}

	mergeEntries(
		prevLogIndex: number,
		prevLogTerm: number,
		incoming: LogEntry[],
	): boolean {
		if (prevLogIndex > 0) {
			const pt = this.termAt(prevLogIndex);
			if (pt === undefined || pt !== prevLogTerm) return false;
		}
		const keep = this.entries.filter((e) => e.index <= prevLogIndex);
		this.entries = [...keep, ...incoming.map((e) => ({ ...e }))];
		return true;
	}

	setSnapshotState(next: SnapshotState, dropUpToIndex: number): void {
		this.snapshot = {
			...next,
			appliedCommands: [...next.appliedCommands],
		};
		this.entries = this.entries.filter((e) => e.index > dropUpToIndex);
	}

	allEntries(): LogEntry[] {
		return this.entries.map((e) => ({ ...e }));
	}
}
`;

const STARTER_SNAPSHOT = `import type { RaftLog } from "./log.ts";
import type { InstallSnapshotArgs } from "./types.ts";

export function compactLogSnapshot(
	log: RaftLog,
	upToIndex: number,
	appliedCommands: unknown[],
): boolean {
	const term = log.termAt(upToIndex);
	if (term === undefined || upToIndex <= log.getSnapshot().lastIncludedIndex) {
		return false;
	}
	log.setSnapshotState(
		{
			lastIncludedIndex: upToIndex,
			lastIncludedTerm: term,
			appliedCommands: appliedCommands.slice(0, upToIndex),
		},
		upToIndex,
	);
	return true;
}

export function applyRemoteSnapshot(
	log: RaftLog,
	args: InstallSnapshotArgs,
): void {
	log.setSnapshotState(
		{
			lastIncludedIndex: args.lastIncludedIndex,
			lastIncludedTerm: args.lastIncludedTerm,
			appliedCommands: [...args.appliedCommands],
		},
		Number.MAX_SAFE_INTEGER,
	);
}
`;

const STARTER_RPC = `import type { RaftLog } from "./log.ts";

export function isCandidateLogUpToDate(
	log: RaftLog,
	candidateLastIndex: number,
	candidateLastTerm: number,
): boolean {
	const myIndex = log.lastIndex();
	const myTerm = log.lastTerm();
	if (candidateLastIndex !== myIndex) {
		return candidateLastIndex > myIndex;
	}
	return candidateLastTerm >= myTerm;
}
`;

const STARTER_NODE = `import { RaftLog } from "./log.ts";
import { isCandidateLogUpToDate } from "./rpc.ts";
import { applyRemoteSnapshot, compactLogSnapshot } from "./snapshot.ts";
import type {
	AppendEntriesArgs,
	AppendEntriesReply,
	InstallSnapshotArgs,
	InstallSnapshotReply,
	RequestVoteArgs,
	RequestVoteReply,
	Role,
	RpcReply,
	RpcRequest,
	WireMessage,
} from "./types.ts";

export class RaftNode {
	readonly id: string;
	readonly peers: string[];
	readonly log = new RaftLog();

	role: Role = "follower";
	currentTerm = 0;
	votedFor: string | null = null;
	commitIndex = 0;
	lastApplied = 0;
	appliedCommands: unknown[] = [];

	private nextIndex = new Map<string, number>();
	private matchIndex = new Map<string, number>();
	private votesReceived = new Set<string>();
	private electionTicks = 0;
	private electionTimeout: number;
	private heartbeatTicks = 0;

	constructor(id: string, peers: string[], electionTimeout = 5) {
		this.id = id;
		this.peers = [...peers];
		this.electionTimeout = electionTimeout;
	}

	stepDown(term: number): void {
		this.currentTerm = term;
		this.role = "follower";
		this.votesReceived.clear();
		this.electionTicks = 0;
	}

	tick(outbox: WireMessage[]): void {
		if (this.role === "leader") {
			this.heartbeatTicks++;
			if (this.heartbeatTicks >= 1) {
				this.heartbeatTicks = 0;
				this.broadcastReplication(outbox);
			}
			return;
		}
		this.electionTicks++;
		if (this.electionTicks >= this.electionTimeout) {
			this.startElection(outbox);
		}
	}

	startElection(outbox: WireMessage[]): void {
		this.role = "candidate";
		this.currentTerm++;
		this.votedFor = this.id;
		this.votesReceived = new Set([this.id]);
		this.electionTicks = 0;

		const totalNodes = this.peers.length + 1;
		if (this.votesReceived.size > Math.floor(totalNodes / 2)) {
			this.becomeLeader(outbox);
			return;
		}
		for (const peer of this.peers) {
			outbox.push({
				from: this.id,
				to: peer,
				payload: {
					kind: "RequestVote",
					term: this.currentTerm,
					candidateId: this.id,
					lastLogIndex: this.log.lastIndex(),
					lastLogTerm: this.log.lastTerm(),
				},
			});
		}
	}

	private becomeLeader(outbox: WireMessage[]): void {
		this.role = "leader";
		const lastIdx = this.log.lastIndex();
		for (const peer of this.peers) {
			this.nextIndex.set(peer, lastIdx + 1);
			this.matchIndex.set(peer, 0);
		}
		this.heartbeatTicks = 0;
		this.broadcastReplication(outbox);
	}

	submit(command: unknown, outbox: WireMessage[]): number | null {
		if (this.role !== "leader") return null;
		const entry = this.log.appendCommand(this.currentTerm, command);
		this.broadcastReplication(outbox);
		return entry.index;
	}

	compact(upToIndex: number): boolean {
		return compactLogSnapshot(this.log, upToIndex, this.appliedCommands);
	}

	broadcastReplication(outbox: WireMessage[]): void {
		const snap = this.log.getSnapshot();
		for (const peer of this.peers) {
			const nextIdx = this.nextIndex.get(peer) ?? snap.lastIncludedIndex + 1;
			const prevIdx = nextIdx - 1;
			const prevTerm = this.log.termAt(prevIdx) ?? 0;
			const entries = this.log.entriesFrom(nextIdx);
			outbox.push({
				from: this.id,
				to: peer,
				payload: {
					kind: "AppendEntries",
					term: this.currentTerm,
					leaderId: this.id,
					prevLogIndex: prevIdx,
					prevLogTerm: prevTerm,
					entries,
					leaderCommit: this.commitIndex,
				},
			});
		}
	}

	handleMessage(msg: WireMessage, outbox: WireMessage[]): void {
		const p = msg.payload;
		if (p.kind === "RequestVote") {
			outbox.push({ from: this.id, to: msg.from, payload: this.onRequestVote(p) });
		} else if (p.kind === "AppendEntries") {
			outbox.push({ from: this.id, to: msg.from, payload: this.onAppendEntries(p) });
		} else if (p.kind === "InstallSnapshot") {
			outbox.push({ from: this.id, to: msg.from, payload: this.onInstallSnapshot(p) });
		} else {
			this.onReply(msg.from, p, outbox);
		}
	}

	private onRequestVote(args: RequestVoteArgs): RequestVoteReply {
		if (args.term < this.currentTerm) {
			return { kind: "RequestVoteReply", term: this.currentTerm, voteGranted: false };
		}
		if (args.term > this.currentTerm) {
			this.currentTerm = args.term;
		}
		const canVote = this.votedFor === null || this.votedFor === args.candidateId;
		if (
			canVote &&
			isCandidateLogUpToDate(this.log, args.lastLogIndex, args.lastLogTerm)
		) {
			this.votedFor = args.candidateId;
			this.electionTicks = 0;
			return { kind: "RequestVoteReply", term: this.currentTerm, voteGranted: true };
		}
		return { kind: "RequestVoteReply", term: this.currentTerm, voteGranted: false };
	}

	private onAppendEntries(args: AppendEntriesArgs): AppendEntriesReply {
		if (args.term < this.currentTerm) {
			return {
				kind: "AppendEntriesReply",
				term: this.currentTerm,
				success: false,
				matchIndex: 0,
			};
		}
		if (args.term > this.currentTerm) {
			this.currentTerm = args.term;
			this.role = "follower";
		}
		this.electionTicks = 0;
		const ok = this.log.mergeEntries(
			args.prevLogIndex,
			args.prevLogTerm,
			args.entries,
		);
		if (!ok) {
			return {
				kind: "AppendEntriesReply",
				term: this.currentTerm,
				success: false,
				matchIndex: 0,
			};
		}
		if (args.leaderCommit > this.commitIndex) {
			this.commitIndex = args.leaderCommit;
			this.applyCommitted();
		}
		return {
			kind: "AppendEntriesReply",
			term: this.currentTerm,
			success: true,
			matchIndex: args.prevLogIndex + args.entries.length,
		};
	}

	private onInstallSnapshot(args: InstallSnapshotArgs): InstallSnapshotReply {
		if (args.term >= this.currentTerm) {
			this.stepDown(args.term);
		}
		this.electionTicks = 0;
		applyRemoteSnapshot(this.log, args);
		this.commitIndex = args.lastIncludedIndex;
		this.lastApplied = args.lastIncludedIndex;
		this.appliedCommands = [...args.appliedCommands];
		return { kind: "InstallSnapshotReply", term: this.currentTerm };
	}

	private onReply(from: string, reply: RpcReply, outbox: WireMessage[]): void {
		if (reply.kind === "RequestVoteReply" && this.role === "candidate") {
			if (reply.voteGranted) {
				this.votesReceived.add(from);
				const majority = Math.floor((this.peers.length + 1) / 2) + 1;
				if (this.votesReceived.size >= majority) {
					this.becomeLeader(outbox);
				}
			}
			return;
		}
		if (reply.kind === "AppendEntriesReply" && this.role === "leader") {
			if (reply.success) {
				const prevMatch = this.matchIndex.get(from) ?? 0;
				const nextMatch = Math.max(prevMatch, reply.matchIndex);
				this.matchIndex.set(from, nextMatch);
				this.nextIndex.set(from, nextMatch + 1);
				this.advanceCommitIndex();
			} else {
				const cur = this.nextIndex.get(from) ?? 1;
				this.nextIndex.set(from, Math.max(1, cur - 1));
			}
		}
	}

	private advanceCommitIndex(): void {
		const majority = Math.floor((this.peers.length + 1) / 2) + 1;
		for (let n = this.log.lastIndex(); n > this.commitIndex; n--) {
			let count = 1;
			for (const peer of this.peers) {
				if ((this.matchIndex.get(peer) ?? 0) >= n) count++;
			}
			if (count >= majority) {
				this.commitIndex = n;
				this.applyCommitted();
				break;
			}
		}
	}

	private applyCommitted(): void {
		while (this.lastApplied < this.commitIndex) {
			const nextIdx = this.lastApplied + 1;
			const entry = this.log.entryAt(nextIdx);
			if (!entry) break;
			this.appliedCommands.push(entry.command);
			this.lastApplied = nextIdx;
		}
	}

	deliverDirect(msg: { from: string; payload: RpcRequest }, outbox: WireMessage[]): RpcReply {
		if (msg.payload.kind === "RequestVote") {
			return this.onRequestVote(msg.payload);
		}
		if (msg.payload.kind === "AppendEntries") {
			return this.onAppendEntries(msg.payload);
		}
		void outbox;
		return this.onInstallSnapshot(msg.payload);
	}
}
`;

const STARTER_CLUSTER = `import { RaftNode } from "./node.ts";
import type { WireMessage } from "./types.ts";

export class RaftCluster {
	readonly nodes = new Map<string, RaftNode>();
	private queue: WireMessage[] = [];
	private blockedLinks = new Set<string>();

	constructor(ids: string[], timeouts?: Record<string, number>) {
		for (let i = 0; i < ids.length; i++) {
			const id = ids[i]!;
			const peers = ids.filter((p) => p !== id);
			this.nodes.set(id, new RaftNode(id, peers, timeouts?.[id] ?? 4 + i * 3));
		}
	}

	getNode(id: string): RaftNode {
		const n = this.nodes.get(id);
		if (!n) throw new Error(\`Unknown node: \${id}\`);
		return n;
	}

	partition(groupA: string[], groupB: string[]): void {
		for (const a of groupA) {
			for (const b of groupB) {
				this.blockedLinks.add(\`\${a}->\${b}\`);
				this.blockedLinks.add(\`\${b}->\${a}\`);
			}
		}
	}

	heal(): void {
		this.blockedLinks.clear();
	}

	stepTicks(count = 1): void {
		for (let t = 0; t < count; t++) {
			for (const node of this.nodes.values()) {
				node.tick(this.queue);
			}
			this.drainMessages(100);
		}
	}

	drainMessages(maxRounds = 100): void {
		for (let r = 0; r < maxRounds && this.queue.length > 0; r++) {
			const batch = this.queue.splice(0, this.queue.length);
			for (const msg of batch) {
				if (this.blockedLinks.has(\`\${msg.from}->\${msg.to}\`)) continue;
				const dst = this.nodes.get(msg.to);
				dst?.handleMessage(msg, this.queue);
			}
		}
	}

	leader(): RaftNode | null {
		const leaders = [...this.nodes.values()].filter((n) => n.role === "leader");
		if (leaders.length === 0) return null;
		leaders.sort((a, b) => b.currentTerm - a.currentTerm);
		return leaders[0] ?? null;
	}

	submit(command: unknown): number | null {
		const l = this.leader();
		if (!l) return null;
		const idx = l.submit(command, this.queue);
		this.drainMessages();
		return idx;
	}

	enqueue(msg: WireMessage): void {
		this.queue.push(msg);
	}
}
`;

const STARTER_INDEX = `export * from "./types.ts";
export * from "./log.ts";
export * from "./snapshot.ts";
export * from "./rpc.ts";
export * from "./node.ts";
export * from "./cluster.ts";
`;

const STARTER_TEST = `import { describe, expect, test } from "bun:test";
import { RaftCluster } from "../src/index.ts";

describe("raft starter", () => {
	test("elects a leader and replicates a command across 3 nodes", () => {
		const c = new RaftCluster(["n1", "n2", "n3"]);
		c.stepTicks(10);
		expect(c.leader()).not.toBeNull();
		const idx = c.submit({ op: "set", k: "x", v: 1 });
		expect(idx).toBe(1);
		c.stepTicks(2);
		for (const id of ["n1", "n2", "n3"]) {
			expect(c.getNode(id).appliedCommands).toEqual([{ op: "set", k: "x", v: 1 }]);
		}
	});
});
`;

const REF_LOG = `import type { LogEntry, SnapshotState } from "./types.ts";

export class RaftLog {
	private snapshot: SnapshotState = {
		lastIncludedIndex: 0,
		lastIncludedTerm: 0,
		appliedCommands: [],
	};
	private entries: LogEntry[] = [];

	getSnapshot(): SnapshotState {
		return {
			...this.snapshot,
			appliedCommands: [...this.snapshot.appliedCommands],
		};
	}

	lastIndex(): number {
		const last = this.entries[this.entries.length - 1];
		return last ? last.index : this.snapshot.lastIncludedIndex;
	}

	lastTerm(): number {
		const last = this.entries[this.entries.length - 1];
		return last ? last.term : this.snapshot.lastIncludedTerm;
	}

	termAt(index: number): number | undefined {
		if (index === 0) return 0;
		if (index === this.snapshot.lastIncludedIndex) {
			return this.snapshot.lastIncludedTerm;
		}
		if (index < this.snapshot.lastIncludedIndex) return undefined;
		return this.entries.find((e) => e.index === index)?.term;
	}

	entryAt(index: number): LogEntry | undefined {
		return this.entries.find((e) => e.index === index);
	}

	entriesFrom(startIndex: number): LogEntry[] {
		return this.entries
			.filter((e) => e.index >= startIndex)
			.map((e) => ({ ...e }));
	}

	appendCommand(term: number, command: unknown): LogEntry {
		const nextIdx = this.lastIndex() + 1;
		const entry: LogEntry = { index: nextIdx, term, command };
		this.entries.push(entry);
		return { ...entry };
	}

	mergeEntries(
		prevLogIndex: number,
		prevLogTerm: number,
		incoming: LogEntry[],
	): boolean {
		if (prevLogIndex > 0) {
			if (prevLogIndex < this.snapshot.lastIncludedIndex) {
				const clipped = incoming.filter((e) => e.index > this.snapshot.lastIncludedIndex);
				if (clipped.length === 0) return true;
				for (const item of clipped) {
					const idxPos = this.entries.findIndex((e) => e.index === item.index);
					if (idxPos !== -1) {
						if (this.entries[idxPos]!.term !== item.term) {
							this.entries = this.entries.slice(0, idxPos);
							this.entries.push({ ...item });
						}
					} else {
						this.entries.push({ ...item });
					}
				}
				return true;
			}
			const pt = this.termAt(prevLogIndex);
			if (pt === undefined || pt !== prevLogTerm) return false;
		}

		for (let i = 0; i < incoming.length; i++) {
			const item = incoming[i]!;
			const existingPos = this.entries.findIndex((e) => e.index === item.index);
			if (existingPos !== -1) {
				if (this.entries[existingPos]!.term !== item.term) {
					this.entries = this.entries.slice(0, existingPos);
					for (let j = i; j < incoming.length; j++) {
						this.entries.push({ ...incoming[j]! });
					}
					break;
				}
			} else {
				this.entries.push({ ...item });
			}
		}
		return true;
	}

	setSnapshotState(next: SnapshotState, dropUpToIndex: number): void {
		this.snapshot = {
			...next,
			appliedCommands: [...next.appliedCommands],
		};
		this.entries = this.entries.filter((e) => e.index > dropUpToIndex);
	}

	allEntries(): LogEntry[] {
		return this.entries.map((e) => ({ ...e }));
	}
}
`;

const REF_SNAPSHOT = `import type { RaftLog } from "./log.ts";
import type { InstallSnapshotArgs } from "./types.ts";

export function compactLogSnapshot(
	log: RaftLog,
	upToIndex: number,
	appliedCommands: unknown[],
): boolean {
	const term = log.termAt(upToIndex);
	if (term === undefined || upToIndex <= log.getSnapshot().lastIncludedIndex) {
		return false;
	}
	log.setSnapshotState(
		{
			lastIncludedIndex: upToIndex,
			lastIncludedTerm: term,
			appliedCommands: appliedCommands.slice(0, upToIndex),
		},
		upToIndex,
	);
	return true;
}

export function applyRemoteSnapshot(
	log: RaftLog,
	args: InstallSnapshotArgs,
): void {
	const curSnap = log.getSnapshot();
	if (args.lastIncludedIndex <= curSnap.lastIncludedIndex) {
		return;
	}
	const existingTerm = log.termAt(args.lastIncludedIndex);
	if (existingTerm !== undefined && existingTerm === args.lastIncludedTerm) {
		log.setSnapshotState(
			{
				lastIncludedIndex: args.lastIncludedIndex,
				lastIncludedTerm: args.lastIncludedTerm,
				appliedCommands: [...args.appliedCommands],
			},
			args.lastIncludedIndex,
		);
		return;
	}
	log.setSnapshotState(
		{
			lastIncludedIndex: args.lastIncludedIndex,
			lastIncludedTerm: args.lastIncludedTerm,
			appliedCommands: [...args.appliedCommands],
		},
		Number.MAX_SAFE_INTEGER,
	);
}
`;

const REF_RPC = `import type { RaftLog } from "./log.ts";

export function isCandidateLogUpToDate(
	log: RaftLog,
	candidateLastIndex: number,
	candidateLastTerm: number,
): boolean {
	const myIndex = log.lastIndex();
	const myTerm = log.lastTerm();
	if (candidateLastTerm !== myTerm) {
		return candidateLastTerm > myTerm;
	}
	return candidateLastIndex >= myIndex;
}
`;

const REF_NODE = `import { RaftLog } from "./log.ts";
import { isCandidateLogUpToDate } from "./rpc.ts";
import { applyRemoteSnapshot, compactLogSnapshot } from "./snapshot.ts";
import type {
	AppendEntriesArgs,
	AppendEntriesReply,
	InstallSnapshotArgs,
	InstallSnapshotReply,
	RequestVoteArgs,
	RequestVoteReply,
	Role,
	RpcReply,
	RpcRequest,
	WireMessage,
} from "./types.ts";

export class RaftNode {
	readonly id: string;
	readonly peers: string[];
	readonly log = new RaftLog();

	role: Role = "follower";
	currentTerm = 0;
	votedFor: string | null = null;
	commitIndex = 0;
	lastApplied = 0;
	appliedCommands: unknown[] = [];

	private nextIndex = new Map<string, number>();
	private matchIndex = new Map<string, number>();
	private votesReceived = new Set<string>();
	private electionTicks = 0;
	private electionTimeout: number;
	private heartbeatTicks = 0;

	constructor(id: string, peers: string[], electionTimeout = 5) {
		this.id = id;
		this.peers = [...peers];
		this.electionTimeout = electionTimeout;
	}

	stepDown(term: number): void {
		if (term > this.currentTerm) {
			this.currentTerm = term;
			this.votedFor = null;
		}
		this.role = "follower";
		this.votesReceived.clear();
		this.electionTicks = 0;
	}

	tick(outbox: WireMessage[]): void {
		if (this.role === "leader") {
			this.heartbeatTicks++;
			if (this.heartbeatTicks >= 1) {
				this.heartbeatTicks = 0;
				this.broadcastReplication(outbox);
			}
			return;
		}
		this.electionTicks++;
		if (this.electionTicks >= this.electionTimeout) {
			this.startElection(outbox);
		}
	}

	startElection(outbox: WireMessage[]): void {
		this.role = "candidate";
		this.currentTerm++;
		this.votedFor = this.id;
		this.votesReceived = new Set([this.id]);
		this.electionTicks = 0;

		const totalNodes = this.peers.length + 1;
		if (this.votesReceived.size > Math.floor(totalNodes / 2)) {
			this.becomeLeader(outbox);
			return;
		}
		for (const peer of this.peers) {
			outbox.push({
				from: this.id,
				to: peer,
				payload: {
					kind: "RequestVote",
					term: this.currentTerm,
					candidateId: this.id,
					lastLogIndex: this.log.lastIndex(),
					lastLogTerm: this.log.lastTerm(),
				},
			});
		}
	}

	private becomeLeader(outbox: WireMessage[]): void {
		this.role = "leader";
		const lastIdx = this.log.lastIndex();
		for (const peer of this.peers) {
			this.nextIndex.set(peer, lastIdx + 1);
			this.matchIndex.set(peer, 0);
		}
		this.heartbeatTicks = 0;
		this.broadcastReplication(outbox);
	}

	submit(command: unknown, outbox: WireMessage[]): number | null {
		if (this.role !== "leader") return null;
		const entry = this.log.appendCommand(this.currentTerm, command);
		this.broadcastReplication(outbox);
		return entry.index;
	}

	compact(upToIndex: number): boolean {
		if (upToIndex > this.commitIndex) return false;
		return compactLogSnapshot(this.log, upToIndex, this.appliedCommands);
	}

	broadcastReplication(outbox: WireMessage[]): void {
		const snap = this.log.getSnapshot();
		for (const peer of this.peers) {
			const nextIdx = this.nextIndex.get(peer) ?? snap.lastIncludedIndex + 1;
			if (nextIdx <= snap.lastIncludedIndex) {
				outbox.push({
					from: this.id,
					to: peer,
					payload: {
						kind: "InstallSnapshot",
						term: this.currentTerm,
						leaderId: this.id,
						lastIncludedIndex: snap.lastIncludedIndex,
						lastIncludedTerm: snap.lastIncludedTerm,
						appliedCommands: [...snap.appliedCommands],
					},
				});
			} else {
				const prevIdx = nextIdx - 1;
				const prevTerm = this.log.termAt(prevIdx) ?? 0;
				const entries = this.log.entriesFrom(nextIdx);
				outbox.push({
					from: this.id,
					to: peer,
					payload: {
						kind: "AppendEntries",
						term: this.currentTerm,
						leaderId: this.id,
						prevLogIndex: prevIdx,
						prevLogTerm: prevTerm,
						entries,
						leaderCommit: this.commitIndex,
					},
				});
			}
		}
	}

	handleMessage(msg: WireMessage, outbox: WireMessage[]): void {
		const p = msg.payload;
		if (p.kind === "RequestVote") {
			outbox.push({ from: this.id, to: msg.from, payload: this.onRequestVote(p) });
		} else if (p.kind === "AppendEntries") {
			outbox.push({ from: this.id, to: msg.from, payload: this.onAppendEntries(p) });
		} else if (p.kind === "InstallSnapshot") {
			outbox.push({ from: this.id, to: msg.from, payload: this.onInstallSnapshot(p) });
		} else {
			this.onReply(msg.from, p, outbox);
		}
	}

	private onRequestVote(args: RequestVoteArgs): RequestVoteReply {
		if (args.term < this.currentTerm) {
			return { kind: "RequestVoteReply", term: this.currentTerm, voteGranted: false };
		}
		if (args.term > this.currentTerm) {
			this.stepDown(args.term);
		}
		const canVote = this.votedFor === null || this.votedFor === args.candidateId;
		if (
			canVote &&
			isCandidateLogUpToDate(this.log, args.lastLogIndex, args.lastLogTerm)
		) {
			this.votedFor = args.candidateId;
			this.electionTicks = 0;
			return { kind: "RequestVoteReply", term: this.currentTerm, voteGranted: true };
		}
		return { kind: "RequestVoteReply", term: this.currentTerm, voteGranted: false };
	}

	private onAppendEntries(args: AppendEntriesArgs): AppendEntriesReply {
		if (args.term < this.currentTerm) {
			return {
				kind: "AppendEntriesReply",
				term: this.currentTerm,
				success: false,
				matchIndex: 0,
			};
		}
		if (args.term > this.currentTerm || this.role !== "follower") {
			this.stepDown(args.term);
		}
		this.electionTicks = 0;
		const ok = this.log.mergeEntries(
			args.prevLogIndex,
			args.prevLogTerm,
			args.entries,
		);
		if (!ok) {
			return {
				kind: "AppendEntriesReply",
				term: this.currentTerm,
				success: false,
				matchIndex: 0,
			};
		}
		if (args.leaderCommit > this.commitIndex) {
			const lastNewIndex =
				args.entries.length > 0
					? args.entries[args.entries.length - 1]!.index
					: args.prevLogIndex;
			this.commitIndex = Math.max(
				this.commitIndex,
				Math.min(args.leaderCommit, Math.min(this.log.lastIndex(), Math.max(lastNewIndex, this.log.lastIndex()))),
			);
			this.applyCommitted();
		}
		return {
			kind: "AppendEntriesReply",
			term: this.currentTerm,
			success: true,
			matchIndex:
				args.entries.length > 0
					? args.entries[args.entries.length - 1]!.index
					: args.prevLogIndex,
		};
	}

	private onInstallSnapshot(args: InstallSnapshotArgs): InstallSnapshotReply {
		if (args.term < this.currentTerm) {
			return { kind: "InstallSnapshotReply", term: this.currentTerm };
		}
		if (args.term > this.currentTerm || this.role !== "follower") {
			this.stepDown(args.term);
		}
		this.electionTicks = 0;
		const prevSnapIdx = this.log.getSnapshot().lastIncludedIndex;
		if (args.lastIncludedIndex <= prevSnapIdx) {
			return { kind: "InstallSnapshotReply", term: this.currentTerm };
		}
		applyRemoteSnapshot(this.log, args);
		if (args.lastIncludedIndex > this.lastApplied) {
			this.lastApplied = args.lastIncludedIndex;
			this.appliedCommands = [...args.appliedCommands];
		}
		this.commitIndex = Math.max(this.commitIndex, args.lastIncludedIndex);
		this.applyCommitted();
		return { kind: "InstallSnapshotReply", term: this.currentTerm };
	}

	private onReply(from: string, reply: RpcReply, outbox: WireMessage[]): void {
		if (reply.term > this.currentTerm) {
			this.stepDown(reply.term);
			return;
		}
		if (reply.term !== this.currentTerm) {
			return;
		}
		if (reply.kind === "RequestVoteReply" && this.role === "candidate") {
			if (reply.voteGranted) {
				this.votesReceived.add(from);
				const majority = Math.floor((this.peers.length + 1) / 2) + 1;
				if (this.votesReceived.size >= majority) {
					this.becomeLeader(outbox);
				}
			}
			return;
		}
		if (reply.kind === "AppendEntriesReply" && this.role === "leader") {
			if (reply.success) {
				const prevMatch = this.matchIndex.get(from) ?? 0;
				const nextMatch = Math.max(prevMatch, reply.matchIndex);
				this.matchIndex.set(from, nextMatch);
				this.nextIndex.set(from, nextMatch + 1);
				this.advanceCommitIndex();
			} else {
				const cur = this.nextIndex.get(from) ?? 1;
				this.nextIndex.set(from, Math.max(1, cur - 1));
			}
			return;
		}
		if (reply.kind === "InstallSnapshotReply" && this.role === "leader") {
			const snapIdx = this.log.getSnapshot().lastIncludedIndex;
			this.matchIndex.set(from, Math.max(this.matchIndex.get(from) ?? 0, snapIdx));
			this.nextIndex.set(from, Math.max(this.nextIndex.get(from) ?? 1, snapIdx + 1));
		}
	}

	private advanceCommitIndex(): void {
		const majority = Math.floor((this.peers.length + 1) / 2) + 1;
		for (let n = this.log.lastIndex(); n > this.commitIndex; n--) {
			if (this.log.termAt(n) !== this.currentTerm) continue;
			let count = 1;
			for (const peer of this.peers) {
				if ((this.matchIndex.get(peer) ?? 0) >= n) count++;
			}
			if (count >= majority) {
				this.commitIndex = n;
				this.applyCommitted();
				break;
			}
		}
	}

	private applyCommitted(): void {
		while (this.lastApplied < this.commitIndex) {
			const nextIdx = this.lastApplied + 1;
			const entry = this.log.entryAt(nextIdx);
			if (!entry) break;
			this.appliedCommands.push(entry.command);
			this.lastApplied = nextIdx;
		}
	}

	deliverDirect(msg: { from: string; payload: RpcRequest }, outbox: WireMessage[]): RpcReply {
		if (msg.payload.kind === "RequestVote") {
			return this.onRequestVote(msg.payload);
		}
		if (msg.payload.kind === "AppendEntries") {
			return this.onAppendEntries(msg.payload);
		}
		void outbox;
		return this.onInstallSnapshot(msg.payload);
	}
}
`;

export const RAFT_STARTER_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/log.ts": STARTER_LOG,
	"src/snapshot.ts": STARTER_SNAPSHOT,
	"src/rpc.ts": STARTER_RPC,
	"src/node.ts": STARTER_NODE,
	"src/cluster.ts": STARTER_CLUSTER,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const RAFT_REFERENCE_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/log.ts": REF_LOG,
	"src/snapshot.ts": REF_SNAPSHOT,
	"src/rpc.ts": REF_RPC,
	"src/node.ts": REF_NODE,
	"src/cluster.ts": STARTER_CLUSTER,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const RAFT_REF_TEST = `import { describe, expect, test } from "bun:test";
import { RaftCluster, RaftNode } from "../src/index.ts";

describe("raft safety & snapshot suite", () => {
	test("enforces term-over-index vote comparison, Figure 8 commit rule, stale AE preservation, and snapshot suffix retention", () => {
		const voter = new RaftNode("v", ["c1", "c2"]);
		voter.currentTerm = 3;
		voter.log.mergeEntries(0, 0, [{ index: 1, term: 3, command: "a" }]);
		const reply = voter.deliverDirect(
			{
				from: "stale",
				payload: {
					kind: "RequestVote",
					term: 4,
					candidateId: "stale",
					lastLogIndex: 5,
					lastLogTerm: 2,
				},
			},
			[],
		);
		expect(reply.kind === "RequestVoteReply" && reply.voteGranted).toBe(false);
		expect(voter.votedFor).toBeNull();

		const c = new RaftCluster(["n1", "n2", "n3"]);
		c.stepTicks(10);
		c.submit("cmd1");
		c.submit("cmd2");
		c.stepTicks(3);
		const ldr = c.leader()!;
		expect(ldr.compact(1)).toBe(true);
		expect(ldr.log.termAt(1)).toBeGreaterThan(0);
	});
});
`;

const CORE_CHECKS = `
check("3-node cluster elects one leader and replicates commands", () => {
  const c = new RaftCluster(["n1", "n2", "n3"]);
  c.stepTicks(10);
  expect(c.leader()).not.toBeNull();
  c.submit("set a=1");
  c.submit("set b=2");
  c.stepTicks(3);
  for (const id of ["n1", "n2", "n3"]) {
    expect(c.getNode(id).appliedCommands).toEqual(["set a=1", "set b=2"]);
  }
});
check("higher term steps candidate/leader down and clears votedFor", () => {
  const n = new RaftNode("n1", ["n2", "n3"]);
  n.role = "leader";
  n.currentTerm = 2;
  n.votedFor = "n1";
  const r = n.deliverDirect({
    from: "n2",
    payload: { kind: "AppendEntries", term: 3, leaderId: "n2", prevLogIndex: 0, prevLogTerm: 0, entries: [], leaderCommit: 0 },
  }, []);
  expect(r.kind === "AppendEntriesReply" && r.success).toBe(true);
  expect(n.role).toBe("follower");
  expect(n.currentTerm).toBe(3);
  expect(n.votedFor).toBeNull();
});
check("RequestVote enforces single vote per term", () => {
  const n = new RaftNode("n1", ["n2", "n3"]);
  const r1 = n.deliverDirect({
    from: "n2",
    payload: { kind: "RequestVote", term: 2, candidateId: "n2", lastLogIndex: 0, lastLogTerm: 0 },
  }, []);
  const r2 = n.deliverDirect({
    from: "n3",
    payload: { kind: "RequestVote", term: 2, candidateId: "n3", lastLogIndex: 0, lastLogTerm: 0 },
  }, []);
  expect(r1.kind === "RequestVoteReply" && r1.voteGranted).toBe(true);
  expect(r2.kind === "RequestVoteReply" && r2.voteGranted).toBe(false);
});
check("partitioned minority stops committing while majority elects new leader", () => {
  const c = new RaftCluster(["n1", "n2", "n3", "n4", "n5"]);
  c.stepTicks(8);
  const oldLeader = c.leader()!;
  const others = ["n1", "n2", "n3", "n4", "n5"].filter((id) => id !== oldLeader.id);
  const min = [oldLeader.id, others[0]!];
  const maj = others.slice(1);
  c.partition(min, maj);
  c.stepTicks(20);
  const majLeaders = maj.map((id) => c.getNode(id)).filter((n) => n.role === "leader");
  expect(majLeaders.length).toBe(1);
  oldLeader.submit("minority-only", []);
  c.drainMessages();
  expect(c.getNode(others[0]!).appliedCommands).toEqual([]);
});
check("compact stores snapshot metadata and drops compacted entries", () => {
  const c = new RaftCluster(["n1", "n2", "n3"]);
  c.stepTicks(8);
  c.submit("x");
  c.submit("y");
  c.stepTicks(3);
  const ldr = c.leader()!;
  expect(ldr.compact(1)).toBe(true);
  expect(ldr.log.getSnapshot().lastIncludedIndex).toBe(1);
  expect(ldr.log.entryAt(1)).toBeUndefined();
});
check("healing partition synchronizes lagging followers cleanly", () => {
  const c = new RaftCluster(["n1", "n2", "n3"]);
  c.stepTicks(8);
  const l = c.leader()!;
  const peers = l.peers;
  c.partition([peers[0]!], [l.id, peers[1]!]);
  c.submit("cmd1");
  c.submit("cmd2");
  c.stepTicks(4);
  expect(c.getNode(peers[0]!).appliedCommands).toEqual([]);
  c.heal();
  c.stepTicks(4);
  expect(c.getNode(peers[0]!).appliedCommands).toEqual(["cmd1", "cmd2"]);
});
`;

const EDGE_CHECKS = `
check("Section 5.4.1 rejects candidate with longer log but LOWER lastLogTerm", () => {
  const voter = new RaftNode("v", ["c1", "c2"]);
  voter.currentTerm = 3;
  voter.log.mergeEntries(0, 0, [{ index: 1, term: 3, command: "safe" }]);
  const res = voter.deliverDirect({
    from: "stale",
    payload: { kind: "RequestVote", term: 4, candidateId: "stale", lastLogIndex: 5, lastLogTerm: 2 },
  }, []);
  expect(res.kind === "RequestVoteReply" && res.voteGranted).toBe(false);
  expect(voter.currentTerm).toBe(4);
  expect(voter.votedFor).toBeNull();
});
check("Section 5.4.1 breaks equal lastLogTerm tie by >= lastLogIndex", () => {
  const voter = new RaftNode("v", ["c1", "c2"]);
  voter.currentTerm = 2;
  voter.log.mergeEntries(0, 0, [
    { index: 1, term: 2, command: "a" },
    { index: 2, term: 2, command: "b" },
  ]);
  const shortRes = voter.deliverDirect({
    from: "short",
    payload: { kind: "RequestVote", term: 3, candidateId: "short", lastLogIndex: 1, lastLogTerm: 2 },
  }, []);
  expect(shortRes.kind === "RequestVoteReply" && shortRes.voteGranted).toBe(false);
  const eqRes = voter.deliverDirect({
    from: "eq",
    payload: { kind: "RequestVote", term: 3, candidateId: "eq", lastLogIndex: 2, lastLogTerm: 2 },
  }, []);
  expect(eqRes.kind === "RequestVoteReply" && eqRes.voteGranted).toBe(true);
});
check("Figure 8 prevents committing previous-term entry solely by counting majority before current-term commit", () => {
  const leader = new RaftNode("n1", ["n2", "n3"]);
  leader.log.mergeEntries(0, 0, [{ index: 1, term: 1, command: "old-term" }]);
  leader.role = "leader";
  leader.currentTerm = 3;
  leader.handleMessage({
    from: "n2",
    to: "n1",
    payload: { kind: "AppendEntriesReply", term: 3, success: true, matchIndex: 1 },
  }, []);
  expect(leader.commitIndex).toBe(0);
  leader.submit("current-term", []);
  leader.handleMessage({
    from: "n2",
    to: "n1",
    payload: { kind: "AppendEntriesReply", term: 3, success: true, matchIndex: 2 },
  }, []);
  expect(leader.commitIndex).toBe(2);
  expect(leader.appliedCommands).toEqual(["old-term", "current-term"]);
});
check("Section 5.3 stale/shorter AppendEntries does NOT truncate already-matching newer entries", () => {
  const follower = new RaftNode("f", ["l", "o"]);
  follower.currentTerm = 4;
  follower.log.mergeEntries(0, 0, [
    { index: 1, term: 4, command: "c1" },
    { index: 2, term: 4, command: "c2" },
    { index: 3, term: 4, command: "c3" },
  ]);
  const res = follower.deliverDirect({
    from: "l",
    payload: {
      kind: "AppendEntries",
      term: 4,
      leaderId: "l",
      prevLogIndex: 1,
      prevLogTerm: 4,
      entries: [{ index: 2, term: 4, command: "c2" }],
      leaderCommit: 0,
    },
  }, []);
  expect(res.kind === "AppendEntriesReply" && res.success).toBe(true);
  expect(follower.log.lastIndex()).toBe(3);
  expect(follower.log.entryAt(3)?.command).toBe("c3");
});
check("conflicting entry in AppendEntries truncates ONLY starting at conflict and preserves prefix", () => {
  const follower = new RaftNode("f", ["l", "o"]);
  follower.currentTerm = 5;
  follower.log.mergeEntries(0, 0, [
    { index: 1, term: 1, command: "ok" },
    { index: 2, term: 2, command: "bad2" },
    { index: 3, term: 2, command: "bad3" },
  ]);
  const res = follower.deliverDirect({
    from: "l",
    payload: {
      kind: "AppendEntries",
      term: 5,
      leaderId: "l",
      prevLogIndex: 1,
      prevLogTerm: 1,
      entries: [{ index: 2, term: 5, command: "good2" }],
      leaderCommit: 0,
    },
  }, []);
  expect(res.kind === "AppendEntriesReply" && res.success).toBe(true);
  expect(follower.log.lastIndex()).toBe(2);
  expect(follower.log.entryAt(2)?.command).toBe("good2");
  expect(follower.log.entryAt(3)).toBeUndefined();
});
check("stale term reply from follower causes leader to step down and clear votedFor", () => {
  const leader = new RaftNode("l", ["f1", "f2"]);
  leader.role = "leader";
  leader.currentTerm = 2;
  leader.votedFor = "l";
  leader.handleMessage({
    from: "f1",
    to: "l",
    payload: { kind: "AppendEntriesReply", term: 5, success: false, matchIndex: 0 },
  }, []);
  expect(leader.role).toBe("follower");
  expect(leader.currentTerm).toBe(5);
  expect(leader.votedFor).toBeNull();
});
check("rejects AppendEntries with stale term", () => {
  const n = new RaftNode("n1", ["n2", "n3"]);
  n.currentTerm = 5;
  const r = n.deliverDirect({
    from: "n2",
    payload: { kind: "AppendEntries", term: 4, leaderId: "n2", prevLogIndex: 0, prevLogTerm: 0, entries: [], leaderCommit: 0 },
  }, []);
  expect(r.kind === "AppendEntriesReply" && r.success).toBe(false);
  expect(r.term).toBe(5);
});
check("InstallSnapshot preserves matching suffix entries beyond lastIncludedIndex", () => {
  const f = new RaftNode("f", ["l", "o"]);
  f.currentTerm = 3;
  f.log.mergeEntries(0, 0, [
    { index: 1, term: 2, command: "a" },
    { index: 2, term: 3, command: "b" },
    { index: 3, term: 3, command: "c" },
  ]);
  f.deliverDirect({
    from: "l",
    payload: {
      kind: "InstallSnapshot",
      term: 3,
      leaderId: "l",
      lastIncludedIndex: 2,
      lastIncludedTerm: 3,
      appliedCommands: ["a", "b"],
    },
  }, []);
  expect(f.log.lastIndex()).toBe(3);
  expect(f.log.entryAt(3)?.command).toBe("c");
  expect(f.lastApplied).toBe(2);
});
check("InstallSnapshot drops divergent suffix entries beyond lastIncludedIndex", () => {
  const f = new RaftNode("f", ["l", "o"]);
  f.currentTerm = 3;
  f.log.mergeEntries(0, 0, [
    { index: 1, term: 1, command: "old" },
    { index: 2, term: 1, command: "old2" },
    { index: 3, term: 1, command: "old3" },
  ]);
  f.deliverDirect({
    from: "l",
    payload: {
      kind: "InstallSnapshot",
      term: 4,
      leaderId: "l",
      lastIncludedIndex: 2,
      lastIncludedTerm: 4,
      appliedCommands: ["new1", "new2"],
    },
  }, []);
  expect(f.log.lastIndex()).toBe(2);
  expect(f.log.lastTerm()).toBe(4);
  expect(f.appliedCommands).toEqual(["new1", "new2"]);
});
check("InstallSnapshot ignores older snapshot index without regressing commitIndex", () => {
  const f = new RaftNode("f", ["l", "o"]);
  f.currentTerm = 4;
  f.log.mergeEntries(0, 0, [
    { index: 1, term: 4, command: "a" },
    { index: 2, term: 4, command: "b" },
    { index: 3, term: 4, command: "c" },
  ]);
  f.commitIndex = 3;
  f.lastApplied = 3;
  f.appliedCommands = ["a", "b", "c"];
  f.compact(2);
  f.deliverDirect({
    from: "l",
    payload: {
      kind: "InstallSnapshot",
      term: 4,
      leaderId: "l",
      lastIncludedIndex: 1,
      lastIncludedTerm: 4,
      appliedCommands: ["a"],
    },
  }, []);
  expect(f.commitIndex).toBe(3);
  expect(f.log.getSnapshot().lastIncludedIndex).toBe(2);
  expect(f.appliedCommands).toEqual(["a", "b", "c"]);
});
check("lagging partitioned node catches up via InstallSnapshot after leader compacts log", () => {
  const c = new RaftCluster(["n1", "n2", "n3"]);
  c.stepTicks(8);
  const ldr = c.leader()!;
  const lag = ldr.peers[0]!;
  c.partition([lag], [ldr.id, ldr.peers[1]!]);
  c.submit("k1");
  c.submit("k2");
  c.submit("k3");
  c.stepTicks(3);
  expect(ldr.compact(2)).toBe(true);
  c.heal();
  c.stepTicks(5);
  expect(c.getNode(lag).appliedCommands).toEqual(["k1", "k2", "k3"]);
});
check("after InstallSnapshot, AppendEntries with prevLogIndex == lastIncludedIndex succeeds", () => {
  const n = new RaftNode("n1", ["l", "o"]);
  n.currentTerm = 2;
  n.deliverDirect({
    from: "l",
    payload: { kind: "InstallSnapshot", term: 2, leaderId: "l", lastIncludedIndex: 5, lastIncludedTerm: 2, appliedCommands: [1, 2, 3, 4, 5] },
  }, []);
  const res = n.deliverDirect({
    from: "l",
    payload: {
      kind: "AppendEntries",
      term: 2,
      leaderId: "l",
      prevLogIndex: 5,
      prevLogTerm: 2,
      entries: [{ index: 6, term: 2, command: 6 }],
      leaderCommit: 6,
    },
  }, []);
  expect(res.kind === "AppendEntriesReply" && res.success).toBe(true);
  expect(n.appliedCommands).toEqual([1, 2, 3, 4, 5, 6]);
});
check("cannot compact past commitIndex", () => {
  const n = new RaftNode("n1", ["n2", "n3"]);
  n.log.appendCommand(1, "uncommitted");
  expect(n.compact(1)).toBe(false);
});
check("split-vote recovery elects a single leader cleanly under staggered timeouts", () => {
  const c = new RaftCluster(["n1", "n2", "n3", "n4", "n5"], { n1: 3, n2: 6, n3: 9, n4: 12, n5: 15 });
  c.stepTicks(10);
  const leaders = ["n1", "n2", "n3", "n4", "n5"].filter((id) => c.getNode(id).role === "leader");
  expect(leaders.length).toBe(1);
});
check("partitioned old leader retains uncommitted command until healed then overwrites cleanly", () => {
  const c = new RaftCluster(["n1", "n2", "n3"]);
  c.stepTicks(8);
  const oldL = c.leader()!;
  const peers = oldL.peers;
  c.partition([oldL.id], peers);
  oldL.submit("uncommitted-stale", []);
  c.stepTicks(15);
  c.submit("majority-real");
  c.stepTicks(4);
  c.heal();
  c.stepTicks(5);
  for (const id of ["n1", "n2", "n3"]) {
    expect(c.getNode(id).appliedCommands).toEqual(["majority-real"]);
  }
});
check("AppendEntriesHeartbeat does not advance commitIndex past follower's last matching index", () => {
  const f = new RaftNode("f", ["l", "o"]);
  f.currentTerm = 2;
  f.log.mergeEntries(0, 0, [{ index: 1, term: 2, command: "a" }]);
  f.deliverDirect({
    from: "l",
    payload: { kind: "AppendEntries", term: 2, leaderId: "l", prevLogIndex: 1, prevLogTerm: 2, entries: [], leaderCommit: 5 },
  }, []);
  expect(f.commitIndex).toBe(1);
});
check("RequestVote clears votedFor and updates term when candidate term is strictly higher even if vote denied", () => {
  const n = new RaftNode("n1", ["n2", "n3"]);
  n.currentTerm = 1;
  n.votedFor = "other";
  n.log.mergeEntries(0, 0, [{ index: 1, term: 1, command: "x" }]);
  const rep = n.deliverDirect({
    from: "n2",
    payload: { kind: "RequestVote", term: 4, candidateId: "n2", lastLogIndex: 0, lastLogTerm: 0 },
  }, []);
  expect(rep.kind === "RequestVoteReply" && rep.voteGranted).toBe(false);
  expect(n.currentTerm).toBe(4);
  expect(n.votedFor).toBeNull();
});
check("InstallSnapshot reply advances leader nextIndex & matchIndex cleanly", () => {
  const l = new RaftNode("l", ["f", "o"]);
  l.role = "leader";
  l.currentTerm = 3;
  l.log.mergeEntries(0, 0, [
    { index: 1, term: 3, command: "a" },
    { index: 2, term: 3, command: "b" },
  ]);
  l.commitIndex = 2;
  l.appliedCommands = ["a", "b"];
  l.compact(2);
  const out: WireMessage[] = [];
  l.handleMessage({ from: "f", to: "l", payload: { kind: "InstallSnapshotReply", term: 3 } }, out);
  l.submit("c", out);
  expect(out.some((m) => m.to === "f" && (m.payload as { kind: string }).kind === "AppendEntries")).toBe(true);
});
check("InstallSnapshot with lower term is rejected without updating snapshot", () => {
  const n = new RaftNode("n1", ["n2", "n3"]);
  n.currentTerm = 5;
  const rep = n.deliverDirect({
    from: "n2",
    payload: { kind: "InstallSnapshot", term: 4, leaderId: "n2", lastIncludedIndex: 10, lastIncludedTerm: 4, appliedCommands: [1] },
  }, []);
  expect(rep.term).toBe(5);
  expect(n.log.getSnapshot().lastIncludedIndex).toBe(0);
});
check("all 5 nodes reach identical committed log after two alternating partitions & heals", () => {
  const c = new RaftCluster(["n1", "n2", "n3", "n4", "n5"]);
  c.stepTicks(10);
  c.submit("op1");
  c.stepTicks(3);
  const l1 = c.leader()!;
  const rest1 = ["n1", "n2", "n3", "n4", "n5"].filter((id) => id !== l1.id);
  c.partition([l1.id, rest1[0]!], rest1.slice(1));
  c.stepTicks(20);
  c.submit("op2");
  c.stepTicks(3);
  c.heal();
  c.stepTicks(5);
  for (const id of ["n1", "n2", "n3", "n4", "n5"]) {
    expect(c.getNode(id).appliedCommands).toEqual(["op1", "op2"]);
  }
});
`;

export const deepRaftConsensusTask: EvalTask = {
	id: "deep-raft-consensus",
	category: "debug",
	title: "Raft consensus simulator safety, log replication & snapshot audit",
	seedArchetype: "chloe",
	timeoutMs: 720_000,
	prompt: [
		"Audit and fix all consensus safety, replication, leader election, and snapshot compaction defects in the deterministic Raft cluster simulator in `src/` (`types.ts`, `log.ts`, `snapshot.ts`, `rpc.ts`, `node.ts`, `cluster.ts`, `index.ts`).",
		"",
		"Requirements:",
		"- Preserve the existing public classes, methods, and exports (`RaftCluster`, `RaftNode`, `RaftLog`, etc.).",
		"- Ensure strict conformance to the Raft consensus specification (Ongaro & Ousterhout): term handling and role transitions across all RPCs & replies, election log-freshness rules, safe log matching & conflict resolution under reordered/stale `AppendEntries`, leader commitment rules across term changes (Figure 8), and snapshot installation/compaction preserving uncommitted/later matching suffixes.",
		"- Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`) so `tsc --noEmit` passes.",
		"- Keep existing starter tests passing and add thorough unit & regression tests in `test/` covering the subtle Raft failure scenarios you uncover.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, RAFT_STARTER_FILES);
	},
	async grade(dir) {
		return gradeDeepTask(dir, {
			imports: `import { expect } from "bun:test";\nimport { RaftCluster, RaftNode, type WireMessage } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: RAFT_STARTER_FILES,
		});
	},
};
