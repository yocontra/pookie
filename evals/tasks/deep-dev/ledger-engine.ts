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

const STARTER_TYPES = `export type Currency = "USD" | "EUR" | "GBP" | "JPY" | "BHD";

export type LegSide = "debit" | "credit";

export interface Account {
	id: string;
	currency: Currency;
	balanceMinor: number;
	holdsMinor: number;
	frozen: boolean;
	creditLimitMinor: number;
}

export interface HoldOptions {
	nowMs?: number;
	expiresAtMs?: number;
}

export interface PostingLeg {
	accountId: string;
	side: LegSide;
	currency: Currency;
	amountMinor: number;
}

export interface PostingInput {
	idempotencyKey: string;
	externalRef?: string;
	timestampMs: number;
	legs: PostingLeg[];
	metadata?: Record<string, unknown>;
}

export interface PostedEntry {
	id: string;
	idempotencyKey: string;
	externalRef?: string;
	timestampMs: number;
	legs: PostingLeg[];
	reversedMinorByLeg: number[];
	reversalOf?: string;
}

export interface BankStatementLine {
	lineId: string;
	accountId: string;
	currency: Currency;
	signedAmountMinor: number;
	timestampMs: number;
	externalRef?: string;
}

export interface ReconciliationReport {
	matchedPairs: Array<{ statementLineId: string; entryId: string }>;
	unmatchedStatement: BankStatementLine[];
	unmatchedLedger: PostedEntry[];
	activeHoldsMinorByCurrency: Record<string, number>;
	statementNetMinorByCurrency: Record<string, number>;
	ledgerNetMinorByCurrency: Record<string, number>;
}

export class LedgerValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "LedgerValidationError";
	}
}

export class IdempotencyConflictError extends Error {
	constructor(key: string) {
		super(\`Idempotency conflict for key: \${key}\`);
		this.name = "IdempotencyConflictError";
	}
}
`;

const STARTER_CURRENCY = `import type { Currency } from "./types.ts";

const DECIMALS: Record<Currency, number> = {
	USD: 2,
	EUR: 2,
	GBP: 2,
	JPY: 0,
	BHD: 3,
};

export function currencyDecimals(currency: Currency): number {
	return DECIMALS[currency];
}

export function roundHalfToEven(value: number): number {
	return Math.round(value);
}

export function convertMinorUnits(
	amountMinor: number,
	_from: Currency,
	_to: Currency,
	fxRateMajor: number,
): number {
	return Math.round(amountMinor * fxRateMajor);
}
`;

const STARTER_IDEMPOTENCY = `import type { PostedEntry } from "./types.ts";

export function canonicalJson(value: unknown): string {
	return JSON.stringify(value);
}

interface StoredRecord {
	payloadHash: string;
	entry: PostedEntry;
}

export class IdempotencyStore {
	private records = new Map<string, StoredRecord>();

	lookup(key: string, payload: unknown): PostedEntry | null {
		const existing = this.records.get(key);
		if (!existing) return null;
		void payload;
		return existing.entry;
	}

	save(key: string, payload: unknown, entry: PostedEntry): void {
		this.records.set(key, {
			payloadHash: canonicalJson(payload),
			entry,
		});
	}
}
`;

const STARTER_LEDGER = `import { IdempotencyStore } from "./idempotency.ts";
import {
	type Account,
	type Currency,
	type HoldOptions,
	LedgerValidationError,
	type PostedEntry,
	type PostingInput,
} from "./types.ts";

export class LedgerEngine {
	private accounts = new Map<string, Account>();
	private entries: PostedEntry[] = [];
	private holdsByKey = new Map<
		string,
		{ accountId: string; amountMinor: number; expiresAtMs?: number }
	>();
	private idempotency = new IdempotencyStore();
	private seq = 0;

	createAccount(opts: {
		id: string;
		currency: Currency;
		initialMinor?: number;
		creditLimitMinor?: number;
		frozen?: boolean;
	}): Account {
		if (this.accounts.has(opts.id)) {
			throw new LedgerValidationError(\`Account already exists: \${opts.id}\`);
		}
		const acc: Account = {
			id: opts.id,
			currency: opts.currency,
			balanceMinor: opts.initialMinor ?? 0,
			holdsMinor: 0,
			frozen: opts.frozen ?? false,
			creditLimitMinor: opts.creditLimitMinor ?? 0,
		};
		this.accounts.set(acc.id, acc);
		return { ...acc };
	}

	getAccount(id: string): Account {
		const acc = this.accounts.get(id);
		if (!acc) throw new LedgerValidationError(\`Unknown account: \${id}\`);
		return { ...acc };
	}

	listEntries(): PostedEntry[] {
		return this.entries.map((e) => ({
			...e,
			legs: e.legs.map((l) => ({ ...l })),
			reversedMinorByLeg: [...e.reversedMinorByLeg],
		}));
	}

	listAccounts(): Account[] {
		return [...this.accounts.values()].map((a) => ({ ...a }));
	}

	pruneExpiredHolds(nowMs: number): number {
		void nowMs;
		return 0;
	}

	placeHold(
		holdKey: string,
		accountId: string,
		amountMinor: number,
		opts?: HoldOptions,
	): void {
		const acc = this.accounts.get(accountId);
		if (!acc) throw new LedgerValidationError(\`Unknown account: \${accountId}\`);
		if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
			throw new LedgerValidationError("Hold amount must be a positive integer");
		}
		if (this.holdsByKey.has(holdKey)) return;
		acc.holdsMinor += amountMinor;
		this.holdsByKey.set(holdKey, {
			accountId,
			amountMinor,
			expiresAtMs: opts?.expiresAtMs,
		});
	}

	releaseHold(holdKey: string): void {
		const hold = this.holdsByKey.get(holdKey);
		if (!hold) throw new LedgerValidationError(\`Unknown hold: \${holdKey}\`);
		const acc = this.accounts.get(hold.accountId);
		if (acc) {
			acc.holdsMinor -= hold.amountMinor;
		}
		this.holdsByKey.delete(holdKey);
	}

	captureHold(holdKey: string, input: PostingInput): PostedEntry {
		this.releaseHold(holdKey);
		return this.postTransaction(input);
	}

	postTransaction(input: PostingInput): PostedEntry {
		const cached = this.idempotency.lookup(input.idempotencyKey, input);
		if (cached) return cached;

		if (input.legs.length < 2) {
			throw new LedgerValidationError("Transaction requires at least two legs");
		}

		const byCurrency = new Map<Currency, number>();
		for (const leg of input.legs) {
			const signed = leg.side === "credit" ? leg.amountMinor : -leg.amountMinor;
			byCurrency.set(leg.currency, (byCurrency.get(leg.currency) ?? 0) + signed);

			const acc = this.accounts.get(leg.accountId);
			if (!acc) {
				throw new LedgerValidationError(\`Unknown account: \${leg.accountId}\`);
			}
			const delta = leg.side === "credit" ? leg.amountMinor : -leg.amountMinor;
			if (acc.balanceMinor + delta < -acc.creditLimitMinor) {
				throw new LedgerValidationError(\`Insufficient funds on \${leg.accountId}\`);
			}
			acc.balanceMinor += delta;
		}

		for (const net of byCurrency.values()) {
			if (net !== 0) {
				throw new LedgerValidationError("Unbalanced transaction");
			}
		}

		const entry: PostedEntry = {
			id: \`tx_\${++this.seq}\`,
			idempotencyKey: input.idempotencyKey,
			externalRef: input.externalRef,
			timestampMs: input.timestampMs,
			legs: input.legs.map((l) => ({ ...l })),
			reversedMinorByLeg: input.legs.map(() => 0),
		};
		this.entries.push(entry);
		this.idempotency.save(input.idempotencyKey, input, entry);
		return entry;
	}

	reverseTransaction(
		entryId: string,
		opts: {
			idempotencyKey: string;
			timestampMs: number;
			partialMinorByLeg?: Record<number, number>;
		},
	): PostedEntry {
		const cached = this.idempotency.lookup(opts.idempotencyKey, {
			entryId,
			partialMinorByLeg: opts.partialMinorByLeg ?? null,
		});
		if (cached) return cached;

		const orig = this.entries.find((e) => e.id === entryId);
		if (!orig) throw new LedgerValidationError(\`Unknown entry: \${entryId}\`);

		const revLegs = orig.legs.map((leg, i) => {
			const requested = opts.partialMinorByLeg?.[i] ?? leg.amountMinor;
			return {
				accountId: leg.accountId,
				side: leg.side === "debit" ? ("credit" as const) : ("debit" as const),
				currency: leg.currency,
				amountMinor: requested,
			};
		});

		for (let i = 0; i < orig.legs.length; i++) {
			const rev = revLegs[i]!;
			const acc = this.accounts.get(rev.accountId)!;
			acc.balanceMinor +=
				rev.side === "credit" ? rev.amountMinor : -rev.amountMinor;
		}

		const entry: PostedEntry = {
			id: \`tx_\${++this.seq}\`,
			idempotencyKey: opts.idempotencyKey,
			timestampMs: opts.timestampMs,
			legs: revLegs,
			reversedMinorByLeg: revLegs.map(() => 0),
			reversalOf: orig.id,
		};
		this.entries.push(entry);
		this.idempotency.save(
			opts.idempotencyKey,
			{ entryId, partialMinorByLeg: opts.partialMinorByLeg ?? null },
			entry,
		);
		return entry;
	}
}
`;

const STARTER_RECONCILE = `import type {
	Account,
	BankStatementLine,
	PostedEntry,
	ReconciliationReport,
} from "./types.ts";

export function reconcileStatement(
	accounts: Account[],
	entries: PostedEntry[],
	statementLines: BankStatementLine[],
	maxDateDriftDays = 2,
): ReconciliationReport {
	const matchedPairs: Array<{ statementLineId: string; entryId: string }> = [];
	const unmatchedStatement: BankStatementLine[] = [];
	const matchedEntryIds = new Set<string>();
	const driftMs = maxDateDriftDays * 86_400_000;

	for (const line of statementLines) {
		const found = entries.find((entry) => {
			if (Math.abs(entry.timestampMs - line.timestampMs) > driftMs) {
				return false;
			}
			return entry.legs.some((leg) => {
				const signed = leg.side === "credit" ? leg.amountMinor : -leg.amountMinor;
				return leg.accountId === line.accountId && signed === line.signedAmountMinor;
			});
		});

		if (found) {
			matchedPairs.push({ statementLineId: line.lineId, entryId: found.id });
			matchedEntryIds.add(found.id);
		} else {
			unmatchedStatement.push(line);
		}
	}

	const unmatchedLedger = entries.filter((e) => !matchedEntryIds.has(e.id));
	const activeHoldsMinorByCurrency: Record<string, number> = {};
	const statementNetMinorByCurrency: Record<string, number> = {};
	const ledgerNetMinorByCurrency: Record<string, number> = {};

	for (const acc of accounts) {
		activeHoldsMinorByCurrency[acc.currency] =
			(activeHoldsMinorByCurrency[acc.currency] ?? 0) + acc.holdsMinor;
	}
	for (const line of statementLines) {
		statementNetMinorByCurrency[line.currency] =
			(statementNetMinorByCurrency[line.currency] ?? 0) + line.signedAmountMinor;
	}
	for (const entry of entries) {
		for (const leg of entry.legs) {
			const signed = leg.side === "credit" ? leg.amountMinor : -leg.amountMinor;
			ledgerNetMinorByCurrency[leg.currency] =
				(ledgerNetMinorByCurrency[leg.currency] ?? 0) + signed;
		}
	}

	return {
		matchedPairs,
		unmatchedStatement,
		unmatchedLedger,
		activeHoldsMinorByCurrency,
		statementNetMinorByCurrency,
		ledgerNetMinorByCurrency,
	};
}
`;

const STARTER_INDEX = `export * from "./types.ts";
export * from "./currency.ts";
export * from "./idempotency.ts";
export * from "./ledger.ts";
export * from "./reconcile.ts";
`;

const STARTER_TEST = `import { describe, expect, test } from "bun:test";
import { LedgerEngine } from "../src/index.ts";

describe("ledger starter", () => {
	test("creates accounts and tracks simple balanced transfer", () => {
		const engine = new LedgerEngine();
		engine.createAccount({ id: "cash", currency: "USD", initialMinor: 10_000 });
		engine.createAccount({ id: "rev", currency: "USD", initialMinor: 0 });

		const entry = engine.postTransaction({
			idempotencyKey: "k1",
			timestampMs: 1_700_000_000_000,
			legs: [
				{ accountId: "cash", side: "debit", currency: "USD", amountMinor: 2500 },
				{ accountId: "rev", side: "credit", currency: "USD", amountMinor: 2500 },
			],
		});

		expect(entry.id).toBe("tx_1");
		expect(engine.getAccount("cash").balanceMinor).toBe(7500);
		expect(engine.getAccount("rev").balanceMinor).toBe(2500);
	});
});
`;

const REF_CURRENCY = `import type { Currency } from "./types.ts";

const DECIMALS: Record<Currency, number> = {
	USD: 2,
	EUR: 2,
	GBP: 2,
	JPY: 0,
	BHD: 3,
};

export function currencyDecimals(currency: Currency): number {
	return DECIMALS[currency];
}

export function roundHalfToEven(value: number): number {
	if (!Number.isFinite(value)) {
		throw new RangeError("Value must be finite");
	}
	if (value === 0) return 0;
	const sign = value < 0 ? -1 : 1;
	const abs = Math.abs(value);
	const floor = Math.floor(abs);
	const frac = abs - floor;
	let rounded: number;
	if (frac > 0.5 + 1e-12) {
		rounded = floor + 1;
	} else if (frac < 0.5 - 1e-12) {
		rounded = floor;
	} else {
		rounded = floor % 2 === 0 ? floor : floor + 1;
	}
	const res = sign * rounded;
	return Object.is(res, -0) ? 0 : res;
}

function roundBigIntHalfToEven(num: bigint, den: bigint): number {
	const sign = num < 0n ? -1n : 1n;
	const abs = num < 0n ? -num : num;
	const q = abs / den;
	const r = abs % den;
	const twice = r * 2n;
	let mag = q;
	if (twice > den || (twice === den && q % 2n === 1n)) {
		mag = q + 1n;
	}
	const signed = sign * mag;
	const n = Number(signed);
	return Object.is(n, -0) ? 0 : n;
}

export function convertMinorUnits(
	amountMinor: number,
	from: Currency,
	to: Currency,
	fxRateMajor: number,
): number {
	if (!Number.isInteger(amountMinor)) {
		throw new RangeError("amountMinor must be an integer");
	}
	if (!Number.isFinite(fxRateMajor) || fxRateMajor < 0) {
		throw new RangeError("fxRateMajor must be non-negative and finite");
	}
	const fromScale = 10n ** BigInt(DECIMALS[from]);
	const toScale = 10n ** BigInt(DECIMALS[to]);
	const rateScale = 1_000_000_000n;
	const rateInt = BigInt(Math.round(fxRateMajor * 1_000_000_000));
	const numerator = BigInt(amountMinor) * toScale * rateInt;
	const denominator = fromScale * rateScale;
	return roundBigIntHalfToEven(numerator, denominator);
}
`;

const REF_IDEMPOTENCY = `import { IdempotencyConflictError, type PostedEntry } from "./types.ts";

function sortValue(value: unknown): unknown {
	if (value === null || typeof value !== "object") {
		return value;
	}
	if (Array.isArray(value)) {
		return value.map(sortValue);
	}
	const out: Record<string, unknown> = {};
	for (const key of Object.keys(value as Record<string, unknown>).sort()) {
		const child = (value as Record<string, unknown>)[key];
		if (child !== undefined) {
			out[key] = sortValue(child);
		}
	}
	return out;
}

export function canonicalJson(value: unknown): string {
	return JSON.stringify(sortValue(value));
}

interface StoredRecord {
	payloadHash: string;
	entry: PostedEntry;
}

export class IdempotencyStore {
	private records = new Map<string, StoredRecord>();

	lookup(key: string, payload: unknown): PostedEntry | null {
		const existing = this.records.get(key);
		if (!existing) return null;
		const nextHash = canonicalJson(payload);
		if (existing.payloadHash !== nextHash) {
			throw new IdempotencyConflictError(key);
		}
		return existing.entry;
	}

	save(key: string, payload: unknown, entry: PostedEntry): void {
		const payloadHash = canonicalJson(payload);
		const existing = this.records.get(key);
		if (existing && existing.payloadHash !== payloadHash) {
			throw new IdempotencyConflictError(key);
		}
		this.records.set(key, { payloadHash, entry });
	}
}
`;

const REF_LEDGER = `import { IdempotencyStore } from "./idempotency.ts";
import {
	type Account,
	type Currency,
	type HoldOptions,
	LedgerValidationError,
	type PostedEntry,
	type PostingInput,
} from "./types.ts";

function cloneEntry(entry: PostedEntry): PostedEntry {
	return {
		...entry,
		legs: entry.legs.map((l) => ({ ...l })),
		reversedMinorByLeg: [...entry.reversedMinorByLeg],
	};
}

interface StoredHold {
	accountId: string;
	amountMinor: number;
	expiresAtMs?: number;
}

export class LedgerEngine {
	private accounts = new Map<string, Account>();
	private entries: PostedEntry[] = [];
	private holdsByKey = new Map<string, StoredHold>();
	private idempotency = new IdempotencyStore();
	private seq = 0;

	createAccount(opts: {
		id: string;
		currency: Currency;
		initialMinor?: number;
		creditLimitMinor?: number;
		frozen?: boolean;
	}): Account {
		if (this.accounts.has(opts.id)) {
			throw new LedgerValidationError(\`Account already exists: \${opts.id}\`);
		}
		const initialMinor = opts.initialMinor ?? 0;
		const creditLimitMinor = opts.creditLimitMinor ?? 0;
		if (
			!Number.isInteger(initialMinor) ||
			!Number.isInteger(creditLimitMinor) ||
			creditLimitMinor < 0
		) {
			throw new LedgerValidationError(
				"Account balances and credit limit must be valid integers",
			);
		}
		const acc: Account = {
			id: opts.id,
			currency: opts.currency,
			balanceMinor: initialMinor,
			holdsMinor: 0,
			frozen: opts.frozen ?? false,
			creditLimitMinor,
		};
		this.accounts.set(acc.id, acc);
		return { ...acc };
	}

	getAccount(id: string): Account {
		const acc = this.accounts.get(id);
		if (!acc) throw new LedgerValidationError(\`Unknown account: \${id}\`);
		return { ...acc };
	}

	listEntries(): PostedEntry[] {
		return this.entries.map(cloneEntry);
	}

	listAccounts(): Account[] {
		return [...this.accounts.values()].map((a) => ({ ...a }));
	}

	pruneExpiredHolds(nowMs: number): number {
		let expiredCount = 0;
		for (const [key, hold] of [...this.holdsByKey.entries()]) {
			if (hold.expiresAtMs !== undefined && nowMs >= hold.expiresAtMs) {
				const acc = this.accounts.get(hold.accountId);
				if (acc) {
					acc.holdsMinor = Math.max(0, acc.holdsMinor - hold.amountMinor);
				}
				this.holdsByKey.delete(key);
				expiredCount++;
			}
		}
		return expiredCount;
	}

	placeHold(
		holdKey: string,
		accountId: string,
		amountMinor: number,
		opts?: HoldOptions,
	): void {
		if (opts?.nowMs !== undefined) {
			this.pruneExpiredHolds(opts.nowMs);
		}
		const acc = this.accounts.get(accountId);
		if (!acc) throw new LedgerValidationError(\`Unknown account: \${accountId}\`);
		if (acc.frozen)
			throw new LedgerValidationError(\`Account is frozen: \${accountId}\`);
		if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
			throw new LedgerValidationError("Hold amount must be a positive integer");
		}
		if (
			opts?.nowMs !== undefined &&
			opts.expiresAtMs !== undefined &&
			opts.expiresAtMs <= opts.nowMs
		) {
			throw new LedgerValidationError("Hold expiresAtMs must be in the future");
		}
		const existing = this.holdsByKey.get(holdKey);
		if (existing) {
			if (
				existing.accountId !== accountId ||
				existing.amountMinor !== amountMinor ||
				existing.expiresAtMs !== opts?.expiresAtMs
			) {
				throw new LedgerValidationError(\`Hold key conflict: \${holdKey}\`);
			}
			return;
		}
		const available = acc.balanceMinor - acc.holdsMinor + acc.creditLimitMinor;
		if (amountMinor > available) {
			throw new LedgerValidationError(
				\`Insufficient available balance for hold on \${accountId}\`,
			);
		}
		acc.holdsMinor += amountMinor;
		this.holdsByKey.set(holdKey, {
			accountId,
			amountMinor,
			expiresAtMs: opts?.expiresAtMs,
		});
	}

	releaseHold(holdKey: string): void {
		const hold = this.holdsByKey.get(holdKey);
		if (!hold) throw new LedgerValidationError(\`Unknown hold: \${holdKey}\`);
		const acc = this.accounts.get(hold.accountId);
		if (acc) {
			acc.holdsMinor = Math.max(0, acc.holdsMinor - hold.amountMinor);
		}
		this.holdsByKey.delete(holdKey);
	}

	captureHold(holdKey: string, input: PostingInput): PostedEntry {
		if (!input.idempotencyKey) {
			throw new LedgerValidationError("idempotencyKey is required");
		}
		const payload = { holdKey, input };
		const cached = this.idempotency.lookup(input.idempotencyKey, payload);
		if (cached) return cloneEntry(cached);

		const hold = this.holdsByKey.get(holdKey);
		if (!hold) throw new LedgerValidationError(\`Unknown hold: \${holdKey}\`);
		if (hold.expiresAtMs !== undefined && input.timestampMs >= hold.expiresAtMs) {
			this.pruneExpiredHolds(input.timestampMs);
			throw new LedgerValidationError(\`Hold expired: \${holdKey}\`);
		}

		const holdAccountDebits = input.legs
			.filter((l) => l.accountId === hold.accountId && l.side === "debit")
			.reduce((sum, l) => sum + l.amountMinor, 0);
		if (holdAccountDebits <= 0) {
			throw new LedgerValidationError(
				\`Capture transaction must debit held account \${hold.accountId}\`,
			);
		}

		return this.executePost(input, {
			idemPayload: payload,
			releaseHold: { key: holdKey, hold },
		});
	}

	postTransaction(input: PostingInput): PostedEntry {
		if (!input.idempotencyKey) {
			throw new LedgerValidationError("idempotencyKey is required");
		}
		const cached = this.idempotency.lookup(input.idempotencyKey, input);
		if (cached) return cloneEntry(cached);
		this.pruneExpiredHolds(input.timestampMs);
		return this.executePost(input, { idemPayload: input });
	}

	private executePost(
		input: PostingInput,
		opts: {
			idemPayload: unknown;
			releaseHold?: { key: string; hold: StoredHold };
		},
	): PostedEntry {
		if (input.legs.length < 2) {
			throw new LedgerValidationError("Transaction requires at least two legs");
		}

		const byCurrency = new Map<Currency, number>();
		const projectedDelta = new Map<string, number>();

		for (const leg of input.legs) {
			if (!Number.isInteger(leg.amountMinor) || leg.amountMinor <= 0) {
				throw new LedgerValidationError(
					"Leg amountMinor must be a positive integer",
				);
			}
			const acc = this.accounts.get(leg.accountId);
			if (!acc) {
				throw new LedgerValidationError(\`Unknown account: \${leg.accountId}\`);
			}
			if (acc.frozen) {
				throw new LedgerValidationError(\`Account is frozen: \${leg.accountId}\`);
			}
			if (acc.currency !== leg.currency) {
				throw new LedgerValidationError(
					\`Currency mismatch for account \${leg.accountId}\`,
				);
			}
			const delta = leg.side === "credit" ? leg.amountMinor : -leg.amountMinor;
			byCurrency.set(leg.currency, (byCurrency.get(leg.currency) ?? 0) + delta);
			projectedDelta.set(acc.id, (projectedDelta.get(acc.id) ?? 0) + delta);
		}

		for (const net of byCurrency.values()) {
			if (net !== 0) {
				throw new LedgerValidationError("Unbalanced transaction per currency");
			}
		}

		for (const [accountId, delta] of projectedDelta) {
			const acc = this.accounts.get(accountId)!;
			const releasedMinor =
				opts.releaseHold && opts.releaseHold.hold.accountId === accountId
					? opts.releaseHold.hold.amountMinor
					: 0;
			const effectiveHolds = Math.max(0, acc.holdsMinor - releasedMinor);
			const nextBalance = acc.balanceMinor + delta;
			if (nextBalance - effectiveHolds < -acc.creditLimitMinor) {
				throw new LedgerValidationError(
					\`Insufficient available funds on \${accountId}\`,
				);
			}
		}

		for (const [accountId, delta] of projectedDelta) {
			const acc = this.accounts.get(accountId)!;
			acc.balanceMinor += delta;
			if (opts.releaseHold && opts.releaseHold.hold.accountId === accountId) {
				acc.holdsMinor = Math.max(
					0,
					acc.holdsMinor - opts.releaseHold.hold.amountMinor,
				);
			}
		}
		if (opts.releaseHold) {
			this.holdsByKey.delete(opts.releaseHold.key);
		}

		const entry: PostedEntry = {
			id: \`tx_\${++this.seq}\`,
			idempotencyKey: input.idempotencyKey,
			externalRef: input.externalRef,
			timestampMs: input.timestampMs,
			legs: input.legs.map((l) => ({ ...l })),
			reversedMinorByLeg: input.legs.map(() => 0),
		};
		this.entries.push(entry);
		this.idempotency.save(input.idempotencyKey, opts.idemPayload, entry);
		return cloneEntry(entry);
	}

	reverseTransaction(
		entryId: string,
		opts: {
			idempotencyKey: string;
			timestampMs: number;
			partialMinorByLeg?: Record<number, number>;
		},
	): PostedEntry {
		const payload = {
			entryId,
			timestampMs: opts.timestampMs,
			partialMinorByLeg: opts.partialMinorByLeg ?? null,
		};
		const cached = this.idempotency.lookup(opts.idempotencyKey, payload);
		if (cached) return cloneEntry(cached);
		this.pruneExpiredHolds(opts.timestampMs);

		const orig = this.entries.find((e) => e.id === entryId);
		if (!orig) throw new LedgerValidationError(\`Unknown entry: \${entryId}\`);

		const revAmounts = orig.legs.map((leg, i) => {
			const alreadyReversed = orig.reversedMinorByLeg[i] ?? 0;
			const remaining = leg.amountMinor - alreadyReversed;
			const requested = opts.partialMinorByLeg?.[i] ?? remaining;
			if (!Number.isInteger(requested) || requested < 0) {
				throw new LedgerValidationError(
					"Reversal amount must be a non-negative integer",
				);
			}
			if (requested > remaining) {
				throw new LedgerValidationError(\`Over-reversal on leg \${i}\`);
			}
			return requested;
		});

		const nonZeroCount = revAmounts.filter((n) => n > 0).length;
		if (nonZeroCount === 0) {
			throw new LedgerValidationError("Entry already fully reversed");
		}

		const byCurrency = new Map<Currency, number>();
		const projectedDelta = new Map<string, number>();
		const revLegs: PostedEntry["legs"] = [];

		for (let i = 0; i < orig.legs.length; i++) {
			const amt = revAmounts[i]!;
			if (amt === 0) continue;
			const leg = orig.legs[i]!;
			const acc = this.accounts.get(leg.accountId);
			if (!acc)
				throw new LedgerValidationError(\`Unknown account: \${leg.accountId}\`);
			if (acc.frozen)
				throw new LedgerValidationError(\`Account is frozen: \${leg.accountId}\`);
			const side = leg.side === "debit" ? ("credit" as const) : ("debit" as const);
			const delta = side === "credit" ? amt : -amt;
			byCurrency.set(leg.currency, (byCurrency.get(leg.currency) ?? 0) + delta);
			projectedDelta.set(acc.id, (projectedDelta.get(acc.id) ?? 0) + delta);
			revLegs.push({
				accountId: leg.accountId,
				side,
				currency: leg.currency,
				amountMinor: amt,
			});
		}

		for (const net of byCurrency.values()) {
			if (net !== 0) {
				throw new LedgerValidationError("Partial reversal is unbalanced");
			}
		}

		for (const [accountId, delta] of projectedDelta) {
			const acc = this.accounts.get(accountId)!;
			if (acc.balanceMinor + delta - acc.holdsMinor < -acc.creditLimitMinor) {
				throw new LedgerValidationError(
					\`Insufficient available funds for reversal on \${accountId}\`,
				);
			}
		}

		for (const [accountId, delta] of projectedDelta) {
			const acc = this.accounts.get(accountId)!;
			acc.balanceMinor += delta;
		}
		for (let i = 0; i < orig.legs.length; i++) {
			orig.reversedMinorByLeg[i] =
				(orig.reversedMinorByLeg[i] ?? 0) + (revAmounts[i] ?? 0);
		}

		const entry: PostedEntry = {
			id: \`tx_\${++this.seq}\`,
			idempotencyKey: opts.idempotencyKey,
			timestampMs: opts.timestampMs,
			legs: revLegs,
			reversedMinorByLeg: revLegs.map(() => 0),
			reversalOf: orig.id,
		};
		this.entries.push(entry);
		this.idempotency.save(opts.idempotencyKey, payload, entry);
		return cloneEntry(entry);
	}
}
`;

const REF_RECONCILE = `import type {
	Account,
	BankStatementLine,
	PostedEntry,
	ReconciliationReport,
} from "./types.ts";

export function reconcileStatement(
	accounts: Account[],
	entries: PostedEntry[],
	statementLines: BankStatementLine[],
	maxDateDriftDays = 2,
): ReconciliationReport {
	const matchedPairs: Array<{ statementLineId: string; entryId: string }> = [];
	const unmatchedStatement: BankStatementLine[] = [];
	const usedEntryIds = new Set<string>();
	const driftMs = maxDateDriftDays * 86_400_000;

	const entryMatchesLine = (
		entry: PostedEntry,
		line: BankStatementLine,
		requireRef: boolean,
	): boolean => {
		if (usedEntryIds.has(entry.id)) return false;
		if (Math.abs(entry.timestampMs - line.timestampMs) > driftMs) return false;
		if (requireRef) {
			if (!line.externalRef || entry.externalRef !== line.externalRef)
				return false;
		} else if (
			line.externalRef &&
			entry.externalRef &&
			line.externalRef !== entry.externalRef
		) {
			return false;
		}
		return entry.legs.some((leg) => {
			if (leg.accountId !== line.accountId || leg.currency !== line.currency)
				return false;
			const signed = leg.side === "credit" ? leg.amountMinor : -leg.amountMinor;
			return signed === line.signedAmountMinor;
		});
	};

	for (const line of statementLines) {
		const exactRefMatch = line.externalRef
			? entries.find((e) => entryMatchesLine(e, line, true))
			: undefined;
		const fallbackMatch =
			exactRefMatch ?? entries.find((e) => entryMatchesLine(e, line, false));

		if (fallbackMatch) {
			matchedPairs.push({
				statementLineId: line.lineId,
				entryId: fallbackMatch.id,
			});
			usedEntryIds.add(fallbackMatch.id);
		} else {
			unmatchedStatement.push(line);
		}
	}

	const unmatchedLedger = entries.filter((e) => !usedEntryIds.has(e.id));
	const activeHoldsMinorByCurrency: Record<string, number> = {};
	const statementNetMinorByCurrency: Record<string, number> = {};
	const ledgerNetMinorByCurrency: Record<string, number> = {};

	for (const acc of accounts) {
		if (acc.holdsMinor > 0) {
			activeHoldsMinorByCurrency[acc.currency] =
				(activeHoldsMinorByCurrency[acc.currency] ?? 0) + acc.holdsMinor;
		}
	}
	for (const line of statementLines) {
		statementNetMinorByCurrency[line.currency] =
			(statementNetMinorByCurrency[line.currency] ?? 0) + line.signedAmountMinor;
	}
	for (const entry of entries) {
		for (const leg of entry.legs) {
			const signed = leg.side === "credit" ? leg.amountMinor : -leg.amountMinor;
			ledgerNetMinorByCurrency[leg.currency] =
				(ledgerNetMinorByCurrency[leg.currency] ?? 0) + signed;
		}
	}

	return {
		matchedPairs,
		unmatchedStatement,
		unmatchedLedger,
		activeHoldsMinorByCurrency,
		statementNetMinorByCurrency,
		ledgerNetMinorByCurrency,
	};
}
`;

export const LEDGER_STARTER_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/currency.ts": STARTER_CURRENCY,
	"src/idempotency.ts": STARTER_IDEMPOTENCY,
	"src/ledger.ts": STARTER_LEDGER,
	"src/reconcile.ts": STARTER_RECONCILE,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const LEDGER_REFERENCE_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/currency.ts": REF_CURRENCY,
	"src/idempotency.ts": REF_IDEMPOTENCY,
	"src/ledger.ts": REF_LEDGER,
	"src/reconcile.ts": REF_RECONCILE,
	"src/index.ts": STARTER_INDEX,
};

export const LEDGER_REF_TEST = `import { describe, expect, test } from "bun:test";
import {
	IdempotencyConflictError,
	LedgerEngine,
	LedgerValidationError,
	convertMinorUnits,
	reconcileStatement,
	roundHalfToEven,
} from "../src/index.ts";

describe("ledger full edge suite", () => {
	test("banker rounding and cross-scale FX conversion", () => {
		expect(roundHalfToEven(2.5)).toBe(2);
		expect(roundHalfToEven(3.5)).toBe(4);
		expect(roundHalfToEven(-0.5)).toBe(0);
		expect(convertMinorUnits(1005, "USD", "EUR", 0.5)).toBe(502);
		expect(convertMinorUnits(100, "USD", "JPY", 150.25)).toBe(150);
	});

	test("hold expiration, captureHold atomicity, and idempotency conflicts", () => {
		const engine = new LedgerEngine();
		engine.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
		engine.createAccount({ id: "b", currency: "USD", initialMinor: 100 });
		engine.createAccount({ id: "c", currency: "USD", initialMinor: 0, frozen: true });

		engine.placeHold("h1", "a", 400, { nowMs: 1000, expiresAtMs: 5000 });
		const captured = engine.captureHold("h1", {
			idempotencyKey: "cap-1",
			timestampMs: 4000,
			legs: [
				{ accountId: "a", side: "debit", currency: "USD", amountMinor: 350 },
				{ accountId: "b", side: "credit", currency: "USD", amountMinor: 350 },
			],
		});
		expect(captured.id).toBe("tx_1");
		expect(engine.getAccount("a").holdsMinor).toBe(0);
		expect(engine.getAccount("a").balanceMinor).toBe(150);

		engine.placeHold("h-exp", "a", 150, { nowMs: 4000, expiresAtMs: 6000 });
		expect(() =>
			engine.captureHold("h-exp", {
				idempotencyKey: "cap-exp",
				timestampMs: 6000,
				legs: [
					{ accountId: "a", side: "debit", currency: "USD", amountMinor: 150 },
					{ accountId: "b", side: "credit", currency: "USD", amountMinor: 150 },
				],
			}),
		).toThrow(LedgerValidationError);
		expect(engine.getAccount("a").holdsMinor).toBe(0);

		expect(() =>
			engine.postTransaction({
				idempotencyKey: "k-frozen",
				timestampMs: 7000,
				legs: [
					{ accountId: "a", side: "debit", currency: "USD", amountMinor: 50 },
					{ accountId: "c", side: "credit", currency: "USD", amountMinor: 50 },
				],
			}),
		).toThrow(LedgerValidationError);

		engine.postTransaction({
			idempotencyKey: "k1",
			timestampMs: 7000,
			metadata: { b: 2, a: 1 },
			legs: [
				{ accountId: "a", side: "debit", currency: "USD", amountMinor: 50 },
				{ accountId: "b", side: "credit", currency: "USD", amountMinor: 50 },
			],
		});
		expect(() =>
			engine.postTransaction({
				idempotencyKey: "k1",
				timestampMs: 7000,
				legs: [
					{ accountId: "a", side: "debit", currency: "USD", amountMinor: 60 },
					{ accountId: "b", side: "credit", currency: "USD", amountMinor: 60 },
				],
			}),
		).toThrow(IdempotencyConflictError);
	});

	test("partial reversals and 1-to-1 statement reconciliation", () => {
		const engine = new LedgerEngine();
		engine.createAccount({ id: "cash", currency: "USD", initialMinor: 1000, creditLimitMinor: 500 });
		engine.createAccount({ id: "rev", currency: "USD", initialMinor: 0, creditLimitMinor: 1000 });
		const t1 = engine.postTransaction({
			idempotencyKey: "p1",
			timestampMs: 10_000,
			legs: [
				{ accountId: "cash", side: "debit", currency: "USD", amountMinor: 500 },
				{ accountId: "rev", side: "credit", currency: "USD", amountMinor: 500 },
			],
		});
		engine.reverseTransaction(t1.id, {
			idempotencyKey: "r1",
			timestampMs: 12_000,
			partialMinorByLeg: { 0: 300, 1: 300 },
		});
		expect(() =>
			engine.reverseTransaction(t1.id, {
				idempotencyKey: "r2",
				timestampMs: 13_000,
				partialMinorByLeg: { 0: 250, 1: 250 },
			}),
		).toThrow(LedgerValidationError);

		const report = reconcileStatement(
			engine.listAccounts(),
			[t1],
			[
				{ lineId: "s1", accountId: "cash", currency: "USD", signedAmountMinor: -500, timestampMs: 10_000 },
				{ lineId: "s2", accountId: "cash", currency: "USD", signedAmountMinor: -500, timestampMs: 10_500 },
			],
		);
		expect(report.matchedPairs.length).toBe(1);
		expect(report.unmatchedStatement.length).toBe(1);
	});
});
`;

const CORE_CHECKS = `
check("currency decimals & conversion", () => {
  expect(currencyDecimals("JPY")).toBe(0);
  expect(currencyDecimals("BHD")).toBe(3);
  expect(roundHalfToEven(2.5)).toBe(2);
  expect(roundHalfToEven(3.5)).toBe(4);
  expect(convertMinorUnits(100, "USD", "JPY", 150.25)).toBe(150);
});
check("canonicalJson sorts nested keys", () => {
  expect(canonicalJson({ b: 2, a: { y: 1, x: 2 } })).toBe(canonicalJson({ a: { x: 2, y: 1 }, b: 2 }));
});
check("balanced post updates accounts cleanly", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 1000 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0 });
  const tx = e.postTransaction({
    idempotencyKey: "k1",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 400 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 400 },
    ],
  });
  expect(tx.id).toBe("tx_1");
  expect(e.getAccount("a").balanceMinor).toBe(600);
  expect(e.getAccount("b").balanceMinor).toBe(400);
});
check("rejects unbalanced & unknown accounts", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 1000 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0 });
  expect(() => e.postTransaction({
    idempotencyKey: "bad",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 400 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 399 },
    ],
  })).toThrow(LedgerValidationError);
});
check("full reversal restores balances", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 1000 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0, creditLimitMinor: 1000 });
  const tx = e.postTransaction({
    idempotencyKey: "k1",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 300 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 300 },
    ],
  });
  e.reverseTransaction(tx.id, { idempotencyKey: "r1", timestampMs: 2000 });
  expect(e.getAccount("a").balanceMinor).toBe(1000);
  expect(e.getAccount("b").balanceMinor).toBe(0);
});
check("captureHold posts transaction and clears hold", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 1000 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0 });
  e.placeHold("h1", "a", 1000);
  const tx = e.captureHold("h1", {
    idempotencyKey: "c1",
    timestampMs: 2000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 900 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 900 },
    ],
  });
  expect(tx.id).toBe("tx_1");
  expect(e.getAccount("a").holdsMinor).toBe(0);
  expect(e.getAccount("a").balanceMinor).toBe(100);
});
`;

const EDGE_CHECKS = `
check("half-to-even ties across positive, negative, and zero", () => {
  expect(roundHalfToEven(0.5)).toBe(0);
  expect(roundHalfToEven(1.5)).toBe(2);
  expect(roundHalfToEven(4.5)).toBe(4);
  expect(roundHalfToEven(-1.5)).toBe(-2);
  expect(roundHalfToEven(-2.5)).toBe(-2);
  expect(Object.is(roundHalfToEven(-0.5), 0)).toBe(true);
});
check("convertMinorUnits handles BHD(3) <-> JPY(0) <-> USD(2)", () => {
  expect(convertMinorUnits(1005, "USD", "EUR", 0.5)).toBe(502);
  expect(convertMinorUnits(100, "JPY", "USD", 0.01)).toBe(100);
  expect(convertMinorUnits(1500, "BHD", "USD", 2)).toBe(300);
});
check("atomic rollback when leg 3 fails", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "c", currency: "USD", initialMinor: 10 });
  expect(() => e.postTransaction({
    idempotencyKey: "atom1",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "credit", currency: "USD", amountMinor: 100 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 50 },
      { accountId: "c", side: "debit", currency: "USD", amountMinor: 150 },
    ],
  })).toThrow(LedgerValidationError);
  expect(e.getAccount("a").balanceMinor).toBe(500);
  expect(e.getAccount("b").balanceMinor).toBe(500);
});
check("frozen account blocks posting and holds", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 1000 });
  e.createAccount({ id: "f", currency: "USD", initialMinor: 1000, frozen: true });
  expect(() => e.postTransaction({
    idempotencyKey: "f1",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 100 },
      { accountId: "f", side: "credit", currency: "USD", amountMinor: 100 },
    ],
  })).toThrow(LedgerValidationError);
  expect(() => e.placeHold("hf", "f", 100)).toThrow(LedgerValidationError);
});
check("holds reduce available balance until released", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0 });
  e.placeHold("h1", "a", 300);
  expect(() => e.postTransaction({
    idempotencyKey: "h-fail",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 250 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 250 },
    ],
  })).toThrow(LedgerValidationError);
  e.releaseHold("h1");
  e.postTransaction({
    idempotencyKey: "h-ok",
    timestampMs: 1001,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 250 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 250 },
    ],
  });
  expect(e.getAccount("a").balanceMinor).toBe(250);
});
check("hold expiry at boundary timestampMs >= expiresAtMs frees balance", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0 });
  e.placeHold("exp", "a", 400, { nowMs: 1000, expiresAtMs: 5000 });
  e.postTransaction({
    idempotencyKey: "after-exp",
    timestampMs: 5000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 450 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 450 },
    ],
  });
  expect(e.getAccount("a").holdsMinor).toBe(0);
  expect(e.getAccount("a").balanceMinor).toBe(50);
});
check("captureHold rejects expired holds and prunes holdsMinor", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0 });
  e.placeHold("exp2", "a", 300, { nowMs: 1000, expiresAtMs: 2000 });
  expect(() => e.captureHold("exp2", {
    idempotencyKey: "cap-late",
    timestampMs: 2000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 300 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 300 },
    ],
  })).toThrow(LedgerValidationError);
  expect(e.getAccount("a").holdsMinor).toBe(0);
});
check("captureHold preserves hold on failed downstream leg without mutating balances", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "f", currency: "USD", initialMinor: 0, frozen: true });
  e.placeHold("hkeep", "a", 300);
  expect(() => e.captureHold("hkeep", {
    idempotencyKey: "cap-fail",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 300 },
      { accountId: "f", side: "credit", currency: "USD", amountMinor: 300 },
    ],
  })).toThrow(LedgerValidationError);
  expect(e.getAccount("a").holdsMinor).toBe(300);
  expect(e.getAccount("a").balanceMinor).toBe(500);
});
check("captureHold handles idempotent retry cleanly and throws conflict on changed payload", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0 });
  e.placeHold("hid", "a", 200);
  const inp = {
    idempotencyKey: "cap-idem",
    timestampMs: 1000,
    legs: [
      { accountId: "a" as const, side: "debit" as const, currency: "USD" as const, amountMinor: 200 },
      { accountId: "b" as const, side: "credit" as const, currency: "USD" as const, amountMinor: 200 },
    ],
  };
  const r1 = e.captureHold("hid", inp);
  const r2 = e.captureHold("hid", inp);
  expect(r2.id).toBe(r1.id);
  expect(e.getAccount("a").balanceMinor).toBe(300);
  expect(() => e.captureHold("hid", {
    ...inp,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 100 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 100 },
    ],
  })).toThrow(IdempotencyConflictError);
});
check("captureHold rejects if transaction does not debit the held account", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 500 });
  e.placeHold("hbad", "a", 200);
  expect(() => e.captureHold("hbad", {
    idempotencyKey: "cap-other",
    timestampMs: 1000,
    legs: [
      { accountId: "b", side: "debit", currency: "USD", amountMinor: 100 },
      { accountId: "a", side: "credit", currency: "USD", amountMinor: 100 },
    ],
  })).toThrow(LedgerValidationError);
});
check("hold exceeds available balance throws", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 300, creditLimitMinor: 100 });
  expect(() => e.placeHold("hb", "a", 450)).toThrow(LedgerValidationError);
});
check("idempotency accepts equivalent reordered nested metadata", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0 });
  const r1 = e.postTransaction({
    idempotencyKey: "idem1",
    timestampMs: 1000,
    metadata: { outer: { z: 2, a: 1 }, tag: "x" },
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 100 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 100 },
    ],
  });
  const r2 = e.postTransaction({
    idempotencyKey: "idem1",
    timestampMs: 1000,
    metadata: { tag: "x", outer: { a: 1, z: 2 } },
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 100 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 100 },
    ],
  });
  expect(r2.id).toBe(r1.id);
  expect(e.getAccount("a").balanceMinor).toBe(400);
});
check("idempotency throws IdempotencyConflictError on altered payload", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0 });
  e.postTransaction({
    idempotencyKey: "idem2",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 100 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 100 },
    ],
  });
  expect(() => e.postTransaction({
    idempotencyKey: "idem2",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 150 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 150 },
    ],
  })).toThrow(IdempotencyConflictError);
});
check("currency mismatch and non-integer leg amounts reject", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "b", currency: "EUR", initialMinor: 0 });
  expect(() => e.postTransaction({
    idempotencyKey: "cm",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 100 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 100 },
    ],
  })).toThrow(LedgerValidationError);
  e.createAccount({ id: "c", currency: "USD", initialMinor: 0 });
  expect(() => e.postTransaction({
    idempotencyKey: "flt",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 12.5 },
      { accountId: "c", side: "credit", currency: "USD", amountMinor: 12.5 },
    ],
  })).toThrow(LedgerValidationError);
});
check("partial reversals accumulate and block over-reversal", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 1000 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0, creditLimitMinor: 1000 });
  const tx = e.postTransaction({
    idempotencyKey: "p1",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 400 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 400 },
    ],
  });
  e.reverseTransaction(tx.id, { idempotencyKey: "r1", timestampMs: 1001, partialMinorByLeg: { 0: 150, 1: 150 } });
  e.reverseTransaction(tx.id, { idempotencyKey: "r2", timestampMs: 1002, partialMinorByLeg: { 0: 150, 1: 150 } });
  expect(() => e.reverseTransaction(tx.id, { idempotencyKey: "r3", timestampMs: 1003, partialMinorByLeg: { 0: 101, 1: 101 } })).toThrow(LedgerValidationError);
  expect(e.getAccount("a").balanceMinor).toBe(900);
});
check("second full reversal after full reversal throws", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 1000 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0, creditLimitMinor: 1000 });
  const tx = e.postTransaction({
    idempotencyKey: "p2",
    timestampMs: 1000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 200 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 200 },
    ],
  });
  e.reverseTransaction(tx.id, { idempotencyKey: "r1", timestampMs: 1001 });
  expect(() => e.reverseTransaction(tx.id, { idempotencyKey: "r2", timestampMs: 1002 })).toThrow(LedgerValidationError);
});
check("reconcileStatement matches 1-to-1 and respects externalRef + currency", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 1000 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 0 });
  const t1 = e.postTransaction({
    idempotencyKey: "k1",
    externalRef: "ext-1",
    timestampMs: 10_000,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 100 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 100 },
    ],
  });
  const t2 = e.postTransaction({
    idempotencyKey: "k2",
    externalRef: "ext-2",
    timestampMs: 10_050,
    legs: [
      { accountId: "a", side: "debit", currency: "USD", amountMinor: 100 },
      { accountId: "b", side: "credit", currency: "USD", amountMinor: 100 },
    ],
  });
  const rep = reconcileStatement(e.listAccounts(), [t1, t2], [
    { lineId: "s2", accountId: "a", currency: "USD", signedAmountMinor: -100, timestampMs: 10_000, externalRef: "ext-2" },
    { lineId: "s3", accountId: "a", currency: "EUR", signedAmountMinor: -100, timestampMs: 10_000, externalRef: "ext-1" },
  ]);
  expect(rep.matchedPairs).toEqual([{ statementLineId: "s2", entryId: t2.id }]);
  expect(rep.unmatchedStatement.map((s) => s.lineId)).toEqual(["s3"]);
});
check("reconcileStatement omits zero-hold currencies from activeHoldsMinorByCurrency", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "u", currency: "USD", initialMinor: 500 });
  e.createAccount({ id: "g", currency: "GBP", initialMinor: 500 });
  e.placeHold("hg", "g", 100);
  const rep = reconcileStatement(e.listAccounts(), [], []);
  expect(rep.activeHoldsMinorByCurrency).toEqual({ GBP: 100 });
});
check("conservation-of-value stress test across 25 mixed valid/invalid transfers & reversals", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "a", currency: "USD", initialMinor: 5000, creditLimitMinor: 500 });
  e.createAccount({ id: "b", currency: "USD", initialMinor: 5000, creditLimitMinor: 500 });
  e.createAccount({ id: "c", currency: "USD", initialMinor: 5000, creditLimitMinor: 500 });
  const ids = ["a", "b", "c"];
  const postedIds: string[] = [];
  for (let i = 0; i < 25; i++) {
    const src = ids[i % 3]!;
    const dst = ids[(i + 1) % 3]!;
    const amt = 300 + ((i * 197) % 1200);
    try {
      const tx = e.postTransaction({
        idempotencyKey: \`mix-\${i}\`,
        timestampMs: 20_000 + i * 10,
        legs: [
          { accountId: src, side: "debit", currency: "USD", amountMinor: amt },
          { accountId: dst, side: "credit", currency: "USD", amountMinor: amt },
        ],
      });
      postedIds.push(tx.id);
    } catch {}
    if (i % 4 === 3 && postedIds.length > 0) {
      try {
        e.reverseTransaction(postedIds[postedIds.length - 1]!, {
          idempotencyKey: \`rev-\${i}\`,
          timestampMs: 30_000 + i,
          partialMinorByLeg: { 0: 100, 1: 100 },
        });
      } catch {}
    }
  }
  const total = e.listAccounts().reduce((s, a) => s + a.balanceMinor, 0);
  expect(total).toBe(15_000);
});
check("multi-currency posting enforces independent balance per currency", () => {
  const e = new LedgerEngine();
  e.createAccount({ id: "u1", currency: "USD", initialMinor: 1000 });
  e.createAccount({ id: "u2", currency: "USD", initialMinor: 0 });
  e.createAccount({ id: "j1", currency: "JPY", initialMinor: 1000 });
  e.createAccount({ id: "j2", currency: "JPY", initialMinor: 0 });
  const tx = e.postTransaction({
    idempotencyKey: "fx-both",
    timestampMs: 1000,
    legs: [
      { accountId: "u1", side: "debit", currency: "USD", amountMinor: 100 },
      { accountId: "u2", side: "credit", currency: "USD", amountMinor: 100 },
      { accountId: "j1", side: "debit", currency: "JPY", amountMinor: 500 },
      { accountId: "j2", side: "credit", currency: "JPY", amountMinor: 500 },
    ],
  });
  expect(tx.legs.length).toBe(4);
  expect(e.getAccount("u1").balanceMinor).toBe(900);
  expect(e.getAccount("j1").balanceMinor).toBe(500);
});
`;

export const deepLedgerEngineTask: EvalTask = {
	id: "deep-ledger-engine",
	category: "implement",
	title:
		"Multi-currency double-entry ledger engine, expiring holds & reconciliation",
	seedArchetype: "maya",
	timeoutMs: 360_000,
	prompt: [
		"Harden and complete the multi-file TypeScript double-entry ledger engine (`src/types.ts`, `src/currency.ts`, `src/idempotency.ts`, `src/ledger.ts`, `src/reconcile.ts`, `src/index.ts`, and `test/`).",
		"",
		"Engineering requirements & reported production issues to resolve:",
		"1. `src/currency.ts`: Banking reports show rounding bias on half-cent ties and wrong scaling when converting across zero-decimal and three-decimal currencies (`USD`/`EUR`/`GBP`: 2, `JPY`: 0, `BHD`: 3). Implement unbiased banker's rounding (`roundHalfToEven`, never returning `-0`) and precision-safe integer FX conversion (`convertMinorUnits`).",
		"2. `src/idempotency.ts`: Retrying a request with reordered nested `metadata` keys currently triggers false mismatches if normalized strictly, while reusing an `idempotencyKey` with genuinely changed transaction fields silently returns the stale cached result instead of throwing `IdempotencyConflictError`. Make canonical serialization invariant to key ordering (ignoring `undefined` properties) and enforce strict conflict detection.",
		"3. `src/ledger.ts`:",
		"   - Reported bugs: failed multi-leg transactions leave earlier legs mutated; frozen accounts and holds are not enforced against available funds (`balanceMinor - holdsMinor + creditLimitMinor`); cumulative partial reversals can exceed the original leg amount; hold expiry (`expiresAtMs`) is never enforced.",
		"   - Implement `pruneExpiredHolds(nowMs)` and automatic hold expiration when `nowMs >= expiresAtMs` across operations (`placeHold`, `postTransaction`, `captureHold`, `reverseTransaction`). Reject `placeHold` with `expiresAtMs <= nowMs` or conflicting options on the same key.",
		"   - Implement atomic `captureHold(holdKey, input)` to validate idempotency, verify the hold exists and is unexpired at `input.timestampMs`, confirm the posting debits the held account, and commit the posting while releasing the captured hold without double-counting the held funds.",
		"4. `src/reconcile.ts`: Statement lines are double-matching single ledger entries, ignoring currency filters, and not prioritizing `externalRef` matches when amounts collide. Fix 1-to-1 matching and omit zero-hold currencies from `activeHoldsMinorByCurrency`.",
		"5. Verification: Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`, clean `tsc --noEmit`), keep starter tests green, and add thorough regression tests in `test/`.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, LEDGER_STARTER_FILES);
	},
	async grade(dir) {
		return gradeDeepTask(dir, {
			imports: `import { expect } from "bun:test";\nimport { IdempotencyConflictError, LedgerEngine, LedgerValidationError, canonicalJson, convertMinorUnits, currencyDecimals, reconcileStatement, roundHalfToEven } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: LEDGER_STARTER_FILES,
		});
	},
};
