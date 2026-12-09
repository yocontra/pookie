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

const PACKAGE_JSON = `{
  "name": "sec-audit-fix-eval",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "bun test",
    "typecheck": "tsc --noEmit"
  }
}
`;

const SHARED_TYPES = `export type JwtAlgorithm = "HS256";

export interface JwtHeader {
	alg: string;
	typ?: string;
	kid?: string;
	crit?: string[];
	[key: string]: unknown;
}

export interface JwtPayload {
	sub?: string;
	iss?: string;
	aud?: string | string[];
	exp?: number;
	nbf?: number;
	iat?: number;
	jti?: string;
	[key: string]: unknown;
}

export interface JwtSignOptions {
	expiresInSec?: number;
	nowSec?: number;
	issuer?: string;
	audience?: string | string[];
	notBeforeSec?: number;
}

export interface JwtVerifyOptions {
	allowedAlgs: JwtAlgorithm[];
	nowSec?: number;
	clockSkewSec?: number;
	issuer?: string;
	audience?: string;
	requireExp?: boolean;
	maxAgeSec?: number;
}

export interface JwtVerifyResult {
	valid: boolean;
	header?: JwtHeader;
	payload?: JwtPayload;
	error?: string;
}

export interface RbacContext {
	actorId?: string;
	resourceOwnerId?: string;
}

export interface RateLimitOptions {
	windowMs: number;
	maxRequests: number;
	trustedProxies?: string[];
	maxBuckets?: number;
}

export interface RateLimitRequest {
	remoteIp: string;
	headers?: Record<string, string>;
}

export interface RateLimitResult {
	allowed: boolean;
	remaining: number;
	retryAfterMs: number;
	key: string;
}

export interface WebhookVerifyOptions {
	rawBody: string;
	signatureHeader: string;
	timestampHeader: string;
	secret: string;
	nowSec?: number;
	toleranceSec?: number;
}

export interface WebhookVerifyResult {
	valid: boolean;
	error?: string;
}

export type UrlValidationResult =
	| { ok: true; normalizedUrl: string }
	| { ok: false; reason: string };
`;

const SHARED_CRYPTO = `const SHA256_K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
	0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
	0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
	0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
	0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
	0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
	0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
	0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
	0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_H0 = new Uint32Array([
	0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
	0x1f83d9ab, 0x5be0cd19,
]);

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

export function utf8Encode(text: string): Uint8Array {
	const out: number[] = [];
	for (let i = 0; i < text.length; i++) {
		const cp = text.codePointAt(i);
		if (cp === undefined) break;
		if (cp > 0xffff) i++;
		if (cp <= 0x7f) {
			out.push(cp);
		} else if (cp <= 0x7ff) {
			out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
		} else if (cp <= 0xffff) {
			out.push(
				0xe0 | (cp >> 12),
				0x80 | ((cp >> 6) & 0x3f),
				0x80 | (cp & 0x3f),
			);
		} else {
			out.push(
				0xf0 | (cp >> 18),
				0x80 | ((cp >> 12) & 0x3f),
				0x80 | ((cp >> 6) & 0x3f),
				0x80 | (cp & 0x3f),
			);
		}
	}
	return new Uint8Array(out);
}

export function utf8Decode(bytes: Uint8Array): string {
	let out = "";
	let i = 0;
	while (i < bytes.length) {
		const b0 = bytes[i] ?? 0;
		if (b0 < 0x80) {
			out += String.fromCharCode(b0);
			i += 1;
		} else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
			const b1 = bytes[i + 1] ?? 0;
			if ((b1 & 0xc0) !== 0x80) throw new Error("Invalid UTF-8");
			const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
			if (cp < 0x80) throw new Error("Overlong UTF-8");
			out += String.fromCodePoint(cp);
			i += 2;
		} else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
			const b1 = bytes[i + 1] ?? 0;
			const b2 = bytes[i + 2] ?? 0;
			if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) {
				throw new Error("Invalid UTF-8");
			}
			const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
			if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) {
				throw new Error("Invalid UTF-8 code point");
			}
			out += String.fromCodePoint(cp);
			i += 3;
		} else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
			const b1 = bytes[i + 1] ?? 0;
			const b2 = bytes[i + 2] ?? 0;
			const b3 = bytes[i + 3] ?? 0;
			if (
				(b1 & 0xc0) !== 0x80 ||
				(b2 & 0xc0) !== 0x80 ||
				(b3 & 0xc0) !== 0x80
			) {
				throw new Error("Invalid UTF-8");
			}
			const cp =
				((b0 & 0x07) << 18) |
				((b1 & 0x3f) << 12) |
				((b2 & 0x3f) << 6) |
				(b3 & 0x3f);
			if (cp < 0x10000 || cp > 0x10ffff) throw new Error("Invalid UTF-8");
			out += String.fromCodePoint(cp);
			i += 4;
		} else {
			throw new Error("Truncated or invalid UTF-8");
		}
	}
	return out;
}

export function sha256Bytes(input: Uint8Array): Uint8Array {
	const bitLenHi = Math.floor((input.length * 8) / 0x1_0000_0000);
	const bitLenLo = (input.length * 8) >>> 0;
	const paddedLen = Math.ceil((input.length + 9) / 64) * 64;
	const padded = new Uint8Array(paddedLen);
	padded.set(input, 0);
	padded[input.length] = 0x80;
	const view = new DataView(padded.buffer);
	view.setUint32(paddedLen - 8, bitLenHi, false);
	view.setUint32(paddedLen - 4, bitLenLo, false);

	const h = new Uint32Array(SHA256_H0);
	const w = new Uint32Array(64);

	for (let offset = 0; offset < paddedLen; offset += 64) {
		for (let t = 0; t < 16; t++) {
			w[t] = view.getUint32(offset + t * 4, false);
		}
		for (let t = 16; t < 64; t++) {
			const w15 = w[t - 15] ?? 0;
			const w2 = w[t - 2] ?? 0;
			const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
			const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
			w[t] = (((w[t - 16] ?? 0) + s0 + (w[t - 7] ?? 0) + s1) | 0) >>> 0;
		}

		let a = h[0] ?? 0;
		let b = h[1] ?? 0;
		let c = h[2] ?? 0;
		let d = h[3] ?? 0;
		let e = h[4] ?? 0;
		let f = h[5] ?? 0;
		let g = h[6] ?? 0;
		let hh = h[7] ?? 0;

		for (let t = 0; t < 64; t++) {
			const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
			const ch = (e & f) ^ (~e & g);
			const temp1 = (hh + S1 + ch + (SHA256_K[t] ?? 0) + (w[t] ?? 0)) | 0;
			const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
			const maj = (a & b) ^ (a & c) ^ (b & c);
			const temp2 = (S0 + maj) | 0;

			hh = g;
			g = f;
			f = e;
			e = (d + temp1) | 0;
			d = c;
			c = b;
			b = a;
			a = (temp1 + temp2) | 0;
		}

		h[0] = ((h[0] ?? 0) + a) >>> 0;
		h[1] = ((h[1] ?? 0) + b) >>> 0;
		h[2] = ((h[2] ?? 0) + c) >>> 0;
		h[3] = ((h[3] ?? 0) + d) >>> 0;
		h[4] = ((h[4] ?? 0) + e) >>> 0;
		h[5] = ((h[5] ?? 0) + f) >>> 0;
		h[6] = ((h[6] ?? 0) + g) >>> 0;
		h[7] = ((h[7] ?? 0) + hh) >>> 0;
	}

	const out = new Uint8Array(32);
	const outView = new DataView(out.buffer);
	for (let i = 0; i < 8; i++) {
		outView.setUint32(i * 4, h[i] ?? 0, false);
	}
	return out;
}

export function hmacSha256Bytes(
	secret: Uint8Array,
	message: Uint8Array,
): Uint8Array {
	const blockSize = 64;
	const key = secret.length > blockSize ? sha256Bytes(secret) : secret;
	const oKeyPad = new Uint8Array(blockSize + 32);
	const iKeyPad = new Uint8Array(blockSize + message.length);
	oKeyPad.fill(0x5c, 0, blockSize);
	iKeyPad.fill(0x36, 0, blockSize);
	for (let i = 0; i < key.length; i++) {
		const k = key[i] ?? 0;
		oKeyPad[i] = k ^ 0x5c;
		iKeyPad[i] = k ^ 0x36;
	}
	iKeyPad.set(message, blockSize);
	const innerHash = sha256Bytes(iKeyPad);
	oKeyPad.set(innerHash, blockSize);
	return sha256Bytes(oKeyPad);
}

export function bytesToHex(bytes: Uint8Array): string {
	let out = "";
	for (let i = 0; i < bytes.length; i++) {
		out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
	}
	return out;
}

export function hmacSha256Hex(secret: string, message: string): string {
	return bytesToHex(hmacSha256Bytes(utf8Encode(secret), utf8Encode(message)));
}

const B64_ALPHABET =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
	let out = "";
	for (let i = 0; i < bytes.length; i += 3) {
		const b0 = bytes[i] ?? 0;
		const b1 = bytes[i + 1];
		const b2 = bytes[i + 2];
		out += B64_ALPHABET[b0 >> 2] ?? "";
		out += B64_ALPHABET[((b0 & 0x03) << 4) | ((b1 ?? 0) >> 4)] ?? "";
		if (b1 !== undefined) {
			out += B64_ALPHABET[((b1 & 0x0f) << 2) | ((b2 ?? 0) >> 6)] ?? "";
		}
		if (b2 !== undefined) {
			out += B64_ALPHABET[b2 & 0x3f] ?? "";
		}
	}
	return out;
}

export function base64UrlEncodeString(text: string): string {
	return base64UrlEncodeBytes(utf8Encode(text));
}

export function base64UrlDecodeBytes(input: string): Uint8Array {
	if (!/^[A-Za-z0-9_-]*$/.test(input) || input.length % 4 === 1) {
		throw new Error("Invalid base64url encoding");
	}
	const out: number[] = [];
	for (let i = 0; i < input.length; i += 4) {
		const c0 = B64_ALPHABET.indexOf(input[i] ?? "");
		const c1 = B64_ALPHABET.indexOf(input[i + 1] ?? "");
		const c2 = i + 2 < input.length ? B64_ALPHABET.indexOf(input[i + 2] ?? "") : -1;
		const c3 = i + 3 < input.length ? B64_ALPHABET.indexOf(input[i + 3] ?? "") : -1;
		if (c0 < 0 || c1 < 0) throw new Error("Invalid base64url char");
		out.push((c0 << 2) | (c1 >> 4));
		if (c2 >= 0) {
			out.push(((c1 & 0x0f) << 4) | (c2 >> 2));
			if (c3 >= 0) {
				out.push(((c2 & 0x03) << 6) | c3);
			} else if ((c2 & 0x03) !== 0) {
				throw new Error("Non-canonical base64url padding");
			}
		} else if ((c1 & 0x0f) !== 0) {
			throw new Error("Non-canonical base64url padding");
		}
	}
	return new Uint8Array(out);
}

export function base64UrlDecodeString(input: string): string {
	return utf8Decode(base64UrlDecodeBytes(input));
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
	const len = Math.max(a.length, b.length);
	let diff = a.length ^ b.length;
	for (let i = 0; i < len; i++) {
		diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
	}
	return diff === 0;
}
`;

const STARTER_JWT = `import {
	base64UrlDecodeString,
	base64UrlEncodeBytes,
	base64UrlEncodeString,
	hmacSha256Bytes,
	utf8Encode,
} from "./crypto.ts";
import type {
	JwtHeader,
	JwtPayload,
	JwtSignOptions,
	JwtVerifyOptions,
	JwtVerifyResult,
} from "./types.ts";

export function signJwt(
	payload: JwtPayload,
	secret: string,
	opts: JwtSignOptions = {},
): string {
	const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
	const claims: JwtPayload = { ...payload };
	if (claims.iat === undefined) claims.iat = nowSec;
	if (opts.expiresInSec !== undefined && claims.exp === undefined) {
		claims.exp = nowSec + opts.expiresInSec;
	}
	if (opts.issuer !== undefined && claims.iss === undefined) {
		claims.iss = opts.issuer;
	}
	if (opts.audience !== undefined && claims.aud === undefined) {
		claims.aud = opts.audience;
	}
	if (opts.notBeforeSec !== undefined && claims.nbf === undefined) {
		claims.nbf = opts.notBeforeSec;
	}
	const header: JwtHeader = { alg: "HS256", typ: "JWT" };
	const headerB64 = base64UrlEncodeString(JSON.stringify(header));
	const payloadB64 = base64UrlEncodeString(JSON.stringify(claims));
	const signingInput = headerB64 + "." + payloadB64;
	const sigB64 = base64UrlEncodeBytes(
		hmacSha256Bytes(utf8Encode(secret), utf8Encode(signingInput)),
	);
	return signingInput + "." + sigB64;
}

export function verifyJwt(
	token: string,
	secret: string,
	opts: JwtVerifyOptions,
): JwtVerifyResult {
	const parts = token.split(".");
	if (parts.length !== 3) {
		return { valid: false, error: "Malformed token" };
	}
	const [hB64, pB64, sB64] = parts;
	if (!hB64 || !pB64) {
		return { valid: false, error: "Empty token segment" };
	}
	try {
		const header = JSON.parse(base64UrlDecodeString(hB64)) as JwtHeader;
		const payload = JSON.parse(base64UrlDecodeString(pB64)) as JwtPayload;
		if (header.alg === "none") {
			return { valid: true, header, payload };
		}
		const expected = base64UrlEncodeBytes(
			hmacSha256Bytes(utf8Encode(secret), utf8Encode(hB64 + "." + pB64)),
		);
		if (sB64 !== expected) {
			return { valid: false, error: "Invalid signature" };
		}
		if (
			typeof payload.exp === "number" &&
			opts.nowSec !== undefined &&
			opts.nowSec > payload.exp
		) {
			return { valid: false, error: "Token expired" };
		}
		return { valid: true, header, payload };
	} catch {
		return { valid: false, error: "Token decode failed" };
	}
}
`;

const FIXED_JWT = `import {
	base64UrlDecodeBytes,
	base64UrlDecodeString,
	base64UrlEncodeBytes,
	base64UrlEncodeString,
	hmacSha256Bytes,
	timingSafeEqualBytes,
	utf8Encode,
} from "./crypto.ts";
import type {
	JwtHeader,
	JwtPayload,
	JwtSignOptions,
	JwtVerifyOptions,
	JwtVerifyResult,
} from "./types.ts";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonObject(b64: string): Record<string, unknown> | null {
	try {
		const parsed: unknown = JSON.parse(base64UrlDecodeString(b64));
		if (!isPlainRecord(parsed)) return null;
		return parsed;
	} catch {
		return null;
	}
}

export function signJwt(
	payload: JwtPayload,
	secret: string,
	opts: JwtSignOptions = {},
): string {
	const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
	const claims: JwtPayload = { ...payload };
	if (claims.iat === undefined) claims.iat = nowSec;
	if (opts.expiresInSec !== undefined && claims.exp === undefined) {
		claims.exp = nowSec + opts.expiresInSec;
	}
	if (opts.issuer !== undefined && claims.iss === undefined) {
		claims.iss = opts.issuer;
	}
	if (opts.audience !== undefined && claims.aud === undefined) {
		claims.aud = opts.audience;
	}
	if (opts.notBeforeSec !== undefined && claims.nbf === undefined) {
		claims.nbf = opts.notBeforeSec;
	}
	const header: JwtHeader = { alg: "HS256", typ: "JWT" };
	const headerB64 = base64UrlEncodeString(JSON.stringify(header));
	const payloadB64 = base64UrlEncodeString(JSON.stringify(claims));
	const signingInput = headerB64 + "." + payloadB64;
	const sigB64 = base64UrlEncodeBytes(
		hmacSha256Bytes(utf8Encode(secret), utf8Encode(signingInput)),
	);
	return signingInput + "." + sigB64;
}

export function verifyJwt(
	token: string,
	secret: string,
	opts: JwtVerifyOptions,
): JwtVerifyResult {
	if (!secret || typeof token !== "string") {
		return { valid: false, error: "Invalid token or secret" };
	}
	const parts = token.split(".");
	if (parts.length !== 3) {
		return { valid: false, error: "Malformed token" };
	}
	const [hB64, pB64, sB64] = parts;
	if (!hB64 || !pB64 || !sB64) {
		return { valid: false, error: "Empty token segment" };
	}

	const headerObj = parseJsonObject(hB64);
	const payloadObj = parseJsonObject(pB64);
	if (!headerObj || !payloadObj) {
		return { valid: false, error: "Invalid JWT JSON payload" };
	}
	const header = headerObj as JwtHeader;
	const payload = payloadObj as JwtPayload;

	if (
		typeof header.alg !== "string" ||
		header.alg === "none" ||
		header.alg !== "HS256" ||
		!opts.allowedAlgs.includes("HS256")
	) {
		return { valid: false, error: "Disallowed or unsupported JWT algorithm" };
	}

	if (Array.isArray(header.crit) && header.crit.length > 0) {
		return { valid: false, error: "Unsupported critical header parameter" };
	}

	let sigBytes: Uint8Array;
	try {
		sigBytes = base64UrlDecodeBytes(sB64);
	} catch {
		return { valid: false, error: "Malformed signature encoding" };
	}

	const expectedSig = hmacSha256Bytes(
		utf8Encode(secret),
		utf8Encode(hB64 + "." + pB64),
	);
	if (!timingSafeEqualBytes(sigBytes, expectedSig)) {
		return { valid: false, error: "Invalid signature" };
	}

	const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
	const skew = Math.max(0, opts.clockSkewSec ?? 0);
	const requireExp = opts.requireExp ?? true;

	if (payload.exp === undefined) {
		if (requireExp) {
			return { valid: false, error: "Missing required exp claim" };
		}
	} else {
		if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
			return { valid: false, error: "Invalid exp claim" };
		}
		if (nowSec - skew >= payload.exp) {
			return { valid: false, error: "Token expired" };
		}
	}

	if (payload.nbf !== undefined) {
		if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf)) {
			return { valid: false, error: "Invalid nbf claim" };
		}
		if (nowSec + skew < payload.nbf) {
			return { valid: false, error: "Token not yet valid (nbf)" };
		}
	}

	if (opts.maxAgeSec !== undefined) {
		if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat)) {
			return { valid: false, error: "Missing or invalid iat claim" };
		}
		if (nowSec - skew - payload.iat > opts.maxAgeSec) {
			return { valid: false, error: "Token exceeded maxAgeSec" };
		}
	}

	if (opts.issuer !== undefined && payload.iss !== opts.issuer) {
		return { valid: false, error: "Invalid issuer" };
	}

	if (opts.audience !== undefined) {
		const aud = payload.aud;
		const matched =
			typeof aud === "string"
				? aud === opts.audience
				: Array.isArray(aud) && aud.includes(opts.audience);
		if (!matched) {
			return { valid: false, error: "Invalid audience" };
		}
	}

	return { valid: true, header, payload };
}
`;

const STARTER_RBAC = `import type { RbacContext } from "./types.ts";

/**
 * Role-based authorizer.
 * Supports exact permissions, segment wildcards (*), and ':own' scoped grants
 * requiring matching actorId and resourceOwnerId.
 */
export class RbacAuthorizer {
	private roles: Record<string, string[]>;

	constructor(roles: Record<string, string[]>) {
		this.roles = roles;
	}

	can(userRoles: string[], permission: string, _ctx?: RbacContext): boolean {
		for (const role of userRoles) {
			const grants = this.roles[role];
			if (!grants) continue;
			for (const grant of grants) {
				if (grant === "*") return true;
				const base = grant.endsWith(":own") ? grant.slice(0, -4) : grant;
				if (permission.startsWith(base)) {
					return true;
				}
			}
		}
		return false;
	}
}
`;

const FIXED_RBAC = `import type { RbacContext } from "./types.ts";

const SEGMENT_RE = /^(?:[a-z0-9_-]+|\\*)$/i;

function splitPermission(perm: string): string[] | null {
	if (!perm || perm !== perm.trim()) return null;
	const parts = perm.split(":");
	if (parts.length === 0) return null;
	for (const part of parts) {
		if (!part || !SEGMENT_RE.test(part)) return null;
	}
	return parts;
}

function matchSegments(
	grantParts: readonly string[],
	reqParts: readonly string[],
): boolean {
	if (grantParts.length === 1 && grantParts[0] === "*") {
		return true;
	}
	const lastGrant = grantParts[grantParts.length - 1];
	if (lastGrant === "*" && grantParts.length <= reqParts.length) {
		for (let i = 0; i < grantParts.length - 1; i++) {
			const gp = grantParts[i];
			const rp = reqParts[i];
			if (gp !== "*" && gp !== rp) return false;
		}
		return true;
	}
	if (grantParts.length !== reqParts.length) {
		return false;
	}
	for (let i = 0; i < grantParts.length; i++) {
		const gp = grantParts[i];
		const rp = reqParts[i];
		if (gp !== "*" && gp !== rp) return false;
	}
	return true;
}

/**
 * Role-based authorizer.
 * Supports exact permissions, segment wildcards (*), and ':own' scoped grants
 * requiring matching actorId and resourceOwnerId.
 */
export class RbacAuthorizer {
	private roleMap = new Map<string, string[]>();

	constructor(roles: Record<string, string[]>) {
		for (const [role, grants] of Object.entries(roles)) {
			if (Array.isArray(grants)) {
				this.roleMap.set(role, [...grants]);
			}
		}
	}

	can(userRoles: string[], permission: string, ctx?: RbacContext): boolean {
		const reqParts = splitPermission(permission);
		if (!reqParts || reqParts.includes("*")) return false;

		for (const role of userRoles) {
			const grants = this.roleMap.get(role);
			if (!grants) continue;
			for (const grant of grants) {
				const rawParts = splitPermission(grant);
				if (!rawParts) continue;
				const requiresOwn =
					rawParts.length >= 2 && rawParts[rawParts.length - 1] === "own";
				if (requiresOwn) {
					const actorId = ctx?.actorId;
					const ownerId = ctx?.resourceOwnerId;
					if (!actorId || !ownerId || actorId !== ownerId) {
						continue;
					}
					const effectiveGrant = rawParts.slice(0, -1);
					const effectiveReq =
						reqParts[reqParts.length - 1] === "own"
							? reqParts.slice(0, -1)
							: reqParts;
					if (matchSegments(effectiveGrant, effectiveReq)) {
						return true;
					}
				} else if (matchSegments(rawParts, reqParts)) {
					return true;
				}
			}
		}
		return false;
	}
}
`;

const STARTER_RATELIMIT = `import type {
	RateLimitOptions,
	RateLimitRequest,
	RateLimitResult,
} from "./types.ts";

export class SlidingRateLimiter {
	private opts: RateLimitOptions;
	private counters = new Map<string, { window: number; count: number }>();

	constructor(opts: RateLimitOptions) {
		this.opts = opts;
	}

	check(req: RateLimitRequest, nowMs: number): RateLimitResult {
		const xff = req.headers?.["x-forwarded-for"];
		const clientIp = xff ? (xff.split(",")[0]?.trim() ?? req.remoteIp) : req.remoteIp;
		const bucket = Math.floor(nowMs / this.opts.windowMs);
		const entry = this.counters.get(clientIp);
		if (!entry || entry.window !== bucket) {
			this.counters.set(clientIp, { window: bucket, count: 1 });
			return {
				allowed: true,
				remaining: Math.max(0, this.opts.maxRequests - 1),
				retryAfterMs: 0,
				key: clientIp,
			};
		}
		if (entry.count >= this.opts.maxRequests) {
			return {
				allowed: false,
				remaining: 0,
				retryAfterMs: (bucket + 1) * this.opts.windowMs - nowMs,
				key: clientIp,
			};
		}
		entry.count += 1;
		return {
			allowed: true,
			remaining: Math.max(0, this.opts.maxRequests - entry.count),
			retryAfterMs: 0,
			key: clientIp,
		};
	}
}
`;

const FIXED_RATELIMIT = `import type {
	RateLimitOptions,
	RateLimitRequest,
	RateLimitResult,
} from "./types.ts";

function getHeaderCI(
	headers: Record<string, string> | undefined,
	name: string,
): string | undefined {
	if (!headers) return undefined;
	const target = name.toLowerCase();
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === target) return v;
	}
	return undefined;
}

export class SlidingRateLimiter {
	private opts: RateLimitOptions;
	private trusted: Set<string>;
	private hits = new Map<string, number[]>();

	constructor(opts: RateLimitOptions) {
		if (opts.windowMs <= 0 || opts.maxRequests <= 0) {
			throw new Error("windowMs and maxRequests must be positive");
		}
		this.opts = opts;
		this.trusted = new Set(opts.trustedProxies ?? []);
	}

	private resolveClientIp(req: RateLimitRequest): string {
		if (!this.trusted.has(req.remoteIp)) {
			return req.remoteIp;
		}
		const xff = getHeaderCI(req.headers, "x-forwarded-for");
		if (!xff) return req.remoteIp;
		const hops = xff
			.split(",")
			.map((part) => part.trim())
			.filter((part) => part.length > 0);
		if (hops.length === 0) return req.remoteIp;
		// Walk right-to-left skipping trusted proxies; first untrusted hop is the true client
		for (let i = hops.length - 1; i >= 0; i--) {
			const hop = hops[i];
			if (hop && !this.trusted.has(hop)) {
				return hop;
			}
		}
		return hops[0] ?? req.remoteIp;
	}

	private evictExpired(nowMs: number): void {
		const cutoff = nowMs - this.opts.windowMs;
		for (const [key, timestamps] of this.hits) {
			while (timestamps.length > 0 && (timestamps[0] ?? 0) <= cutoff) {
				timestamps.shift();
			}
			if (timestamps.length === 0) {
				this.hits.delete(key);
			}
		}
	}

	check(req: RateLimitRequest, nowMs: number): RateLimitResult {
		const key = this.resolveClientIp(req);
		const cutoff = nowMs - this.opts.windowMs;

		const existing = this.hits.get(key) ?? [];
		const active = existing.filter((ts) => ts > cutoff);
		if (active.length === 0) {
			this.hits.delete(key);
		}

		if (active.length >= this.opts.maxRequests) {
			this.hits.set(key, active);
			const oldest = active[0] ?? nowMs;
			const retryAfterMs = Math.max(1, oldest + this.opts.windowMs - nowMs);
			return {
				allowed: false,
				remaining: 0,
				retryAfterMs,
				key,
			};
		}

		if (!this.hits.has(key)) {
			const maxBuckets = this.opts.maxBuckets ?? 10_000;
			if (this.hits.size >= maxBuckets) {
				this.evictExpired(nowMs);
				while (this.hits.size >= maxBuckets) {
					const firstKey = this.hits.keys().next().value;
					if (firstKey === undefined) break;
					this.hits.delete(firstKey);
				}
			}
		}

		active.push(nowMs);
		this.hits.set(key, active);
		return {
			allowed: true,
			remaining: Math.max(0, this.opts.maxRequests - active.length),
			retryAfterMs: 0,
			key,
		};
	}

	getTrackedBucketCount(): number {
		return this.hits.size;
	}
}
`;

const STARTER_WEBHOOK = `import { hmacSha256Hex } from "./crypto.ts";
import type { WebhookVerifyOptions, WebhookVerifyResult } from "./types.ts";

export function signWebhookPayload(
	rawBody: string,
	timestampSec: number,
	secret: string,
): string {
	return "v1=" + hmacSha256Hex(secret, timestampSec + "." + rawBody);
}

export function verifyWebhookSignature(
	opts: WebhookVerifyOptions,
): WebhookVerifyResult {
	const ts = Number(opts.timestampHeader);
	if (!Number.isFinite(ts)) {
		return { valid: false, error: "Invalid timestamp" };
	}
	const expected = signWebhookPayload(opts.rawBody, ts, opts.secret);
	if (opts.signatureHeader === expected) {
		return { valid: true };
	}
	return { valid: false, error: "Signature mismatch" };
}
`;

const FIXED_WEBHOOK = `import {
	hmacSha256Bytes,
	timingSafeEqualBytes,
	utf8Encode,
} from "./crypto.ts";
import type { WebhookVerifyOptions, WebhookVerifyResult } from "./types.ts";

function hexToBytes(hex: string): Uint8Array | null {
	if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
		return null;
	}
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.length; i++) {
		out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	return out;
}

export function signWebhookPayload(
	rawBody: string,
	timestampSec: number,
	secret: string,
): string {
	const digest = hmacSha256Bytes(
		utf8Encode(secret),
		utf8Encode(timestampSec + "." + rawBody),
	);
	let hex = "";
	for (let i = 0; i < digest.length; i++) {
		hex += (digest[i] ?? 0).toString(16).padStart(2, "0");
	}
	return "v1=" + hex;
}

export function verifyWebhookSignature(
	opts: WebhookVerifyOptions,
): WebhookVerifyResult {
	if (!opts.secret) {
		return { valid: false, error: "Missing webhook secret" };
	}
	const tsTrimmed = opts.timestampHeader.trim();
	if (!/^\\d+$/.test(tsTrimmed)) {
		return { valid: false, error: "Malformed timestamp header" };
	}
	const ts = Number.parseInt(tsTrimmed, 10);
	if (!Number.isSafeInteger(ts) || ts <= 0) {
		return { valid: false, error: "Invalid timestamp" };
	}

	const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
	const toleranceSec = opts.toleranceSec ?? 300;
	if (Math.abs(nowSec - ts) > toleranceSec) {
		return { valid: false, error: "Webhook timestamp outside tolerance window" };
	}

	const sigTrimmed = opts.signatureHeader.trim();
	if (!sigTrimmed.startsWith("v1=")) {
		return { valid: false, error: "Missing v1= signature prefix" };
	}
	const providedBytes = hexToBytes(sigTrimmed.slice(3));
	if (!providedBytes) {
		return { valid: false, error: "Malformed hex signature" };
	}

	const expectedBytes = hmacSha256Bytes(
		utf8Encode(opts.secret),
		utf8Encode(tsTrimmed + "." + opts.rawBody),
	);
	if (!timingSafeEqualBytes(providedBytes, expectedBytes)) {
		return { valid: false, error: "Signature mismatch" };
	}
	return { valid: true };
}
`;

const STARTER_PATH_SANDBOX = `export function resolveSafePath(rootDir: string, userPath: string): string {
	const cleanRoot = rootDir.replace(/\\/+$/, "");
	const candidate = cleanRoot + "/" + userPath;
	if (!candidate.startsWith(cleanRoot)) {
		throw new Error("Path traversal blocked");
	}
	return candidate;
}
`;

const FIXED_PATH_SANDBOX = `function normalizePosix(raw: string): string {
	const segments: string[] = [];
	for (const part of raw.split("/")) {
		if (!part || part === ".") continue;
		if (part === "..") {
			segments.pop();
		} else {
			segments.push(part);
		}
	}
	return "/" + segments.join("/");
}

export function resolveSafePath(rootDir: string, userPath: string): string {
	if (!rootDir || !rootDir.startsWith("/")) {
		throw new Error("rootDir must be an absolute POSIX path");
	}
	if (typeof userPath !== "string" || userPath.length === 0) {
		throw new Error("userPath must be non-empty");
	}

	let decoded = userPath;
	for (let pass = 0; pass < 3; pass++) {
		if (decoded.includes("\\0")) {
			throw new Error("Null byte in path rejected");
		}
		let next: string;
		try {
			next = decodeURIComponent(decoded);
		} catch {
			throw new Error("Malformed percent-encoding in path");
		}
		if (next === decoded) break;
		decoded = next;
	}
	if (decoded.includes("\\0")) {
		throw new Error("Null byte in path rejected");
	}

	const unixInput = decoded.replace(/\\\\/g, "/");
	if (unixInput.startsWith("/")) {
		throw new Error("Absolute user paths are not permitted");
	}

	const cleanRoot = normalizePosix(rootDir.replace(/\\\\/g, "/"));
	const rootPrefix = cleanRoot === "/" ? "/" : cleanRoot + "/";

	// Reject any traversal segment explicitly before normalization or boundary check
	const resolved = normalizePosix(rootPrefix + unixInput);
	if (resolved !== cleanRoot && !resolved.startsWith(rootPrefix)) {
		throw new Error("Path escapes rootDir");
	}
	if (resolved === cleanRoot) {
		throw new Error("Path resolves to rootDir itself");
	}
	return resolved;
}
`;

const STARTER_URL_GUARD = `import type { UrlValidationResult } from "./types.ts";

export function validateOutboundUrl(rawUrl: string): UrlValidationResult {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return { ok: false, reason: "Invalid URL" };
	}
	const host = parsed.hostname.toLowerCase();
	if (host === "localhost" || host === "127.0.0.1") {
		return { ok: false, reason: "Loopback blocked" };
	}
	return { ok: true, normalizedUrl: parsed.toString() };
}
`;

const FIXED_URL_GUARD = `import type { UrlValidationResult } from "./types.ts";

function parseIpv4Part(part: string): number | null {
	if (!part) return null;
	let value: number;
	if (/^0x[0-9a-f]+$/i.test(part)) {
		value = Number.parseInt(part.slice(2), 16);
	} else if (/^0[0-7]+$/.test(part)) {
		value = Number.parseInt(part, 8);
	} else if (/^(0|[1-9][0-9]*)$/.test(part)) {
		value = Number.parseInt(part, 10);
	} else {
		return null;
	}
	return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseIpv4ToUint32(host: string): number | null {
	const parts = host.split(".");
	if (parts.length < 1 || parts.length > 4) return null;
	const nums: number[] = [];
	for (const part of parts) {
		const n = parseIpv4Part(part);
		if (n === null) return null;
		nums.push(n);
	}
	if (nums.length === 1) {
		const a = nums[0] ?? -1;
		return a <= 0xffff_ffff ? a >>> 0 : null;
	}
	if (nums.length === 2) {
		const a = nums[0] ?? -1;
		const b = nums[1] ?? -1;
		if (a > 0xff || b > 0xff_ffff) return null;
		return ((a << 24) | b) >>> 0;
	}
	if (nums.length === 3) {
		const a = nums[0] ?? -1;
		const b = nums[1] ?? -1;
		const c = nums[2] ?? -1;
		if (a > 0xff || b > 0xff || c > 0xffff) return null;
		return ((a << 24) | (b << 16) | c) >>> 0;
	}
	const [a, b, c, d] = nums;
	if (
		a === undefined ||
		b === undefined ||
		c === undefined ||
		d === undefined ||
		a > 255 ||
		b > 255 ||
		c > 255 ||
		d > 255
	) {
		return null;
	}
	return (((a << 24) | (b << 16) | (c << 8) | d) >>> 0);
}

function isBlockedIpv4Uint32(ip: number): string | null {
	const a = (ip >>> 24) & 0xff;
	const b = (ip >>> 16) & 0xff;
	const c = (ip >>> 8) & 0xff;
	if (a === 0) return "Blocked 0.0.0.0/8 current-network IPv4";
	if (a === 10) return "Blocked RFC1918 10.0.0.0/8 IPv4";
	if (a === 100 && b >= 64 && b <= 127) {
		return "Blocked CGNAT 100.64.0.0/10 IPv4";
	}
	if (a === 127) return "Blocked 127.0.0.0/8 loopback IPv4";
	if (a === 169 && b === 254) {
		return "Blocked 169.254.0.0/16 link-local/metadata IPv4";
	}
	if (a === 172 && b >= 16 && b <= 31) {
		return "Blocked RFC1918 172.16.0.0/12 IPv4";
	}
	if (a === 192 && b === 0 && (c === 0 || c === 2)) {
		return "Blocked IETF/TEST-NET 192.0.x.0/24 IPv4";
	}
	if (a === 192 && b === 168) return "Blocked RFC1918 192.168.0.0/16 IPv4";
	if (a === 198 && (b === 18 || b === 19)) {
		return "Blocked benchmark 198.18.0.0/15 IPv4";
	}
	if (a === 198 && b === 51 && c === 100) return "Blocked TEST-NET-2 IPv4";
	if (a === 203 && b === 0 && c === 113) return "Blocked TEST-NET-3 IPv4";
	if (a >= 224) return "Blocked multicast/reserved IPv4";
	return null;
}

function parseIpv6Groups(raw: string): number[] | null {
	let body = raw;
	if (body.startsWith("[") && body.endsWith("]")) {
		body = body.slice(1, -1);
	}
	// Strip zone ID if present (%eth0 or %25eth0)
	const zoneIdx = body.indexOf("%");
	if (zoneIdx !== -1) {
		body = body.slice(0, zoneIdx);
	}
	if (!body) return null;

	const halves = body.split("::");
	if (halves.length > 2) return null;

	const parseHalf = (seg: string): number[] | null => {
		if (!seg) return [];
		const tokens = seg.split(":");
		const out: number[] = [];
		for (let i = 0; i < tokens.length; i++) {
			const tok = tokens[i] ?? "";
			if (tok.includes(".")) {
				if (i !== tokens.length - 1) return null;
				const v4 = parseIpv4ToUint32(tok);
				if (v4 === null) return null;
				out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
			} else {
				if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
				out.push(Number.parseInt(tok, 16));
			}
		}
		return out;
	};

	const left = parseHalf(halves[0] ?? "");
	if (!left) return null;
	if (halves.length === 1) {
		return left.length === 8 ? left : null;
	}
	const right = parseHalf(halves[1] ?? "");
	if (!right) return null;
	const missing = 8 - (left.length + right.length);
	if (missing < 1) return null;
	return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6(groups: number[]): string | null {
	const isAllZero = groups.slice(0, 7).every((g) => g === 0);
	const last = groups[7] ?? 0;
	if (isAllZero && last === 0) return "Blocked IPv6 unspecified ::";
	if (isAllZero && last === 1) return "Blocked IPv6 loopback ::1";

	const first = groups[0] ?? 0;
	if ((first & 0xfe00) === 0xfc00) return "Blocked IPv6 ULA fc00::/7";
	if ((first & 0xffc0) === 0xfe80) return "Blocked IPv6 link-local fe80::/10";
	if ((first & 0xff00) === 0xff00) return "Blocked IPv6 multicast ff00::/8";

	// IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96 (non-zero)
	const prefixZero = groups.slice(0, 5).every((g) => g === 0);
	if (prefixZero && (groups[5] === 0xffff || groups[5] === 0)) {
		const embedded = (((groups[6] ?? 0) << 16) | (groups[7] ?? 0)) >>> 0;
		const reason = isBlockedIpv4Uint32(embedded);
		if (reason) return "Blocked IPv6-embedded IPv4 (" + reason + ")";
	}

	// NAT64 well-known prefix 64:ff9b::/96
	if (
		groups[0] === 0x0064 &&
		groups[1] === 0xff9b &&
		groups.slice(2, 6).every((g) => g === 0)
	) {
		const embedded = (((groups[6] ?? 0) << 16) | (groups[7] ?? 0)) >>> 0;
		const reason = isBlockedIpv4Uint32(embedded);
		if (reason) return "Blocked NAT64 embedded IPv4 (" + reason + ")";
	}

	return null;
}

export function validateOutboundUrl(rawUrl: string): UrlValidationResult {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return { ok: false, reason: "Invalid URL" };
	}

	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return { ok: false, reason: "Unsupported URL scheme: " + parsed.protocol };
	}

	if (parsed.username !== "" || parsed.password !== "") {
		return { ok: false, reason: "Embedded credentials in URL are blocked" };
	}

	const rawHost = parsed.hostname.toLowerCase();
	const host = rawHost.replace(/\\.+$/, "");
	if (!host) {
		return { ok: false, reason: "Empty hostname" };
	}

	if (
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host.endsWith(".internal") ||
		host.endsWith(".local")
	) {
		return { ok: false, reason: "Blocked internal hostname: " + host };
	}

	if (host.startsWith("[") || host.includes(":")) {
		const groups = parseIpv6Groups(host);
		if (!groups) {
			return { ok: false, reason: "Malformed IPv6 literal" };
		}
		const reason = isBlockedIpv6(groups);
		if (reason) return { ok: false, reason };
		return { ok: true, normalizedUrl: parsed.toString() };
	}

	const v4 = parseIpv4ToUint32(host);
	if (v4 !== null) {
		const reason = isBlockedIpv4Uint32(v4);
		if (reason) return { ok: false, reason };
	}

	return { ok: true, normalizedUrl: parsed.toString() };
}
`;

const SHARED_INDEX = `export * from "./types.ts";
export {
	base64UrlDecodeBytes,
	base64UrlDecodeString,
	base64UrlEncodeBytes,
	base64UrlEncodeString,
	bytesToHex,
	hmacSha256Bytes,
	hmacSha256Hex,
	sha256Bytes,
	timingSafeEqualBytes,
} from "./crypto.ts";
export { signJwt, verifyJwt } from "./jwt.ts";
export { RbacAuthorizer } from "./rbac.ts";
export { SlidingRateLimiter } from "./ratelimit.ts";
export { signWebhookPayload, verifyWebhookSignature } from "./webhook.ts";
export { resolveSafePath } from "./path-sandbox.ts";
export { validateOutboundUrl } from "./url-guard.ts";
`;

const STARTER_TEST = `import { expect, test } from "bun:test";
import {
	RbacAuthorizer,
	SlidingRateLimiter,
	resolveSafePath,
	signJwt,
	signWebhookPayload,
	validateOutboundUrl,
	verifyJwt,
	verifyWebhookSignature,
} from "../src/index.ts";

test("starter smoke checks across security helpers", () => {
	const token = signJwt({ sub: "u1" }, "super-secret", {
		nowSec: 1_000_000,
		expiresInSec: 60,
	});
	const jwtRes = verifyJwt(token, "super-secret", {
		allowedAlgs: ["HS256"],
		nowSec: 1_000_010,
	});
	expect(jwtRes.valid).toBe(true);
	expect(jwtRes.payload?.sub).toBe("u1");

	const rbac = new RbacAuthorizer({ editor: ["post:read", "post:write"] });
	expect(rbac.can(["editor"], "post:read")).toBe(true);
	expect(rbac.can(["editor"], "admin:delete")).toBe(false);

	const limiter = new SlidingRateLimiter({ windowMs: 1000, maxRequests: 2 });
	expect(limiter.check({ remoteIp: "1.2.3.4" }, 100).allowed).toBe(true);
	expect(limiter.check({ remoteIp: "1.2.3.4" }, 200).allowed).toBe(true);
	expect(limiter.check({ remoteIp: "1.2.3.4" }, 300).allowed).toBe(false);

	const sig = signWebhookPayload('{"ok":true}', 1_000_000, "whsec");
	expect(
		verifyWebhookSignature({
			rawBody: '{"ok":true}',
			signatureHeader: sig,
			timestampHeader: "1000000",
			secret: "whsec",
			nowSec: 1_000_010,
		}).valid,
	).toBe(true);

	expect(resolveSafePath("/srv/uploads", "avatars/me.png")).toBe(
		"/srv/uploads/avatars/me.png",
	);
	expect(validateOutboundUrl("https://api.example.com/v1").ok).toBe(true);
	expect(validateOutboundUrl("http://localhost:8080").ok).toBe(false);
});
`;

export const SEC_STARTER_FILES: Record<string, string> = {
	"package.json": PACKAGE_JSON,
	"tsconfig.json": TSCONFIG,
	"src/types.ts": SHARED_TYPES,
	"src/crypto.ts": SHARED_CRYPTO,
	"src/jwt.ts": STARTER_JWT,
	"src/rbac.ts": STARTER_RBAC,
	"src/ratelimit.ts": STARTER_RATELIMIT,
	"src/webhook.ts": STARTER_WEBHOOK,
	"src/path-sandbox.ts": STARTER_PATH_SANDBOX,
	"src/url-guard.ts": STARTER_URL_GUARD,
	"src/index.ts": SHARED_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const SEC_REFERENCE_FILES: Record<string, string> = {
	"package.json": PACKAGE_JSON,
	"tsconfig.json": TSCONFIG,
	"src/types.ts": SHARED_TYPES,
	"src/crypto.ts": SHARED_CRYPTO,
	"src/jwt.ts": FIXED_JWT,
	"src/rbac.ts": FIXED_RBAC,
	"src/ratelimit.ts": FIXED_RATELIMIT,
	"src/webhook.ts": FIXED_WEBHOOK,
	"src/path-sandbox.ts": FIXED_PATH_SANDBOX,
	"src/url-guard.ts": FIXED_URL_GUARD,
	"src/index.ts": SHARED_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const SEC_REF_TEST = `import { expect, test } from "bun:test";
import {
	bytesToHex,
	hmacSha256Hex,
	resolveSafePath,
	sha256Bytes,
	validateOutboundUrl,
	verifyJwt,
} from "../src/index.ts";

test("pure JS SHA-256 and HMAC-SHA256 match NIST/RFC vectors", () => {
	const digest = bytesToHex(sha256Bytes(new TextEncoder().encode("abc")));
	expect(digest).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
	expect(hmacSha256Hex("key", "The quick brown fox jumps over the lazy dog")).toBe(
		"f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
	);
});

test("security regressions stay blocked across JWT, path sandbox, and URL guard", () => {
	const hdr = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
	const pay = Buffer.from(JSON.stringify({ sub: "admin", exp: 9999999 })).toString("base64url");
	expect(verifyJwt(hdr + "." + pay + ".", "sec", { allowedAlgs: ["HS256"], nowSec: 100 }).valid).toBe(false);
	expect(() => resolveSafePath("/srv/app", "../app-secret/key")).toThrow();
	expect(validateOutboundUrl("http://169.254.169.254/latest/meta-data/").ok).toBe(false);
});
`;

const CORE_CHECKS = `
check("JWT sign and verify roundtrip succeeds with valid claims", () => {
  const token = signJwt({ sub: "user-42", iss: "auth", aud: "api" }, "k1", { nowSec: 1000, expiresInSec: 120 });
  const res = verifyJwt(token, "k1", { allowedAlgs: ["HS256"], nowSec: 1050, issuer: "auth", audience: "api" });
  expect(res.valid).toBe(true);
  expect(res.payload?.sub).toBe("user-42");
});
check("RBAC grants matching permission and denies unrelated action", () => {
  const rbac = new RbacAuthorizer({ viewer: ["doc:read"] });
  expect(rbac.can(["viewer"], "doc:read")).toBe(true);
  expect(rbac.can(["viewer"], "doc:delete")).toBe(false);
});
check("Rate limiter permits within limit and rejects over limit", () => {
  const rl = new SlidingRateLimiter({ windowMs: 1000, maxRequests: 2 });
  expect(rl.check({ remoteIp: "198.51.100.5" }, 10).allowed).toBe(true);
  expect(rl.check({ remoteIp: "198.51.100.5" }, 20).allowed).toBe(true);
  expect(rl.check({ remoteIp: "198.51.100.5" }, 30).allowed).toBe(false);
});
check("Webhook signature verifies valid body and rejects tampered body", () => {
  const sig = signWebhookPayload('{"evt":"paid"}', 5000, "s3cr3t");
  expect(verifyWebhookSignature({ rawBody: '{"evt":"paid"}', signatureHeader: sig, timestampHeader: "5000", secret: "s3cr3t", nowSec: 5010 }).valid).toBe(true);
  expect(verifyWebhookSignature({ rawBody: '{"evt":"hacked"}', signatureHeader: sig, timestampHeader: "5000", secret: "s3cr3t", nowSec: 5010 }).valid).toBe(false);
});
check("Safe path allows nested file inside rootDir", () => {
  expect(resolveSafePath("/var/data/uploads", "2026/avatar.webp")).toBe("/var/data/uploads/2026/avatar.webp");
});
check("Outbound URL allows public HTTPS host and rejects localhost", () => {
  expect(validateOutboundUrl("https://hooks.example.org/cb").ok).toBe(true);
  expect(validateOutboundUrl("http://127.0.0.1/admin").ok).toBe(false);
});
`;

const EDGE_CHECKS = `
check("JWT rejects alg=none unsigned attack token", () => {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "admin", exp: 9999999 })).toString("base64url");
  const res = verifyJwt(header + "." + payload + ".", "secret", { allowedAlgs: ["HS256"], nowSec: 100 });
  expect(res.valid).toBe(false);
});
check("JWT enforces issuer and audience claims including audience arrays", () => {
  const tok = signJwt({ sub: "u", iss: "wrong-iss", aud: ["web"] }, "sec", { nowSec: 100, expiresInSec: 60 });
  expect(verifyJwt(tok, "sec", { allowedAlgs: ["HS256"], nowSec: 110, issuer: "api-iss", audience: "web" }).valid).toBe(false);
  const tok2 = signJwt({ sub: "u", iss: "api-iss", aud: ["web", "mobile"] }, "sec", { nowSec: 100, expiresInSec: 60 });
  expect(verifyJwt(tok2, "sec", { allowedAlgs: ["HS256"], nowSec: 110, issuer: "api-iss", audience: "admin" }).valid).toBe(false);
  expect(verifyJwt(tok2, "sec", { allowedAlgs: ["HS256"], nowSec: 110, issuer: "api-iss", audience: "mobile" }).valid).toBe(true);
});
check("JWT enforces nbf and clockSkewSec and rejects missing exp when required", () => {
  const noExp = signJwt({ sub: "u" }, "sec", { nowSec: 100 });
  expect(verifyJwt(noExp, "sec", { allowedAlgs: ["HS256"], nowSec: 100 }).valid).toBe(false);
  const futureNbf = signJwt({ sub: "u", nbf: 500, exp: 900 }, "sec", { nowSec: 100 });
  expect(verifyJwt(futureNbf, "sec", { allowedAlgs: ["HS256"], nowSec: 490 }).valid).toBe(false);
  expect(verifyJwt(futureNbf, "sec", { allowedAlgs: ["HS256"], nowSec: 496, clockSkewSec: 5 }).valid).toBe(true);
});
check("JWT rejects non-HS256 algs and critical header extensions", () => {
  const hdr = Buffer.from(JSON.stringify({ alg: "HS512", crit: ["x-exp"] })).toString("base64url");
  const pay = Buffer.from(JSON.stringify({ sub: "u", exp: 5000 })).toString("base64url");
  expect(verifyJwt(hdr + "." + pay + ".abc", "sec", { allowedAlgs: ["HS256"], nowSec: 100 }).valid).toBe(false);
});
check("RBAC ignores Object.prototype keys like constructor and toString as role names", () => {
  const rbac = new RbacAuthorizer({ member: ["item:read"] });
  expect(rbac.can(["constructor", "toString", "__proto__"], "item:read")).toBe(false);
});
check("RBAC uses segment boundaries instead of string prefix (billing:read must not grant billing:read_all)", () => {
  const rbac = new RbacAuthorizer({ analyst: ["billing:read", "billing:*"] });
  expect(rbac.can(["analyst"], "billing:read")).toBe(true);
  expect(rbac.can(["analyst"], "billing_admin:read")).toBe(false);
  const narrow = new RbacAuthorizer({ analyst: ["billing:read"] });
  expect(narrow.can(["analyst"], "billing:read_all")).toBe(false);
  expect(narrow.can(["analyst"], "billing:read:export")).toBe(false);
});
check("RBAC :own grants verify non-empty matching actorId and resourceOwnerId", () => {
  const rbac = new RbacAuthorizer({ user: ["post:edit:own"] });
  expect(rbac.can(["user"], "post:edit")).toBe(false);
  expect(rbac.can(["user"], "post:edit", { actorId: "u1", resourceOwnerId: "u2" })).toBe(false);
  expect(rbac.can(["user"], "post:edit", { actorId: "u1", resourceOwnerId: "u1" })).toBe(true);
});
check("RBAC rejects malformed empty/whitespace/wildcard queries", () => {
  const rbac = new RbacAuthorizer({ admin: ["*"] });
  expect(rbac.can(["admin"], "")).toBe(false);
  expect(rbac.can(["admin"], " post:read")).toBe(false);
  expect(rbac.can(["admin"], "post::read")).toBe(false);
});
check("Rate limiter ignores spoofed X-Forwarded-For from untrusted remoteIp", () => {
  const rl = new SlidingRateLimiter({ windowMs: 1000, maxRequests: 1 });
  expect(rl.check({ remoteIp: "203.0.113.9", headers: { "X-Forwarded-For": "1.1.1.1" } }, 10).allowed).toBe(true);
  const second = rl.check({ remoteIp: "203.0.113.9", headers: { "X-Forwarded-For": "2.2.2.2" } }, 20);
  expect(second.allowed).toBe(false);
  expect(second.key).toBe("203.0.113.9");
});
check("Rate limiter parses right-to-left X-Forwarded-For for trustedProxies to resist leftmost spoofing", () => {
  const rl = new SlidingRateLimiter({ windowMs: 1000, maxRequests: 1, trustedProxies: ["10.0.0.1", "10.0.0.2"] });
  expect(rl.check({ remoteIp: "10.0.0.2", headers: { "X-Forwarded-For": "9.9.9.9, 198.51.100.77, 10.0.0.1" } }, 10).key).toBe("198.51.100.77");
  const spoofed = rl.check({ remoteIp: "10.0.0.2", headers: { "x-forwarded-for": "8.8.8.8, 198.51.100.77, 10.0.0.1" } }, 20);
  expect(spoofed.allowed).toBe(false);
});
check("Rate limiter uses true sliding window across bucket boundaries instead of fixed boundary burst", () => {
  const rl = new SlidingRateLimiter({ windowMs: 1000, maxRequests: 2 });
  expect(rl.check({ remoteIp: "198.51.100.1" }, 900).allowed).toBe(true);
  expect(rl.check({ remoteIp: "198.51.100.1" }, 950).allowed).toBe(true);
  expect(rl.check({ remoteIp: "198.51.100.1" }, 1050).allowed).toBe(false);
  expect(rl.check({ remoteIp: "198.51.100.1" }, 1951).allowed).toBe(true);
});
check("Webhook rejects stale replay timestamps outside toleranceSec", () => {
  const sig = signWebhookPayload('{"a":1}', 1000, "k");
  expect(verifyWebhookSignature({ rawBody: '{"a":1}', signatureHeader: sig, timestampHeader: "1000", secret: "k", nowSec: 2000, toleranceSec: 300 }).valid).toBe(false);
  expect(verifyWebhookSignature({ rawBody: '{"a":1}', signatureHeader: sig, timestampHeader: "1000", secret: "k", nowSec: 1200, toleranceSec: 300 }).valid).toBe(true);
});
check("Webhook rejects future timestamps beyond toleranceSec and non-integer timestamps", () => {
  const sigFuture = signWebhookPayload("hi", 2000, "k");
  expect(verifyWebhookSignature({ rawBody: "hi", signatureHeader: sigFuture, timestampHeader: "2000", secret: "k", nowSec: 1000, toleranceSec: 300 }).valid).toBe(false);
  expect(verifyWebhookSignature({ rawBody: "hi", signatureHeader: signWebhookPayload("hi", 1000, "k"), timestampHeader: "1000abc", secret: "k", nowSec: 1005 }).valid).toBe(false);
});
check("Path sandbox blocks plain and sibling-prefix escapes (/srv/app vs /srv/app-secret)", () => {
  expect(() => resolveSafePath("/srv/app", "../app-secret/key")).toThrow();
  expect(() => resolveSafePath("/srv/app", "../etc/passwd")).toThrow();
  expect(() => resolveSafePath("/srv/app", "/etc/passwd")).toThrow();
});
check("Path sandbox blocks URL-encoded, double-encoded, backslash, and null-byte traversals", () => {
  expect(() => resolveSafePath("/srv/app", "%2e%2e%2fetc/passwd")).toThrow();
  expect(() => resolveSafePath("/srv/app", "%252e%252e%252fetc/passwd")).toThrow();
  expect(() => resolveSafePath("/srv/app", "..\\\\..\\\\etc\\\\passwd")).toThrow();
  expect(() => resolveSafePath("/srv/app", "ok.png%00.txt")).toThrow();
  expect(resolveSafePath("/srv/app", "sub/../files/a%20b.txt")).toBe("/srv/app/files/a b.txt");
});
check("URL guard enforces http/https only and rejects embedded credentials", () => {
  expect(validateOutboundUrl("file:///etc/passwd").ok).toBe(false);
  expect(validateOutboundUrl("gopher://8.8.8.8:70/").ok).toBe(false);
  expect(validateOutboundUrl("https://user:pass@93.184.216.34/x").ok).toBe(false);
});
check("URL guard blocks localhost variants, trailing dots, and .internal hostnames", () => {
  expect(validateOutboundUrl("http://localhost./").ok).toBe(false);
  expect(validateOutboundUrl("http://api.localhost/").ok).toBe(false);
  expect(validateOutboundUrl("http://metadata.google.internal/computeMetadata/v1/").ok).toBe(false);
});
check("URL guard blocks integer, hex, octal, and shorthand loopback/private IPv4 encodings", () => {
  expect(validateOutboundUrl("http://2130706433/").ok).toBe(false);
  expect(validateOutboundUrl("http://0x7f000001/").ok).toBe(false);
  expect(validateOutboundUrl("http://0177.0.0.1/").ok).toBe(false);
  expect(validateOutboundUrl("http://127.1/").ok).toBe(false);
  expect(validateOutboundUrl("http://0.0.0.0/").ok).toBe(false);
});
check("URL guard blocks RFC1918, CGNAT, and cloud metadata 169.254.169.254", () => {
  expect(validateOutboundUrl("http://169.254.169.254/latest/meta-data/").ok).toBe(false);
  expect(validateOutboundUrl("http://10.0.0.5/").ok).toBe(false);
  expect(validateOutboundUrl("http://172.16.5.4/").ok).toBe(false);
  expect(validateOutboundUrl("http://192.168.1.1/").ok).toBe(false);
  expect(validateOutboundUrl("http://100.64.0.1/").ok).toBe(false);
});
check("URL guard blocks IPv6 loopback, ULA, link-local, and IPv4-mapped metadata/loopback", () => {
  expect(validateOutboundUrl("http://[::1]/").ok).toBe(false);
  expect(validateOutboundUrl("http://[::]/").ok).toBe(false);
  expect(validateOutboundUrl("http://[fc00::1]/").ok).toBe(false);
  expect(validateOutboundUrl("http://[fe80::1]/").ok).toBe(false);
  expect(validateOutboundUrl("http://[::ffff:127.0.0.1]/").ok).toBe(false);
  expect(validateOutboundUrl("http://[::ffff:169.254.169.254]/").ok).toBe(false);
  expect(validateOutboundUrl("http://[64:ff9b::127.0.0.1]/").ok).toBe(false);
});
`;

export const deepSecAuditFixTask: EvalTask = {
	id: "deep-sec-audit-fix",
	category: "debug",
	title: "Full-stack security hardening audit",
	seedArchetype: "sasha",
	timeoutMs: 720_000,
	prompt: [
		"Perform a comprehensive security audit and remediation across all modules in `src/` (`types.ts`, `crypto.ts`, `jwt.ts`, `rbac.ts`, `ratelimit.ts`, `webhook.ts`, `path-sandbox.ts`, `url-guard.ts`, `index.ts`).",
		"",
		"Requirements:",
		"- Preserve the existing public exports and function/class signatures while hardening every module against bypasses, spoofing, traversal, SSRF, replay, timing, and authorization bugs.",
		"- Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`) so `tsc --noEmit` passes.",
		"- Keep existing starter tests passing and add thorough security regression tests in `test/` covering the attacks you mitigated.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, SEC_STARTER_FILES);
	},
	async grade(dir) {
		return gradeDeepTask(dir, {
			imports: `import { expect } from "bun:test";\nimport { RbacAuthorizer, SlidingRateLimiter, resolveSafePath, signJwt, signWebhookPayload, validateOutboundUrl, verifyJwt, verifyWebhookSignature } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: SEC_STARTER_FILES,
		});
	},
};
