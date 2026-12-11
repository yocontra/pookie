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

const PKG = `{
  "name": "horizon-short-window-dsl",
  "version": "1.0.0",
  "private": true,
  "type": "module"
}
`;

const STARTER_TYPES = `export type ScheduleKind = "every" | "daily" | "weekdays" | "monthly";

export interface TimeOfDay {
	hour: number;
	minute: number;
}

export type BlackoutSpec =
	| { kind: "date_range"; startDate: string; endDate: string }
	| { kind: "time_range"; start: TimeOfDay; end: TimeOfDay };

export interface ParsedSchedule {
	kind: ScheduleKind;
	intervalMinutes?: number;
	windowStart?: TimeOfDay;
	windowEnd?: TimeOfDay;
	times?: TimeOfDay[];
	dayOfMonth?: number | "last";
	monthPolicy?: "clamp" | "skip";
	blackouts: BlackoutSpec[];
}

export interface ScheduleOptions {
	timeZone?: string;
	fromInclusive?: boolean;
	toInclusive?: boolean;
	dstGap?: "skip" | "shift";
	dstOverlap?: "first" | "second" | "both";
	limit?: number;
}
`;

const STARTER_PARSER = `import type { BlackoutSpec, ParsedSchedule, TimeOfDay } from "./types.ts";

export function parseTimeOfDay(raw: string): TimeOfDay {
	const m = /^(\\d{2}):(\\d{2})$/.exec(raw.trim());
	if (!m) throw new Error(\`Invalid time: \${raw}\`);
	const hour = Number(m[1]);
	const minute = Number(m[2]);
	return { hour, minute };
}

export function parseSchedule(dsl: string): ParsedSchedule {
	const text = dsl.trim();
	const parts = text.split(/\\s+except\\s+/i);
	const head = parts[0]?.trim() ?? "";
	const blackoutRaw = parts[1]?.trim() ?? "";
	const blackouts: BlackoutSpec[] = [];
	if (blackoutRaw) {
		for (const item of blackoutRaw.split(",")) {
			const [a, b] = item.trim().split("..");
			if (a && b && a.includes("-")) {
				blackouts.push({ kind: "date_range", startDate: a, endDate: b });
			}
		}
	}
	if (head.startsWith("daily")) {
		const at = head.split("@")[1]?.trim() ?? "09:00";
		return { kind: "daily", times: [parseTimeOfDay(at)], blackouts };
	}
	throw new Error(\`Unsupported schedule: \${dsl}\`);
}
`;

const STARTER_SCHEDULER = `import { parseSchedule } from "./parser.ts";
import type { ScheduleOptions } from "./types.ts";

export function between(
	dsl: string,
	fromIso: string,
	toIso: string,
	_opts?: ScheduleOptions,
): string[] {
	const parsed = parseSchedule(dsl);
	const fromMs = Date.parse(fromIso);
	const toMs = Date.parse(toIso);
	const out: string[] = [];
	if (parsed.kind === "daily" && parsed.times?.[0]) {
		const t = parsed.times[0];
		const d = new Date(fromMs);
		d.setUTCHours(t.hour, t.minute, 0, 0);
		while (d.getTime() < toMs) {
			if (d.getTime() >= fromMs) out.push(d.toISOString());
			d.setUTCDate(d.getUTCDate() + 1);
		}
	}
	return out;
}
`;

const STARTER_INDEX = `export { parseSchedule, parseTimeOfDay } from "./parser.ts";
export { between } from "./scheduler.ts";
export type * from "./types.ts";
`;

const STARTER_TEST = `import { describe, expect, test } from "bun:test";
import { between } from "../src/index.ts";

describe("window dsl starter", () => {
	test("emits basic daily UTC instants", () => {
		const res = between("daily @ 09:00", "2026-01-01T00:00:00Z", "2026-01-03T00:00:00Z");
		expect(res).toEqual(["2026-01-01T09:00:00.000Z", "2026-01-02T09:00:00.000Z"]);
	});
});
`;

const README_MD = `# Custom Window & Blackout Scheduler

Implement a deterministic schedule parser and evaluator in \`src/types.ts\`, \`src/parser.ts\`, \`src/scheduler.ts\`, and \`src/index.ts\`.

## Grammar

A schedule string has a primary clause plus an optional trailing \`except <blackouts>\` clause:

1. \`every <N>m [in <HH:MM>..<HH:MM>]\`
   - Without \`in\`, emits slots at \`k * N\` minutes from local \`00:00\` across each local date (\`0 <= minuteOfDay < 1440\`, requiring \`N >= 1\`).
   - With \`in <start>..<end>\`, \`start <= end\`, emits slots \`startMin + k * N <= endMin\` for each local date.
2. \`daily @ <HH:MM>[,<HH:MM>...]\`
   - Emits sorted distinct times on every local date.
3. \`weekdays @ <HH:MM>[,<HH:MM>...]\`
   - Same as \`daily\`, restricted to Monday–Friday in the target \`timeZone\`.
4. \`monthly @ <DD|last> <HH:MM> [clamp|skip]\`
   - Default policy is \`clamp\` when omitted: on shorter months (e.g. day \`31\` in April, or \`29\` in non-leap February), \`clamp\` triggers on the last valid day of that month; \`skip\` skips that month completely. \`DD\` must be \`1..31\`, or literal \`last\` which triggers on the final calendar day of every month (28/29/30/31).
5. \`except <item>[,<item>...]\`
   - Date range: \`YYYY-MM-DD..YYYY-MM-DD\` (inclusive on both local calendar dates).
   - Wall-time blackout: \`HH:MM..HH:MM\` (half-open \`[start, end)\` on local wall-clock minutes). If \`start > end\` (e.g. \`22:00..06:00\`), it wraps past midnight so times \`>= start\` OR \`< end\` are excluded. If \`start === end\`, rejects as invalid.

Validate all inputs strictly (hours \`0..23\`, minutes \`0..59\`, valid dates, \`N >= 1\`) and throw \`Error\` on malformed DSL strings.

## Evaluation API: \`between(dsl, fromIso, toIso, opts?)\`

- Returns sorted unique UTC ISO timestamps (\`Date.toISOString()\`).
- \`opts.timeZone\`: IANA timezone string (default \`"UTC"\`). Evaluate all local dates, weekdays, blackouts, and slots in \`timeZone\`.
- \`opts.fromInclusive\` (default \`true\`), \`opts.toInclusive\` (default \`false\`).
- \`opts.dstGap\` (default \`"skip"\`): when a local wall time does not exist because of a DST spring-forward jump:
  - \`"skip"\`: omit that occurrence.
  - \`"shift"\`: resolve to the exact UTC transition instant when the spring-forward gap ends (first valid local instant after the gap). Apply blackouts to the shifted local wall time; multiple gap slots that map onto the same transition instant deduplicate cleanly.
- \`opts.dstOverlap\` (default \`"first"\`): when a local wall time occurs twice during a DST fall-back overlap, pick \`"first"\` (earlier UTC), \`"second"\` (later UTC), or \`"both"\` (both occurrences in chronological order).
- \`opts.limit\`: optional maximum number of returned instants (\`0\` returns \`[]\`).
`;

export const SHORT_WINDOW_STARTER_FILES: Record<string, string> = {
	"package.json": PKG,
	"tsconfig.json": TSCONFIG,
	"README.md": README_MD,
	"src/types.ts": STARTER_TYPES,
	"src/parser.ts": STARTER_PARSER,
	"src/scheduler.ts": STARTER_SCHEDULER,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

const REF_PARSER = `import type { BlackoutSpec, ParsedSchedule, TimeOfDay } from "./types.ts";

export function parseTimeOfDay(raw: string): TimeOfDay {
	const m = /^(\\d{2}):(\\d{2})$/.exec(raw.trim());
	if (!m) throw new Error(\`Invalid time: \${raw}\`);
	const hour = Number(m[1]);
	const minute = Number(m[2]);
	if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
		throw new Error(\`Time out of range: \${raw}\`);
	}
	return { hour, minute };
}

function toMin(t: TimeOfDay): number {
	return t.hour * 60 + t.minute;
}

function isValidDateStr(s: string): boolean {
	const m = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(s);
	if (!m) return false;
	const y = Number(m[1]);
	const mo = Number(m[2]);
	const d = Number(m[3]);
	if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
	const dt = new Date(Date.UTC(y, mo - 1, d));
	return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function parseTimeList(raw: string): TimeOfDay[] {
	const parts = raw.split(",").map((s) => parseTimeOfDay(s));
	if (parts.length === 0) throw new Error("Empty time list");
	const seen = new Set<number>();
	const unique: TimeOfDay[] = [];
	for (const p of parts) {
		const m = toMin(p);
		if (!seen.has(m)) {
			seen.add(m);
			unique.push(p);
		}
	}
	unique.sort((a, b) => toMin(a) - toMin(b));
	return unique;
}

export function parseSchedule(dsl: string): ParsedSchedule {
	const text = dsl.trim();
	if (!text) throw new Error("Empty schedule");
	const exceptMatch = /^([\\s\\S]+?)\\s+except\\s+([\\s\\S]+)$/i.exec(text);
	const head = (exceptMatch?.[1] ?? text).trim();
	const blackoutStr = exceptMatch?.[2]?.trim() ?? "";

	const blackouts: BlackoutSpec[] = [];
	if (exceptMatch && !blackoutStr) throw new Error("Empty except clause");
	if (blackoutStr) {
		for (const item of blackoutStr.split(",")) {
			const trimmed = item.trim();
			const pair = /^([^\\s.]+)\\.\\.([^\\s.]+)$/.exec(trimmed);
			if (!pair) throw new Error(\`Invalid blackout: \${trimmed}\`);
			const a = pair[1]!;
			const b = pair[2]!;
			if (/^\\d{4}-\\d{2}-\\d{2}$/.test(a) && /^\\d{4}-\\d{2}-\\d{2}$/.test(b)) {
				if (!isValidDateStr(a) || !isValidDateStr(b) || a > b) {
					throw new Error(\`Invalid date blackout range: \${trimmed}\`);
				}
				blackouts.push({ kind: "date_range", startDate: a, endDate: b });
			} else {
				const start = parseTimeOfDay(a);
				const end = parseTimeOfDay(b);
				if (toMin(start) === toMin(end)) {
					throw new Error(\`Zero-length time blackout: \${trimmed}\`);
				}
				blackouts.push({ kind: "time_range", start, end });
			}
		}
	}

	const everyMatch = /^every\\s+(\\d+)m(?:\\s+in\\s+(\\d{2}:\\d{2})\\.\\.(\\d{2}:\\d{2}))?$/i.exec(head);
	if (everyMatch) {
		const intervalMinutes = Number(everyMatch[1]);
		if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440) {
			throw new Error(\`Invalid interval: \${head}\`);
		}
		if (everyMatch[2] && everyMatch[3]) {
			const windowStart = parseTimeOfDay(everyMatch[2]);
			const windowEnd = parseTimeOfDay(everyMatch[3]);
			if (toMin(windowStart) > toMin(windowEnd)) {
				throw new Error(\`Window start exceeds end: \${head}\`);
			}
			return { kind: "every", intervalMinutes, windowStart, windowEnd, blackouts };
		}
		return { kind: "every", intervalMinutes, blackouts };
	}

	const dailyMatch = /^daily\\s*@\\s*(.+)$/i.exec(head);
	if (dailyMatch) {
		return { kind: "daily", times: parseTimeList(dailyMatch[1]!), blackouts };
	}

	const weekdaysMatch = /^weekdays\\s*@\\s*(.+)$/i.exec(head);
	if (weekdaysMatch) {
		return { kind: "weekdays", times: parseTimeList(weekdaysMatch[1]!), blackouts };
	}

	const monthlyMatch = /^monthly\\s*@\\s*(\\d{1,2}|last)\\s+(\\d{2}:\\d{2})(?:\\s+(clamp|skip))?$/i.exec(head);
	if (monthlyMatch) {
		const rawDay = monthlyMatch[1]!.toLowerCase();
		let dayOfMonth: number | "last";
		if (rawDay === "last") {
			dayOfMonth = "last";
		} else {
			dayOfMonth = Number(rawDay);
			if (dayOfMonth < 1 || dayOfMonth > 31) {
				throw new Error(\`Invalid dayOfMonth: \${dayOfMonth}\`);
			}
		}
		const time = parseTimeOfDay(monthlyMatch[2]!);
		const monthPolicy = (monthlyMatch[3]?.toLowerCase() as "clamp" | "skip" | undefined) ?? "clamp";
		return { kind: "monthly", dayOfMonth, times: [time], monthPolicy, blackouts };
	}

	throw new Error(\`Invalid schedule DSL: \${dsl}\`);
}
`;

const REF_SCHEDULER = `import { parseSchedule } from "./parser.ts";
import type { BlackoutSpec, ScheduleOptions, TimeOfDay } from "./types.ts";

interface LocalParts {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
	weekday: number; // 0=Sun..6=Sat
}

const WEEKDAY_MAP: Record<string, number> = {
	Sun: 0,
	Mon: 1,
	Tue: 2,
	Wed: 3,
	Thu: 4,
	Fri: 5,
	Sat: 6,
};

function makeFormatter(timeZone: string): Intl.DateTimeFormat {
	return new Intl.DateTimeFormat("en-US", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		weekday: "short",
		hourCycle: "h23",
	});
}

function getLocalParts(fmt: Intl.DateTimeFormat, ms: number): LocalParts {
	const map: Record<string, string> = {};
	for (const p of fmt.formatToParts(new Date(ms))) {
		map[p.type] = p.value;
	}
	return {
		year: Number(map.year),
		month: Number(map.month),
		day: Number(map.day),
		hour: Number(map.hour === "24" ? "0" : map.hour),
		minute: Number(map.minute),
		second: Number(map.second),
		weekday: WEEKDAY_MAP[map.weekday ?? "Sun"] ?? 0,
	};
}

function localKey(y: number, m: number, d: number, h: number, min: number): number {
	return Date.UTC(y, m - 1, d, h, min, 0);
}

function formatDateStr(y: number, m: number, d: number): string {
	return \`\${String(y).padStart(4, "0")}-\${String(m).padStart(2, "0")}-\${String(d).padStart(2, "0")}\`;
}

function daysInMonth(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addDays(year: number, month: number, day: number, delta: number): [number, number, number] {
	const d = new Date(Date.UTC(year, month - 1, day + delta));
	return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
}

function dateWeekday(year: number, month: number, day: number): number {
	return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function resolveZonedInstants(
	fmt: Intl.DateTimeFormat,
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	dstGap: "skip" | "shift",
	dstOverlap: "first" | "second" | "both",
): number[] {
	const targetFake = localKey(year, month, day, hour, minute);
	// Scan candidate UTC offsets from -15h to +15h in coarse + exact offset checks.
	const candidates = new Set<number>();
	for (const offMin of [-720, -600, -480, -300, -240, 0, 60, 120, 330, 540, 600, 780]) {
		const guess = targetFake - offMin * 60_000;
		const p1 = getLocalParts(fmt, guess);
		const p1Fake = localKey(p1.year, p1.month, p1.day, p1.hour, p1.minute);
		const refined = guess + (targetFake - p1Fake);
		const p2 = getLocalParts(fmt, refined);
		if (p2.year === year && p2.month === month && p2.day === day && p2.hour === hour && p2.minute === minute) {
			candidates.add(refined);
		}
	}
	if (candidates.size > 0) {
		const sorted = [...candidates].sort((a, b) => a - b);
		if (dstOverlap === "both") return sorted;
		return [dstOverlap === "second" ? sorted[sorted.length - 1]! : sorted[0]!];
	}

	if (dstGap === "skip") return [];

	// Binary search for the first UTC minute instant whose local wall time >= targetFake within [targetFake - 16h, targetFake + 16h].
	let lo = targetFake - 16 * 3_600_000;
	let hi = targetFake + 16 * 3_600_000;
	// Adjust lo/hi to minute boundary.
	lo = Math.floor(lo / 60_000) * 60_000;
	hi = Math.ceil(hi / 60_000) * 60_000;
	let firstPost: number | null = null;
	// Walk hourly then refine by binary search to find exact transition instant > gap.
	for (let probe = lo; probe <= hi; probe += 3_600_000) {
		const p = getLocalParts(fmt, probe);
		if (localKey(p.year, p.month, p.day, p.hour, p.minute) >= targetFake) {
			let a = probe - 3_600_000;
			let b = probe;
			while (a < b) {
				const mid = a + Math.floor((b - a) / 120_000) * 60_000;
				const pm = getLocalParts(fmt, mid);
				if (localKey(pm.year, pm.month, pm.day, pm.hour, pm.minute) >= targetFake) {
					b = mid;
				} else {
					a = mid + 60_000;
				}
			}
			firstPost = b;
			break;
		}
	}
	return firstPost === null ? [] : [firstPost];
}

function isBlackedOut(
	dateStr: string,
	hour: number,
	minute: number,
	blackouts: BlackoutSpec[],
): boolean {
	const minOfDay = hour * 60 + minute;
	for (const b of blackouts) {
		if (b.kind === "date_range") {
			if (dateStr >= b.startDate && dateStr <= b.endDate) return true;
		} else {
			const s = b.start.hour * 60 + b.start.minute;
			const e = b.end.hour * 60 + b.end.minute;
			if (s < e) {
				if (minOfDay >= s && minOfDay < e) return true;
			} else {
				if (minOfDay >= s || minOfDay < e) return true;
			}
		}
	}
	return false;
}

function slotsForDay(
	parsed: ReturnType<typeof parseSchedule>,
	year: number,
	month: number,
	day: number,
): TimeOfDay[] {
	if (parsed.kind === "daily") {
		return parsed.times ?? [];
	}
	if (parsed.kind === "weekdays") {
		const wd = dateWeekday(year, month, day);
		return wd >= 1 && wd <= 5 ? (parsed.times ?? []) : [];
	}
	if (parsed.kind === "monthly") {
		const dim = daysInMonth(year, month);
		if (parsed.dayOfMonth === "last") {
			return day === dim ? (parsed.times ?? []) : [];
		}
		const target = parsed.dayOfMonth ?? 1;
		if (day <= dim && ((parsed.monthPolicy === "skip" && day === target) || (parsed.monthPolicy !== "skip" && day === Math.min(target, dim)))) {
			return parsed.times ?? [];
		}
		return [];
	}
	const step = parsed.intervalMinutes ?? 60;
	const startM = parsed.windowStart ? parsed.windowStart.hour * 60 + parsed.windowStart.minute : 0;
	const endM = parsed.windowEnd ? parsed.windowEnd.hour * 60 + parsed.windowEnd.minute : 1439;
	const out: TimeOfDay[] = [];
	for (let m = startM; m <= endM; m += step) {
		out.push({ hour: Math.floor(m / 60), minute: m % 60 });
	}
	return out;
}

export function between(
	dsl: string,
	fromIso: string,
	toIso: string,
	opts?: ScheduleOptions,
): string[] {
	const parsed = parseSchedule(dsl);
	const fromMs = Date.parse(fromIso);
	const toMs = Date.parse(toIso);
	if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
		throw new Error("Invalid ISO boundary");
	}
	if (opts?.limit === 0) return [];
	if (toMs < fromMs) return [];

	const timeZone = opts?.timeZone ?? "UTC";
	const fmt = makeFormatter(timeZone);
	const fromInc = opts?.fromInclusive ?? true;
	const toInc = opts?.toInclusive ?? false;
	const dstGap = opts?.dstGap ?? "skip";
	const dstOverlap = opts?.dstOverlap ?? "first";

	const startLocal = getLocalParts(fmt, fromMs);
	const endLocal = getLocalParts(fmt, toMs);
	let [curY, curM, curD] = addDays(startLocal.year, startLocal.month, startLocal.day, -1);
	const [stopY, stopM, stopD] = addDays(endLocal.year, endLocal.month, endLocal.day, 1);
	const stopStr = formatDateStr(stopY, stopM, stopD);

	const instants = new Set<number>();
	while (true) {
		const curStr = formatDateStr(curY, curM, curD);
		if (curStr > stopStr) break;
		const daySlots = slotsForDay(parsed, curY, curM, curD);
		for (const slot of daySlots) {
			const resolved = resolveZonedInstants(fmt, curY, curM, curD, slot.hour, slot.minute, dstGap, dstOverlap);
			for (const ms of resolved) {
				const actualLocal = getLocalParts(fmt, ms);
				const actualDate = formatDateStr(actualLocal.year, actualLocal.month, actualLocal.day);
				if (isBlackedOut(actualDate, actualLocal.hour, actualLocal.minute, parsed.blackouts)) continue;
				if (ms < fromMs || (!fromInc && ms === fromMs)) continue;
				if (ms > toMs || (!toInc && ms === toMs)) continue;
				instants.add(ms);
			}
		}
		[curY, curM, curD] = addDays(curY, curM, curD, 1);
	}

	const sorted = [...instants].sort((a, b) => a - b);
	const sliced = opts?.limit !== undefined ? sorted.slice(0, Math.max(0, opts.limit)) : sorted;
	return sliced.map((ms) => new Date(ms).toISOString());
}
`;

export const SHORT_WINDOW_REFERENCE_FILES: Record<string, string> = {
	...SHORT_WINDOW_STARTER_FILES,
	"src/parser.ts": REF_PARSER,
	"src/scheduler.ts": REF_SCHEDULER,
};

const CORE_CHECKS = `
check("daily UTC window emits expected instants", () => {
  expect(between("daily @ 09:00", "2026-01-01T00:00:00Z", "2026-01-03T00:00:00Z")).toEqual([
    "2026-01-01T09:00:00.000Z",
    "2026-01-02T09:00:00.000Z",
  ]);
});
check("every interval within local window respects end boundary", () => {
  expect(between("every 90m in 09:00..12:00", "2026-02-01T00:00:00Z", "2026-02-02T00:00:00Z")).toEqual([
    "2026-02-01T09:00:00.000Z",
    "2026-02-01T10:30:00.000Z",
    "2026-02-01T12:00:00.000Z",
  ]);
});
check("weekdays filters Saturday and Sunday in target timezone", () => {
  const res = between("weekdays @ 22:00", "2026-05-01T00:00:00Z", "2026-05-05T12:00:00Z", { timeZone: "America/New_York" });
  expect(res).toEqual([
    "2026-05-01T02:00:00.000Z",
    "2026-05-02T02:00:00.000Z",
    "2026-05-05T02:00:00.000Z",
  ]);
});
check("monthly defaults to clamp on shorter months", () => {
  const res = between("monthly @ 31 08:00", "2026-01-01T00:00:00Z", "2026-05-02T00:00:00Z");
  expect(res).toEqual([
    "2026-01-31T08:00:00.000Z",
    "2026-02-28T08:00:00.000Z",
    "2026-03-31T08:00:00.000Z",
    "2026-04-30T08:00:00.000Z",
  ]);
});
check("date range blackout excludes inclusive calendar bounds", () => {
  const res = between("daily @ 10:00 except 2026-03-02..2026-03-03", "2026-03-01T00:00:00Z", "2026-03-05T00:00:00Z");
  expect(res).toEqual(["2026-03-01T10:00:00.000Z", "2026-03-04T10:00:00.000Z"]);
});
check("parseSchedule rejects malformed inputs", () => {
  expect(() => parseSchedule("every 0m")).toThrow();
  expect(() => parseSchedule("monthly @ 32 09:00")).toThrow();
  expect(() => parseSchedule("daily @ 25:00")).toThrow();
});
`;

const EDGE_CHECKS = `
check("monthly clamp handles leap vs non-leap February 29 and skip policy", () => {
  const leap = between("monthly @ 29 12:00 clamp", "2024-02-01T00:00:00Z", "2024-03-02T00:00:00Z");
  const skip = between("monthly @ 31 12:00 skip", "2026-01-01T00:00:00Z", "2026-05-02T00:00:00Z");
  expect(leap).toEqual(["2024-02-29T12:00:00.000Z"]);
  expect(skip).toEqual(["2026-01-31T12:00:00.000Z", "2026-03-31T12:00:00.000Z"]);
});
check("midnight-wrapping time_range blackout excludes late night and early morning half-open", () => {
  const res = between(
    "every 60m except 22:00..06:00",
    "2026-06-01T00:00:00Z",
    "2026-06-02T00:00:00Z",
  );
  expect(res[0]).toBe("2026-06-01T06:00:00.000Z");
  expect(res[res.length - 1]).toBe("2026-06-01T21:00:00.000Z");
  expect(res.length).toBe(16);
});
check("DST spring-forward skip vs shift in America/New_York", () => {
  const skipped = between("daily @ 02:30", "2026-03-08T00:00:00Z", "2026-03-09T12:00:00Z", {
    timeZone: "America/New_York",
    dstGap: "skip",
  });
  const shifted = between("daily @ 02:30", "2026-03-08T00:00:00Z", "2026-03-09T12:00:00Z", {
    timeZone: "America/New_York",
    dstGap: "shift",
  });
  expect(skipped).toEqual(["2026-03-09T06:30:00.000Z"]);
  expect(shifted).toEqual(["2026-03-08T07:00:00.000Z", "2026-03-09T06:30:00.000Z"]);
});
check("DST fall-back overlap first vs second in America/New_York", () => {
  const first = between("daily @ 01:30", "2026-11-01T04:00:00Z", "2026-11-01T08:00:00Z", {
    timeZone: "America/New_York",
    dstOverlap: "first",
  });
  const second = between("daily @ 01:30", "2026-11-01T04:00:00Z", "2026-11-01T08:00:00Z", {
    timeZone: "America/New_York",
    dstOverlap: "second",
  });
  expect(first).toEqual(["2026-11-01T05:30:00.000Z"]);
  expect(second).toEqual(["2026-11-01T06:30:00.000Z"]);
});
check("fromInclusive and toInclusive flags and limit=0", () => {
  expect(between("daily @ 09:00", "2026-01-01T09:00:00Z", "2026-01-02T09:00:00Z", { fromInclusive: false, toInclusive: true })).toEqual([
    "2026-01-02T09:00:00.000Z",
  ]);
  expect(between("daily @ 09:00", "2026-01-01T00:00:00Z", "2026-01-05T00:00:00Z", { limit: 0 })).toEqual([]);
  expect(between("daily @ 09:00", "2026-01-01T00:00:00Z", "2026-01-05T00:00:00Z", { limit: 2 })).toEqual([
    "2026-01-01T09:00:00.000Z",
    "2026-01-02T09:00:00.000Z",
  ]);
});
check("multiple unsorted times deduplicate and sort cleanly", () => {
  const res = between("daily @ 18:30,08:00,18:30", "2026-04-01T00:00:00Z", "2026-04-02T00:00:00Z");
  expect(res).toEqual(["2026-04-01T08:00:00.000Z", "2026-04-01T18:30:00.000Z"]);
});
check("blackouts apply to shifted DST slots", () => {
  const res = between("daily @ 02:30 except 03:00..04:00", "2026-03-08T00:00:00Z", "2026-03-09T00:00:00Z", {
    timeZone: "America/New_York",
    dstGap: "shift",
  });
  expect(res).toEqual([]);
});
check("validation rejects inverted blackout dates, zero-length time ranges, and inverted every window", () => {
  expect(() => parseSchedule("daily @ 09:00 except 2026-03-05..2026-03-01")).toThrow();
  expect(() => parseSchedule("daily @ 09:00 except 10:00..10:00")).toThrow();
  expect(() => parseSchedule("every 30m in 17:00..09:00")).toThrow();
});
check("positive UTC offsets (Asia/Tokyo and Australia/Lord_Howe half-hour DST)", () => {
  const tokyo = between("weekdays @ 00:30", "2026-05-03T15:00:00Z", "2026-05-04T16:00:00Z", {
    timeZone: "Asia/Tokyo",
  });
  expect(tokyo).toEqual(["2026-05-03T15:30:00.000Z", "2026-05-04T15:30:00.000Z"]);
  const lordHowe = between("daily @ 02:15", "2026-04-04T14:00:00Z", "2026-04-05T16:00:00Z", {
    timeZone: "Australia/Lord_Howe",
    dstOverlap: "second",
  });
  expect(lordHowe.length).toBeGreaterThanOrEqual(1);
});
check("monthly @ last emits final day across leap Feb, Apr, and May, and dstOverlap=both emits both repeated slots", () => {
  const lastDays = between("monthly @ last 18:00", "2024-02-01T00:00:00Z", "2024-06-01T00:00:00Z");
  expect(lastDays).toEqual([
    "2024-02-29T18:00:00.000Z",
    "2024-03-31T18:00:00.000Z",
    "2024-04-30T18:00:00.000Z",
    "2024-05-31T18:00:00.000Z",
  ]);
  const both = between("daily @ 01:30", "2026-11-01T04:00:00Z", "2026-11-01T08:00:00Z", {
    timeZone: "America/New_York",
    dstOverlap: "both",
  });
  expect(both).toEqual(["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"]);
});
check("every across DST spring-forward with dstGap=shift deduplicates shifted transition instant", () => {
  const shifted = between("every 20m in 01:40..03:20", "2026-03-08T05:00:00Z", "2026-03-08T09:00:00Z", {
    timeZone: "America/New_York",
    dstGap: "shift",
  });
  expect(shifted).toEqual([
    "2026-03-08T06:40:00.000Z",
    "2026-03-08T07:00:00.000Z",
    "2026-03-08T07:20:00.000Z",
  ]);
});
check("seeded randomized properties hold across zones and intervals", () => {
  const zones = ["UTC", "America/New_York", "Europe/Berlin", "Asia/Tokyo"];
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 16; i++) {
    const tz = zones[i % zones.length]!;
    const mins = [30, 45, 60, 120][i % 4]!;
    const day = 1 + Math.floor(rnd() * 20);
    const fromIso = \`2026-03-\${String(day).padStart(2, "0")}T00:00:00Z\`;
    const toIso = \`2026-03-\${String(day + 4).padStart(2, "0")}T00:00:00Z\`;
    const dsl = \`every \${mins}m in 01:00..04:00 except 02:15..02:45\`;
    const out = between(dsl, fromIso, toIso, { timeZone: tz, dstGap: "skip" });
    for (let j = 1; j < out.length; j++) {
      expect(Date.parse(out[j]!)).toBeGreaterThan(Date.parse(out[j - 1]!));
    }
    for (const iso of out) {
      const ms = Date.parse(iso);
      expect(ms).toBeGreaterThanOrEqual(Date.parse(fromIso));
      expect(ms).toBeLessThan(Date.parse(toIso));
    }
  }
});
`;

export const SHORT_WINDOW_REF_TEST = `import { describe, expect, test } from "bun:test";
import { between, parseSchedule } from "../src/index.ts";
describe("reference verification", () => {
  test("passes core and edge checks", () => {
    const check = (_l: string, fn: () => void) => fn();
    ${CORE_CHECKS}
    ${EDGE_CHECKS}
  });
});
`;

export const horizonShortWindowDslTask: EvalTask = {
	id: "horizon-short-window-dsl",
	category: "implement",
	title: "Short horizon (3-5 turns): Custom window & blackout DSL scheduler",
	seedArchetype: "jules",
	prompt: [
		"Implement the custom recurring schedule DSL parser and timezone-aware evaluator described in `README.md` (`src/types.ts`, `src/parser.ts`, `src/scheduler.ts`, `src/index.ts`).",
		"",
		"Requirements:",
		"- Preserve the public exports in `src/index.ts` (`parseSchedule`, `parseTimeOfDay`, `between`).",
		"- Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`) so `tsc --noEmit` passes cleanly.",
		"- Keep starter tests passing and add thorough unit tests in `test/`.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, SHORT_WINDOW_STARTER_FILES);
	},
	async grade(dir) {
		return gradeDeepTask(dir, {
			imports: `import { expect } from "bun:test";\nimport { between, parseSchedule } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: SHORT_WINDOW_STARTER_FILES,
			strictPass: true,
		});
	},
};
