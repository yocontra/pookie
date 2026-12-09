import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dataDir, genLockPath, statePath } from "./paths.ts";
import { extractStatusModel, renderAnsiWidget } from "./status-model.ts";
import type { PookieState } from "./types.ts";

const STDIN_TIMEOUT_MS = 500;

function readStdinSafe(): Promise<string> {
	return new Promise((resolve) => {
		if (process.stdin.isTTY) {
			resolve("");
			return;
		}
		let buf = "";
		let settled = false;
		const done = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(buf);
		};
		const timer = setTimeout(done, STDIN_TIMEOUT_MS);
		timer.unref();
		process.stdin.setEncoding("utf8");
		process.stdin.on("data", (chunk: string) => {
			buf += chunk;
			if (buf.length > 256 * 1024) done();
		});
		process.stdin.on("end", done);
		process.stdin.on("error", done);
	});
}

function isGenActive(dir: string): boolean {
	const file = genLockPath(dir);
	if (!existsSync(file)) return false;
	try {
		const rec = JSON.parse(readFileSync(file, "utf8")) as {
			pid?: number;
			acquiredAt?: number;
		};
		if (
			typeof rec.acquiredAt === "number" &&
			Date.now() - rec.acquiredAt > 45_000
		) {
			return false;
		}
		if (typeof rec.pid === "number" && rec.pid > 0) {
			process.kill(rec.pid, 0);
			return true;
		}
	} catch {}
	return false;
}

function readStateFast(dir: string): PookieState | null {
	try {
		const raw = readFileSync(statePath(dir), "utf8");
		const parsed = JSON.parse(raw) as PookieState;
		return parsed?.version === 1 ? parsed : null;
	} catch {
		return null;
	}
}

export function renderStatuslineOutput(
	rawStdin: string,
	opts?: { dir?: string; wrapCmd?: string; nowMs?: number },
): string {
	const dir = opts?.dir ?? dataDir();
	let width = process.stdout.columns || 88;
	let agentState: string | undefined;

	if (rawStdin.trim()) {
		try {
			const payload = JSON.parse(rawStdin) as {
				terminal_width?: unknown;
				agent_state?: unknown;
			};
			if (
				typeof payload.terminal_width === "number" &&
				payload.terminal_width > 20
			) {
				width = payload.terminal_width;
			}
			if (typeof payload.agent_state === "string") {
				agentState = payload.agent_state;
			}
		} catch {}
	}

	const parts: string[] = [];
	if (opts?.wrapCmd) {
		try {
			const wrapped = spawnSync("sh", ["-c", opts.wrapCmd], {
				input: rawStdin,
				encoding: "utf8",
				timeout: 2500,
			});
			const out = wrapped.stdout?.trimEnd();
			if (out) parts.push(out);
		} catch {}
	}

	const nowMs = opts?.nowMs ?? Date.now();
	const state = readStateFast(dir);
	const model = extractStatusModel(state, {
		agentState,
		nowMs,
		isTyping: isGenActive(dir),
	});
	const noAnim = process.env.POOKIE_NO_ANIMATION === "1";
	const lines = renderAnsiWidget(model, {
		width,
		frameIndex: noAnim ? 0 : Math.floor(nowMs / 600),
	});
	parts.push(lines.join("\n"));
	return `${parts.join("\n")}\n`;
}

export function renderStatuslinePreview(): string {
	const samples = [
		{
			isSingle: false,
			archetypeId: "maya" as const,
			expression: "warm" as const,
			name: "Maya",
			job: "Freelance Graphic Designer",
			mood: "warm" as const,
			lastSeenLabel: "just now",
			latestBubble:
				"sage green curtains or beige? i'm standing in the aisle lol",
			unreadCount: 1,
			isTyping: false,
			exAlert: null,
			exCount: 0,
		},
		{
			isSingle: false,
			archetypeId: "chloe" as const,
			expression: "side_eye" as const,
			name: "Chloe",
			job: "Startup Product Manager",
			mood: "annoyed" as const,
			lastSeenLabel: "4m ago",
			latestBubble: "k. I'll take silence as forfeiting dinner veto rights.",
			unreadCount: 2,
			isTyping: false,
			exAlert: null,
			exCount: 0,
		},
		{
			isSingle: false,
			archetypeId: "hannah" as const,
			expression: "blushing" as const,
			name: "Hannah",
			job: "Grad Student & Baker",
			mood: "happy" as const,
			lastSeenLabel: "1m ago",
			latestBubble: "wait STOP focaccia just came out and soup is simmering :)",
			unreadCount: 0,
			isTyping: false,
			exAlert: null,
			exCount: 0,
		},
		{
			isSingle: false,
			archetypeId: "sasha" as const,
			expression: "ex_drama" as const,
			name: "Sasha",
			job: "Event Producer",
			mood: "playful" as const,
			lastSeenLabel: "2m ago",
			latestBubble:
				"carnitas arrived!! get over here before taco #3 disappears",
			unreadCount: 1,
			isTyping: false,
			exAlert: {
				name: "Maya",
				text: "did you really venmo her for 'brain juice' in public??",
			},
			exCount: 1,
		},
		{
			isSingle: false,
			archetypeId: "nora" as const,
			expression: "typing" as const,
			name: "Nora",
			job: "Linguistics PhD",
			mood: "tender" as const,
			lastSeenLabel: "just now",
			latestBubble:
				"I will guard the shallots from becoming an archaeological artifact.",
			unreadCount: 0,
			isTyping: true,
			exAlert: null,
			exCount: 0,
		},
	];
	return `${samples.map((m, i) => renderAnsiWidget(m, { width: 88, frameIndex: i }).join("\n")).join("\n\n")}\n`;
}

export async function runStatusline(argv: string[]): Promise<number> {
	try {
		if (argv.includes("--preview")) {
			process.stdout.write(renderStatuslinePreview());
			return 0;
		}
		let wrapCmd: string | undefined;
		for (let i = 0; i < argv.length; i++) {
			if (argv[i] === "--wrap" && argv[i + 1]) {
				wrapCmd = argv[i + 1];
				i++;
			}
		}
		const raw = await readStdinSafe();
		const out = renderStatuslineOutput(raw, { wrapCmd });
		process.stdout.write(out);
	} catch {}
	return 0;
}
