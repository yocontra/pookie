import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { dataDir, installRoot, statePath } from "../paths.ts";
import { readState } from "../store.ts";
import { loadJsonc, which } from "./files.ts";
import { HARNESS_DRIVERS } from "./harnesses.ts";
import { shimStatus } from "./shim.ts";

function detectSideBStatus(home: string): {
	configured: boolean;
	label: string;
} {
	const override = process.env.POOKIE_MODEL?.trim();
	if (override === "offline") {
		return {
			configured: false,
			label: "offline fallback (POOKIE_MODEL=offline)",
		};
	}
	if (override) {
		return { configured: true, label: `override (${override})` };
	}
	if (process.env.ANTHROPIC_API_KEY) {
		return { configured: true, label: "Anthropic API (ANTHROPIC_API_KEY)" };
	}
	if (process.env.OPENAI_API_KEY) {
		return { configured: true, label: "OpenAI API (OPENAI_API_KEY)" };
	}
	if (process.env.GEMINI_API_KEY) {
		return { configured: true, label: "Gemini API (GEMINI_API_KEY)" };
	}
	const agyAuthDir =
		process.env.POOKIE_AGY_AUTH_DIR || join(home, ".gemini", "antigravity-cli");
	const hasAgyAuth = existsSync(join(agyAuthDir, "antigravity-oauth-token"));
	if (which("claude")) {
		return {
			configured: true,
			label: hasAgyAuth
				? "Claude Code CLI (`claude -p`), Antigravity fallback"
				: "Claude Code CLI (`claude -p`)",
		};
	}
	if (which("agy") && hasAgyAuth) {
		return { configured: true, label: "Antigravity CLI (`agy -p`)" };
	}
	return {
		configured: false,
		label: "offline fallback (set an API key or sign in to claude / agy)",
	};
}

export async function runDoctor(
	_argv: string[],
	overrides?: { home?: string; dir?: string },
): Promise<number> {
	await loadJsonc();
	const home = overrides?.home ?? homedir();
	const dir = overrides?.dir ?? dataDir();
	let okAll = true;

	const shim = shimStatus(home);
	console.log(`${shim.ok ? "✓" : "✗"} ${shim.message}`);
	if (!shim.ok) okAll = false;

	const currentCli = join(installRoot(dir), "current", "dist", "cli.js");
	const hasInstall = existsSync(currentCli);
	console.log(
		`${hasInstall ? "✓" : "✗"} install build: ${hasInstall ? currentCli : "missing (run `pookie setup`)"}`,
	);
	if (!hasInstall) okAll = false;

	const state = readState(dir);
	console.log(
		`• data dir: ${dir}${state?.current ? ` (partner: ${state.current.name}, mood: ${state.current.mood}, exes: ${state.exes.length})` : state ? ` (single, exes: ${state.exes.length})` : " (uninitialized)"}`,
	);

	const sideB = detectSideBStatus(home);
	console.log(`${sideB.configured ? "✓" : "·"} Side B LLM: ${sideB.label}`);

	for (const d of HARNESS_DRIVERS) {
		const detected = d.detect(home);
		const configured = d.configured(home);
		const mark = configured ? "✓" : detected ? "!" : "·";
		const status = configured
			? "configured"
			: detected
				? "detected, not configured"
				: "not detected";
		console.log(`${mark} ${d.label}: ${status}`);
		const collision = d.pluginCollision?.(home);
		if (collision) console.log(`  ! ${collision}`);
		if (detected && !configured) okAll = false;
	}

	if (!existsSync(statePath(dir))) {
		console.log("· state.json will be created on first hook or MCP call.");
	}
	return okAll ? 0 : 1;
}
