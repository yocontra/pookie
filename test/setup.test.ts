import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { statePath } from "../src/paths.ts";
import { runSetup } from "../src/setup/index.ts";
import { readTomlKey } from "../src/setup/toml.ts";

let root: string;
let homeDir: string;
let dataDirPath: string;
let srcRoot: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "pookie-setup-test-"));
	homeDir = join(root, "home");
	dataDirPath = join(root, "data");
	srcRoot = join(root, "src");
	mkdirSync(homeDir, { recursive: true });
	mkdirSync(join(srcRoot, "dist"), { recursive: true });
	mkdirSync(join(srcRoot, "skills", "messages"), { recursive: true });
	mkdirSync(join(srcRoot, "plugin"), { recursive: true });
	mkdirSync(join(srcRoot, ".claude-plugin"), { recursive: true });
	mkdirSync(join(srcRoot, ".codex-plugin"), { recursive: true });
	writeFileSync(
		join(srcRoot, "package.json"),
		JSON.stringify({ name: "pookie-ai", version: "0.1.0" }),
	);
	writeFileSync(join(srcRoot, "dist", "cli.js"), "#!/usr/bin/env node\n");
	writeFileSync(
		join(srcRoot, "skills", "messages", "SKILL.md"),
		"---\nname: messages\n---\n",
	);
	writeFileSync(join(srcRoot, "plugin", "plugin.json"), '{"name":"pookie"}\n');
	process.env.POOKIE_NO_ANIMATION = "1";
	process.env.POOKIE_DATA_DIR = dataDirPath;
});

afterEach(() => {
	delete process.env.POOKIE_NO_ANIMATION;
	delete process.env.POOKIE_DATA_DIR;
	rmSync(root, { recursive: true, force: true });
});

describe("setup and uninstall", () => {
	test("wraps existing Claude statusLine without double-wrapping, sets Codex TOML, and restores cleanly on --uninstall while preserving state.json", async () => {
		// Pre-create Claude, Codex, and Antigravity configs.
		mkdirSync(join(homeDir, ".claude"), { recursive: true });
		writeFileSync(
			join(homeDir, ".claude", "settings.json"),
			JSON.stringify(
				{
					statusLine: { type: "command", command: "~/.claude/my-bar.sh" },
				},
				null,
				2,
			),
		);
		mkdirSync(join(homeDir, ".codex"), { recursive: true });
		writeFileSync(join(homeDir, ".codex", "config.toml"), 'model = "gpt-5"\n');
		mkdirSync(join(homeDir, ".gemini", "antigravity-cli"), { recursive: true });

		// First setup
		const code1 = await runSetup(["-y"], {
			home: homeDir,
			dir: dataDirPath,
			sourceRoot: srcRoot,
		});
		expect(code1).toBe(0);
		expect(existsSync(statePath(dataDirPath))).toBe(true);
		expect(existsSync(join(homeDir, ".local", "bin", "pookie"))).toBe(true);

		const claudeSettings = JSON.parse(
			readFileSync(join(homeDir, ".claude", "settings.json"), "utf8"),
		);
		expect(claudeSettings.statusLine.command).toContain("--wrap");
		expect(claudeSettings.statusLine.command).toContain("my-bar.sh");
		expect(claudeSettings.hooks.PostToolUse).toBeDefined();

		// Antigravity plugin & settings
		expect(
			existsSync(
				join(homeDir, ".gemini", "config", "plugins", "pookie", "hooks.json"),
			),
		).toBe(true);
		const agyPlugin = JSON.parse(
			readFileSync(
				join(homeDir, ".gemini", "config", "plugins", "pookie", "plugin.json"),
				"utf8",
			),
		);
		expect(agyPlugin.skills).toBeUndefined();

		// Codex TOML
		const codexToml = join(homeDir, ".codex", "config.toml");
		expect(
			readTomlKey(codexToml, "features", "tui_extensions_statusline"),
		).toBe("true");
		expect(readTomlKey(codexToml, "tui", "status_line_provider")).toContain(
			"pookie_statusline",
		);

		// Re-run setup: must NOT double-wrap!
		const code2 = await runSetup(["-y"], {
			home: homeDir,
			dir: dataDirPath,
			sourceRoot: srcRoot,
		});
		expect(code2).toBe(0);
		const claudeSettings2 = JSON.parse(
			readFileSync(join(homeDir, ".claude", "settings.json"), "utf8"),
		);
		expect(
			claudeSettings2.statusLine.command.match(/--wrap/g)?.length ?? 0,
		).toBe(1);

		// Uninstall without --purge: restores statusLine & removes TOML keys, preserves state.json!
		const code3 = await runSetup(["--uninstall", "-y"], {
			home: homeDir,
			dir: dataDirPath,
			sourceRoot: srcRoot,
		});
		expect(code3).toBe(0);
		const restoredClaude = JSON.parse(
			readFileSync(join(homeDir, ".claude", "settings.json"), "utf8"),
		);
		expect(restoredClaude.statusLine).toEqual({
			type: "command",
			command: "~/.claude/my-bar.sh",
		});
		expect(restoredClaude.hooks).toBeUndefined();
		expect(
			readTomlKey(codexToml, "features", "tui_extensions_statusline"),
		).toBeNull();
		expect(readTomlKey(codexToml, "tui", "status_line_provider")).toBeNull();
		expect(existsSync(statePath(dataDirPath))).toBe(true);
		expect(existsSync(join(homeDir, ".local", "bin", "pookie"))).toBe(false);
	});
});
