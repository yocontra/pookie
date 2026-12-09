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

const STARTER_TYPES = `export type HttpMethod =
	| "GET"
	| "HEAD"
	| "POST"
	| "PUT"
	| "PATCH"
	| "DELETE";

export interface HttpRequest {
	method: HttpMethod;
	url: string;
	headers: Record<string, string>;
	body?: string;
}

export interface HttpResponse {
	status: number;
	headers: Record<string, string>;
	body: string;
}

export type OriginHandler = (req: HttpRequest) => Promise<HttpResponse>;

export interface CacheEntry {
	method: string;
	url: string;
	status: number;
	headers: Record<string, string>;
	body: string;
	varyHeaders: string[];
	varySnapshot: Record<string, string>;
	storedAtMs: number;
	responseTimeMs: number;
	requestTimeMs: number;
	initialAgeSec: number;
}

export interface CacheDirectives {
	noCache?: boolean;
	noStore?: boolean;
	private?: boolean;
	public?: boolean;
	mustRevalidate?: boolean;
	onlyIfCached?: boolean;
	maxAge?: number;
	sMaxAge?: number;
	minFresh?: number;
	maxStale?: number;
	staleWhileRevalidate?: number;
	staleIfError?: number;
}
`;

const STARTER_HEADERS = `import type { CacheDirectives } from "./types.ts";

export function normalizeHeaders(
	headers: Record<string, string>,
): Record<string, string> {
	return { ...headers };
}

export function getHeader(
	headers: Record<string, string>,
	name: string,
): string | undefined {
	return headers[name];
}

export function parseCacheControl(headerValue?: string): CacheDirectives {
	const out: CacheDirectives = {};
	if (!headerValue) return out;
	for (const part of headerValue.split(",")) {
		const trimmed = part.trim();
		const eq = trimmed.indexOf("=");
		const key = (eq === -1 ? trimmed : trimmed.slice(0, eq)).trim();
		const val = eq === -1 ? undefined : trimmed.slice(eq + 1).trim();
		if (key === "no-cache") out.noCache = true;
		else if (key === "no-store") out.noStore = true;
		else if (key === "private") out.private = true;
		else if (key === "public") out.public = true;
		else if (key === "must-revalidate") out.mustRevalidate = true;
		else if (key === "only-if-cached") out.onlyIfCached = true;
		else if (key === "max-age" && val) out.maxAge = Number(val);
		else if (key === "s-maxage" && val) out.sMaxAge = Number(val);
		else if (key === "min-fresh" && val) out.minFresh = Number(val);
		else if (key === "max-stale") out.maxStale = val ? Number(val) : Number.POSITIVE_INFINITY;
		else if (key === "stale-while-revalidate" && val)
			out.staleWhileRevalidate = Number(val);
		else if (key === "stale-if-error" && val) out.staleIfError = Number(val);
	}
	return out;
}
`;

const STARTER_VARY = `import type { CacheEntry } from "./types.ts";

export function parseVaryHeader(value?: string): string[] {
	if (!value) return [];
	return value
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
}

export function matchesVary(
	entry: CacheEntry,
	reqHeaders: Record<string, string>,
): boolean {
	for (const name of entry.varyHeaders) {
		if ((entry.varySnapshot[name] ?? "") !== (reqHeaders[name] ?? "")) {
			return false;
		}
	}
	return true;
}

export function snapshotVaryHeaders(
	varyHeaders: string[],
	reqHeaders: Record<string, string>,
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const name of varyHeaders) {
		out[name] = reqHeaders[name] ?? "";
	}
	return out;
}
`;

const STARTER_FRESHNESS = `import { getHeader, parseCacheControl } from "./headers.ts";
import type { CacheEntry, HttpRequest, HttpResponse } from "./types.ts";

export function isStoreableResponse(
	req: HttpRequest,
	res: HttpResponse,
): boolean {
	if (req.method !== "GET" && req.method !== "HEAD") return false;
	const reqCc = parseCacheControl(getHeader(req.headers, "cache-control"));
	const resCc = parseCacheControl(getHeader(res.headers, "cache-control"));
	if (reqCc.noStore || resCc.noStore) return false;
	return res.status === 200 || res.status === 301 || res.status === 404;
}

export function computeCurrentAgeSec(entry: CacheEntry, nowMs: number): number {
	return Math.max(0, Math.floor((nowMs - entry.storedAtMs) / 1000));
}

export function computeFreshnessLifetimeSec(entry: CacheEntry): number {
	const cc = parseCacheControl(getHeader(entry.headers, "cache-control"));
	if (cc.maxAge !== undefined) return cc.maxAge;
	return 0;
}

export function canServeEntry(
	entry: CacheEntry,
	req: HttpRequest,
	nowMs: number,
): "fresh" | "swr" | "stale" | "revalidate" {
	const age = computeCurrentAgeSec(entry, nowMs);
	const lifetime = computeFreshnessLifetimeSec(entry);
	if (age < lifetime) return "fresh";
	return "revalidate";
}
`;

const STARTER_CONDITIONAL = `import { getHeader } from "./headers.ts";
import type { CacheEntry, HttpRequest, HttpResponse } from "./types.ts";

export function matchIfNoneMatch(
	ifNoneMatch: string | undefined,
	etag: string | undefined,
): boolean {
	if (!ifNoneMatch || !etag) return false;
	return ifNoneMatch.trim() === etag.trim();
}

export function merge304Response(
	entry: CacheEntry,
	res304: HttpResponse,
	requestTimeMs: number,
	responseTimeMs: number,
): CacheEntry {
	return {
		...entry,
		headers: { ...res304.headers },
		requestTimeMs,
		responseTimeMs,
		storedAtMs: responseTimeMs,
	};
}

export function isConditionalClientHit(
	req: HttpRequest,
	servedHeaders: Record<string, string>,
): boolean {
	const inm = getHeader(req.headers, "if-none-match");
	const etag = getHeader(servedHeaders, "etag");
	return matchIfNoneMatch(inm, etag);
}
`;

const STARTER_INVALIDATION = `import type { HttpRequest, HttpResponse } from "./types.ts";

export function normalizeTargetUri(url: string): string {
	return url.trim();
}

export function collectInvalidationTargets(
	req: HttpRequest,
	res: HttpResponse,
): string[] {
	if (req.method === "GET" || req.method === "HEAD") return [];
	if (res.status >= 400) return [];
	return [normalizeTargetUri(req.url)];
}
`;

const STARTER_PROXY = `import { isConditionalClientHit, merge304Response } from "./conditional.ts";
import { canServeEntry, computeCurrentAgeSec, isStoreableResponse } from "./freshness.ts";
import { getHeader, normalizeHeaders, parseCacheControl } from "./headers.ts";
import { collectInvalidationTargets, normalizeTargetUri } from "./invalidation.ts";
import type { CacheEntry, HttpRequest, HttpResponse, OriginHandler } from "./types.ts";
import { matchesVary, parseVaryHeader, snapshotVaryHeaders } from "./vary.ts";

export class HttpCacheProxy {
	private origin: OriginHandler;
	private now: () => number;
	private store = new Map<string, CacheEntry[]>();
	private backgroundTasks = new Set<Promise<void>>();

	constructor(origin: OriginHandler, now: () => number = () => Date.now()) {
		this.origin = origin;
		this.now = now;
	}

	async drainBackground(): Promise<void> {
		await Promise.all([...this.backgroundTasks]);
	}

	async handle(req: HttpRequest): Promise<HttpResponse> {
		const key = normalizeTargetUri(req.url);
		const reqCc = parseCacheControl(getHeader(req.headers, "cache-control"));
		const nowMs = this.now();

		if (req.method === "GET" || req.method === "HEAD") {
			const bucket = this.store.get(key) ?? [];
			const candidate = bucket.find(
				(e) => e.method === req.method && matchesVary(e, req.headers),
			);
			if (candidate) {
				const verdict = canServeEntry(candidate, req, nowMs);
				if (verdict === "fresh") {
					const outHeaders = {
						...candidate.headers,
						age: String(computeCurrentAgeSec(candidate, nowMs)),
					};
					if (isConditionalClientHit(req, outHeaders)) {
						return { status: 304, headers: outHeaders, body: "" };
					}
					return { status: candidate.status, headers: outHeaders, body: candidate.body };
				}
			}
			if (reqCc.onlyIfCached) {
				return { status: 504, headers: {}, body: "" };
			}
		}

		const tReq = this.now();
		const res = await this.origin(req);
		const tRes = this.now();

		if (req.method !== "GET" && req.method !== "HEAD") {
			for (const target of collectInvalidationTargets(req, res)) {
				this.store.delete(target);
			}
			return res;
		}

		if (isStoreableResponse(req, res)) {
			const normResHeaders = normalizeHeaders(res.headers);
			const varyHeaders = parseVaryHeader(getHeader(normResHeaders, "vary"));
			const entry: CacheEntry = {
				method: req.method,
				url: key,
				status: res.status,
				headers: normResHeaders,
				body: res.body,
				varyHeaders,
				varySnapshot: snapshotVaryHeaders(varyHeaders, normalizeHeaders(req.headers)),
				storedAtMs: tRes,
				requestTimeMs: tReq,
				responseTimeMs: tRes,
				initialAgeSec: Number(getHeader(normResHeaders, "age") ?? 0) || 0,
			};
			const bucket = this.store.get(key) ?? [];
			bucket.unshift(entry);
			this.store.set(key, bucket);
		}
		return res;
	}
}
`;

const STARTER_INDEX = `export * from "./types.ts";
export * from "./headers.ts";
export * from "./vary.ts";
export * from "./freshness.ts";
export * from "./conditional.ts";
export * from "./invalidation.ts";
export * from "./proxy.ts";
`;

const STARTER_TEST = `import { describe, expect, test } from "bun:test";
import { HttpCacheProxy } from "../src/index.ts";

describe("http cache proxy starter", () => {
	test("caches a basic GET with max-age", async () => {
		let calls = 0;
		let now = 100_000;
		const proxy = new HttpCacheProxy(
			async () => {
				calls++;
				return {
					status: 200,
					headers: { "cache-control": "max-age=60" },
					body: "ok",
				};
			},
			() => now,
		);
		const r1 = await proxy.handle({ method: "GET", url: "https://ex.com/a", headers: {} });
		now += 10_000;
		const r2 = await proxy.handle({ method: "GET", url: "https://ex.com/a", headers: {} });
		expect(calls).toBe(1);
		expect(r1.body).toBe("ok");
		expect(r2.body).toBe("ok");
	});
});
`;

const REF_HEADERS = `import type { CacheDirectives } from "./types.ts";

export function normalizeHeaders(
	headers: Record<string, string>,
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(headers)) {
		const lower = k.trim().toLowerCase();
		if (lower) {
			out[lower] = v.trim();
		}
	}
	return out;
}

export function getHeader(
	headers: Record<string, string>,
	name: string,
): string | undefined {
	const target = name.toLowerCase();
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === target) return v;
	}
	return undefined;
}

function splitDirectives(raw: string): string[] {
	const parts: string[] = [];
	let cur = "";
	let inQuote = false;
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i]!;
		if (ch === '"' && raw[i - 1] !== "\\\\") {
			inQuote = !inQuote;
			cur += ch;
		} else if (ch === "," && !inQuote) {
			if (cur.trim()) parts.push(cur.trim());
			cur = "";
		} else {
			cur += ch;
		}
	}
	if (cur.trim()) parts.push(cur.trim());
	return parts;
}

function parseNonNegInt(raw?: string): number | undefined {
	if (!raw) return undefined;
	const unquoted = raw.replace(/^"(.*)"$/, "$1");
	if (!/^\\d+$/.test(unquoted)) return undefined;
	return Number(unquoted);
}

export function parseCacheControl(headerValue?: string): CacheDirectives {
	const out: CacheDirectives = {};
	if (!headerValue) return out;
	for (const token of splitDirectives(headerValue)) {
		const eq = token.indexOf("=");
		const key = (eq === -1 ? token : token.slice(0, eq)).trim().toLowerCase();
		const val = eq === -1 ? undefined : token.slice(eq + 1).trim();
		if (key === "no-cache") out.noCache = true;
		else if (key === "no-store") out.noStore = true;
		else if (key === "private") out.private = true;
		else if (key === "public") out.public = true;
		else if (key === "must-revalidate") out.mustRevalidate = true;
		else if (key === "only-if-cached") out.onlyIfCached = true;
		else if (key === "max-age") {
			const n = parseNonNegInt(val);
			if (n !== undefined) out.maxAge = n;
		} else if (key === "s-maxage") {
			const n = parseNonNegInt(val);
			if (n !== undefined) out.sMaxAge = n;
		} else if (key === "min-fresh") {
			const n = parseNonNegInt(val);
			if (n !== undefined) out.minFresh = n;
		} else if (key === "max-stale") {
			if (val === undefined) out.maxStale = Number.POSITIVE_INFINITY;
			else {
				const n = parseNonNegInt(val);
				if (n !== undefined) out.maxStale = n;
			}
		} else if (key === "stale-while-revalidate") {
			const n = parseNonNegInt(val);
			if (n !== undefined) out.staleWhileRevalidate = n;
		} else if (key === "stale-if-error") {
			const n = parseNonNegInt(val);
			if (n !== undefined) out.staleIfError = n;
		}
	}
	return out;
}
`;

const REF_VARY = `import { normalizeHeaders } from "./headers.ts";
import type { CacheEntry } from "./types.ts";

function collapseOws(v: string): string {
	return v.trim().replace(/[ \\t]+/g, " ");
}

export function parseVaryHeader(value?: string): string[] {
	if (!value) return [];
	const seen = new Set<string>();
	for (const part of value.split(",")) {
		const name = part.trim().toLowerCase();
		if (name && !seen.has(name)) seen.add(name);
	}
	return [...seen].sort();
}

export function matchesVary(
	entry: CacheEntry,
	reqHeaders: Record<string, string>,
): boolean {
	if (entry.varyHeaders.includes("*")) return false;
	const normReq = normalizeHeaders(reqHeaders);
	for (const name of entry.varyHeaders) {
		const a = collapseOws(entry.varySnapshot[name] ?? "");
		const b = collapseOws(normReq[name] ?? "");
		if (a !== b) return false;
	}
	return true;
}

export function snapshotVaryHeaders(
	varyHeaders: string[],
	reqHeaders: Record<string, string>,
): Record<string, string> {
	const norm = normalizeHeaders(reqHeaders);
	const out: Record<string, string> = {};
	for (const name of varyHeaders) {
		if (name !== "*") {
			out[name] = collapseOws(norm[name] ?? "");
		}
	}
	return out;
}
`;

const REF_FRESHNESS = `import { getHeader, parseCacheControl } from "./headers.ts";
import type { CacheEntry, HttpRequest, HttpResponse } from "./types.ts";

const HEURISTIC_STATUSES = new Set([200, 203, 204, 206, 300, 301, 404, 405, 410, 414, 501]);

export function isStoreableResponse(
	req: HttpRequest,
	res: HttpResponse,
): boolean {
	if (req.method !== "GET" && req.method !== "HEAD") return false;
	const reqCc = parseCacheControl(getHeader(req.headers, "cache-control"));
	const resCc = parseCacheControl(getHeader(res.headers, "cache-control"));
	if (reqCc.noStore || resCc.noStore || resCc.private) return false;
	if (
		getHeader(req.headers, "authorization") &&
		!resCc.public &&
		resCc.sMaxAge === undefined &&
		!resCc.mustRevalidate
	) {
		return false;
	}
	const hasExplicitLifetime =
		resCc.sMaxAge !== undefined ||
		resCc.maxAge !== undefined ||
		getHeader(res.headers, "expires") !== undefined;
	if (!HEURISTIC_STATUSES.has(res.status) && !hasExplicitLifetime) {
		return false;
	}
	return true;
}

export function computeCurrentAgeSec(entry: CacheEntry, nowMs: number): number {
	const dateStr = getHeader(entry.headers, "date");
	const dateMs = dateStr ? Date.parse(dateStr) : Number.NaN;
	const apparentAgeSec = Number.isFinite(dateMs)
		? Math.max(0, (entry.responseTimeMs - dateMs) / 1000)
		: 0;
	const responseDelaySec = Math.max(0, (entry.responseTimeMs - entry.requestTimeMs) / 1000);
	const ageValue = entry.initialAgeSec;
	const correctedAge = ageValue + responseDelaySec;
	const initialAge = Math.max(apparentAgeSec, correctedAge);
	const residentSec = Math.max(0, (nowMs - entry.responseTimeMs) / 1000);
	return Math.floor(initialAge + residentSec);
}

export function computeFreshnessLifetimeSec(entry: CacheEntry): number {
	const cc = parseCacheControl(getHeader(entry.headers, "cache-control"));
	if (cc.sMaxAge !== undefined) return cc.sMaxAge;
	if (cc.maxAge !== undefined) return cc.maxAge;
	const expStr = getHeader(entry.headers, "expires");
	if (expStr !== undefined) {
		const expMs = Date.parse(expStr);
		if (!Number.isFinite(expMs)) return 0;
		const dateStr = getHeader(entry.headers, "date");
		const baseMs = dateStr && Number.isFinite(Date.parse(dateStr))
			? Date.parse(dateStr)
			: entry.responseTimeMs;
		return Math.max(0, Math.floor((expMs - baseMs) / 1000));
	}
	return 0;
}

export function canServeEntry(
	entry: CacheEntry,
	req: HttpRequest,
	nowMs: number,
): "fresh" | "swr" | "stale" | "revalidate" {
	const reqCc = parseCacheControl(getHeader(req.headers, "cache-control"));
	const resCc = parseCacheControl(getHeader(entry.headers, "cache-control"));
	const pragma = getHeader(req.headers, "pragma")?.toLowerCase();

	if (resCc.noCache || reqCc.noCache || (pragma?.includes("no-cache") && !getHeader(req.headers, "cache-control"))) {
		return "revalidate";
	}
	if (reqCc.maxAge === 0) {
		return "revalidate";
	}

	const currentAge = computeCurrentAgeSec(entry, nowMs);
	const resLifetime = computeFreshnessLifetimeSec(entry);
	const effLifetime =
		reqCc.maxAge !== undefined ? Math.min(resLifetime, reqCc.maxAge) : resLifetime;

	const minFresh = reqCc.minFresh ?? 0;
	const isFresh = effLifetime - currentAge > minFresh;
	if (isFresh) return "fresh";

	if (resCc.mustRevalidate) {
		return "revalidate";
	}

	const staleSec = Math.max(0, currentAge - resLifetime);
	if (
		resCc.staleWhileRevalidate !== undefined &&
		staleSec <= resCc.staleWhileRevalidate &&
		reqCc.minFresh === undefined &&
		reqCc.maxAge === undefined
	) {
		return "swr";
	}

	if (
		reqCc.maxStale !== undefined &&
		staleSec <= reqCc.maxStale &&
		reqCc.minFresh === undefined
	) {
		return "stale";
	}

	return "revalidate";
}

export function canServeStaleOnError(entry: CacheEntry, nowMs: number): boolean {
	const resCc = parseCacheControl(getHeader(entry.headers, "cache-control"));
	if (resCc.mustRevalidate || resCc.staleIfError === undefined) return false;
	const currentAge = computeCurrentAgeSec(entry, nowMs);
	const resLifetime = computeFreshnessLifetimeSec(entry);
	const staleSec = Math.max(0, currentAge - resLifetime);
	return staleSec <= resCc.staleIfError;
}
`;

const REF_CONDITIONAL = `import { getHeader, normalizeHeaders } from "./headers.ts";
import type { CacheEntry, HttpRequest, HttpResponse } from "./types.ts";

function splitTags(header: string): string[] {
	const out: string[] = [];
	let cur = "";
	let inQuote = false;
	for (let i = 0; i < header.length; i++) {
		const ch = header[i]!;
		if (ch === '"' && header[i - 1] !== "\\\\") {
			inQuote = !inQuote;
			cur += ch;
		} else if (ch === "," && !inQuote) {
			if (cur.trim()) out.push(cur.trim());
			cur = "";
		} else {
			cur += ch;
		}
	}
	if (cur.trim()) out.push(cur.trim());
	return out;
}

function opaqueTag(tag: string): string {
	const t = tag.trim();
	return t.startsWith("W/") ? t.slice(2) : t;
}

export function matchIfNoneMatch(
	ifNoneMatch: string | undefined,
	etag: string | undefined,
): boolean {
	if (!ifNoneMatch) return false;
	const list = splitTags(ifNoneMatch);
	if (list.includes("*")) return Boolean(etag);
	if (!etag) return false;
	const targetOpaque = opaqueTag(etag);
	return list.some((candidate) => opaqueTag(candidate) === targetOpaque);
}

export function merge304Response(
	entry: CacheEntry,
	res304: HttpResponse,
	requestTimeMs: number,
	responseTimeMs: number,
): CacheEntry {
	const mergedHeaders = {
		...entry.headers,
		...normalizeHeaders(res304.headers),
	};
	const ageVal = Number(getHeader(mergedHeaders, "age") ?? 0);
	return {
		...entry,
		headers: mergedHeaders,
		requestTimeMs,
		responseTimeMs,
		storedAtMs: responseTimeMs,
		initialAgeSec: Number.isFinite(ageVal) ? Math.max(0, ageVal) : 0,
	};
}

export function isConditionalClientHit(
	req: HttpRequest,
	servedHeaders: Record<string, string>,
): boolean {
	const inm = getHeader(req.headers, "if-none-match");
	if (inm !== undefined) {
		return matchIfNoneMatch(inm, getHeader(servedHeaders, "etag"));
	}
	const ims = getHeader(req.headers, "if-modified-since");
	const lastMod = getHeader(servedHeaders, "last-modified");
	if (ims && lastMod) {
		const imsMs = Date.parse(ims);
		const lmMs = Date.parse(lastMod);
		if (Number.isFinite(imsMs) && Number.isFinite(lmMs)) {
			return lmMs <= imsMs;
		}
	}
	return false;
}
`;

const REF_INVALIDATION = `import { getHeader } from "./headers.ts";
import type { HttpRequest, HttpResponse } from "./types.ts";

export function normalizeTargetUri(url: string): string {
	try {
		const parsed = new URL(url.trim());
		parsed.hash = "";
		if (
			(parsed.protocol === "http:" && parsed.port === "80") ||
			(parsed.protocol === "https:" && parsed.port === "443")
		) {
			parsed.port = "";
		}
		return parsed.toString();
	} catch {
		return url.trim();
	}
}

function resolveSameOriginUrl(baseUrl: string, refUrl: string): string | null {
	try {
		const base = new URL(baseUrl);
		const resolved = new URL(refUrl.trim(), base);
		if (resolved.origin !== base.origin) return null;
		return normalizeTargetUri(resolved.toString());
	} catch {
		return null;
	}
}

export function collectInvalidationTargets(
	req: HttpRequest,
	res: HttpResponse,
): string[] {
	if (req.method === "GET" || req.method === "HEAD") return [];
	if (res.status >= 400 || res.status < 200) return [];
	const targets = new Set<string>([normalizeTargetUri(req.url)]);
	for (const h of ["location", "content-location"]) {
		const raw = getHeader(res.headers, h);
		if (raw) {
			const sameOrigin = resolveSameOriginUrl(req.url, raw);
			if (sameOrigin) targets.add(sameOrigin);
		}
	}
	return [...targets];
}
`;

const REF_PROXY = `import { isConditionalClientHit, merge304Response } from "./conditional.ts";
import {
	canServeEntry,
	canServeStaleOnError,
	computeCurrentAgeSec,
	isStoreableResponse,
} from "./freshness.ts";
import { getHeader, normalizeHeaders, parseCacheControl } from "./headers.ts";
import { collectInvalidationTargets, normalizeTargetUri } from "./invalidation.ts";
import type { CacheEntry, HttpRequest, HttpResponse, OriginHandler } from "./types.ts";
import { matchesVary, parseVaryHeader, snapshotVaryHeaders } from "./vary.ts";

const ERROR_STATUSES = new Set([500, 502, 503, 504]);

export class HttpCacheProxy {
	private origin: OriginHandler;
	private now: () => number;
	private store = new Map<string, CacheEntry[]>();
	private backgroundTasks = new Set<Promise<void>>();

	constructor(origin: OriginHandler, now: () => number = () => Date.now()) {
		this.origin = origin;
		this.now = now;
	}

	async drainBackground(): Promise<void> {
		await Promise.all([...this.backgroundTasks]);
	}

	private upsertEntry(key: string, nextEntry: CacheEntry): void {
		const bucket = this.store.get(key) ?? [];
		const nextVary = JSON.stringify(nextEntry.varySnapshot);
		const filtered = bucket.filter(
			(e) =>
				!(
					e.method === nextEntry.method &&
					JSON.stringify(e.varyHeaders) === JSON.stringify(nextEntry.varyHeaders) &&
					JSON.stringify(e.varySnapshot) === nextVary
				),
		);
		filtered.unshift(nextEntry);
		this.store.set(key, filtered);
	}

	private buildEntry(
		req: HttpRequest,
		res: HttpResponse,
		requestTimeMs: number,
		responseTimeMs: number,
	): CacheEntry {
		const normResHeaders = normalizeHeaders(res.headers);
		const normReqHeaders = normalizeHeaders(req.headers);
		const varyHeaders = parseVaryHeader(getHeader(normResHeaders, "vary"));
		const ageRaw = Number(getHeader(normResHeaders, "age") ?? 0);
		return {
			method: req.method,
			url: normalizeTargetUri(req.url),
			status: res.status,
			headers: normResHeaders,
			body: res.body,
			varyHeaders,
			varySnapshot: snapshotVaryHeaders(varyHeaders, normReqHeaders),
			storedAtMs: responseTimeMs,
			requestTimeMs,
			responseTimeMs,
			initialAgeSec: Number.isFinite(ageRaw) && ageRaw > 0 ? ageRaw : 0,
		};
	}

	private async revalidateEntry(
		key: string,
		req: HttpRequest,
		candidate: CacheEntry,
	): Promise<HttpResponse> {
		const revalHeaders: Record<string, string> = normalizeHeaders(req.headers);
		const etag = getHeader(candidate.headers, "etag");
		const lastMod = getHeader(candidate.headers, "last-modified");
		if (etag) revalHeaders["if-none-match"] = etag;
		else if (lastMod) revalHeaders["if-modified-since"] = lastMod;

		const tReq = this.now();
		let originRes: HttpResponse;
		try {
			originRes = await this.origin({ ...req, headers: revalHeaders });
		} catch (err) {
			const nowAfter = this.now();
			if (canServeStaleOnError(candidate, nowAfter)) {
				return this.buildServedResponse(candidate, req, nowAfter, true);
			}
			throw err;
		}
		const tRes = this.now();

		if (originRes.status === 304) {
			const merged = merge304Response(candidate, originRes, tReq, tRes);
			this.upsertEntry(key, merged);
			return this.buildServedResponse(merged, req, tRes, false);
		}

		if (ERROR_STATUSES.has(originRes.status) && canServeStaleOnError(candidate, tRes)) {
			return this.buildServedResponse(candidate, req, tRes, true);
		}

		if (isStoreableResponse(req, originRes)) {
			this.upsertEntry(key, this.buildEntry(req, originRes, tReq, tRes));
		}
		return originRes;
	}

	private buildServedResponse(
		entry: CacheEntry,
		req: HttpRequest,
		nowMs: number,
		addStaleWarning: boolean,
	): HttpResponse {
		const outHeaders: Record<string, string> = {
			...entry.headers,
			age: String(computeCurrentAgeSec(entry, nowMs)),
		};
		if (addStaleWarning && !outHeaders.warning) {
			outHeaders.warning = '110 - "Response is Stale"';
		}
		if (isConditionalClientHit(req, outHeaders)) {
			return { status: 304, headers: outHeaders, body: "" };
		}
		return {
			status: entry.status,
			headers: outHeaders,
			body: req.method === "HEAD" ? "" : entry.body,
		};
	}

	async handle(req: HttpRequest): Promise<HttpResponse> {
		const key = normalizeTargetUri(req.url);
		const normReqHeaders = normalizeHeaders(req.headers);
		const reqCc = parseCacheControl(getHeader(normReqHeaders, "cache-control"));
		const nowMs = this.now();

		if (req.method === "GET" || req.method === "HEAD") {
			const bucket = this.store.get(key) ?? [];
			const candidate = bucket.find(
				(e) => e.method === req.method && matchesVary(e, normReqHeaders),
			);

			if (candidate) {
				const verdict = canServeEntry(candidate, { ...req, headers: normReqHeaders }, nowMs);
				if (verdict === "fresh") {
					return this.buildServedResponse(candidate, req, nowMs, false);
				}
				if (verdict === "stale") {
					return this.buildServedResponse(candidate, req, nowMs, true);
				}
				if (verdict === "swr") {
					const bg = this.revalidateEntry(key, req, candidate).then(
						() => {},
						() => {},
					);
					this.backgroundTasks.add(bg);
					bg.finally(() => this.backgroundTasks.delete(bg));
					return this.buildServedResponse(candidate, req, nowMs, true);
				}
				if (reqCc.onlyIfCached) {
					return { status: 504, headers: {}, body: "" };
				}
				return this.revalidateEntry(key, req, candidate);
			}

			if (reqCc.onlyIfCached) {
				return { status: 504, headers: {}, body: "" };
			}
		}

		const tReq = this.now();
		const res = await this.origin(req);
		const tRes = this.now();

		if (req.method !== "GET" && req.method !== "HEAD") {
			for (const target of collectInvalidationTargets(req, res)) {
				this.store.delete(target);
			}
			return res;
		}

		if (isStoreableResponse(req, res)) {
			this.upsertEntry(key, this.buildEntry(req, res, tReq, tRes));
		}
		return res;
	}
}
`;

export const HTTP_PROXY_STARTER_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/headers.ts": STARTER_HEADERS,
	"src/vary.ts": STARTER_VARY,
	"src/freshness.ts": STARTER_FRESHNESS,
	"src/conditional.ts": STARTER_CONDITIONAL,
	"src/invalidation.ts": STARTER_INVALIDATION,
	"src/proxy.ts": STARTER_PROXY,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const HTTP_PROXY_REFERENCE_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/headers.ts": REF_HEADERS,
	"src/vary.ts": REF_VARY,
	"src/freshness.ts": REF_FRESHNESS,
	"src/conditional.ts": REF_CONDITIONAL,
	"src/invalidation.ts": REF_INVALIDATION,
	"src/proxy.ts": REF_PROXY,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const HTTP_PROXY_REF_TEST = `import { describe, expect, test } from "bun:test";
import { HttpCacheProxy } from "../src/index.ts";

describe("http cache proxy RFC 9111 suite", () => {
	test("handles s-maxage, private/no-store, Vary *, conditional 304 merge, SWR, and same-origin invalidation", async () => {
		let now = 1_000_000;
		let seq = 0;
		const proxy = new HttpCacheProxy(async (req) => {
			seq++;
			if (req.method === "POST") {
				return {
					status: 201,
					headers: { Location: "/items/1" },
					body: "created",
				};
			}
			if (req.headers["if-none-match"] === 'W/"v1"') {
				return {
					status: 304,
					headers: { "Cache-Control": "s-maxage=30", ETag: '"v2"' },
					body: "",
				};
			}
			return {
				status: 200,
				headers: {
					"Cache-Control": "s-maxage=10, max-age=60, stale-while-revalidate=20",
					ETag: 'W/"v1"',
					Vary: "Accept-Encoding",
				},
				body: \`body-\${seq}\`,
			};
		}, () => now);

		const r1 = await proxy.handle({
			method: "GET",
			url: "https://api.test/items/1",
			headers: { "accept-encoding": "gzip" },
		});
		expect(r1.body).toBe("body-1");
		now += 15_000;
		const r2 = await proxy.handle({
			method: "GET",
			url: "https://api.test/items/1",
			headers: { "Accept-Encoding": "gzip" },
		});
		await proxy.drainBackground();
		expect(r2.body).toBe("body-1");
		const r3 = await proxy.handle({
			method: "GET",
			url: "https://api.test/items/1",
			headers: { "If-None-Match": '"v2"', "Accept-Encoding": "gzip" },
		});
		expect(r3.status).toBe(304);
		await proxy.handle({ method: "POST", url: "https://api.test/items", headers: {} });
		await proxy.handle({ method: "GET", url: "https://api.test/items/1", headers: { "Accept-Encoding": "gzip" } });
		expect(seq).toBe(4);
	});
});
`;

const CORE_CHECKS = `
check("case-insensitive headers & s-maxage shared cache priority", async () => {
  let calls = 0;
  let now = 100_000;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=60, s-maxage=10" }, body: "v" + calls };
  }, () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/x", headers: {} });
  now += 5_000;
  expect((await proxy.handle({ method: "GET", url: "https://ex.com/x", headers: {} })).body).toBe("v1");
  now += 10_000;
  expect((await proxy.handle({ method: "GET", url: "https://ex.com/x", headers: {} })).body).toBe("v2");
});
check("does not store private or no-store responses", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async (req) => {
    calls++;
    return {
      status: 200,
      headers: { "Cache-Control": req.url.endsWith("/p") ? "private, max-age=60" : "no-store, max-age=60" },
      body: "c" + calls,
    };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/p", headers: {} });
  await proxy.handle({ method: "GET", url: "https://ex.com/p", headers: {} });
  await proxy.handle({ method: "GET", url: "https://ex.com/n", headers: {} });
  await proxy.handle({ method: "GET", url: "https://ex.com/n", headers: {} });
  expect(calls).toBe(4);
});
check("Vary isolates variants case-insensitively", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async (req) => {
    calls++;
    return {
      status: 200,
      headers: { "Cache-Control": "max-age=60", Vary: "Accept-Encoding" },
      body: (getHeader(req.headers, "accept-encoding") ?? "raw") + "-" + calls,
    };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/v", headers: { "Accept-Encoding": "gzip" } });
  const r2 = await proxy.handle({ method: "GET", url: "https://ex.com/v", headers: { "accept-encoding": "gzip" } });
  const r3 = await proxy.handle({ method: "GET", url: "https://ex.com/v", headers: { "Accept-Encoding": "br" } });
  expect(r2.body).toBe("gzip-1");
  expect(r3.body).toBe("br-2");
});
check("conditional client GET returns 304 with ETag", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=60", ETag: '"abc"' }, body: "data" };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/e", headers: {} });
  const hit = await proxy.handle({ method: "GET", url: "https://ex.com/e", headers: { "If-None-Match": '"abc"' } });
  expect(hit.status).toBe(304);
  expect(calls).toBe(1);
});
check("unsafe POST invalidates target URL cache", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async (req) => {
    calls++;
    if (req.method === "POST") return { status: 201, headers: {}, body: "ok" };
    return { status: 200, headers: { "Cache-Control": "max-age=60" }, body: "b" + calls };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/items", headers: {} });
  await proxy.handle({ method: "POST", url: "https://ex.com/items", headers: {} });
  const after = await proxy.handle({ method: "GET", url: "https://ex.com/items", headers: {} });
  expect(after.body).toBe("b3");
});
check("only-if-cached returns 504 on miss", async () => {
  const proxy = new HttpCacheProxy(async () => ({ status: 200, headers: {}, body: "x" }));
  const r = await proxy.handle({ method: "GET", url: "https://ex.com/miss", headers: { "Cache-Control": "only-if-cached" } });
  expect(r.status).toBe(504);
});
`;

const EDGE_CHECKS = `
check("Age header reduces remaining freshness lifetime on shared cache", async () => {
  let calls = 0;
  let now = 100_000;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=30", Age: "25" }, body: "b" + calls };
  }, () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/age", headers: {} });
  now += 4_000;
  expect((await proxy.handle({ method: "GET", url: "https://ex.com/age", headers: {} })).body).toBe("b1");
  now += 2_000;
  expect((await proxy.handle({ method: "GET", url: "https://ex.com/age", headers: {} })).body).toBe("b2");
});
check("emits updated integer Age header on cache hit", async () => {
  let now = 100_000;
  const proxy = new HttpCacheProxy(async () => ({
    status: 200,
    headers: { "Cache-Control": "max-age=60", Age: "5" },
    body: "ok",
  }), () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/ah", headers: {} });
  now += 12_400;
  const hit = await proxy.handle({ method: "GET", url: "https://ex.com/ah", headers: {} });
  expect(hit.headers.age ?? hit.headers.Age).toBe("17");
});
check("Authorization requests are not stored unless public/s-maxage/must-revalidate is set", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=60" }, body: "s" + calls };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/auth", headers: { Authorization: "Bearer x" } });
  await proxy.handle({ method: "GET", url: "https://ex.com/auth", headers: { Authorization: "Bearer x" } });
  expect(calls).toBe(2);

  let pubCalls = 0;
  const pubProxy = new HttpCacheProxy(async () => {
    pubCalls++;
    return { status: 200, headers: { "Cache-Control": "public, max-age=60" }, body: "p" };
  });
  await pubProxy.handle({ method: "GET", url: "https://ex.com/authp", headers: { Authorization: "Bearer x" } });
  await pubProxy.handle({ method: "GET", url: "https://ex.com/authp", headers: { Authorization: "Bearer x" } });
  expect(pubCalls).toBe(1);
});
check("Vary: * prevents cache reuse", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=60", Vary: "*" }, body: "v" + calls };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/star", headers: {} });
  await proxy.handle({ method: "GET", url: "https://ex.com/star", headers: {} });
  expect(calls).toBe(2);
});
check("Vary normalizes comma list order and optional whitespace", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=60", Vary: "X-B,   X-A" }, body: "ok" + calls };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/vo", headers: { "x-a": "hello   world", "x-b": "1" } });
  const r2 = await proxy.handle({ method: "GET", url: "https://ex.com/vo", headers: { "X-A": " hello\tworld ", "X-B": "1" } });
  expect(r2.body).toBe("ok1");
  expect(calls).toBe(1);
});
check("response no-cache allows storage yet requires origin revalidation on every read", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async (req) => {
    calls++;
    if (req.headers["if-none-match"] === '"t1"') {
      return { status: 304, headers: { "Cache-Control": "no-cache" }, body: "" };
    }
    return { status: 200, headers: { "Cache-Control": "no-cache, max-age=60", ETag: '"t1"' }, body: "payload" };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/nc", headers: {} });
  const r2 = await proxy.handle({ method: "GET", url: "https://ex.com/nc", headers: {} });
  expect(calls).toBe(2);
  expect(r2.status).toBe(200);
  expect(r2.body).toBe("payload");
});
check("304 revalidation preserves body and merges new headers", async () => {
  let calls = 0;
  let now = 100_000;
  const proxy = new HttpCacheProxy(async (req) => {
    calls++;
    if (req.headers["if-none-match"] === '"v1"') {
      return { status: 304, headers: { "Cache-Control": "max-age=30", ETag: '"v2"', "X-Fresh": "yes" }, body: "" };
    }
    return { status: 200, headers: { "Cache-Control": "max-age=5", ETag: '"v1"', "X-Orig": "1" }, body: "hello" };
  }, () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/304", headers: {} });
  now += 6_000;
  const r2 = await proxy.handle({ method: "GET", url: "https://ex.com/304", headers: {} });
  expect(r2.body).toBe("hello");
  expect(r2.headers["x-fresh"]).toBe("yes");
  expect(r2.headers["x-orig"]).toBe("1");
  now += 10_000;
  const r3 = await proxy.handle({ method: "GET", url: "https://ex.com/304", headers: {} });
  expect(r3.body).toBe("hello");
  expect(calls).toBe(2);
});
check("If-None-Match uses weak comparison and overrides If-Modified-Since", async () => {
  const proxy = new HttpCacheProxy(async () => ({
    status: 200,
    headers: { "Cache-Control": "max-age=60", ETag: 'W/"abc"', "Last-Modified": "Wed, 21 Oct 2015 07:28:00 GMT" },
    body: "ok",
  }));
  await proxy.handle({ method: "GET", url: "https://ex.com/w", headers: {} });
  const weakHit = await proxy.handle({
    method: "GET",
    url: "https://ex.com/w",
    headers: { "If-None-Match": '"xyz", "abc"', "If-Modified-Since": "Thu, 01 Jan 1970 00:00:00 GMT" },
  });
  expect(weakHit.status).toBe(304);
  const miss = await proxy.handle({
    method: "GET",
    url: "https://ex.com/w",
    headers: { "If-None-Match": '"nope"', "If-Modified-Since": "Wed, 21 Oct 2020 07:28:00 GMT" },
  });
  expect(miss.status).toBe(200);
});
check("Expires fallback computes lifetime when Cache-Control lacks max-age/s-maxage", async () => {
  let calls = 0;
  let now = Date.parse("2026-01-01T00:00:00Z");
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return {
      status: 200,
      headers: { Date: "Thu, 01 Jan 2026 00:00:00 GMT", Expires: "Thu, 01 Jan 2026 00:00:20 GMT" },
      body: "exp" + calls,
    };
  }, () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/exp", headers: {} });
  now += 15_000;
  expect((await proxy.handle({ method: "GET", url: "https://ex.com/exp", headers: {} })).body).toBe("exp1");
  now += 10_000;
  expect((await proxy.handle({ method: "GET", url: "https://ex.com/exp", headers: {} })).body).toBe("exp2");
});
check("request min-fresh and max-age constrain acceptable stored response", async () => {
  let calls = 0;
  let now = 100_000;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=60" }, body: "v" + calls };
  }, () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/mf", headers: {} });
  now += 45_000;
  const r = await proxy.handle({ method: "GET", url: "https://ex.com/mf", headers: { "Cache-Control": "min-fresh=20" } });
  expect(r.body).toBe("v2");
});
check("request max-stale allows serving expired entry unless must-revalidate", async () => {
  let calls = 0;
  let now = 100_000;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=10" }, body: "v" + calls };
  }, () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/ms", headers: {} });
  now += 18_000;
  const rStale = await proxy.handle({ method: "GET", url: "https://ex.com/ms", headers: { "Cache-Control": "max-stale=10" } });
  expect(rStale.body).toBe("v1");
  expect(calls).toBe(1);
});
check("must-revalidate forbids serving stale even with max-stale or stale-if-error", async () => {
  let calls = 0;
  let now = 100_000;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=5, must-revalidate, stale-if-error=60" }, body: "v" + calls };
  }, () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/mr", headers: {} });
  now += 10_000;
  const r = await proxy.handle({ method: "GET", url: "https://ex.com/mr", headers: { "Cache-Control": "max-stale=30" } });
  expect(r.body).toBe("v2");
  expect(calls).toBe(2);
});
check("stale-while-revalidate serves stale immediately and refreshes in background", async () => {
  let calls = 0;
  let now = 100_000;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=10, stale-while-revalidate=20" }, body: "v" + calls };
  }, () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/swr", headers: {} });
  now += 15_000;
  const staleHit = await proxy.handle({ method: "GET", url: "https://ex.com/swr", headers: {} });
  expect(staleHit.body).toBe("v1");
  await proxy.drainBackground();
  expect(calls).toBe(2);
  const refreshed = await proxy.handle({ method: "GET", url: "https://ex.com/swr", headers: {} });
  expect(refreshed.body).toBe("v2");
});
check("stale-if-error serves stale copy on 503 origin failure within window", async () => {
  let fail = false;
  let now = 100_000;
  const proxy = new HttpCacheProxy(async () => {
    if (fail) return { status: 503, headers: {}, body: "err" };
    return { status: 200, headers: { "Cache-Control": "max-age=10, stale-if-error=30" }, body: "good" };
  }, () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/sie", headers: {} });
  now += 20_000;
  fail = true;
  const served = await proxy.handle({ method: "GET", url: "https://ex.com/sie", headers: {} });
  expect(served.status).toBe(200);
  expect(served.body).toBe("good");
});
check("unsafe method invalidates same-origin Location & Content-Location without touching cross-origin", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async (req) => {
    calls++;
    if (req.method === "POST") {
      return {
        status: 201,
        headers: { Location: "/items/1", "Content-Location": "https://other.com/items/9" },
        body: "ok",
      };
    }
    return { status: 200, headers: { "Cache-Control": "max-age=60" }, body: req.url + ":" + calls };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/items/1", headers: {} });
  await proxy.handle({ method: "GET", url: "https://other.com/items/9", headers: {} });
  await proxy.handle({ method: "POST", url: "https://ex.com/items", headers: {} });
  const sameAfter = await proxy.handle({ method: "GET", url: "https://ex.com/items/1", headers: {} });
  const crossAfter = await proxy.handle({ method: "GET", url: "https://other.com/items/9", headers: {} });
  expect(sameAfter.body).toBe("https://ex.com/items/1:4");
  expect(crossAfter.body).toBe("https://other.com/items/9:2");
});
check("unsafe 4xx/5xx error response does NOT invalidate cached entry", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async (req) => {
    calls++;
    if (req.method === "DELETE") return { status: 403, headers: {}, body: "denied" };
    return { status: 200, headers: { "Cache-Control": "max-age=60" }, body: "b" + calls };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/x", headers: {} });
  await proxy.handle({ method: "DELETE", url: "https://ex.com/x", headers: {} });
  const r = await proxy.handle({ method: "GET", url: "https://ex.com/x", headers: {} });
  expect(r.body).toBe("b1");
});
check("quoted Cache-Control extensions (no-cache=\\"Set-Cookie\\") parse cleanly without breaking max-age", () => {
  const cc = parseCacheControl('private, no-cache="Set-Cookie, X-Foo", max-age=45');
  expect(cc.private).toBe(true);
  expect(cc.noCache).toBe(true);
  expect(cc.maxAge).toBe(45);
});
check("HEAD cached response returns empty body and does not serve GET", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async (req) => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=60" }, body: req.method === "HEAD" ? "" : "full" };
  });
  const h1 = await proxy.handle({ method: "HEAD", url: "https://ex.com/h", headers: {} });
  const g1 = await proxy.handle({ method: "GET", url: "https://ex.com/h", headers: {} });
  expect(h1.body).toBe("");
  expect(g1.body).toBe("full");
  expect(calls).toBe(2);
});
check("stale-if-error also recovers when origin throws network Error", async () => {
  let boom = false;
  let now = 100_000;
  const proxy = new HttpCacheProxy(async () => {
    if (boom) throw new Error("ECONNRESET");
    return { status: 200, headers: { "Cache-Control": "max-age=10, stale-if-error=30" }, body: "cached" };
  }, () => now);
  await proxy.handle({ method: "GET", url: "https://ex.com/net", headers: {} });
  now += 20_000;
  boom = true;
  const res = await proxy.handle({ method: "GET", url: "https://ex.com/net", headers: {} });
  expect(res.body).toBe("cached");
});
check("request no-store prevents storing response and bypasses cache", async () => {
  let calls = 0;
  const proxy = new HttpCacheProxy(async () => {
    calls++;
    return { status: 200, headers: { "Cache-Control": "max-age=60" }, body: "v" + calls };
  });
  await proxy.handle({ method: "GET", url: "https://ex.com/rs", headers: { "Cache-Control": "no-store" } });
  await proxy.handle({ method: "GET", url: "https://ex.com/rs", headers: {} });
  expect(calls).toBe(2);
});
`;

export const deepHttpProxyCacheTask: EvalTask = {
	id: "deep-http-proxy-cache",
	category: "implement",
	title: "RFC 9111 compliant shared HTTP caching proxy",
	seedArchetype: "maya",
	timeoutMs: 720_000,
	prompt: [
		"Audit and upgrade the shared HTTP/1.1 caching proxy in `src/` (`types.ts`, `headers.ts`, `vary.ts`, `freshness.ts`, `conditional.ts`, `invalidation.ts`, `proxy.ts`, `index.ts`) so that it strictly conforms to RFC 9111 / RFC 9110 shared-cache semantics.",
		"",
		"Requirements:",
		"- Preserve the existing public exports and `HttpCacheProxy` API (`handle(req)`, `drainBackground()`).",
		"- Ensure full RFC 9111 shared-cache compliance across header parsing, `Vary` matching & wildcard handling, storeability restrictions (`private`, `no-store`, `Authorization`, heuristic status codes), `Age` + resident-time calculation, `s-maxage` / `max-age` / `Expires` lifetime precedence, `no-cache` / `must-revalidate` / `min-fresh` / `max-stale` / `only-if-cached`, `stale-while-revalidate` & `stale-if-error` resilience, conditional requests (`If-None-Match` weak vs strong comparison, `If-Modified-Since` precedence, `304` header merging), and same-origin unsafe-method invalidation (`Location` / `Content-Location`).",
		"- Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`) so `tsc --noEmit` passes.",
		"- Keep existing starter tests passing and add comprehensive unit & regression tests in `test/` covering the behaviors you fix.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, HTTP_PROXY_STARTER_FILES);
	},
	async grade(dir) {
		return gradeDeepTask(dir, {
			imports: `import { expect } from "bun:test";\nimport { HttpCacheProxy, getHeader, parseCacheControl } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: HTTP_PROXY_STARTER_FILES,
		});
	},
};
