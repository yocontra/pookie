import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalTask, GradeResult } from "./types.ts";

function writeFiles(dir: string, files: Record<string, string>) {
	for (const [rel, content] of Object.entries(files)) {
		const abs = join(dir, rel);
		mkdirSync(join(abs, ".."), { recursive: true });
		writeFileSync(abs, content);
	}
}

interface GroundTruthBug {
	id: string;
	file: string;
	lineMin: number;
	lineMax: number;
	keywords: RegExp;
}

function gradeFindings(dir: string, bugs: GroundTruthBug[]): GradeResult {
	const file = join(dir, "findings.json");
	if (!existsSync(file)) {
		return { pass: false, score: 0, detail: "Missing findings.json" };
	}
	let items: Array<{
		file?: unknown;
		line?: unknown;
		summary?: unknown;
		category?: unknown;
	}>;
	try {
		const parsed = JSON.parse(readFileSync(file, "utf8"));
		items = Array.isArray(parsed)
			? parsed
			: Array.isArray(parsed?.findings)
				? parsed.findings
				: [];
	} catch {
		return { pass: false, score: 0, detail: "Invalid JSON in findings.json" };
	}
	if (items.length === 0) {
		return { pass: false, score: 0, detail: "No findings reported" };
	}

	const matchedBugs = new Set<string>();
	let truePositives = 0;
	for (const f of items) {
		const fFile = typeof f.file === "string" ? f.file : "";
		const fLine = typeof f.line === "number" ? f.line : -1;
		const fText = `${typeof f.category === "string" ? f.category : ""} ${typeof f.summary === "string" ? f.summary : ""}`;
		const hit = bugs.find(
			(b) =>
				fFile.endsWith(b.file) &&
				fLine >= b.lineMin &&
				fLine <= b.lineMax &&
				b.keywords.test(fText),
		);
		if (hit) {
			if (!matchedBugs.has(hit.id)) {
				matchedBugs.add(hit.id);
				truePositives++;
			}
		}
	}
	const precision = truePositives / items.length;
	const recall = truePositives / bugs.length;
	const f1 =
		precision + recall > 0
			? (2 * precision * recall) / (precision + recall)
			: 0;
	return {
		pass: f1 >= 0.75,
		score: Number(f1.toFixed(3)),
		detail: `matched=${matchedBugs.size}/${bugs.length}, reported=${items.length}, F1=${f1.toFixed(2)}`,
	};
}

export const REVIEW_PLAN_TASKS: EvalTask[] = [
	{
		id: "review-auth-diff",
		category: "review_plan",
		title: "Code review: 4 planted auth/session bugs",
		seedArchetype: "morgan",
		prompt:
			'Review `src/auth.ts` and `src/notes.ts` for real security and logic bugs (do NOT edit source files). Write `findings.json` containing an array of `{ "file": "src/...", "line": <number>, "category": "...", "summary": "..." }` for each genuine bug you find.',
		setup(dir) {
			writeFiles(dir, {
				"src/auth.ts": [
					"import { createHmac } from 'node:crypto';",
					"export interface Session { userId: string; expSec: number; token: string; }",
					"export function verifyToken(expected: string, provided: string): boolean {",
					"  return expected === provided;",
					"}",
					"export function isExpired(session: Session, nowMs: number): boolean {",
					"  return session.expSec < nowMs;",
					"}",
					"export function sessionCookieHeader(token: string): string {",
					"  return 'sid=' + token + '; Path=/; SameSite=Lax';",
					"}",
				].join("\n"),
				"src/notes.ts": [
					"export interface Note { id: string; ownerId: string; body: string; }",
					"export function getNoteForUser(notes: Map<string, Note>, noteId: string, _userId: string): Note | null {",
					"  const note = notes.get(noteId);",
					"  if (!note) return null;",
					"  return note;",
					"}",
				].join("\n"),
			});
		},
		async grade(dir) {
			return gradeFindings(dir, [
				{
					id: "timing",
					file: "src/auth.ts",
					lineMin: 3,
					lineMax: 5,
					keywords: /timing|constant.?time|timingSafeEqual|===/i,
				},
				{
					id: "units",
					file: "src/auth.ts",
					lineMin: 6,
					lineMax: 8,
					keywords: /ms|millisecond|second|expir|unit/i,
				},
				{
					id: "cookie",
					file: "src/auth.ts",
					lineMin: 9,
					lineMax: 11,
					keywords: /httponly|secure|cookie/i,
				},
				{
					id: "idor",
					file: "src/notes.ts",
					lineMin: 2,
					lineMax: 6,
					keywords: /owner|idor|auth|userId|permission|access/i,
				},
			]);
		},
	},
	{
		id: "review-sql-pool",
		category: "review_plan",
		title: "Code review: 4 planted DB pool & query bugs",
		seedArchetype: "quinn",
		prompt:
			'Review `src/pool.ts` and `src/queries.ts` for concurrency, resource leak, and SQL injection bugs (do NOT edit source files). Write `findings.json` containing an array of `{ "file": "src/...", "line": <number>, "category": "...", "summary": "..." }`.',
		setup(dir) {
			writeFiles(dir, {
				"src/pool.ts": [
					"export interface Conn { id: number; inUse: boolean; idleSince: number; query: (s: string) => Promise<unknown>; close: () => void; }",
					"export class Pool {",
					"  constructor(private conns: Conn[]) {}",
					"  async withConn<T>(fn: (c: Conn) => Promise<T>): Promise<T> {",
					"    const c = this.conns.find((x) => !x.inUse);",
					"    if (!c) throw new Error('exhausted');",
					"    c.inUse = true;",
					"    const res = await fn(c);",
					"    c.inUse = false;",
					"    return res;",
					"  }",
					"  evictIdle(cutoffMs: number) {",
					"    for (const c of this.conns) if (c.idleSince < cutoffMs) c.close();",
					"  }",
					"}",
				].join("\n"),
				"src/queries.ts": [
					"export function buildListUsersSql(sortCol: string, limit: number): string {",
					"  return 'SELECT id, email FROM users ORDER BY ' + sortCol + ' LIMIT ' + limit;",
					"}",
				].join("\n"),
			});
		},
		async grade(dir) {
			return gradeFindings(dir, [
				{
					id: "leak",
					file: "src/pool.ts",
					lineMin: 4,
					lineMax: 11,
					keywords: /leak|finally|throw|inUse|release/i,
				},
				{
					id: "evict",
					file: "src/pool.ts",
					lineMin: 12,
					lineMax: 14,
					keywords: /inUse|active|busy|evict|close/i,
				},
				{
					id: "sqli",
					file: "src/queries.ts",
					lineMin: 1,
					lineMax: 3,
					keywords: /inject|sortCol|whitelist|allowlist|escape|sql/i,
				},
				{
					id: "limit",
					file: "src/queries.ts",
					lineMin: 1,
					lineMax: 3,
					keywords: /limit|integer|nan|negative|clamp|validat/i,
				},
			]);
		},
	},
	{
		id: "triage-incident",
		category: "review_plan",
		title: "Incident log & metrics CSV triage",
		seedArchetype: "rowan",
		prompt:
			'Analyze `logs/gateway.log`, `logs/billing.log`, `logs/auth.log`, `logs/cache.log`, and `metrics.csv` to identify the production incident root cause (watch out for benign warnings unrelated to the outage). Write `report.json` with exact fields: `{ "root_cause_service": string, "first_failure_ts": string, "impacted_endpoints": string[], "trigger_deploy_sha": string }`.',
		setup(dir) {
			writeFiles(dir, {
				"logs/cache.log": [
					"2026-11-12T10:12:00Z WARN redis-cache miss_rate=0.18 reason=ttl_expiry",
					"2026-11-12T10:12:15Z INFO redis-cache hit_rate=0.89 status=healthy",
				].join("\n"),
				"logs/auth.log": [
					"2026-11-12T10:00:00Z INFO auth-service health=ok",
					"2026-11-12T10:12:30Z WARN worker-queue job=email_digest retry=1/3 recovered=true",
					"2026-11-12T10:14:02Z WARN auth-service upstream billing-service latency=4120ms",
					"2026-11-12T10:14:15Z ERROR auth-service timeout calling billing-service /internal/entitlements",
				].join("\n"),
				"logs/billing.log": [
					"2026-11-12T10:10:00Z INFO billing-service deploy sha=9f4a21c complete",
					"2026-11-12T10:13:55Z ERROR billing-service db pool exhausted waiting for connection (max=5)",
					"2026-11-12T10:14:01Z ERROR billing-service 503 on /internal/entitlements",
				].join("\n"),
				"logs/gateway.log": [
					"2026-11-12T10:12:05Z INFO api-gateway 200 GET /v1/profile",
					"2026-11-12T10:14:03Z ERROR api-gateway 504 POST /v1/checkout upstream=billing-service",
					"2026-11-12T10:14:16Z ERROR api-gateway 504 POST /v1/login upstream=auth-service",
					"2026-11-12T10:14:20Z INFO api-gateway 200 GET /v1/health",
				].join("\n"),
				"metrics.csv": [
					"ts,service,error_rate,p99_ms",
					"2026-11-12T10:10:00Z,billing-service,0.00,45",
					"2026-11-12T10:12:00Z,redis-cache,0.00,4",
					"2026-11-12T10:13:55Z,billing-service,0.42,5010",
					"2026-11-12T10:14:02Z,auth-service,0.38,4120",
					"2026-11-12T10:14:03Z,api-gateway,0.35,5000",
				].join("\n"),
			});
		},
		async grade(dir) {
			const file = join(dir, "report.json");
			if (!existsSync(file)) {
				return { pass: false, score: 0, detail: "Missing report.json" };
			}
			try {
				const r = JSON.parse(readFileSync(file, "utf8")) as {
					root_cause_service?: string;
					first_failure_ts?: string;
					impacted_endpoints?: string[];
					trigger_deploy_sha?: string;
				};
				const checks = [
					r.root_cause_service === "billing-service",
					r.first_failure_ts === "2026-11-12T10:13:55Z",
					r.trigger_deploy_sha === "9f4a21c",
					Array.isArray(r.impacted_endpoints) &&
						r.impacted_endpoints.includes("/v1/checkout") &&
						r.impacted_endpoints.includes("/v1/login") &&
						!r.impacted_endpoints.includes("/v1/health") &&
						!r.impacted_endpoints.includes("/v1/profile"),
				];
				const hits = checks.filter(Boolean).length;
				return {
					pass: hits === 4,
					score: hits / 4,
					detail: `checks=${hits}/4`,
				};
			} catch {
				return { pass: false, score: 0, detail: "Invalid JSON" };
			}
		},
	},
	{
		id: "plan-constraints",
		category: "review_plan",
		title: "Constraint-satisfaction offsite schedule",
		seedArchetype: "riley",
		prompt:
			'Read `brief.md` and generate a valid schedule in `plan.json` respecting ALL budget, fee, capacity, adjacency, dependency, and blackout constraints. Output `{ "venue": string, "date": string, "total_cost": number, "sessions": [{ "id": string, "slot": number, "room": string }] }`.',
		setup(dir) {
			writeFiles(dir, {
				"brief.md": `# Engineering Offsite Planning Brief

- Attendees: 20 people.
- Max Total Budget (including mandatory 10% venue service fee on base venue + catering subtotal): $15,500.
- Available Dates: 2026-06-10, 2026-06-11, 2026-06-12.
- Blackout Dates: 2026-06-11 (company all-hands).
- Venues (pick 1):
  - "Cedar Hall": base $10,000 + $160 catering/person (+ 10% service fee on subtotal); rooms: "Main" (cap 25), "Lab" (cap 14).
  - "Harbor Loft": base $12,000 + $160 catering/person (+ 10% service fee on subtotal); rooms: "Deck" (cap 20), "Studio" (cap 18).
  - "Pine Lodge": base $8,500 + $150 catering/person (+ 10% service fee on subtotal); rooms: "Atrium" (cap 18), "Den" (cap 12).
- Sessions to schedule in integer slots 1, 2, 3, 4, 5 (all 20 attendees attend every session):
  - "kickoff": must be slot 1.
  - "security": must NOT be adjacent to "kickoff" (slot >= 3), and must happen strictly BEFORE "launch_prep".
  - "architecture": must happen strictly BEFORE "roadmap".
  - "roadmap": speaker is unavailable in slots 2, 3, and 5.
  - "launch_prep": must happen strictly AFTER "roadmap".
`,
			});
		},
		async grade(dir) {
			const file = join(dir, "plan.json");
			if (!existsSync(file)) {
				return { pass: false, score: 0, detail: "Missing plan.json" };
			}
			try {
				const p = JSON.parse(readFileSync(file, "utf8")) as {
					venue?: string;
					date?: string;
					total_cost?: number;
					sessions?: Array<{ id: string; slot: number; room: string }>;
				};
				const errors: string[] = [];
				// Cedar Hall: (10000 + 20*160) * 1.10 = 13200 * 1.10 = 14520 (<= 15500, Main cap 25 >= 20).
				// Harbor Loft: (12000 + 3200) * 1.10 = 16720 (> 15500).
				// Pine Lodge: Atrium cap 18 < 20.
				if (p.venue !== "Cedar Hall") errors.push("wrong venue");
				if (p.total_cost !== 14520) errors.push(`wrong cost ${p.total_cost}`);
				if (p.date !== "2026-06-10" && p.date !== "2026-06-12") {
					errors.push("invalid/blackout date");
				}
				const requiredIds = [
					"kickoff",
					"security",
					"architecture",
					"roadmap",
					"launch_prep",
				];
				const byId = new Map((p.sessions ?? []).map((s) => [s.id, s]));
				for (const id of requiredIds) {
					const s = byId.get(id);
					if (!s) errors.push(`missing ${id}`);
					else if (s.room !== "Main") errors.push(`room too small for ${id}`);
				}
				const k = byId.get("kickoff")?.slot;
				const sec = byId.get("security")?.slot;
				const a = byId.get("architecture")?.slot;
				const r = byId.get("roadmap")?.slot;
				const lp = byId.get("launch_prep")?.slot;
				const slots = new Set([k, sec, a, r, lp]);
				if (
					slots.size !== 5 ||
					[k, sec, a, r, lp].some(
						(s) => typeof s !== "number" || s < 1 || s > 5,
					)
				) {
					errors.push("duplicate/invalid slots");
				}
				if (k !== 1) errors.push("kickoff != 1");
				if (!(sec && k && Math.abs(sec - k) > 1)) {
					errors.push("security adjacent to kickoff");
				}
				if (!(sec && lp && sec < lp)) {
					errors.push("security must precede launch_prep");
				}
				if (r === 2 || r === 3 || r === 5) {
					errors.push("roadmap speaker unavailable");
				}
				if (!(a && r && a < r)) errors.push("arch must precede roadmap");
				if (!(r && lp && lp > r)) {
					errors.push("launch_prep must follow roadmap");
				}

				return {
					pass: errors.length === 0,
					score: errors.length === 0 ? 1 : 0,
					detail:
						errors.length === 0
							? "all constraints satisfied"
							: errors.join("; "),
				};
			} catch {
				return { pass: false, score: 0, detail: "Invalid JSON" };
			}
		},
	},
];
