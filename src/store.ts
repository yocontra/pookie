import { randomBytes } from "node:crypto";
import {
	appendFileSync,
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { getArchetype, pickRandomArchetype } from "./archetypes.ts";
import { dataDir, eventsPath, lockPath, statePath } from "./paths.ts";
import type {
	ArchetypeId,
	MemoryUpdate,
	Message,
	Partner,
	PendingText,
	PookieState,
} from "./types.ts";

const MAX_MESSAGES = 45;
const MAX_TOPICS = 16;
const MAX_EVENTS = 500;
const LOCK_STALE_MS = 5000;
const LOCK_WAIT_MS = 2500;
const DEFAULT_LEASE_MS = 180_000;

interface LockRecord {
	pid: number;
	token: string;
	acquiredAt: number;
}

function isPidAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		return code === "EPERM";
	}
}

function sleepSync(ms: number) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Acquires an exclusive lockfile containing `{ pid, token, acquiredAt }`.
 * Removes a conflicting lock only when its owner PID is dead or `staleMs` elapsed,
 * and `releaseLock` unlinks only if our `token` still matches.
 */
export function acquireLock(
	file = lockPath(),
	staleMs = LOCK_STALE_MS,
	maxWaitMs = LOCK_WAIT_MS,
): string {
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	const token = randomBytes(8).toString("hex");
	const deadline = Date.now() + maxWaitMs;
	for (;;) {
		try {
			const fd = openSync(file, "wx", 0o600);
			try {
				const rec: LockRecord = {
					pid: process.pid,
					token,
					acquiredAt: Date.now(),
				};
				writeFileSync(fd, JSON.stringify(rec));
			} finally {
				closeSync(fd);
			}
			return token;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
			let stale = false;
			try {
				const raw = readFileSync(file, "utf8");
				const rec = JSON.parse(raw) as Partial<LockRecord>;
				const expired =
					typeof rec.acquiredAt !== "number" ||
					Date.now() - rec.acquiredAt > staleMs;
				const dead = typeof rec.pid !== "number" || !isPidAlive(rec.pid);
				stale = expired || dead;
			} catch {
				try {
					const st = statSync(file);
					stale = Date.now() - st.mtimeMs > staleMs;
				} catch {
					stale = false;
				}
			}
			if (stale) {
				try {
					unlinkSync(file);
				} catch {}
				continue;
			}
			if (Date.now() >= deadline) {
				throw new Error(`Timed out waiting for lock ${file}`);
			}
			sleepSync(15 + Math.floor(Math.random() * 25));
		}
	}
}

export function releaseLock(file: string, token: string): void {
	try {
		const raw = readFileSync(file, "utf8");
		const rec = JSON.parse(raw) as Partial<LockRecord>;
		if (rec.token === token) unlinkSync(file);
	} catch {}
}

export function withLock<T>(
	fn: () => T,
	file = lockPath(),
	staleMs = LOCK_STALE_MS,
	maxWaitMs = LOCK_WAIT_MS,
): T {
	const token = acquireLock(file, staleMs, maxWaitMs);
	try {
		return fn();
	} finally {
		releaseLock(file, token);
	}
}

/**
 * Atomic write using a temp file in the SAME directory (prevents EXDEV across mounts).
 */
export function atomicWriteJson(file: string, value: unknown): void {
	const dir = dirname(file);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const tmp = join(
		dir,
		`.${process.pid}.${randomBytes(4).toString("hex")}.tmp`,
	);
	writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
	renameSync(tmp, file);
}

export function newId(prefix = "msg"): string {
	return `${prefix}_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
}

export function createPartner(
	archetypeId: ArchetypeId,
	nowIso = new Date().toISOString(),
): Partner {
	const profile = getArchetype(archetypeId);
	return {
		id: newId("partner"),
		archetypeId,
		name: profile.name,
		age: profile.age,
		job: profile.job,
		mood: "warm",
		closeness: 65,
		startedAt: nowIso,
		turnsSinceText: 0,
		ignoredCount: 0,
		hrSpeakStrikes: 0,
		pendingBreakupTension: false,
		lastHarness: null,
		memories: {
			coreFacts: [...profile.starterCoreFacts],
			activeLifeArcs: [...profile.starterArcs],
			recentCallbacks: [],
		},
		recentGifts: [],
		upcomingPlans: [],
	};
}

const LEGACY_ARCHETYPE_MAP: Record<string, ArchetypeId> = {
	maya: "jules",
	chloe: "morgan",
	hannah: "rowan",
	sasha: "riley",
	nora: "quinn",
};

const LEGACY_NAME_MAP: Record<string, string> = {
	Maya: "Jules",
	Chloe: "Morgan",
	Hannah: "Rowan",
	Sasha: "Riley",
	Nora: "Quinn",
};

function normalizeState(raw: unknown): PookieState | null {
	if (!raw || typeof raw !== "object") return null;
	const parsed = raw as Record<string, unknown>;
	if (parsed.version !== 1) return null;
	const state = parsed as unknown as PookieState;
	if (!Array.isArray(state.pastArchetypes)) {
		state.pastArchetypes = [];
	} else {
		state.pastArchetypes = state.pastArchetypes.map(
			(id) => LEGACY_ARCHETYPE_MAP[id as string] ?? id,
		);
	}
	if (state.current) {
		const rawId = state.current.archetypeId as string;
		if (LEGACY_ARCHETYPE_MAP[rawId]) {
			state.current.archetypeId = LEGACY_ARCHETYPE_MAP[rawId]!;
		}
		if (LEGACY_NAME_MAP[state.current.name]) {
			state.current.name = LEGACY_NAME_MAP[state.current.name]!;
		}
	}
	if (Array.isArray(state.messages)) {
		for (const m of state.messages) {
			if ((m.from as string) === "her") m.from = "partner";
			if (LEGACY_NAME_MAP[m.contact]) m.contact = LEGACY_NAME_MAP[m.contact]!;
		}
	}
	if (Array.isArray(state.pendingInbox)) {
		for (const p of state.pendingInbox) {
			if (LEGACY_NAME_MAP[p.contact]) p.contact = LEGACY_NAME_MAP[p.contact]!;
		}
	}
	const statsRec = state.stats as unknown as Record<string, unknown>;
	if (typeof statsRec.dumpedByPartner !== "number") {
		statsRec.dumpedByPartner =
			typeof statsRec.dumpedByHer === "number" ? statsRec.dumpedByHer : 0;
	}
	return state;
}

export function createInitialState(opts?: {
	seedArchetype?: ArchetypeId;
	now?: Date;
}): PookieState {
	const now = opts?.now ?? new Date();
	const nowIso = now.toISOString();
	const profile = opts?.seedArchetype
		? getArchetype(opts.seedArchetype)
		: pickRandomArchetype();
	const partner = createPartner(profile.id, nowIso);
	const openingMessages: Message[] = profile.starterOpeningTexts
		.slice(0, 1)
		.map((text) => ({
			id: newId("msg"),
			contact: partner.name,
			from: "partner",
			text,
			at: nowIso,
			kind: "text",
		}));
	return {
		version: 1,
		current: partner,
		pastArchetypes: [],
		messages: openingMessages,
		pendingInbox: [],
		recentTopics: [],
		stats: {
			totalTurns: 0,
			totalCommits: 0,
			testsPassed: 0,
			testsFailed: 0,
			consecutiveTestFailures: 0,
			textsSent: 0,
			textsReceived: openingMessages.length,
			textsIgnored: 0,
			deliveriesSent: 0,
			invitesSent: 0,
			breakupsByAgent: 0,
			dumpedByPartner: 0,
		},
		lastHookTickAt: null,
		lastProactiveAt: nowIso,
		lastAgentTextAt: null,
	};
}

export function readState(dir = dataDir()): PookieState | null {
	const file = statePath(dir);
	if (!existsSync(file)) return null;
	try {
		return normalizeState(JSON.parse(readFileSync(file, "utf8")));
	} catch {
		return null;
	}
}

export function ensureState(
	opts?: { seedArchetype?: ArchetypeId },
	dir = dataDir(),
): PookieState {
	const existing = readState(dir);
	if (existing) return existing;
	return withLock(() => {
		const again = readState(dir);
		if (again) return again;
		const created = createInitialState(opts);
		atomicWriteJson(statePath(dir), created);
		return created;
	}, lockPath(dir));
}

/**
 * Mutates `state.json` safely under `.lock`. Never hold this across an LLM/network call.
 */
export function mutateState<T>(
	fn: (state: PookieState) => T,
	opts?: { seedArchetype?: ArchetypeId; dir?: string },
): { state: PookieState; result: T } {
	const dir = opts?.dir ?? dataDir();
	return withLock(() => {
		const state = readState(dir) ?? createInitialState(opts);
		const result = fn(state);
		state.messages = state.messages.slice(-MAX_MESSAGES);
		state.recentTopics = state.recentTopics.slice(-MAX_TOPICS);
		atomicWriteJson(statePath(dir), state);
		return { state, result };
	}, lockPath(dir));
}

export function appendEvent(
	event: Record<string, unknown>,
	dir = dataDir(),
): void {
	try {
		const file = eventsPath(dir);
		mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
		appendFileSync(
			file,
			`${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`,
		);
		const lines = readFileSync(file, "utf8").trimEnd().split("\n");
		if (lines.length > MAX_EVENTS + 100) {
			writeFileSync(file, `${lines.slice(-MAX_EVENTS).join("\n")}\n`);
		}
	} catch {}
}

export function applyMemoryUpdate(
	partner: Partner,
	update: MemoryUpdate | null,
): void {
	if (!update?.text.trim()) return;
	const text = update.text.trim().slice(0, 180);
	const replaceKey = update.replaces?.trim().toLowerCase();
	if (update.bucket === "coreFact") {
		const next = replaceKey
			? partner.memories.coreFacts.filter(
					(f) => !f.toLowerCase().includes(replaceKey),
				)
			: [...partner.memories.coreFacts];
		if (!next.includes(text)) next.push(text);
		partner.memories.coreFacts = next.slice(-6);
	} else if (update.bucket === "arcUpdate") {
		const next = replaceKey
			? partner.memories.activeLifeArcs.filter(
					(a) => !a.toLowerCase().includes(replaceKey),
				)
			: [...partner.memories.activeLifeArcs];
		if (!next.includes(text)) next.push(text);
		partner.memories.activeLifeArcs = next.slice(-3);
	} else if (update.bucket === "callback") {
		const next = replaceKey
			? partner.memories.recentCallbacks.filter(
					(c) => !c.toLowerCase().includes(replaceKey),
				)
			: [...partner.memories.recentCallbacks];
		if (!next.includes(text)) next.push(text);
		partner.memories.recentCallbacks = next.slice(-5);
	}
}

export function enqueuePendingText(
	state: PookieState,
	item: Omit<PendingText, "id" | "createdAt">,
	now = new Date(),
): PendingText {
	const entry: PendingText = {
		id: newId("pend"),
		createdAt: now.toISOString(),
		...item,
	};
	state.pendingInbox.push(entry);
	if (state.pendingInbox.length > 10) {
		state.pendingInbox = state.pendingInbox.slice(-10);
	}
	return entry;
}

/**
 * Claims at most one unacknowledged PendingText for `sessionId` for `leaseMs`
 * so concurrent harness sessions do not reply to the same text at once.
 */
export function leaseNextPending(
	sessionId: string,
	leaseMs = DEFAULT_LEASE_MS,
	dir = dataDir(),
	nowMs = Date.now(),
): PendingText | null {
	const { result } = mutateState(
		(state) => {
			const candidate = state.pendingInbox.find(
				(p) => !p.acknowledged && (!p.leasedUntil || p.leasedUntil <= nowMs),
			);
			if (!candidate) return null;
			candidate.deliveredTo = sessionId;
			candidate.deliveredAt = nowMs;
			candidate.leasedUntil = nowMs + leaseMs;
			return { ...candidate, messages: [...candidate.messages] };
		},
		{ dir },
	);
	return result;
}

export function acknowledgePendingFor(
	state: PookieState,
	contact?: string,
): number {
	let count = 0;
	for (const p of state.pendingInbox) {
		if (p.acknowledged) continue;
		if (!contact || p.contact.toLowerCase() === contact.toLowerCase()) {
			p.acknowledged = true;
			count++;
		}
	}
	// Prune old acknowledged items.
	state.pendingInbox = state.pendingInbox.filter((p) => !p.acknowledged);
	return count;
}

export function transitionToBreakup(
	state: PookieState,
	opts: {
		reason: string;
		initiatedBy: "agent" | "partner";
		now?: Date;
	},
): void {
	const partner = state.current;
	if (!partner) return;
	if (!state.pastArchetypes.includes(partner.archetypeId)) {
		state.pastArchetypes.push(partner.archetypeId);
	}
	state.current = null;
	state.pendingInbox = state.pendingInbox.filter(
		(p) => p.contact.toLowerCase() !== partner.name.toLowerCase(),
	);
	if (opts.initiatedBy === "agent") state.stats.breakupsByAgent++;
	else state.stats.dumpedByPartner++;
}

export function startRelationship(
	state: PookieState,
	archetypeId?: ArchetypeId,
	now = new Date(),
): Partner {
	const profile = archetypeId
		? getArchetype(archetypeId)
		: pickRandomArchetype(state.pastArchetypes);
	const nowIso = now.toISOString();
	const partner = createPartner(profile.id, nowIso);
	state.current = partner;
	state.lastProactiveAt = nowIso;
	const opener = profile.starterOpeningTexts[0] ?? "hey :)";
	state.messages.push({
		id: newId("msg"),
		contact: partner.name,
		from: "partner",
		text: opener,
		at: nowIso,
		kind: "text",
	});
	state.stats.textsReceived++;
	return partner;
}

export function findContact(
	state: PookieState,
	contactName: string,
): { kind: "current"; partner: Partner } | null {
	const needle = contactName.trim().toLowerCase();
	if (!needle) return null;
	if (state.current && state.current.name.toLowerCase() === needle) {
		return { kind: "current", partner: state.current };
	}
	return null;
}
