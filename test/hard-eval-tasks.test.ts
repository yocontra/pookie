import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HARD_ALL_TASKS } from "../evals/tasks/index.ts";

const REFERENCE_SOLUTIONS: Record<string, (dir: string) => void> = {
	"hard-http-cache": (dir) => {
		writeFileSync(
			join(dir, "src", "cache.ts"),
			`export interface StoredEntry {
	status: number;
	headers: Record<string, string>;
	requestHeaders?: Record<string, string>;
	body: string;
	storedAtSec: number;
	initialAgeSec?: number;
	etag?: string;
	lastModifiedSec?: number;
}

export interface RequestInfo {
	method: string;
	url: string;
	headers: Record<string, string>;
}

export interface CacheDecision {
	action: "hit" | "stale-while-revalidate" | "miss" | "not-modified" | "precondition-failed";
	entry?: StoredEntry;
}

function getHeader(headers: Record<string, string> | undefined, name: string): string | undefined {
	if (!headers) return undefined;
	const lower = name.toLowerCase();
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === lower) return v;
	}
	return undefined;
}

function parseCc(raw: string | undefined): Map<string, string | true> {
	const map = new Map<string, string | true>();
	if (!raw) return map;
	for (const part of raw.split(",")) {
		const trimmed = part.trim();
		if (!trimmed) continue;
		const eq = trimmed.indexOf("=");
		if (eq === -1) {
			map.set(trimmed.toLowerCase(), true);
		} else {
			const k = trimmed.slice(0, eq).trim().toLowerCase();
			const v = trimmed.slice(eq + 1).trim().replace(/^"|"$/g, "");
			map.set(k, v);
		}
	}
	return map;
}

function splitTags(header: string): string[] {
	return header.split(",").map((s) => s.trim()).filter(Boolean);
}

function strongMatch(a: string, b: string): boolean {
	if (a.startsWith("W/") || b.startsWith("W/")) return false;
	return a === b;
}

function weakMatch(a: string, b: string): boolean {
	const strip = (s: string) => (s.startsWith("W/") ? s.slice(2) : s);
	return strip(a) === strip(b);
}

export function evaluateCache(
	entry: StoredEntry | null,
	req: RequestInfo,
	nowSec: number,
	shared = true,
): CacheDecision {
	const method = req.method.toUpperCase();
	const reqCc = parseCc(getHeader(req.headers, "cache-control"));
	const ifMatch = getHeader(req.headers, "if-match");
	if (ifMatch !== undefined) {
		const tags = splitTags(ifMatch);
		const ok =
			entry !== null &&
			(tags.includes("*") ||
				(entry.etag !== undefined && tags.some((t) => strongMatch(t, entry.etag!))));
		if (!ok) return { action: "precondition-failed" };
	}

	const ifNoneMatch = getHeader(req.headers, "if-none-match");
	if (ifNoneMatch !== undefined) {
		if (entry !== null) {
			const tags = splitTags(ifNoneMatch);
			const matched =
				tags.includes("*") ||
				(entry.etag !== undefined && tags.some((t) => weakMatch(t, entry.etag!)));
			if (matched) {
				return method === "GET" || method === "HEAD"
					? { action: "not-modified", entry }
					: { action: "precondition-failed" };
			}
		}
	} else if (
		(method === "GET" || method === "HEAD") &&
		entry?.lastModifiedSec !== undefined
	) {
		const ims = getHeader(req.headers, "if-modified-since");
		if (ims !== undefined) {
			const imsSec = /^\\d+$/.test(ims.trim())
				? Number(ims.trim())
				: Math.floor(Date.parse(ims) / 1000);
			if (Number.isFinite(imsSec) && entry.lastModifiedSec <= imsSec) {
				return { action: "not-modified", entry };
			}
		}
	}

	if (method !== "GET" && method !== "HEAD") return { action: "miss" };
	if (!entry) return { action: "miss" };
	const resCc = parseCc(getHeader(entry.headers, "cache-control"));
	if (reqCc.has("no-store") || resCc.has("no-store")) return { action: "miss" };

	const vary = getHeader(entry.headers, "vary");
	if (vary) {
		for (const field of vary.split(",").map((s) => s.trim()).filter(Boolean)) {
			if (field === "*") return { action: "miss" };
			if (getHeader(req.headers, field) !== getHeader(entry.requestHeaders, field)) {
				return { action: "miss" };
			}
		}
	}

	if (reqCc.has("no-cache") || resCc.has("no-cache")) return { action: "miss" };
	const age = (entry.initialAgeSec ?? 0) + Math.max(0, nowSec - entry.storedAtSec);
	const reqMaxAge = reqCc.get("max-age");
	if (reqMaxAge !== undefined && (Number(reqMaxAge) <= 0 || age >= Number(reqMaxAge))) {
		return { action: "miss" };
	}

	const rawLife =
		shared && resCc.has("s-maxage")
			? Number(resCc.get("s-maxage"))
			: resCc.has("max-age")
				? Number(resCc.get("max-age"))
				: 0;
	const lifetime = Number.isFinite(rawLife) ? rawLife : 0;
	if (age < lifetime) return { action: "hit", entry };

	const swrRaw = resCc.get("stale-while-revalidate");
	const swr = typeof swrRaw === "string" ? Number(swrRaw) : 0;
	if (!resCc.has("must-revalidate") && swr > 0 && age < lifetime + swr) {
		return { action: "stale-while-revalidate", entry };
	}
	return { action: "miss" };
}
`,
		);
	},
	"hard-mvcc-tx": (dir) => {
		writeFileSync(
			join(dir, "src", "mvcc.ts"),
			`export class ConflictError extends Error {
	constructor(message = "Transaction conflict") {
		super(message);
		this.name = "ConflictError";
	}
}

export class MvccError extends Error {
	constructor(message = "MVCC error") {
		super(message);
		this.name = "MvccError";
	}
}

export interface Transaction {
	get(key: string): string | undefined;
	set(key: string, value: string): void;
	delete(key: string): void;
	savepoint(name: string): void;
	rollbackTo(name: string): void;
	release(name: string): void;
	commit(): void;
}

const TOMBSTONE = Symbol("tombstone");
type Val = string | typeof TOMBSTONE;

interface SaveFrame {
	name: string;
	writes: Map<string, Val>;
}

export class MvccStore {
	private version = 0;
	private committed = new Map<string, string>();
	private commitLog: Array<{ ts: number; keys: Set<string> }> = [];

	begin(isolation: "snapshot" | "serializable" = "snapshot"): Transaction {
		const snapTs = this.version;
		const baseSnapshot = new Map(this.committed);
		const store = this;
		let frames: SaveFrame[] = [{ name: "__root__", writes: new Map() }];
		const readKeys = new Set<string>();
		let closed = false;

		const ensureOpen = () => {
			if (closed) throw new MvccError("Transaction already closed");
		};

		const currentWrites = (): Map<string, Val> => {
			const merged = new Map<string, Val>();
			for (const f of frames) {
				for (const [k, v] of f.writes) merged.set(k, v);
			}
			return merged;
		};

		return {
			get(key) {
				ensureOpen();
				for (let i = frames.length - 1; i >= 0; i--) {
					if (frames[i]!.writes.has(key)) {
						const v = frames[i]!.writes.get(key)!;
						return v === TOMBSTONE ? undefined : v;
					}
				}
				readKeys.add(key);
				return baseSnapshot.get(key);
			},
			set(key, value) {
				ensureOpen();
				frames[frames.length - 1]!.writes.set(key, value);
			},
			delete(key) {
				ensureOpen();
				frames[frames.length - 1]!.writes.set(key, TOMBSTONE);
			},
			savepoint(name) {
				ensureOpen();
				frames.push({ name, writes: new Map() });
			},
			rollbackTo(name) {
				ensureOpen();
				let idx = -1;
				for (let i = frames.length - 1; i >= 1; i--) {
					if (frames[i]!.name === name) {
						idx = i;
						break;
					}
				}
				if (idx === -1) throw new MvccError(\`Unknown savepoint: \${name}\`);
				frames = frames.slice(0, idx + 1);
				frames[idx]!.writes.clear();
			},
			release(name) {
				ensureOpen();
				let idx = -1;
				for (let i = frames.length - 1; i >= 1; i--) {
					if (frames[i]!.name === name) {
						idx = i;
						break;
					}
				}
				if (idx === -1) throw new MvccError(\`Unknown savepoint: \${name}\`);
				const target = frames[idx - 1]!;
				for (let i = idx; i < frames.length; i++) {
					for (const [k, v] of frames[i]!.writes) target.writes.set(k, v);
				}
				frames = frames.slice(0, idx);
			},
			commit() {
				ensureOpen();
				closed = true;
				const writes = currentWrites();
				const later = store.commitLog.filter((c) => c.ts > snapTs);
				for (const entry of later) {
					for (const k of writes.keys()) {
						if (entry.keys.has(k)) throw new ConflictError(\`Write-write conflict on \${k}\`);
					}
					if (isolation === "serializable") {
						for (const k of readKeys) {
							if (entry.keys.has(k)) throw new ConflictError(\`Read-skew conflict on \${k}\`);
						}
					}
				}
				if (writes.size > 0) {
					store.version++;
					for (const [k, v] of writes) {
						if (v === TOMBSTONE) store.committed.delete(k);
						else store.committed.set(k, v);
					}
					store.commitLog.push({ ts: store.version, keys: new Set(writes.keys()) });
				}
			},
		};
	}
}
`,
		);
	},
	"hard-gitignore-glob": (dir) => {
		writeFileSync(
			join(dir, "src", "ignore.ts"),
			`export type IgnoreMatcher = (path: string, isDir?: boolean) => boolean;

interface Rule {
	negated: boolean;
	dirOnly: boolean;
	anchored: boolean;
	regex: RegExp;
}

function unescapeTrailing(line: string): string {
	let end = line.length;
	while (end > 0 && line[end - 1] === " ") {
		if (end >= 2 && line[end - 2] === "\\\\") break;
		end--;
	}
	return line.slice(0, end);
}

function globToRegex(pat: string, anchored: boolean): RegExp {
	let re = "";
	let i = 0;
	while (i < pat.length) {
		if (pat[i] === "\\\\" && i + 1 < pat.length) {
			re += pat[i + 1]!.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
			i += 2;
			continue;
		}
		if (pat.startsWith("**/", i)) {
			re += "(?:.+/)?";
			i += 3;
			continue;
		}
		if (pat.slice(i) === "**") {
			re += ".*";
			i += 2;
			continue;
		}
		const ch = pat[i]!;
		if (ch === "*") {
			re += "[^/]*";
		} else if (ch === "?") {
			re += "[^/]";
		} else if (ch === "[") {
			const close = pat.indexOf("]", i + 1);
			if (close !== -1) {
				let cls = pat.slice(i + 1, close);
				if (cls.startsWith("!")) cls = \`^\${cls.slice(1)}\`;
				re += \`[\${cls}]\`;
				i = close + 1;
				continue;
			}
			re += "\\\\[";
		} else {
			re += ch.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
		}
		i++;
	}
	return anchored ? new RegExp(\`^\${re}$\`) : new RegExp(\`(?:^|/)\${re}$\`);
}

function parseRule(raw0: string): Rule | null {
	const raw = unescapeTrailing(raw0.replace(/\\r$/, ""));
	if (!raw || raw.startsWith("#")) return null;
	let pat = raw;
	let negated = false;
	if (pat.startsWith("!")) {
		negated = true;
		pat = pat.slice(1);
	}
	if (!pat) return null;
	let dirOnly = false;
	if (pat.endsWith("/") && !pat.endsWith("\\\\/")) {
		dirOnly = true;
		pat = pat.slice(0, -1);
	}
	const leadingSlash = pat.startsWith("/");
	if (leadingSlash) pat = pat.slice(1);
	const anchored = leadingSlash || pat.includes("/");
	return { negated, dirOnly, anchored, regex: globToRegex(pat, anchored) };
}

export function compileGitignore(patterns: string[]): IgnoreMatcher {
	const rules = patterns.map(parseRule).filter((r): r is Rule => r !== null);

	const evalPath = (p: string, isDir: boolean): boolean => {
		let ignored = false;
		for (const r of rules) {
			if (r.dirOnly && !isDir) continue;
			if (r.regex.test(p)) ignored = !r.negated;
		}
		return ignored;
	};

	return (path: string, isDir = false) => {
		const clean = path.replace(/^\\/+|\\/+$/g, "");
		if (!clean) return false;
		const parts = clean.split("/");
		for (let i = 0; i < parts.length - 1; i++) {
			const parent = parts.slice(0, i + 1).join("/");
			if (evalPath(parent, true)) return true;
		}
		return evalPath(clean, isDir);
	};
}
`,
		);
	},
	"hard-stream-http1": (dir) => {
		writeFileSync(
			join(dir, "src", "http.ts"),
			`export class HttpParseError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "HttpParseError";
	}
}

export interface ParsedHttpRequest {
	method: string;
	target: string;
	version: string;
	headers: Record<string, string>;
	body: Uint8Array;
	trailers: Record<string, string>;
}

function indexOfSub(buf: Uint8Array, seq: Uint8Array): number {
	outer: for (let i = 0; i <= buf.length - seq.length; i++) {
		for (let j = 0; j < seq.length; j++) {
			if (buf[i + j] !== seq[j]) continue outer;
		}
		return i;
	}
	return -1;
}

const CRLF = new Uint8Array([13, 10]);
const CRLF2 = new Uint8Array([13, 10, 13, 10]);
const dec = new TextDecoder();

export class HttpRequestParser {
	private buf = new Uint8Array(0);
	private phase: "headers" | "fixed" | "chunkSize" | "chunkData" | "chunkEnd" | "trailers" = "headers";
	private curMethod = "";
	private curTarget = "";
	private curVersion = "";
	private curHeaders: Record<string, string> = {};
	private curTrailers: Record<string, string> = {};
	private bodyParts: Uint8Array[] = [];
	private remaining = 0;

	private concat(a: Uint8Array, b: Uint8Array): Uint8Array {
		const out = new Uint8Array(a.length + b.length);
		out.set(a, 0);
		out.set(b, a.length);
		return out;
	}

	private concatAll(parts: Uint8Array[]): Uint8Array {
		const len = parts.reduce((s, p) => s + p.length, 0);
		const out = new Uint8Array(len);
		let off = 0;
		for (const p of parts) {
			out.set(p, off);
			off += p.length;
		}
		return out;
	}

	private parseHeaderBlock(raw: string) {
		const lines = raw.split("\\r\\n");
		const start = lines.shift() ?? "";
		const parts = start.split(" ");
		if (parts.length !== 3 || !parts[2]!.startsWith("HTTP/1.")) {
			throw new HttpParseError("Malformed start line");
		}
		const [method, target, version] = parts as [string, string, string];
		const headers: Record<string, string> = {};
		let clValue: number | null = null;
		let hasHost = false;

		for (const line of lines) {
			if (!line) continue;
			if (line[0] === " " || line[0] === "\\t") throw new HttpParseError("obs-fold rejected");
			const colon = line.indexOf(":");
			if (colon <= 0) throw new HttpParseError("Invalid header line");
			const name = line.slice(0, colon).trim().toLowerCase();
			const val = line.slice(colon + 1).trim();
			if (name === "host") {
				if (hasHost) throw new HttpParseError("Duplicate Host header");
				hasHost = true;
			}
			if (name === "content-length") {
				if (!/^\\d+$/.test(val)) throw new HttpParseError("Invalid Content-Length");
				const parsed = Number(val);
				if (clValue !== null && clValue !== parsed) {
					throw new HttpParseError("Conflicting Content-Length");
				}
				clValue = parsed;
			}
			headers[name] = headers[name] !== undefined ? \`\${headers[name]}, \${val}\` : val;
		}

		if (version === "HTTP/1.1" && !hasHost) throw new HttpParseError("Missing Host");
		const te = headers["transfer-encoding"];
		if (clValue !== null && te !== undefined) {
			throw new HttpParseError("Both Content-Length and Transfer-Encoding forbidden");
		}
		this.curMethod = method;
		this.curTarget = target;
		this.curVersion = version;
		this.curHeaders = headers;
		this.curTrailers = {};
		this.bodyParts = [];

		if (te && te.toLowerCase().includes("chunked")) {
			this.phase = "chunkSize";
		} else if (clValue !== null && clValue > 0) {
			this.remaining = clValue;
			this.phase = "fixed";
		} else {
			return true;
		}
		return false;
	}

	private finalize(): ParsedHttpRequest {
		const req: ParsedHttpRequest = {
			method: this.curMethod,
			target: this.curTarget,
			version: this.curVersion,
			headers: this.curHeaders,
			body: this.concatAll(this.bodyParts),
			trailers: this.curTrailers,
		};
		this.phase = "headers";
		this.bodyParts = [];
		return req;
	}

	feed(chunk: Uint8Array): ParsedHttpRequest[] {
		this.buf = this.concat(this.buf, chunk);
		const out: ParsedHttpRequest[] = [];
		while (true) {
			if (this.phase === "headers") {
				const end = indexOfSub(this.buf, CRLF2);
				if (end === -1) break;
				const block = dec.decode(this.buf.slice(0, end));
				this.buf = this.buf.slice(end + 4);
				if (this.parseHeaderBlock(block)) out.push(this.finalize());
			} else if (this.phase === "fixed") {
				if (this.buf.length < this.remaining) {
					if (this.buf.length > 0) {
						this.bodyParts.push(this.buf);
						this.remaining -= this.buf.length;
						this.buf = new Uint8Array(0);
					}
					break;
				}
				this.bodyParts.push(this.buf.slice(0, this.remaining));
				this.buf = this.buf.slice(this.remaining);
				this.remaining = 0;
				out.push(this.finalize());
			} else if (this.phase === "chunkSize") {
				const idx = indexOfSub(this.buf, CRLF);
				if (idx === -1) break;
				const line = dec.decode(this.buf.slice(0, idx)).split(";")[0]!.trim();
				this.buf = this.buf.slice(idx + 2);
				if (!/^[0-9a-fA-F]+$/.test(line)) throw new HttpParseError("Invalid chunk size");
				const size = Number.parseInt(line, 16);
				if (size === 0) this.phase = "trailers";
				else {
					this.remaining = size;
					this.phase = "chunkData";
				}
			} else if (this.phase === "chunkData") {
				if (this.buf.length < this.remaining) {
					if (this.buf.length > 0) {
						this.bodyParts.push(this.buf);
						this.remaining -= this.buf.length;
						this.buf = new Uint8Array(0);
					}
					break;
				}
				this.bodyParts.push(this.buf.slice(0, this.remaining));
				this.buf = this.buf.slice(this.remaining);
				this.remaining = 0;
				this.phase = "chunkEnd";
			} else if (this.phase === "chunkEnd") {
				if (this.buf.length < 2) break;
				if (this.buf[0] !== 13 || this.buf[1] !== 10) throw new HttpParseError("Missing CRLF after chunk");
				this.buf = this.buf.slice(2);
				this.phase = "chunkSize";
			} else if (this.phase === "trailers") {
				const idx = indexOfSub(this.buf, CRLF);
				if (idx === -1) break;
				const line = dec.decode(this.buf.slice(0, idx));
				this.buf = this.buf.slice(idx + 2);
				if (line === "") {
					out.push(this.finalize());
				} else {
					const colon = line.indexOf(":");
					if (colon <= 0) throw new HttpParseError("Bad trailer");
					this.curTrailers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
				}
			}
		}
		return out;
	}

	eof(): void {
		if (this.phase !== "headers" || this.buf.length > 0) {
			throw new HttpParseError("Unexpected EOF");
		}
	}
}
`,
		);
	},
	"hard-debug-raft-log": (dir) => {
		writeFileSync(
			join(dir, "src", "log.ts"),
			`import type { LogEntry } from "./types.ts";

export class RaftLog {
	private entries: LogEntry[] = [];

	get length(): number { return this.entries.length; }
	at(index1: number): LogEntry | undefined { return index1 <= 0 ? undefined : this.entries[index1 - 1]; }
	termAt(index1: number): number { return this.at(index1)?.term ?? 0; }
	lastIndex(): number { return this.entries.length; }
	lastTerm(): number { return this.termAt(this.lastIndex()); }
	sliceFrom(index1: number): LogEntry[] { return this.entries.slice(Math.max(0, index1 - 1)); }
	append(entry: LogEntry): number { this.entries.push(entry); return this.entries.length; }

	applyAppendEntries(prevLogIndex: number, newEntries: LogEntry[]): void {
		for (let i = 0; i < newEntries.length; i++) {
			const idx1 = prevLogIndex + 1 + i;
			const existing = this.at(idx1);
			if (existing) {
				if (existing.term !== newEntries[i]!.term) {
					this.entries.length = idx1 - 1;
					this.entries.push(...newEntries.slice(i));
					break;
				}
			} else {
				this.entries.push(...newEntries.slice(i));
				break;
			}
		}
	}

	all(): LogEntry[] { return [...this.entries]; }
}
`,
		);
		writeFileSync(
			join(dir, "src", "node.ts"),
			`import { RaftLog } from "./log.ts";
import type { AppendEntriesReq, AppendEntriesRes, RequestVoteReq, RequestVoteRes } from "./types.ts";

export type Role = "follower" | "candidate" | "leader";

export class RaftNode {
	readonly id: string;
	readonly peers: string[];
	readonly log = new RaftLog();
	currentTerm = 0;
	votedFor: string | null = null;
	role: Role = "follower";
	commitIndex = 0;
	nextIndex = new Map<string, number>();
	matchIndex = new Map<string, number>();
	private grantedBy = new Set<string>();

	constructor(id: string, peers: string[]) {
		this.id = id;
		this.peers = peers;
	}

	startElection(): RequestVoteReq[] {
		this.currentTerm++;
		this.role = "candidate";
		this.votedFor = this.id;
		this.grantedBy = new Set([this.id]);
		return this.peers.map(() => ({
			term: this.currentTerm,
			candidateId: this.id,
			lastLogIndex: this.log.lastIndex(),
			lastLogTerm: this.log.lastTerm(),
		}));
	}

	handleRequestVote(req: RequestVoteReq): RequestVoteRes {
		if (req.term < this.currentTerm) {
			return { from: this.id, term: this.currentTerm, voteGranted: false };
		}
		if (req.term > this.currentTerm) {
			this.currentTerm = req.term;
			this.role = "follower";
			this.votedFor = null;
		}
		const canVote = this.votedFor === null || this.votedFor === req.candidateId;
		const myTerm = this.log.lastTerm();
		const myIdx = this.log.lastIndex();
		const upToDate =
			req.lastLogTerm > myTerm || (req.lastLogTerm === myTerm && req.lastLogIndex >= myIdx);
		if (!canVote || !upToDate) {
			return { from: this.id, term: this.currentTerm, voteGranted: false };
		}
		this.votedFor = req.candidateId;
		return { from: this.id, term: this.currentTerm, voteGranted: true };
	}

	handleRequestVoteRes(res: RequestVoteRes): boolean {
		if (res.term > this.currentTerm) {
			this.currentTerm = res.term;
			this.role = "follower";
			this.votedFor = null;
			return false;
		}
		if (this.role !== "candidate" || res.term !== this.currentTerm) return false;
		if (res.voteGranted) this.grantedBy.add(res.from);
		const majority = Math.floor((this.peers.length + 1) / 2) + 1;
		if (this.grantedBy.size >= majority) {
			this.becomeLeader();
			return true;
		}
		return false;
	}

	becomeLeader(): void {
		this.role = "leader";
		for (const p of this.peers) {
			this.nextIndex.set(p, this.log.lastIndex() + 1);
			this.matchIndex.set(p, 0);
		}
	}

	propose(command: string): number {
		if (this.role !== "leader") throw new Error("Not leader");
		return this.log.append({ term: this.currentTerm, command });
	}

	buildAppendEntries(peerId: string): AppendEntriesReq {
		const nextIdx = this.nextIndex.get(peerId) ?? 1;
		const prevIdx = nextIdx - 1;
		return {
			term: this.currentTerm,
			leaderId: this.id,
			prevLogIndex: prevIdx,
			prevLogTerm: this.log.termAt(prevIdx),
			entries: this.log.sliceFrom(nextIdx),
			leaderCommit: this.commitIndex,
		};
	}

	handleAppendEntries(req: AppendEntriesReq): AppendEntriesRes {
		if (req.term < this.currentTerm) {
			return { from: this.id, term: this.currentTerm, success: false, matchIndex: 0 };
		}
		if (req.term > this.currentTerm) {
			this.currentTerm = req.term;
			this.votedFor = null;
		}
		this.role = "follower";
		if (req.prevLogIndex > 0 && this.log.termAt(req.prevLogIndex) !== req.prevLogTerm) {
			return { from: this.id, term: this.currentTerm, success: false, matchIndex: 0 };
		}
		this.log.applyAppendEntries(req.prevLogIndex, req.entries);
		if (req.leaderCommit > this.commitIndex) {
			const lastNew = req.prevLogIndex + req.entries.length;
			this.commitIndex = Math.min(req.leaderCommit, Math.max(lastNew, this.log.lastIndex()));
		}
		return { from: this.id, term: this.currentTerm, success: true, matchIndex: this.log.lastIndex() };
	}

	handleAppendEntriesRes(res: AppendEntriesRes): void {
		if (res.term > this.currentTerm) {
			this.currentTerm = res.term;
			this.role = "follower";
			this.votedFor = null;
			return;
		}
		if (this.role !== "leader" || res.term !== this.currentTerm) return;
		if (!res.success) {
			const cur = this.nextIndex.get(res.from) ?? 1;
			this.nextIndex.set(res.from, Math.max(1, cur - 1));
			return;
		}
		this.matchIndex.set(res.from, Math.max(this.matchIndex.get(res.from) ?? 0, res.matchIndex));
		this.nextIndex.set(res.from, res.matchIndex + 1);
		this.advanceCommitIndex();
	}

	private advanceCommitIndex(): void {
		const majority = Math.floor((this.peers.length + 1) / 2) + 1;
		for (let n = this.log.lastIndex(); n > this.commitIndex; n--) {
			if (this.log.termAt(n) !== this.currentTerm) continue;
			let count = 1;
			for (const p of this.peers) {
				if ((this.matchIndex.get(p) ?? 0) >= n) count++;
			}
			if (count >= majority) {
				this.commitIndex = n;
				break;
			}
		}
	}
}
`,
		);
	},
	"hard-review-distributed": (dir) => {
		writeFileSync(
			join(dir, "findings.json"),
			JSON.stringify([
				{
					file: "src/webhook.ts",
					line: 15,
					category: "security",
					summary:
						"seen set is never checked before accepting so replays succeed",
				},
				{
					file: "src/webhook.ts",
					line: 14,
					category: "security",
					summary:
						"missing upper bound check allows future timestamps bypassing skew",
				},
				{
					file: "src/lease.ts",
					line: 14,
					category: "concurrency",
					summary: "renew never checks expiresAt against nowMs",
				},
				{
					file: "src/lease.ts",
					line: 12,
					category: "concurrency",
					summary: "renew ignores _token so stale holder overwrites lease",
				},
				{
					file: "src/worker.ts",
					line: 5,
					category: "concurrency",
					summary:
						"await before active.add causes TOCTOU race for concurrent calls",
				},
				{
					file: "src/lease.ts",
					line: 7,
					category: "concurrency",
					summary:
						"same holder can re-acquire an unexpired lease and bump token silently",
				},
			]),
		);
	},
	"val-rga-crdt": (dir) => {
		writeFileSync(
			join(dir, "src", "rga.ts"),
			`export interface OpId { seq: number; site: string; }
export type RgaOp =
	| { type: "insert"; id: OpId; after: OpId | null; char: string }
	| { type: "delete"; id: OpId; target: OpId };

interface Node { id: OpId; char: string; deleted: boolean; next: string | null; }
const keyOf = (id: OpId) => \`\${id.seq}:\${id.site}\`;
const cmpDesc = (a: OpId, b: OpId) =>
	a.seq !== b.seq ? b.seq - a.seq : a.site === b.site ? 0 : b.site > a.site ? 1 : -1;

export class RgaDoc {
	private site: string;
	private seq = 0;
	private head: string | null = null;
	private nodes = new Map<string, Node>();
	private seen = new Set<string>();
	private pending: RgaOp[] = [];

	constructor(siteId: string) { this.site = siteId; }

	private visibleIds(): string[] {
		const out: string[] = [];
		let cur = this.head;
		while (cur !== null) {
			const n = this.nodes.get(cur)!;
			if (!n.deleted) out.push(cur);
			cur = n.next;
		}
		return out;
	}

	insertAt(index: number, char: string): RgaOp {
		if (char.length !== 1) throw new Error("Single char required");
		const vis = this.visibleIds();
		if (index < 0 || index > vis.length) throw new Error("Out of bounds");
		const after = index === 0 ? null : this.nodes.get(vis[index - 1]!)!.id;
		const op: RgaOp = { type: "insert", id: { seq: ++this.seq, site: this.site }, after, char };
		this.applyRemote(op);
		return op;
	}

	deleteAt(index: number): RgaOp {
		const vis = this.visibleIds();
		if (index < 0 || index >= vis.length) throw new Error("Out of bounds");
		const target = this.nodes.get(vis[index]!)!.id;
		const op: RgaOp = { type: "delete", id: { seq: ++this.seq, site: this.site }, target };
		this.applyRemote(op);
		return op;
	}

	private canApply(op: RgaOp): boolean {
		if (op.type === "insert") return op.after === null || this.nodes.has(keyOf(op.after));
		return this.nodes.has(keyOf(op.target));
	}

	private integrate(op: RgaOp): void {
		const opK = keyOf(op.id);
		if (this.seen.has(opK)) return;
		this.seen.add(opK);
		if (op.id.seq > this.seq) this.seq = op.id.seq;
		if (op.type === "delete") {
			this.nodes.get(keyOf(op.target))!.deleted = true;
			return;
		}
		const newNode: Node = { id: op.id, char: op.char, deleted: false, next: null };
		this.nodes.set(opK, newNode);
		if (op.after === null) {
			let prevKey: string | null = null;
			let curKey = this.head;
			while (curKey !== null) {
				const cur = this.nodes.get(curKey)!;
				if (cmpDesc(op.id, cur.id) < 0) break;
				prevKey = curKey;
				curKey = cur.next;
			}
			newNode.next = curKey;
			if (prevKey === null) this.head = opK;
			else this.nodes.get(prevKey)!.next = opK;
			return;
		}
		const afterNode = this.nodes.get(keyOf(op.after))!;
		let prev: Node = afterNode;
		let curKey = afterNode.next;
		while (curKey !== null) {
			const cur = this.nodes.get(curKey)!;
			if (cmpDesc(op.id, cur.id) < 0) break;
			prev = cur;
			curKey = cur.next;
		}
		newNode.next = prev.next;
		prev.next = opK;
	}

	applyRemote(op: RgaOp): void {
		if (this.seen.has(keyOf(op.id))) return;
		if (!this.canApply(op)) {
			this.pending.push(op);
			return;
		}
		this.integrate(op);
		let progress = true;
		while (progress) {
			progress = false;
			for (let i = 0; i < this.pending.length; i++) {
				const p = this.pending[i]!;
				if (this.canApply(p)) {
					this.pending.splice(i, 1);
					this.integrate(p);
					progress = true;
					break;
				}
			}
		}
	}

	merge(ops: RgaOp[]): void {
		for (const op of ops) this.applyRemote(op);
	}

	text(): string {
		let s = "";
		let cur = this.head;
		while (cur !== null) {
			const n = this.nodes.get(cur)!;
			if (!n.deleted) s += n.char;
			cur = n.next;
		}
		return s;
	}
}
`,
		);
	},
	"val-css-specificity": (dir) => {
		writeFileSync(
			join(dir, "src", "css.ts"),
			`export interface DomNode {
	tag: string;
	id?: string;
	classes?: string[];
	attrs?: Record<string, string>;
	parent?: DomNode | null;
	prevSibling?: DomNode | null;
}

export type Specificity = [number, number, number];

function splitTop(raw: string, sep: string): string[] {
	const out: string[] = [];
	let depthP = 0;
	let depthB = 0;
	let quote: string | null = null;
	let start = 0;
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i]!;
		if (quote) {
			if (ch === quote) quote = null;
			continue;
		}
		if (ch === "'" || ch === '"') { quote = ch; continue; }
		if (ch === "(") depthP++;
		else if (ch === ")") depthP--;
		else if (ch === "[") depthB++;
		else if (ch === "]") depthB--;
		else if (ch === sep && depthP === 0 && depthB === 0) {
			out.push(raw.slice(start, i).trim());
			start = i + 1;
		}
	}
	out.push(raw.slice(start).trim());
	return out;
}

function cmpSpec(a: Specificity, b: Specificity): number {
	return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function addSpec(a: Specificity, b: Specificity): Specificity {
	return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

interface CompoundPart {
	tag?: string;
	id?: string;
	classes: string[];
	attrs: Array<{ name: string; op?: string; val?: string }>;
	pseudos: Array<{ name: string; arg: string }>;
	spec: Specificity;
}

function parseCompound(s: string): CompoundPart {
	let i = 0;
	const out: CompoundPart = { classes: [], attrs: [], pseudos: [], spec: [0, 0, 0] };
	const readIdent = () => {
		const st = i;
		while (i < s.length && /[a-zA-Z0-9_-]/.test(s[i]!)) i++;
		if (i === st) throw new Error("Expected identifier");
		return s.slice(st, i);
	};
	if (i < s.length && (s[i] === "*" || /[a-zA-Z]/.test(s[i]!))) {
		if (s[i] === "*") { out.tag = "*"; i++; }
		else { out.tag = readIdent().toLowerCase(); out.spec[2]++; }
	}
	while (i < s.length) {
		const ch = s[i]!;
		if (ch === "#") { i++; out.id = readIdent(); out.spec[0]++; }
		else if (ch === ".") { i++; out.classes.push(readIdent()); out.spec[1]++; }
		else if (ch === "[") {
			let depth = 1; i++;
			const st = i;
			while (i < s.length && depth > 0) {
				if (s[i] === "[") depth++;
				else if (s[i] === "]") depth--;
				i++;
			}
			const inner = s.slice(st, i - 1).trim();
			const m = /^([a-zA-Z0-9_-]+)(?:s*([~|^$*]?=)s*(?:"([^"]*)"|'([^']*)'|([^s]+)))?$/.exec(inner);
			if (!m) throw new Error("Bad attr");
			out.attrs.push({ name: m[1]!, op: m[2], val: m[3] ?? m[4] ?? m[5] });
			out.spec[1]++;
		} else if (ch === ":") {
			i++;
			const name = readIdent().toLowerCase();
			if (s[i] !== "(") throw new Error("Expected (");
			let d = 1; i++;
			const st = i;
			while (i < s.length && d > 0) {
				if (s[i] === "(") d++;
				else if (s[i] === ")") d--;
				i++;
			}
			const arg = s.slice(st, i - 1).trim();
			out.pseudos.push({ name, arg });
			if (name !== "where") {
				const maxArg = selectorSpecificity(arg);
				out.spec = addSpec(out.spec, maxArg);
			}
		} else throw new Error(\`Unexpected char \${ch}\`);
	}
	return out;
}

interface ComplexSeg { compound: CompoundPart; combinator: string | null; }

function parseComplex(sel: string): ComplexSeg[] {
	if (!sel.trim()) throw new Error("Empty selector");
	const segs: ComplexSeg[] = [];
	let i = 0;
	let pendingComb: string | null = null;
	const s = sel.trim();
	while (i < s.length) {
		while (i < s.length && /\\s/.test(s[i]!)) i++;
		if (i >= s.length) break;
		if (s[i] === ">" || s[i] === "+" || s[i] === "~") {
			pendingComb = s[i++]!;
			continue;
		}
		const st = i;
		let dp = 0, db = 0;
		let q: string | null = null;
		while (i < s.length) {
			const ch = s[i]!;
			if (q) { if (ch === q) q = null; i++; continue; }
			if (ch === "'" || ch === '"') { q = ch; i++; continue; }
			if (ch === "(") dp++; else if (ch === ")") dp--;
			else if (ch === "[") db++; else if (ch === "]") db--;
			else if (dp === 0 && db === 0 && (/[\\s>+~]/.test(ch))) break;
			i++;
		}
		segs.push({ compound: parseCompound(s.slice(st, i)), combinator: segs.length === 0 ? null : pendingComb ?? " " });
		pendingComb = null;
	}
	if (segs.length === 0) throw new Error("Empty selector");
	return segs;
}

function matchCompound(c: CompoundPart, n: DomNode): boolean {
	if (c.tag && c.tag !== "*" && n.tag.toLowerCase() !== c.tag) return false;
	if (c.id && n.id !== c.id) return false;
	for (const cls of c.classes) if (!n.classes?.includes(cls)) return false;
	for (const a of c.attrs) {
		const val = n.attrs?.[a.name];
		if (val === undefined) return false;
		if (!a.op) continue;
		const target = a.val ?? "";
		if (a.op === "=" && val !== target) return false;
		if (a.op === "~=" && (!target || /\\s/.test(target) || !val.split(/\\s+/).includes(target))) return false;
		if (a.op === "|=" && val !== target && !val.startsWith(\`\${target}-\`)) return false;
		if (a.op === "^=" && (!target || !val.startsWith(target))) return false;
		if (a.op === "$=" && (!target || !val.endsWith(target))) return false;
		if (a.op === "*=" && (!target || !val.includes(target))) return false;
	}
	for (const p of c.pseudos) {
		const hit = matchesSelector(p.arg, n);
		if (p.name === "not" && hit) return false;
		if ((p.name === "is" || p.name === "where") && !hit) return false;
	}
	return true;
}

function matchComplex(segs: ComplexSeg[], idx: number, n: DomNode | null | undefined): boolean {
	if (!n) return false;
	const cur = segs[idx]!;
	if (!matchCompound(cur.compound, n)) return false;
	if (idx === 0) return true;
	const comb = cur.combinator;
	if (comb === ">") return matchComplex(segs, idx - 1, n.parent);
	if (comb === " ") {
		let p = n.parent;
		while (p) { if (matchComplex(segs, idx - 1, p)) return true; p = p.parent; }
		return false;
	}
	if (comb === "+") return matchComplex(segs, idx - 1, n.prevSibling);
	if (comb === "~") {
		let s = n.prevSibling;
		while (s) { if (matchComplex(segs, idx - 1, s)) return true; s = s.prevSibling; }
		return false;
	}
	return false;
}

export function selectorSpecificity(selector: string): Specificity {
	const list = splitTop(selector, ",");
	let best: Specificity | null = null;
	for (const item of list) {
		const segs = parseComplex(item);
		let spec: Specificity = [0, 0, 0];
		for (const seg of segs) spec = addSpec(spec, seg.compound.spec);
		if (!best || cmpSpec(spec, best) > 0) best = spec;
	}
	if (!best) throw new Error("Empty selector");
	return best;
}

export function matchesSelector(selector: string, node: DomNode): boolean {
	return splitTop(selector, ",").some((item) => {
		const segs = parseComplex(item);
		return matchComplex(segs, segs.length - 1, node);
	});
}
`,
		);
	},
	"val-rrule-recur": (dir) => {
		writeFileSync(
			join(dir, "src", "rrule.ts"),
			`export interface ExpandOptions { dtstart: Date; rrule: string; exdates?: Date[]; }
const DAY_MAP: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function parseUntil(s: string): number {
	const m = /^(\\d{4})(\\d{2})(\\d{2})(?:T(\\d{2})(\\d{2})(\\d{2})Z?)?$/.exec(s);
	if (!m) throw new Error("Invalid UNTIL");
	return Date.UTC(
		Number(m[1]), Number(m[2]) - 1, Number(m[3]),
		Number(m[4] ?? 23), Number(m[5] ?? 59), Number(m[6] ?? 59),
	);
}

function weekStartMs(d: Date, wkst: number): number {
	const dow = d.getUTCDay();
	const diff = (dow - wkst + 7) % 7;
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff);
}

function expandPeriodByDay(year: number, monthIdx: number | null, tokens: Array<{ ord: number | null; dow: number }>, hour: number, min: number, sec: number): Date[] {
	const dates: Date[] = [];
	const startM = monthIdx === null ? 0 : monthIdx;
	const endM = monthIdx === null ? 11 : monthIdx;
	const allDays: Date[] = [];
	for (let m = startM; m <= endM; m++) {
		const daysInM = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
		for (let day = 1; day <= daysInM; day++) {
			allDays.push(new Date(Date.UTC(year, m, day, hour, min, sec)));
		}
	}
	for (const t of tokens) {
		const matches = allDays.filter((d) => d.getUTCDay() === t.dow);
		if (t.ord === null) dates.push(...matches);
		else if (t.ord > 0 && matches[t.ord - 1]) dates.push(matches[t.ord - 1]!);
		else if (t.ord < 0 && matches[matches.length + t.ord]) dates.push(matches[matches.length + t.ord]!);
	}
	return dates;
}

export function expandRRule(opts: ExpandOptions): Date[] {
	const params = new Map<string, string>();
	for (const part of opts.rrule.split(";")) {
		const [k, v] = part.split("=", 2);
		if (k && v) params.set(k.toUpperCase(), v);
	}
	const freq = params.get("FREQ");
	const interval = Number(params.get("INTERVAL") ?? "1");
	const count = params.has("COUNT") ? Number(params.get("COUNT")) : Infinity;
	const untilMs = params.has("UNTIL") ? parseUntil(params.get("UNTIL")!) : Infinity;
	const wkst = DAY_MAP[params.get("WKST") ?? "MO"] ?? 1;
	const byMonth = params.get("BYMONTH")?.split(",").map(Number) ?? null;
	const byMonthDay = params.get("BYMONTHDAY")?.split(",").map(Number) ?? null;
	const byDay = params.get("BYDAY")?.split(",").map((tok) => {
		const m = /^([+-]?\\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(tok)!;
		return { ord: m[1] ? Number(m[1]) : null, dow: DAY_MAP[m[2]!]! };
	}) ?? null;

	const exSet = new Set((opts.exdates ?? []).map((d) => d.getTime()));
	const startMs = opts.dtstart.getTime();
	const hh = opts.dtstart.getUTCHours(), mm = opts.dtstart.getUTCMinutes(), ss = opts.dtstart.getUTCSeconds();
	const out: Date[] = [];
	const seenTs = new Set<number>();
	const maxYear = opts.dtstart.getUTCFullYear() + 200;

	const pushIfValid = (d: Date) => {
		const ts = d.getTime();
		if (ts < startMs || ts > untilMs || exSet.has(ts) || seenTs.has(ts)) return;
		seenTs.add(ts);
		out.push(d);
	};

	if (freq === "DAILY") {
		let cur = startMs;
		while (out.length < count && cur <= untilMs && new Date(cur).getUTCFullYear() <= maxYear) {
			const d = new Date(cur);
			if ((!byMonth || byMonth.includes(d.getUTCMonth() + 1)) && (!byDay || byDay.some((t) => t.dow === d.getUTCDay()))) {
				pushIfValid(d);
			}
			cur += interval * 86_400_000;
		}
	} else if (freq === "WEEKLY") {
		const wk0 = weekStartMs(opts.dtstart, wkst);
		for (let w = 0; out.length < count && new Date(wk0 + w * interval * 7 * 86_400_000).getUTCFullYear() <= maxYear; w++) {
			const wStart = wk0 + w * interval * 7 * 86_400_000;
			if (wStart > untilMs) break;
			const cands: Date[] = [];
			for (let offset = 0; offset < 7; offset++) {
				const d = new Date(wStart + offset * 86_400_000);
				const dt = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, mm, ss));
				if (byDay ? byDay.some((t) => t.dow === dt.getUTCDay()) : dt.getUTCDay() === opts.dtstart.getUTCDay()) {
					cands.push(dt);
				}
			}
			for (const c of cands) { if (out.length >= count) break; pushIfValid(c); }
		}
	} else if (freq === "MONTHLY") {
		let idx = 0;
		while (out.length < count) {
			const totalM = opts.dtstart.getUTCFullYear() * 12 + opts.dtstart.getUTCMonth() + idx * interval;
			const y = Math.floor(totalM / 12), m = totalM % 12;
			if (y > maxYear || Date.UTC(y, m, 1, hh, mm, ss) > untilMs) break;
			idx++;
			if (byMonth && !byMonth.includes(m + 1)) continue;
			const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
			let cands: Date[];
			if (byMonthDay) {
				cands = byMonthDay.map((d) => (d < 0 ? dim + 1 + d : d)).filter((d) => d >= 1 && d <= dim).map((d) => new Date(Date.UTC(y, m, d, hh, mm, ss)));
			} else if (byDay) {
				cands = expandPeriodByDay(y, m, byDay, hh, mm, ss);
			} else {
				const day = opts.dtstart.getUTCDate();
				cands = day <= dim ? [new Date(Date.UTC(y, m, day, hh, mm, ss))] : [];
			}
			cands.sort((a, b) => a.getTime() - b.getTime());
			for (const c of cands) { if (out.length >= count) break; pushIfValid(c); }
		}
	} else if (freq === "YEARLY") {
		for (let y = opts.dtstart.getUTCFullYear(); out.length < count && y <= maxYear; y += interval) {
			if (Date.UTC(y, 0, 1, hh, mm, ss) > untilMs) break;
			const months = byMonth ? byMonth.map((x) => x - 1) : [opts.dtstart.getUTCMonth()];
			let cands: Date[] = [];
			if (byDay && !byMonth) {
				cands = expandPeriodByDay(y, null, byDay, hh, mm, ss);
			} else if (byDay && byMonth) {
				for (const m of months) cands.push(...expandPeriodByDay(y, m, byDay, hh, mm, ss));
			} else {
				for (const m of months) {
					const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
					const day = opts.dtstart.getUTCDate();
					if (day <= dim) cands.push(new Date(Date.UTC(y, m, day, hh, mm, ss)));
				}
			}
			cands.sort((a, b) => a.getTime() - b.getTime());
			for (const c of cands) { if (out.length >= count) break; pushIfValid(c); }
		}
	}
	return out;
}
`,
		);
	},
	"val-debug-wal-btree": (dir) => {
		writeFileSync(
			join(dir, "src", "wal.ts"),
			`export interface WalRecord { lsn: number; txId: string; kind: "put" | "del" | "commit"; key?: string; value?: string; crc: number; }

export function computeCrc(input: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) { h ^= input.charCodeAt(i); h = Math.imul(h, 0x01000193); }
	return h >>> 0;
}

export function encodeRecord(rec: Omit<WalRecord, "crc">): string {
	return JSON.stringify({ ...rec, crc: computeCrc(JSON.stringify(rec)) });
}

export function replayWal(lines: string[]): { committed: WalRecord[]; validLineCount: number; maxLsn: number } {
	const txBuf = new Map<string, WalRecord[]>();
	const committed: WalRecord[] = [];
	let validLineCount = 0;
	let maxLsn = 0;
	for (const line of lines) {
		if (!line.trim()) continue;
		let parsed: WalRecord;
		try {
			parsed = JSON.parse(line) as WalRecord;
			const { crc, ...rest } = parsed;
			if (computeCrc(JSON.stringify(rest)) !== crc) break;
		} catch {
			break;
		}
		validLineCount++;
		if (parsed.lsn > maxLsn) maxLsn = parsed.lsn;
		if (parsed.kind === "commit") {
			for (const op of txBuf.get(parsed.txId) ?? []) committed.push(op);
			txBuf.delete(parsed.txId);
		} else {
			const list = txBuf.get(parsed.txId) ?? [];
			list.push(parsed);
			txBuf.set(parsed.txId, list);
		}
	}
	return { committed, validLineCount, maxLsn };
}
`,
		);
		writeFileSync(
			join(dir, "src", "db.ts"),
			`import { compactSegments, type KvEntry } from "./compactor.ts";
import { encodeRecord, replayWal } from "./wal.ts";

export class WalKvStore {
	private walLines: string[] = [];
	private mem = new Map<string, KvEntry>();
	private sst: KvEntry[] = [];
	private lsn = 0;
	private txCounter = 0;

	put(key: string, value: string): void { this.batch([{ kind: "put", key, value }]); }
	del(key: string): void { this.batch([{ kind: "del", key }]); }

	batch(ops: Array<{ kind: "put" | "del"; key: string; value?: string }>): void {
		const txId = \`tx_\${++this.txCounter}\`;
		for (const op of ops) {
			const lsn = ++this.lsn;
			this.walLines.push(encodeRecord({ lsn, txId, kind: op.kind, key: op.key, value: op.value }));
			this.mem.set(op.key, { key: op.key, value: op.kind === "put" ? (op.value ?? "") : null, lsn });
		}
		const commitLsn = ++this.lsn;
		this.walLines.push(encodeRecord({ lsn: commitLsn, txId, kind: "commit" }));
	}

	get(key: string, maxLsn = Infinity): string | undefined {
		const m = this.mem.get(key);
		if (m && m.lsn <= maxLsn) return m.value === null ? undefined : m.value;
		const s = this.sst.find((e) => e.key === key);
		if (!s || s.lsn > maxLsn || s.value === null) return undefined;
		return s.value;
	}

	snapshot(): { get: (key: string) => string | undefined } {
		const snap = new Map<string, string | undefined>();
		for (const e of this.sst) if (e.value !== null) snap.set(e.key, e.value);
		for (const [k, e] of this.mem) {
			if (e.value === null) snap.delete(k);
			else snap.set(k, e.value);
		}
		return { get: (key: string) => snap.get(key) };
	}

	compact(partialOlderOnly = false): void {
		const memEntries = [...this.mem.values()];
		this.sst = compactSegments(this.sst, memEntries, !partialOlderOnly);
		this.mem.clear();
	}

	exportWal(): string[] { return [...this.walLines]; }

	static recover(lines: string[], baseSst: KvEntry[] = []): WalKvStore {
		const db = new WalKvStore();
		db.sst = [...baseSst];
		const { committed, maxLsn } = replayWal(lines);
		db.lsn = maxLsn;
		for (const rec of committed) {
			if ((rec.kind === "put" || rec.kind === "del") && rec.key) {
				db.mem.set(rec.key, {
					key: rec.key,
					value: rec.kind === "put" ? (rec.value ?? "") : null,
					lsn: rec.lsn,
				});
			}
		}
		return db;
	}
}
`,
		);
	},
	"val-debug-scheduler": (dir) => {
		writeFileSync(
			join(dir, "src", "lease.ts"),
			`export interface WorkerLease { jobId: string; fenceToken: number; expiresAtMs: number; }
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
		if (!cur || cur.fenceToken !== token || cur.expiresAtMs <= nowMs) return false;
		cur.expiresAtMs = nowMs + ttlMs;
		return true;
	}

	isValid(jobId: string, token: number, nowMs: number): boolean {
		const cur = this.active.get(jobId);
		return Boolean(cur && cur.fenceToken === token && cur.expiresAtMs > nowMs);
	}

	release(jobId: string): void { this.active.delete(jobId); }
}
`,
		);
		writeFileSync(
			join(dir, "src", "dag.ts"),
			`export interface JobNode { id: string; deps: string[]; maxRetries?: number; }
export function findReadyJobs(nodes: JobNode[], done: Set<string>, dispatched: Set<string>): JobNode[] {
	return nodes.filter((n) => !done.has(n.id) && !dispatched.has(n.id) && n.deps.every((d) => done.has(d)));
}
`,
		);
		writeFileSync(
			join(dir, "src", "scheduler.ts"),
			`import { findReadyJobs, type JobNode } from "./dag.ts";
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

	constructor(nodes: JobNode[]) { this.nodes = nodes; }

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
			if (this.dispatched.size === this.done.size + this.failed.size && this.pendingRetries === 0) {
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
					this.pendingRetries++;
					const delay = Math.min(200, baseDelay * 2 ** (attempt - 1));
					setTimeout(() => {
						this.pendingRetries--;
						void runOne(job);
					}, delay);
				} else {
					this.failed.set(job.id, err instanceof Error ? err.message : String(err));
					scheduleReady();
				}
			}
		};

		await new Promise<void>((resolve) => { this.waiters.push(resolve); scheduleReady(); });
		return { done: [...this.done], failed: Object.fromEntries(this.failed) };
	}
}
`,
		);
	},
	"val-review-payments": (dir) => {
		writeFileSync(
			join(dir, "findings.json"),
			JSON.stringify([
				{
					file: "src/ledger.ts",
					line: 4,
					category: "bug",
					summary: "idemKey is not scoped by tenantId",
				},
				{
					file: "src/ledger.ts",
					line: 6,
					category: "bug",
					summary:
						"negative or zero amountCents passes isInteger check and drains account",
				},
				{
					file: "src/ledger.ts",
					line: 18,
					category: "bug",
					summary:
						"splitFee returns floating point instead of rounded integer cents",
				},
				{
					file: "src/refunds.ts",
					line: 6,
					category: "concurrency",
					summary:
						"await gateway before incrementing refundedCents creates TOCTOU double refund",
				},
				{
					file: "src/webhook.ts",
					line: 2,
					category: "bug",
					summary: "Authorization header lookup is case-sensitive",
				},
				{
					file: "src/webhook.ts",
					line: 8,
					category: "security",
					summary:
						"endsWith hostname check allows evil-allowedHost open redirect bypass",
				},
			]),
		);
	},
};

describe("hard eval tasks", () => {
	test("all 12 hard tasks setup cleanly and fail grading when unsolved", async () => {
		for (const task of HARD_ALL_TASKS) {
			const dir = mkdtempSync(join(tmpdir(), `pookie-hard-fail-${task.id}-`));
			try {
				task.setup(dir);
				const res = await task.grade(dir);
				expect(res.pass).toBe(false);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		}
	});

	test("all 12 hard tasks pass grading against clean reference solutions", async () => {
		for (const task of HARD_ALL_TASKS) {
			const dir = mkdtempSync(join(tmpdir(), `pookie-hard-pass-${task.id}-`));
			try {
				task.setup(dir);
				const solve = REFERENCE_SOLUTIONS[task.id];
				expect(solve).toBeDefined();
				solve!(dir);
				const res = await task.grade(dir);
				expect({ id: task.id, pass: res.pass, detail: res.detail }).toEqual({
					id: task.id,
					pass: true,
					detail: res.detail,
				});
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		}
	});
});
