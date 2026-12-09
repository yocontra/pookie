import { existsSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
	dataDir,
	eventsPath,
	installRoot,
	setupStatePath,
	statePath,
} from "../paths.ts";
import { ensureState } from "../store.ts";
import { VERSION } from "../version.ts";
import { buildIsCurrent, installBuild } from "./build.ts";
import { loadJsonc, resetBackupSession } from "./files.ts";
import {
	type Action,
	HARNESS_DRIVERS,
	type SetupContext,
	undoSetupAction,
} from "./harnesses.ts";
import { playLogo } from "./logo.ts";
import { binDir, onPath, shimIsCurrent, shimPath, writeShim } from "./shim.ts";
import { loadSetupState, saveSetupState, type UndoAction } from "./state.ts";

const SETUP_HELP = `Usage: pookie setup [options]

Installs pookie, adds \`pookie\` to ~/.local/bin, and configures Claude Code,
Codex, and Google Antigravity with the \`messages\` MCP server, hooks, and
live animated pixel-art TUI status lines.

  -y, --yes             apply without prompting
  --client <name>       only these clients: claude, codex, antigravity (repeat or comma-separated)
  --dry-run             show planned actions without changing anything
  --uninstall           undo setup changes (preserves relationship history)
  --purge               with --uninstall, also delete relationship state and logs
  -h, --help            show help

POOKIE_NO_ANIMATION=1 skips the intro animation.
`;

function packageRoot(): string {
	let dir = dirname(fileURLToPath(import.meta.url));
	for (let i = 0; i < 5; i++) {
		const pkg = join(dir, "package.json");
		if (
			existsSync(pkg) &&
			(JSON.parse(readFileSync(pkg, "utf8")) as { name?: string }).name ===
				"pookie-ai"
		) {
			return dir;
		}
		dir = dirname(dir);
	}
	throw new Error("Could not locate pookie package root");
}

async function confirm(question: string): Promise<boolean> {
	const rl = createInterface({
		input: process.stdin,
		output: process.stdout,
	});
	return new Promise((resolve) => {
		rl.question(`${question} [Y/n] `, (ans) => {
			rl.close();
			const v = ans.trim().toLowerCase();
			resolve(v === "" || v === "y" || v === "yes");
		});
	});
}

function isCurrent(action: Action): boolean {
	try {
		return action.check();
	} catch {
		return false;
	}
}

export async function runUninstall(opts: {
	yes: boolean;
	dryRun: boolean;
	purge: boolean;
	home?: string;
	dir?: string;
}): Promise<number> {
	const dir = opts.dir ?? dataDir();
	const state = loadSetupState(setupStatePath(dir));
	if (!state && !existsSync(installRoot(dir))) {
		console.log("pookie setup has not been run; nothing to undo.");
		return 0;
	}
	console.log("pookie setup --uninstall will:");
	for (const entry of [...(state?.undo ?? [])].reverse()) {
		console.log(`  - [${entry.client}] undo ${entry.undo.type}`);
	}
	console.log(`  - remove ${installRoot(dir)}`);
	if (opts.purge) {
		console.log(`  - delete relationship data in ${dir}`);
	} else {
		console.log(`  - preserve relationship history at ${statePath(dir)}`);
	}
	if (opts.dryRun) return 0;

	if (!opts.yes && process.stdin.isTTY) {
		if (!(await confirm("Continue?"))) return 1;
	}

	resetBackupSession();
	for (const entry of [...(state?.undo ?? [])].reverse()) {
		try {
			undoSetupAction(entry.undo);
		} catch (err) {
			console.log(`  ! [${entry.client}] ${(err as Error).message}`);
		}
	}
	rmSync(installRoot(dir), { recursive: true, force: true });
	rmSync(setupStatePath(dir), { force: true });
	if (opts.purge) {
		rmSync(statePath(dir), { force: true });
		rmSync(eventsPath(dir), { force: true });
	}
	console.log("Done. Restart your agent sessions to complete uninstall.");
	return 0;
}

export async function runSetup(
	argv: string[],
	overrides?: { home?: string; dir?: string; sourceRoot?: string },
): Promise<number> {
	await loadJsonc();
	const { values } = parseArgs({
		args: argv,
		options: {
			yes: { type: "boolean", short: "y" },
			client: { type: "string", multiple: true },
			"dry-run": { type: "boolean" },
			uninstall: { type: "boolean" },
			purge: { type: "boolean" },
			help: { type: "boolean", short: "h" },
		},
	});

	if (values.help) {
		console.log(SETUP_HELP);
		return 0;
	}

	const dir = overrides?.dir ?? dataDir();
	const home = overrides?.home ?? homedir();

	if (values.uninstall) {
		return runUninstall({
			yes: !!values.yes,
			dryRun: !!values["dry-run"],
			purge: !!values.purge,
			home,
			dir,
		});
	}

	await playLogo();

	const source = overrides?.sourceRoot ?? packageRoot();
	const root = installRoot(dir);
	const currentInstall = join(root, "current");
	const cli = join(currentInstall, "dist", "cli.js");
	const node = process.execPath;
	const prevSetup = loadSetupState(setupStatePath(dir));

	const requested = values.client
		? values.client
				.flatMap((c) => c.split(","))
				.map((s) => s.trim().toLowerCase())
				.filter(Boolean)
		: null;

	const drivers = HARNESS_DRIVERS.filter((d) =>
		requested ? requested.includes(d.id) : d.detect(home),
	);

	const ctx: SetupContext = {
		node,
		installDir: currentInstall,
		cli,
		skillsRoot: join(source, "skills"),
		home,
		previousState: prevSetup,
	};

	const needBuild = !buildIsCurrent(source, root, VERSION);
	const needShim = !shimIsCurrent(node, cli, home);
	const planned: Array<{ action: Action; current: boolean }> = [];
	for (const d of drivers) {
		const collision = d.pluginCollision?.(home);
		if (collision) console.log(`  ! ${collision}`);
		for (const action of d.plan(ctx)) {
			planned.push({ action, current: isCurrent(action) });
		}
	}

	console.log("Detected harnesses:");
	if (drivers.length === 0) {
		console.log("  (none detected — installing `pookie` command only)");
	} else {
		for (const d of drivers) {
			const acts = planned.filter((p) => p.action.client === d.id);
			const pending = acts.filter((p) => !p.current).length;
			console.log(
				`  • ${d.label}: ${pending === 0 ? "up to date" : `${pending} change(s)`}`,
			);
		}
	}

	if (values["dry-run"]) {
		console.log("\nDry run plan:");
		if (needBuild) console.log(`  - install build to ${root}`);
		if (needShim) console.log(`  - write shim ${shimPath(home)}`);
		for (const p of planned) {
			console.log(
				`  - [${p.action.client}] ${p.current ? "(current) " : ""}${p.action.describe}`,
			);
		}
		return 0;
	}

	const pendingCount =
		(needBuild ? 1 : 0) +
		(needShim ? 1 : 0) +
		planned.filter((p) => !p.current).length;
	if (pendingCount === 0) {
		ensureState(undefined, dir);
		console.log("\nEverything is already up to date.");
		return 0;
	}

	if (!values.yes && process.stdin.isTTY && !prevSetup) {
		if (!(await confirm("\nApply changes?"))) return 1;
	}

	resetBackupSession();
	if (needBuild) {
		installBuild(source, root, VERSION);
	}
	const undoList: Array<{ client: string; undo: UndoAction }> = [
		...(prevSetup?.undo ?? []),
	];
	if (needShim) {
		writeShim(node, cli, home);
		if (!undoList.some((u) => u.undo.type === "shim")) {
			undoList.push({
				client: "pookie",
				undo: { type: "shim", path: shimPath(home) },
			});
		}
	}

	const appliedCtx: SetupContext = {
		...ctx,
		skillsRoot: join(currentInstall, "skills"),
	};

	for (const d of drivers) {
		for (const action of d.plan(appliedCtx)) {
			if (isCurrent(action)) continue;
			action.apply();
			// Deduplicate identical undo keys while preserving the original `previous`.
			const existsUndo = undoList.some(
				(u) =>
					u.client === action.client &&
					u.undo.type === action.undo.type &&
					JSON.stringify("file" in u.undo ? u.undo.file : "") ===
						JSON.stringify("file" in action.undo ? action.undo.file : "") &&
					JSON.stringify("path" in u.undo ? u.undo.path : "") ===
						JSON.stringify("path" in action.undo ? action.undo.path : "") &&
					JSON.stringify("event" in u.undo ? u.undo.event : "") ===
						JSON.stringify("event" in action.undo ? action.undo.event : "") &&
					JSON.stringify("key" in u.undo ? u.undo.key : "") ===
						JSON.stringify("key" in action.undo ? action.undo.key : ""),
			);
			if (!existsUndo) {
				undoList.push({ client: action.client, undo: action.undo });
			}
		}
	}

	saveSetupState(
		{
			version: VERSION,
			installDir: currentInstall,
			undo: undoList,
		},
		setupStatePath(dir),
	);

	const initialState = ensureState(undefined, dir);
	if (!onPath(binDir(home))) {
		console.log(
			`\nNote: ${binDir(home)} is not on PATH; add it to run \`pookie\` directly.`,
		);
	}
	console.log(
		`\nSetup complete. Say hi to ${initialState.current?.name ?? "your match"} inside your agent TUI!`,
	);
	return 0;
}
