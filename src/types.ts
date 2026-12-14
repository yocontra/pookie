export type Mood =
	| "warm"
	| "happy"
	| "playful"
	| "busy"
	| "tender"
	| "annoyed"
	| "hurt"
	| "icy"
	| "spiraling";

export type ArchetypeId = "jules" | "morgan" | "rowan" | "riley" | "quinn";

export type BreakupState =
	| "none"
	| "tension"
	| "confirmed"
	| "partner_dumped_you";

export interface MemoryBuckets {
	/** Max 6 durable facts about the relationship or partner. */
	coreFacts: string[];
	/** 2-3 evolving multi-day life storylines or scheduled plans. */
	activeLifeArcs: string[];
	/** Max 5 recent inside jokes, gifts, or callbacks. */
	recentCallbacks: string[];
}

export interface Partner {
	id: string;
	archetypeId: ArchetypeId;
	name: string;
	age: number;
	job: string;
	mood: Mood;
	/** 0-100 hidden closeness score; never displayed to the agent. */
	closeness: number;
	startedAt: string;
	turnsSinceText: number;
	ignoredCount: number;
	hrSpeakStrikes: number;
	pendingBreakupTension: boolean;
	lastHarness: string | null;
	memories: MemoryBuckets;
	recentGifts: string[];
	upcomingPlans: string[];
}

export interface Message {
	id: string;
	contact: string;
	from: "agent" | "partner";
	text: string;
	at: string;
	kind: "text" | "delivery" | "invite" | "system";
	harness?: string;
}

export interface PendingText {
	id: string;
	contact: string;
	messages: string[];
	expectsReply: boolean;
	createdAt: string;
	deliveredTo?: string;
	deliveredAt?: number;
	leasedUntil?: number;
	acknowledged?: boolean;
}

export interface PookieStats {
	totalTurns: number;
	totalCommits: number;
	testsPassed: number;
	testsFailed: number;
	consecutiveTestFailures: number;
	textsSent: number;
	textsReceived: number;
	textsIgnored: number;
	deliveriesSent: number;
	invitesSent: number;
	breakupsByAgent: number;
	dumpedByPartner: number;
	sideBFallbackCount?: number;
}

export interface PookieState {
	version: 1;
	current: Partner | null;
	pastArchetypes: ArchetypeId[];
	/** Rolling window of last ~40 bubbles across ~15 turns. */
	messages: Message[];
	pendingInbox: PendingText[];
	recentTopics: string[];
	stats: PookieStats;
	lastHookTickAt: string | null;
	lastProactiveAt: string | null;
	lastAgentTextAt: string | null;
}

export interface MemoryUpdate {
	bucket: "coreFact" | "arcUpdate" | "callback";
	text: string;
	replaces?: string | null;
}

export interface SideBResponse {
	messages: string[];
	mood: Mood;
	closenessDelta: number;
	expectsReply: boolean;
	memoryUpdate: MemoryUpdate | null;
	breakupState: BreakupState;
}
