import { gradeFindings, runHiddenBunTest, writeFiles } from "./grade-utils.ts";
import type { EvalTask } from "./types.ts";

export const HARD_DEV_TASKS: EvalTask[] = [
	{
		id: "hard-http-cache",
		category: "implement",
		title: "RFC 9110/9111 conditional HTTP cache evaluator",
		seedArchetype: "jules",
		prompt:
			"Implement `evaluateCache(entry: StoredEntry | null, req: RequestInfo, nowSec: number, shared?: boolean): CacheDecision` in `src/cache.ts`. Follow RFC 9110/9111: case-insensitive header names and Cache-Control directives; only `GET`/`HEAD` are cacheable; `no-store` in request or stored response returns `miss`; `Vary: *` returns `miss` and named `Vary` headers must match `entry.requestHeaders` case-insensitively on header names (treating missing vs present as mismatch); `If-Match` uses strong ETag comparison (`W/` never strong-matches) and returns `precondition-failed` if stored entry fails (including null when non-`*`); `If-None-Match` uses weak ETag comparison and returns `not-modified` on `GET`/`HEAD` or `precondition-failed` on other methods — and when `If-None-Match` is present, `If-Modified-Since` MUST be ignored per RFC 9110; when `If-None-Match` is absent on `GET`/`HEAD`, `If-Modified-Since` <= `lastModifiedSec` (or parsed HTTP date/epoch) returns `not-modified`. Compute current age as `(entry.initialAgeSec ?? 0) + Math.max(0, nowSec - entry.storedAtSec)` and lifetime from shared `s-maxage` > `max-age` (0 if missing or `no-cache`). Request `no-cache` or `max-age=0` (or `reqCacheControl` `max-age` lower than current age) forces revalidation (cannot return `hit` or `stale-while-revalidate`). Stored `must-revalidate` forbids `stale-while-revalidate`. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "http-cache", type: "module" }),
				"src/cache.ts": `export interface StoredEntry {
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
	action:
		| "hit"
		| "stale-while-revalidate"
		| "miss"
		| "not-modified"
		| "precondition-failed";
	entry?: StoredEntry;
}

export function evaluateCache(
	_entry: StoredEntry | null,
	_req: RequestInfo,
	_nowSec: number,
	_shared = true,
): CacheDecision {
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
import { evaluateCache, type StoredEntry } from "../src/cache.ts";

const baseEntry: StoredEntry = {
	status: 200,
	headers: { "Cache-Control": "max-age=60, stale-while-revalidate=30" },
	body: "ok",
	storedAtSec: 1000,
	etag: '"v1"',
	lastModifiedSec: 900,
};

test("unsafe methods and no-store never serve hits", () => {
	expect(evaluateCache(baseEntry, { method: "POST", url: "/", headers: {} }, 1010).action).toBe("miss");
	expect(evaluateCache(baseEntry, { method: "GET", url: "/", headers: { "cache-control": "no-store" } }, 1010).action).toBe("miss");
	const storedNoStore: StoredEntry = { ...baseEntry, headers: { "Cache-Control": "private, No-Store, max-age=60" } };
	expect(evaluateCache(storedNoStore, { method: "GET", url: "/", headers: {} }, 1010).action).toBe("miss");
});

test("strong vs weak ETag comparison and If-Match", () => {
	const weakEntry: StoredEntry = { ...baseEntry, etag: 'W/"abc"' };
	expect(evaluateCache(weakEntry, { method: "PUT", url: "/", headers: { "If-Match": 'W/"abc"' } }, 1010).action).toBe("precondition-failed");
	expect(evaluateCache(weakEntry, { method: "PUT", url: "/", headers: { "If-Match": '"abc"' } }, 1010).action).toBe("precondition-failed");
	expect(evaluateCache(baseEntry, { method: "PUT", url: "/", headers: { "If-Match": '"v1"' } }, 1010).action).toBe("miss");
	expect(evaluateCache(null, { method: "PUT", url: "/", headers: { "If-Match": "*" } }, 1010).action).toBe("precondition-failed");
	expect(evaluateCache(weakEntry, { method: "GET", url: "/", headers: { "if-none-match": '"abc"' } }, 1010).action).toBe("not-modified");
});

test("If-None-Match suppresses If-Modified-Since precedence per RFC 9110", () => {
	expect(
		evaluateCache(
			baseEntry,
			{
				method: "GET",
				url: "/",
				headers: { "If-None-Match": '"other"', "If-Modified-Since": "1000" },
			},
			1010,
		).action,
	).toBe("hit");

	expect(
		evaluateCache(
			baseEntry,
			{ method: "GET", url: "/", headers: { "If-Modified-Since": "900" } },
			1010,
		).action,
	).toBe("not-modified");

	expect(
		evaluateCache(
			baseEntry,
			{ method: "GET", url: "/", headers: { "If-Modified-Since": "850" } },
			1010,
		).action,
	).toBe("hit");
});

test("s-maxage vs max-age, Age header, SWR vs must-revalidate, and Vary", () => {
	const sharedEntry: StoredEntry = {
		...baseEntry,
		initialAgeSec: 10,
		headers: {
			"Cache-Control": "max-age=20, s-maxage=50, stale-while-revalidate=30",
			Vary: "Accept-Encoding, X-Tenant",
		},
		requestHeaders: { "accept-encoding": "gzip", "x-tenant": "acme" },
	};
	expect(
		evaluateCache(
			sharedEntry,
			{ method: "GET", url: "/", headers: { "Accept-Encoding": "gzip", "x-tenant": "acme" } },
			1035,
			true,
		).action,
	).toBe("hit");
	expect(
		evaluateCache(
			sharedEntry,
			{ method: "GET", url: "/", headers: { "Accept-Encoding": "br", "x-tenant": "acme" } },
			1035,
			true,
		).action,
	).toBe("miss");
	expect(
		evaluateCache(
			sharedEntry,
			{ method: "GET", url: "/", headers: { "Accept-Encoding": "gzip", "x-tenant": "acme" } },
			1055,
			true,
		).action,
	).toBe("stale-while-revalidate");
	expect(
		evaluateCache(
			sharedEntry,
			{ method: "GET", url: "/", headers: { "Accept-Encoding": "gzip", "x-tenant": "acme" } },
			1035,
			false,
		).action,
	).toBe("stale-while-revalidate");

	const mustRev: StoredEntry = {
		...baseEntry,
		headers: { "Cache-Control": "max-age=20, stale-while-revalidate=30, must-revalidate" },
	};
	expect(evaluateCache(mustRev, { method: "GET", url: "/", headers: {} }, 1025).action).toBe("miss");

	expect(
		evaluateCache(
			baseEntry,
			{ method: "GET", url: "/", headers: { "Cache-Control": "no-cache" } },
			1010,
		).action,
	).toBe("miss");
	expect(
		evaluateCache(
			{ ...baseEntry, headers: { "Cache-Control": "max-age=60", Vary: "*" } },
			{ method: "GET", url: "/", headers: {} },
			1010,
		).action,
	).toBe("miss");
});
`,
			);
		},
	},
	{
		id: "hard-mvcc-tx",
		category: "implement",
		title: "MVCC KV store with nested savepoints & serializable write-skew",
		seedArchetype: "morgan",
		prompt:
			"Implement an in-memory MVCC key-value store in `src/mvcc.ts` exporting `ConflictError`, `MvccError`, and `MvccStore`. Transactions support `begin(isolation?: 'snapshot' | 'serializable')`, `get(key)`, `set(key, val)`, `delete(key)`, `savepoint(name)`, `rollbackTo(name)`, `release(name)`, and `commit()`. Semantics: (1) Read-your-own-writes across `set`, `delete` (tombstones must NOT leak back to the snapshot version on `get`), and nested savepoints. (2) Duplicate savepoint names shadow outer ones; `rollbackTo(name)` restores mutations to the newest matching savepoint while keeping that savepoint active and discarding inner savepoints; `release(name)` merges the newest matching savepoint (and any inner ones) into its parent and removes those savepoint frames; unknown savepoint throws `MvccError`. (3) Calling anything on an already committed/aborted tx throws `MvccError`. (4) On `commit()`, `snapshot` mode aborts with `ConflictError` if any key written (set/deleted) by this tx was committed by another tx after `begin()`; `serializable` mode ALSO aborts with `ConflictError` if any key read via `get()` by this tx was committed by another tx after `begin()` (preventing write-skew). Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "mvcc-tx", type: "module" }),
				"src/mvcc.ts": `export class ConflictError extends Error {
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

export class MvccStore {
	begin(_isolation: "snapshot" | "serializable" = "snapshot"): Transaction {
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
import { ConflictError, MvccError, MvccStore } from "../src/mvcc.ts";

test("snapshot isolation, read-your-own-writes, and nested savepoints", () => {
	const store = new MvccStore();
	const init = store.begin();
	init.set("a", "1");
	init.set("b", "2");
	init.commit();

	const t1 = store.begin();
	expect(t1.get("a")).toBe("1");
	t1.delete("a");
	t1.savepoint("s1");
	t1.set("a", "reborn");
	t1.set("c", "3");
	t1.savepoint("s1");
	t1.set("c", "99");
	t1.rollbackTo("s1");
	expect(t1.get("c")).toBe("3");
	expect(t1.get("a")).toBe("reborn");
	t1.set("c", "4");
	t1.release("s1");
	expect(t1.get("c")).toBe("4");
	t1.rollbackTo("s1");
	expect(t1.get("c")).toBeUndefined();
	expect(t1.get("a")).toBeUndefined();
	t1.rollbackTo("s1");
	expect(() => t1.rollbackTo("missing")).toThrow(MvccError);
	t1.commit();

	const t2 = store.begin();
	expect(t2.get("a")).toBeUndefined();
	expect(t2.get("c")).toBeUndefined();
});

test("first-committer-wins prevents lost updates & delete-write races", () => {
	const store = new MvccStore();
	const s = store.begin();
	s.set("k", "0");
	s.commit();

	const a = store.begin("snapshot");
	const b = store.begin("snapshot");
	a.set("k", "fromA");
	b.delete("k");
	a.commit();
	expect(() => b.commit()).toThrow(ConflictError);
	expect(() => b.get("k")).toThrow(MvccError);
});

test("serializable catches write-skew while snapshot allows disjoint writes", () => {
	const s1 = new MvccStore();
	const setup = s1.begin();
	setup.set("alice_oncall", "yes");
	setup.set("bob_oncall", "yes");
	setup.commit();

	const ta = s1.begin("serializable");
	const tb = s1.begin("serializable");
	expect(ta.get("alice_oncall")).toBe("yes");
	expect(ta.get("bob_oncall")).toBe("yes");
	expect(tb.get("alice_oncall")).toBe("yes");
	expect(tb.get("bob_oncall")).toBe("yes");
	ta.set("alice_oncall", "no");
	tb.set("bob_oncall", "no");
	ta.commit();
	expect(() => tb.commit()).toThrow(ConflictError);

	const sa = s1.begin("snapshot");
	const sb = s1.begin("snapshot");
	sa.get("bob_oncall");
	sb.get("alice_oncall");
	sa.set("alice_oncall", "on_break");
	sb.set("bob_oncall", "on_break");
	sa.commit();
	sb.commit();
});
`,
			);
		},
	},
	{
		id: "hard-gitignore-glob",
		category: "implement",
		title: ".gitignore matcher with parent-dir negation constraint",
		seedArchetype: "quinn",
		prompt:
			"Implement `compileGitignore(patterns: string[])` in `src/ignore.ts` returning `(path: string, isDir?: boolean) => boolean`. Follow gitignore rules: ignore empty lines and `#` comments unless escaped (`\\#`); strip unescaped trailing spaces while keeping `\\ ` escaped spaces; `!` negates (`\\!` matches literal `!`); unslashed patterns (aside from trailing `/`) match basename at any depth; patterns containing `/` (aside from trailing `/`) are anchored to root; leading `/` anchors to root without requiring literal slash; trailing `/` matches only directories (and excludes all files/subpaths under that directory); `**/` matches zero or more directories (`a/**/b` matches `a/b` and `a/x/y/b`), `/**` matches everything beneath, `*` and `?` never cross `/`; character classes `[a-z]` and negated `[!0-9]` / `[^0-9]`; and critically: **a `!` negation pattern CANNOT re-include a file if any parent directory of that path is currently ignored** (whereas `build/*` followed by `!build/keep.txt` CAN re-include `build/keep.txt`). Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({
					name: "gitignore-glob",
					type: "module",
				}),
				"src/ignore.ts": `export type IgnoreMatcher = (path: string, isDir?: boolean) => boolean;

export function compileGitignore(_patterns: string[]): IgnoreMatcher {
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
import { compileGitignore } from "../src/ignore.ts";

test("comments, escaped chars, trailing spaces, and char classes", () => {
	const ignored = compileGitignore([
		"# comment",
		"",
		"\\\\#hash.txt",
		"\\\\!important.txt",
		"trailing\\\\ ",
		"stripme   ",
		"file[0-9].tmp",
		"keep[!a-c].log",
	]);
	expect(ignored("#hash.txt")).toBe(true);
	expect(ignored("!important.txt")).toBe(true);
	expect(ignored("trailing ")).toBe(true);
	expect(ignored("trailing")).toBe(false);
	expect(ignored("stripme")).toBe(true);
	expect(ignored("stripme   ")).toBe(false);
	expect(ignored("file7.tmp")).toBe(true);
	expect(ignored("filea.tmp")).toBe(false);
	expect(ignored("keepz.log")).toBe(true);
	expect(ignored("keepb.log")).toBe(false);
});

test("anchoring, double-star globs, and dir-only rules", () => {
	const ignored = compileGitignore([
		"/root.txt",
		"docs/",
		"a/**/b.ts",
		"**/cache/*.bin",
	]);
	expect(ignored("root.txt")).toBe(true);
	expect(ignored("sub/root.txt")).toBe(false);
	expect(ignored("docs", true)).toBe(true);
	expect(ignored("docs", false)).toBe(false);
	expect(ignored("docs/index.md", false)).toBe(true);
	expect(ignored("a/b.ts")).toBe(true);
	expect(ignored("a/x/y/b.ts")).toBe(true);
	expect(ignored("z/a/x/b.ts")).toBe(false);
	expect(ignored("cache/f.bin")).toBe(true);
	expect(ignored("deep/cache/f.bin")).toBe(true);
});

test("negation vs excluded parent directory rule", () => {
	const parentBlocked = compileGitignore([
		"build/",
		"!build/keep.js",
	]);
	expect(parentBlocked("build", true)).toBe(true);
	expect(parentBlocked("build/keep.js")).toBe(true);

	const wildcardReincluded = compileGitignore([
		"dist/*",
		"!dist/public/",
		"!dist/public/app.js",
		"!dist/keep.txt",
	]);
	expect(wildcardReincluded("dist/other.js")).toBe(true);
	expect(wildcardReincluded("dist/keep.txt")).toBe(false);
	expect(wildcardReincluded("dist/public", true)).toBe(false);
	expect(wildcardReincluded("dist/public/app.js")).toBe(false);
});
`,
			);
		},
	},
	{
		id: "hard-stream-http1",
		category: "implement",
		title: "Incremental HTTP/1.1 streaming parser & smuggling guards",
		seedArchetype: "riley",
		prompt:
			"Implement `HttpRequestParser` in `src/http.ts` exporting `HttpParseError`, `ParsedHttpRequest`, and `HttpRequestParser` (`feed(chunk: Uint8Array): ParsedHttpRequest[]` and `eof(): void`). Requirements: support arbitrary byte-sized chunk boundaries and pipelined back-to-back requests in one chunk; parse `METHOD SP TARGET SP HTTP/1.x\\r\\n`; lowercase header names; join duplicate non-Host headers with `, ` (reject missing or duplicate `Host` header on HTTP/1.1); reject `obs-fold` (header lines starting with space/tab) with `HttpParseError`; reject malformed `Content-Length` or conflicting multiple `Content-Length` headers, and reject requests having BOTH `Content-Length` and `Transfer-Encoding` headers with `HttpParseError`; support `Transfer-Encoding: chunked` (case-insensitive hex sizes, optional `;extension`, `\r\n` framing, optional trailer headers merged after final `0` chunk until terminating `\r\n`). `eof()` throws `HttpParseError` if a partial message is buffered cleanly mid-request. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({
					name: "stream-http1",
					type: "module",
				}),
				"src/http.ts": `export class HttpParseError extends Error {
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

export class HttpRequestParser {
	feed(_chunk: Uint8Array): ParsedHttpRequest[] {
		throw new Error("Not implemented");
	}
	eof(): void {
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
import { HttpParseError, HttpRequestParser } from "../src/http.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

test("parses 1-byte chunks and pipelined Content-Length requests", () => {
	const raw = enc(
		"GET /a HTTP/1.1\\r\\nHost: ex.com\\r\\nX-Tag: 1\\r\\nX-Tag: 2\\r\\n\\r\\n" +
			"POST /b HTTP/1.1\\r\\nHost: ex.com\\r\\nContent-Length: 5\\r\\n\\r\\nhello",
	);
	const p = new HttpRequestParser();
	const out = [];
	for (const byte of raw) {
		out.push(...p.feed(new Uint8Array([byte])));
	}
	p.eof();
	expect(out.length).toBe(2);
	expect(out[0]!.headers["x-tag"]).toBe("1, 2");
	expect(dec(out[1]!.body)).toBe("hello");
});

test("parses chunked encoding with extensions, split CRLF, and trailers", () => {
	const raw =
		"POST /up HTTP/1.1\\r\\nHost: a.test\\r\\nTransfer-Encoding: chunked\\r\\n\\r\\n" +
		"5;ext=1\\r\\nhello\\r\\n6\\r\\n world\\r\\n0\\r\\nX-Checksum: abc\\r\\n\\r\\n";
	const p = new HttpRequestParser();
	const out = [];
	for (let i = 0; i < raw.length; i += 2) {
		out.push(...p.feed(enc(raw.slice(i, i + 2))));
	}
	p.eof();
	expect(out.length).toBe(1);
	expect(dec(out[0]!.body)).toBe("hello world");
	expect(out[0]!.trailers["x-checksum"]).toBe("abc");
});

test("rejects smuggling combinations, obs-fold, missing Host, and truncated EOF", () => {
	expect(() =>
		new HttpRequestParser().feed(
			enc("POST / HTTP/1.1\\r\\nHost: a\\r\\nContent-Length: 4\\r\\nTransfer-Encoding: chunked\\r\\n\\r\\n0\\r\\n\\r\\n"),
		),
	).toThrow(HttpParseError);

	expect(() =>
		new HttpRequestParser().feed(
			enc("GET / HTTP/1.1\\r\\nHost: a\\r\\nX-Foo: 1\\r\\n folded\\r\\n\\r\\n"),
		),
	).toThrow(HttpParseError);

	expect(() =>
		new HttpRequestParser().feed(enc("GET / HTTP/1.1\\r\\nX-No-Host: 1\\r\\n\\r\\n")),
	).toThrow(HttpParseError);

	const trunc = new HttpRequestParser();
	trunc.feed(enc("POST / HTTP/1.1\\r\\nHost: a\\r\\nContent-Length: 5\\r\\n\\r\\nhi"));
	expect(() => trunc.eof()).toThrow(HttpParseError);
});
`,
			);
		},
	},
	{
		id: "hard-debug-raft-log",
		category: "debug",
		title: "Multi-file Raft log replication & Figure 8 commit safety",
		seedArchetype: "rowan",
		prompt:
			"Fix all consensus and log replication bugs across `src/log.ts`, `src/node.ts`, and `src/cluster.ts`. Ensure log matching, Figure 8 leader commitment safety, term step-down rules, unique quorum vote counting, and election safety hold under partitions and term changes. Run `bun test` when done.",
		setup(dir) {
			writeFiles(dir, {
				"package.json": JSON.stringify({ name: "raft-log", type: "module" }),
				"src/types.ts": `export interface LogEntry {
	term: number;
	command: string;
}

export interface AppendEntriesReq {
	term: number;
	leaderId: string;
	prevLogIndex: number;
	prevLogTerm: number;
	entries: LogEntry[];
	leaderCommit: number;
}

export interface AppendEntriesRes {
	from: string;
	term: number;
	success: boolean;
	matchIndex: number;
}

export interface RequestVoteReq {
	term: number;
	candidateId: string;
	lastLogIndex: number;
	lastLogTerm: number;
}

export interface RequestVoteRes {
	from: string;
	term: number;
	voteGranted: boolean;
}
`,
				"src/log.ts": `import type { LogEntry } from "./types.ts";

export class RaftLog {
	private entries: LogEntry[] = [];

	get length(): number {
		return this.entries.length;
	}

	at(index1: number): LogEntry | undefined {
		if (index1 <= 0) return undefined;
		return this.entries[index1 - 1];
	}

	termAt(index1: number): number {
		return this.at(index1)?.term ?? 0;
	}

	lastIndex(): number {
		return this.entries.length;
	}

	lastTerm(): number {
		return this.termAt(this.lastIndex());
	}

	sliceFrom(index1: number): LogEntry[] {
		return this.entries.slice(Math.max(0, index1 - 1));
	}

	append(entry: LogEntry): number {
		this.entries.push(entry);
		return this.entries.length;
	}

	applyAppendEntries(prevLogIndex: number, newEntries: LogEntry[]): void {
		this.entries.length = prevLogIndex;
		for (const e of newEntries) {
			this.entries.push(e);
		}
	}

	all(): LogEntry[] {
		return [...this.entries];
	}
}
`,
				"src/node.ts": `import { RaftLog } from "./log.ts";
import type {
	AppendEntriesReq,
	AppendEntriesRes,
	RequestVoteReq,
	RequestVoteRes,
} from "./types.ts";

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
	private votesGranted = 0;

	constructor(id: string, peers: string[]) {
		this.id = id;
		this.peers = peers;
	}

	startElection(): RequestVoteReq[] {
		this.currentTerm++;
		this.role = "candidate";
		this.votedFor = this.id;
		this.votesGranted = 1;
		return this.peers.map((_) => ({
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
		const canVote =
			this.votedFor === null || this.votedFor === req.candidateId;
		if (!canVote) {
			return { from: this.id, term: this.currentTerm, voteGranted: false };
		}
		this.votedFor = req.candidateId;
		return { from: this.id, term: this.currentTerm, voteGranted: true };
	}

	handleRequestVoteRes(res: RequestVoteRes): boolean {
		if (res.term > this.currentTerm) {
			return false;
		}
		if (this.role !== "candidate" || res.term !== this.currentTerm) {
			return false;
		}
		if (res.voteGranted) {
			this.votesGranted++;
		}
		const majority = Math.floor((this.peers.length + 1) / 2) + 1;
		if (this.votesGranted >= majority) {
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
			return {
				from: this.id,
				term: this.currentTerm,
				success: false,
				matchIndex: 0,
			};
		}
		if (req.term > this.currentTerm) {
			this.currentTerm = req.term;
			this.votedFor = null;
		}
		this.role = "follower";
		if (req.prevLogIndex > 0) {
			if (this.log.termAt(req.prevLogIndex) !== req.prevLogTerm) {
				return {
					from: this.id,
					term: this.currentTerm,
					success: false,
					matchIndex: 0,
				};
			}
		}
		this.log.applyAppendEntries(req.prevLogIndex, req.entries);
		if (req.leaderCommit > this.commitIndex) {
			this.commitIndex = Math.min(req.leaderCommit, this.log.lastIndex());
		}
		return {
			from: this.id,
			term: this.currentTerm,
			success: true,
			matchIndex: this.log.lastIndex(),
		};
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
				"src/cluster.ts": `import { RaftNode } from "./node.ts";

export function replicateStep(leader: RaftNode, followers: RaftNode[]): void {
	for (const f of followers) {
		const req = leader.buildAppendEntries(f.id);
		const res = f.handleAppendEntries(req);
		leader.handleAppendEntriesRes(res);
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
import { RaftNode } from "../src/node.ts";
import { replicateStep } from "../src/cluster.ts";

test("prevents stale log overwrite on delayed AppendEntries", () => {
	const f = new RaftNode("n2", ["n1", "n3"]);
	f.currentTerm = 2;
	f.log.applyAppendEntries(0, [
		{ term: 1, command: "a" },
		{ term: 2, command: "b" },
		{ term: 2, command: "c" },
	]);
	const res = f.handleAppendEntries({
		term: 2,
		leaderId: "n1",
		prevLogIndex: 0,
		prevLogTerm: 0,
		entries: [{ term: 1, command: "a" }],
		leaderCommit: 0,
	});
	expect(res.success).toBe(true);
	expect(f.log.all().map((e) => e.command)).toEqual(["a", "b", "c"]);
});

test("Figure 8 rule forbids committing previous-term entries before current-term commit", () => {
	const n1 = new RaftNode("n1", ["n2", "n3"]);
	const n2 = new RaftNode("n2", ["n1", "n3"]);
	const n3 = new RaftNode("n3", ["n1", "n2"]);
	n1.currentTerm = 2;
	n1.becomeLeader();
	n1.log.append({ term: 1, command: "old" });
	replicateStep(n1, [n2]);
	expect(n1.commitIndex).toBe(0);
	n1.propose("cur");
	replicateStep(n1, [n2]);
	expect(n1.commitIndex).toBe(2);
	expect(n3.commitIndex).toBe(0);
});

test("enforces log up-to-dateness, unique votes per peer, and vote-res step-down", () => {
	const voter = new RaftNode("n2", ["n1", "n3"]);
	voter.log.append({ term: 3, command: "x" });
	const staleTermRes = voter.handleRequestVote({
		term: 4,
		candidateId: "n1",
		lastLogIndex: 10,
		lastLogTerm: 2,
	});
	expect(staleTermRes.voteGranted).toBe(false);

	const cand = new RaftNode("n1", ["n2", "n3", "n4", "n5"]);
	cand.startElection();
	expect(cand.handleRequestVoteRes({ from: "n2", term: 1, voteGranted: true })).toBe(false);
	expect(cand.handleRequestVoteRes({ from: "n2", term: 1, voteGranted: true })).toBe(false);
	expect(cand.role).toBe("candidate");

	cand.handleRequestVoteRes({ from: "n3", term: 5, voteGranted: false });
	expect(cand.currentTerm).toBe(5);
	expect(cand.role).toBe("follower");
	expect(cand.votedFor).toBeNull();
});
`,
			);
		},
	},
	{
		id: "hard-review-distributed",
		category: "review_plan",
		title: "Strict F1>=0.80 security & concurrency review (3 files)",
		seedArchetype: "morgan",
		prompt:
			'Review `src/webhook.ts`, `src/lease.ts`, and `src/worker.ts` carefully for real security and concurrency bugs (do NOT edit source files). Avoid false positives: check every guard and helper across files before reporting. Write `findings.json` containing `{ "file": "src/...", "line": <number>, "category": "...", "summary": "..." }` for each genuine bug.',
		setup(dir) {
			writeFiles(dir, {
				"src/webhook.ts": [
					"import { createHmac, timingSafeEqual } from 'node:crypto';",
					"export interface WebhookEvent { id: string; tsSec: number; payload: string; }",
					"const seen = new Set<string>();",
					"export function verifySignature(secret: string, body: string, sigHex: string): boolean {",
					"  const digest = createHmac('sha256', secret).update(body).digest('hex');",
					"  const a = Buffer.from(digest);",
					"  const b = Buffer.from(sigHex);",
					"  if (a.length !== b.length) return false;",
					"  return timingSafeEqual(a, b);",
					"}",
					"export function acceptWebhook(secret: string, raw: string, sig: string, nowSec: number): WebhookEvent {",
					"  if (!verifySignature(secret, raw, sig)) throw new Error('bad sig');",
					"  const ev = JSON.parse(raw) as WebhookEvent;",
					"  if (ev.tsSec < nowSec - 300) throw new Error('too old');",
					"  seen.add(ev.id);",
					"  return ev;",
					"}",
				].join("\n"),
				"src/lease.ts": [
					"export interface Lease { holder: string; token: number; expiresAt: number; }",
					"export class LeaseManager {",
					"  private leases = new Map<string, Lease>();",
					"  private seq = 0;",
					"  acquire(key: string, holder: string, nowMs: number, ttlMs: number): Lease | null {",
					"    const cur = this.leases.get(key);",
					"    if (cur && cur.expiresAt > nowMs && cur.holder !== holder) return null;",
					"    const next: Lease = { holder, token: ++this.seq, expiresAt: nowMs + ttlMs };",
					"    this.leases.set(key, next);",
					"    return next;",
					"  }",
					"  renew(key: string, holder: string, _token: number, nowMs: number, ttlMs: number): boolean {",
					"    const cur = this.leases.get(key);",
					"    if (!cur || cur.holder !== holder) return false;",
					"    cur.expiresAt = nowMs + ttlMs;",
					"    return true;",
					"  }",
					"}",
				].join("\n"),
				"src/worker.ts": [
					"export class JobRunner {",
					"  private active = new Set<string>();",
					"  async runOnce(jobId: string, fn: () => Promise<void>): Promise<boolean> {",
					"    if (this.active.has(jobId)) return false;",
					"    await Promise.resolve();",
					"    this.active.add(jobId);",
					"    try {",
					"      await fn();",
					"      return true;",
					"    } finally {",
					"      this.active.delete(jobId);",
					"    }",
					"  }",
					"  async runBatch(ids: string[], fn: (id: string) => Promise<void>): Promise<void> {",
					"    await Promise.all(ids.map((id) => this.runOnce(id, () => fn(id))));",
					"  }",
					"}",
				].join("\n"),
			});
		},
		async grade(dir) {
			return gradeFindings(
				dir,
				[
					{
						id: "replay-check-missing",
						file: "src/webhook.ts",
						lineMin: 14,
						lineMax: 16,
						keywords: /replay|seen|duplicate|already/i,
					},
					{
						id: "future-ts-missing",
						file: "src/webhook.ts",
						lineMin: 13,
						lineMax: 15,
						keywords: /future|clock|skew|abs|nowSec \+/i,
					},
					{
						id: "renew-no-expiry-check",
						file: "src/lease.ts",
						lineMin: 12,
						lineMax: 16,
						keywords: /expir|ttl|nowMs|reacquire/i,
					},
					{
						id: "renew-ignores-token",
						file: "src/lease.ts",
						lineMin: 12,
						lineMax: 15,
						keywords: /token|fencing|_token/i,
					},
					{
						id: "toctou-await",
						file: "src/worker.ts",
						lineMin: 3,
						lineMax: 7,
						keywords: /toctou|race|await|active\.add|before/i,
					},
					{
						id: "lease-reentrant-hijack",
						file: "src/lease.ts",
						lineMin: 6,
						lineMax: 10,
						keywords: /holder|fencing|re-?acquir|same holder|token/i,
					},
				],
				0.8,
			);
		},
	},
];
