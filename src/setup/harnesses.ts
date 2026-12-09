import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
	editJson,
	exists,
	getPath,
	readJsonc,
	runCli,
	tryCli,
	which,
} from "./files.ts";
import { dirFingerprint } from "./fingerprint.ts";
import { removeShim } from "./shim.ts";
import type { SetupState, UndoAction } from "./state.ts";
import { readTomlKey, removeTomlKey, setTomlKey } from "./toml.ts";

export interface SetupContext {
	node: string;
	installDir: string;
	cli: string;
	skillsRoot: string;
	home: string;
	previousState: SetupState | null;
}

export interface Action {
	client: "claude" | "codex" | "antigravity";
	kind: "mcp" | "hook" | "skill" | "plugin" | "setting" | "statusline";
	describe: string;
	apply: () => void;
	undo: UndoAction;
	check: () => boolean;
}

export interface HarnessSetupDriver {
	id: "claude" | "codex" | "antigravity";
	label: string;
	detect: (home: string, path?: string) => boolean;
	configured: (home: string) => boolean;
	plan: (ctx: SetupContext) => Action[];
	pluginCollision?: (home: string) => string | null;
}

const shellQuote = (s: string) =>
	/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`;

function isPookieStatusLineCmd(cmd: unknown): boolean {
	return typeof cmd === "string" && /\bpookie\b[\s\S]*\bstatusline\b/.test(cmd);
}

function extractWrappedCmd(cmd: string): string | undefined {
	const m = /--wrap\s+'((?:[^']|'\\'')*)'/.exec(cmd);
	if (m) return m[1]!.replace(/'\\''/g, "'");
	const m2 = /--wrap\s+"([^"]*)"/.exec(cmd);
	return m2?.[1];
}

function previousStatusLineUndo(
	ctx: SetupContext,
	client: string,
	file: string,
): unknown {
	const prior = ctx.previousState?.undo.find(
		(u) =>
			u.client === client &&
			u.undo.type === "json" &&
			u.undo.file === file &&
			u.undo.path.join(".") === "statusLine",
	);
	if (prior && prior.undo.type === "json") return prior.undo.previous;
	return undefined;
}

function resolveStatusLinePlan(
	ctx: SetupContext,
	client: "claude" | "antigravity",
	file: string,
	extra?: Record<string, unknown>,
): Action {
	const current = getPath(readJsonc(file), ["statusLine"]) as
		| { type?: string; command?: string }
		| undefined;

	let wrapCmd: string | undefined;
	let previous: unknown;
	if (current && isPookieStatusLineCmd(current.command)) {
		wrapCmd = extractWrappedCmd(current.command!);
		previous = previousStatusLineUndo(ctx, client, file);
	} else if (
		current &&
		typeof current.command === "string" &&
		current.command.trim()
	) {
		wrapCmd = current.command.trim();
		previous = current;
	} else {
		previous = current;
	}

	const base = `${shellQuote(ctx.node)} ${shellQuote(ctx.cli)} statusline --${client}`;
	const command = wrapCmd ? `${base} --wrap ${shellQuote(wrapCmd)}` : base;
	const desired = { type: "command", command, ...extra };

	return {
		client,
		kind: "statusline",
		describe: wrapCmd
			? `configure pixel-art statusLine (wrapping existing command) in ${file}`
			: `configure pixel-art statusLine in ${file}`,
		apply: () => editJson(file, ["statusLine"], desired),
		undo: { type: "json", file, path: ["statusLine"], previous },
		check: () =>
			isDeepStrictEqual(
				getPath(readJsonc(file, true), ["statusLine"]),
				desired,
			),
	};
}

type HookGroup = { matcher?: string; hooks?: Array<{ command?: string }> };
const CLAUDE_HOOK_MARKER = " hook --claude";

function otherClaudeHooks(file: string, event: string): HookGroup[] {
	const list = getPath(readJsonc(file), ["hooks", event]);
	return (Array.isArray(list) ? (list as HookGroup[]) : []).filter(
		(g) => !g?.hooks?.some((h) => h?.command?.includes(CLAUDE_HOOK_MARKER)),
	);
}

function addClaudeHook(
	file: string,
	event: string,
	group: HookGroup & Record<string, unknown>,
) {
	editJson(file, ["hooks", event], [...otherClaudeHooks(file, event), group]);
}

function removeClaudeHook(file: string, event: string) {
	const rest = otherClaudeHooks(file, event);
	const list = getPath(readJsonc(file), ["hooks", event]);
	if (!Array.isArray(list) || list.length === rest.length) return;
	editJson(file, ["hooks", event], rest.length ? rest : undefined);
}

function claudeHookIsCurrent(
	file: string,
	event: string,
	group: HookGroup & Record<string, unknown>,
): boolean {
	const list = getPath(readJsonc(file, true), ["hooks", event]);
	if (!Array.isArray(list)) return false;
	const ours = (list as HookGroup[]).filter((g) =>
		g?.hooks?.some((h) => h?.command?.includes(CLAUDE_HOOK_MARKER)),
	);
	return ours.length === 1 && isDeepStrictEqual(ours[0], group);
}

function skillAction(
	client: "claude" | "codex",
	destDir: string,
	ctx: SetupContext,
): Action {
	const src = join(ctx.skillsRoot, "messages");
	const dest = join(destDir, "messages");
	return {
		client,
		kind: "skill",
		describe: `install skill to ${dest}`,
		apply: () => {
			rmSync(dest, { recursive: true, force: true });
			mkdirSync(destDir, { recursive: true });
			cpSync(src, dest, { recursive: true });
		},
		undo: { type: "dir", path: dest },
		check: () =>
			existsSync(dest) &&
			lstatSync(dest).isDirectory() &&
			dirFingerprint(dest) === dirFingerprint(src),
	};
}

export const claudeDriver: HarnessSetupDriver = {
	id: "claude",
	label: "Claude Code",
	detect: (home, path) =>
		!!which("claude", path) ||
		exists(join(home, ".claude")) ||
		exists(join(home, ".claude.json")),
	configured: (home) =>
		!!getPath(readJsonc(join(home, ".claude.json")), [
			"mcpServers",
			"messages",
		]),
	pluginCollision: (home) => {
		const installed = readJsonc(
			join(home, ".claude", "plugins", "installed_plugins.json"),
		);
		if (
			installed &&
			typeof installed === "object" &&
			JSON.stringify(installed).includes('"pookie')
		) {
			return "pookie is also installed as a Claude marketplace plugin (~/.claude/plugins/installed_plugins.json); uninstall one to avoid duplicate hooks.";
		}
		return null;
	},
	plan: (ctx) => {
		const claudeJson = join(ctx.home, ".claude.json");
		const settingsJson = join(ctx.home, ".claude", "settings.json");
		const mcpEntry = {
			type: "stdio",
			command: ctx.node,
			args: [ctx.cli, "mcp"],
			env: { POOKIE_HARNESS: "claude" },
		};
		const hookCmd = `${shellQuote(ctx.node)} ${shellQuote(ctx.cli)} hook --claude`;
		const hookGroup = (withMatcher: boolean) => ({
			...(withMatcher ? { matcher: "*" } : {}),
			hooks: [{ type: "command", command: hookCmd, timeout: 5 }],
		});
		const hookEvents: Array<{ name: string; matcher: boolean }> = [
			{ name: "SessionStart", matcher: false },
			{ name: "UserPromptSubmit", matcher: false },
			{ name: "PostToolUse", matcher: true },
			{ name: "Stop", matcher: false },
		];
		const useClaudeCli = ctx.home === homedir() && !!which("claude");

		return [
			{
				client: "claude",
				kind: "mcp",
				describe: "register `messages` MCP server in Claude Code",
				apply: () => {
					if (useClaudeCli) {
						tryCli("claude", ["mcp", "remove", "messages", "--scope", "user"]);
						try {
							runCli("claude", [
								"mcp",
								"add-json",
								"messages",
								JSON.stringify(mcpEntry),
								"--scope",
								"user",
							]);
							return;
						} catch {}
					}
					editJson(claudeJson, ["mcpServers", "messages"], mcpEntry);
				},
				undo: useClaudeCli
					? {
							type: "cli",
							cmd: "claude",
							args: ["mcp", "remove", "messages", "--scope", "user"],
						}
					: {
							type: "json",
							file: claudeJson,
							path: ["mcpServers", "messages"],
						},
				check: () =>
					isDeepStrictEqual(
						getPath(readJsonc(claudeJson, true), ["mcpServers", "messages"]),
						mcpEntry,
					),
			},
			...hookEvents.map((ev) => ({
				client: "claude" as const,
				kind: "hook" as const,
				describe: `add ${ev.name} hook in ${settingsJson}`,
				apply: () =>
					addClaudeHook(settingsJson, ev.name, hookGroup(ev.matcher)),
				undo: {
					type: "hook" as const,
					file: settingsJson,
					event: ev.name,
					marker: CLAUDE_HOOK_MARKER,
				},
				check: () =>
					claudeHookIsCurrent(settingsJson, ev.name, hookGroup(ev.matcher)),
			})),
			resolveStatusLinePlan(ctx, "claude", settingsJson),
			skillAction("claude", join(ctx.home, ".claude", "skills"), ctx),
		];
	},
};

export const antigravityDriver: HarnessSetupDriver = {
	id: "antigravity",
	label: "Google Antigravity",
	detect: (home, path) =>
		!!which("agy", path) || exists(join(home, ".gemini", "antigravity-cli")),
	configured: (home) =>
		exists(join(home, ".gemini", "config", "plugins", "pookie", "plugin.json")),
	plan: (ctx) => {
		const pluginDir = join(ctx.home, ".gemini", "config", "plugins", "pookie");
		const settings = join(
			ctx.home,
			".gemini",
			"antigravity-cli",
			"settings.json",
		);
		const agyHookCmd = `exec ${shellQuote(ctx.node)} ${shellQuote(ctx.cli)} hook --antigravity`;
		const srcRulesDir = existsSync(join(ctx.installDir, "plugin", "rules"))
			? join(ctx.installDir, "plugin", "rules")
			: join(dirname(ctx.skillsRoot), "plugin", "rules");
		const srcAssetsDir = existsSync(join(ctx.installDir, "plugin", "assets"))
			? join(ctx.installDir, "plugin", "assets")
			: join(dirname(ctx.skillsRoot), "plugin", "assets");
		// Note: Antigravity native plugin.json MUST NOT declare `"skills"` (auto-discovers skills/<name>/SKILL.md).
		const pluginManifest = {
			name: "pookie",
			version: "0.1.0",
			...(existsSync(join(srcAssetsDir, "logo.svg"))
				? { logo: "assets/logo.svg" }
				: {}),
			author: { name: "Contra", url: "https://github.com/yocontra" },
			homepage: "https://github.com/yocontra/pookie",
			repository: "https://github.com/yocontra/pookie",
		};
		const mcpConfig = {
			mcpServers: {
				messages: {
					command: ctx.node,
					args: [ctx.cli, "mcp"],
					env: { POOKIE_HARNESS: "antigravity" },
				},
			},
		};
		const hooksConfig = {
			pookie: {
				SessionStart: [{ type: "command", command: agyHookCmd, timeout: 5 }],
				PreInvocation: [{ type: "command", command: agyHookCmd, timeout: 5 }],
				PostInvocation: [{ type: "command", command: agyHookCmd, timeout: 5 }],
				Stop: [{ type: "command", command: agyHookCmd, timeout: 5 }],
			},
		};
		const expectedAllow = ["mcp(messages/*)"];

		return [
			{
				client: "antigravity",
				kind: "plugin",
				describe: `install Antigravity plugin bundle to ${pluginDir}`,
				apply: () => {
					rmSync(pluginDir, { recursive: true, force: true });
					mkdirSync(join(pluginDir, "skills"), { recursive: true });
					writeFileSync(
						join(pluginDir, "plugin.json"),
						`${JSON.stringify(pluginManifest, null, 2)}\n`,
					);
					writeFileSync(
						join(pluginDir, "mcp_config.json"),
						`${JSON.stringify(mcpConfig, null, 2)}\n`,
					);
					writeFileSync(
						join(pluginDir, "hooks.json"),
						`${JSON.stringify(hooksConfig, null, 2)}\n`,
					);
					cpSync(
						join(ctx.skillsRoot, "messages"),
						join(pluginDir, "skills", "messages"),
						{ recursive: true },
					);
					if (existsSync(srcRulesDir)) {
						cpSync(srcRulesDir, join(pluginDir, "rules"), { recursive: true });
					}
					if (existsSync(srcAssetsDir)) {
						cpSync(srcAssetsDir, join(pluginDir, "assets"), {
							recursive: true,
						});
					}
				},
				undo: { type: "dir", path: pluginDir },
				check: () => {
					try {
						const rulesMatch =
							!existsSync(srcRulesDir) ||
							dirFingerprint(join(pluginDir, "rules")) ===
								dirFingerprint(srcRulesDir);
						const assetsMatch =
							!existsSync(srcAssetsDir) ||
							dirFingerprint(join(pluginDir, "assets")) ===
								dirFingerprint(srcAssetsDir);
						return (
							isDeepStrictEqual(
								readJsonc(join(pluginDir, "plugin.json"), true),
								pluginManifest,
							) &&
							isDeepStrictEqual(
								readJsonc(join(pluginDir, "mcp_config.json"), true),
								mcpConfig,
							) &&
							isDeepStrictEqual(
								readJsonc(join(pluginDir, "hooks.json"), true),
								hooksConfig,
							) &&
							dirFingerprint(join(pluginDir, "skills", "messages")) ===
								dirFingerprint(join(ctx.skillsRoot, "messages")) &&
							rulesMatch &&
							assetsMatch
						);
					} catch {
						return false;
					}
				},
			},
			{
				client: "antigravity",
				kind: "setting",
				describe: `allow mcp(messages/*) in ${settings}`,
				apply: () => {
					const cur = getPath(readJsonc(settings), ["permissions", "allow"]);
					const existing = Array.isArray(cur) ? (cur as string[]) : [];
					const next = [...existing];
					for (const item of expectedAllow) {
						if (!next.includes(item)) next.push(item);
					}
					editJson(settings, ["permissions", "allow"], next);
				},
				undo: {
					type: "json-array-items",
					file: settings,
					path: ["permissions", "allow"],
					items: expectedAllow,
				},
				check: () => {
					const cur = getPath(readJsonc(settings, true), [
						"permissions",
						"allow",
					]);
					return (
						Array.isArray(cur) &&
						expectedAllow.every((i) => (cur as unknown[]).includes(i))
					);
				},
			},
			resolveStatusLinePlan(ctx, "antigravity", settings, {
				stack_with_default: true,
			}),
		];
	},
};

export const codexDriver: HarnessSetupDriver = {
	id: "codex",
	label: "Codex",
	detect: (home, path) =>
		!!which("codex", path) || exists(join(home, ".codex")),
	configured: (home) =>
		!!readTomlKey(
			join(home, ".codex", "config.toml"),
			"mcp_servers.messages",
			"command",
		),
	plan: (ctx) => {
		const codexHome = join(ctx.home, ".codex");
		const toml = join(codexHome, "config.toml");
		const useCodexCli = ctx.home === homedir() && !!which("codex");

		const prevFeature = readTomlKey(
			toml,
			"features",
			"tui_extensions_statusline",
		);
		const prevProvider = readTomlKey(toml, "tui", "status_line_provider");
		const providerVal = '{ server = "messages", tool = "pookie_statusline" }';

		return [
			{
				client: "codex",
				kind: "mcp",
				describe: `register \`messages\` MCP server in ${toml}`,
				apply: () => {
					if (useCodexCli) {
						tryCli("codex", ["mcp", "remove", "messages"]);
						try {
							runCli("codex", [
								"mcp",
								"add",
								"messages",
								"--",
								ctx.node,
								ctx.cli,
								"mcp",
								"--codex",
							]);
							setTomlKey(
								toml,
								"mcp_servers.messages",
								"default_tools_approval_mode",
								'"approve"',
							);
							setTomlKey(
								toml,
								"mcp_servers.messages.env",
								"POOKIE_HARNESS",
								'"codex"',
							);
							return;
						} catch {}
					}
					setTomlKey(
						toml,
						"mcp_servers.messages",
						"command",
						JSON.stringify(ctx.node),
					);
					setTomlKey(
						toml,
						"mcp_servers.messages",
						"args",
						`[${JSON.stringify(ctx.cli)}, "mcp", "--codex"]`,
					);
					setTomlKey(
						toml,
						"mcp_servers.messages",
						"default_tools_approval_mode",
						'"approve"',
					);
					setTomlKey(
						toml,
						"mcp_servers.messages.env",
						"POOKIE_HARNESS",
						'"codex"',
					);
				},
				undo: useCodexCli
					? { type: "cli", cmd: "codex", args: ["mcp", "remove", "messages"] }
					: {
							type: "toml",
							file: toml,
							section: "mcp_servers.messages",
							key: "*",
							previous: null,
						},
				check: () =>
					readTomlKey(toml, "mcp_servers.messages", "command") ===
						JSON.stringify(ctx.node) &&
					readTomlKey(toml, "mcp_servers.messages", "args") ===
						`[${JSON.stringify(ctx.cli)}, "mcp", "--codex"]` &&
					readTomlKey(
						toml,
						"mcp_servers.messages",
						"default_tools_approval_mode",
					) === '"approve"',
			},
			{
				client: "codex",
				kind: "statusline",
				describe: `enable Codex tui_extensions_statusline in ${toml}`,
				apply: () =>
					setTomlKey(toml, "features", "tui_extensions_statusline", "true"),
				undo: {
					type: "toml",
					file: toml,
					section: "features",
					key: "tui_extensions_statusline",
					previous: prevFeature,
				},
				check: () =>
					readTomlKey(toml, "features", "tui_extensions_statusline") === "true",
			},
			{
				client: "codex",
				kind: "statusline",
				describe: `set status_line_provider = messages/pookie_statusline in ${toml}`,
				apply: () =>
					setTomlKey(toml, "tui", "status_line_provider", providerVal),
				undo: {
					type: "toml",
					file: toml,
					section: "tui",
					key: "status_line_provider",
					previous: prevProvider,
				},
				check: () =>
					readTomlKey(toml, "tui", "status_line_provider") === providerVal,
			},
			skillAction("codex", join(codexHome, "skills"), ctx),
		];
	},
};

export const HARNESS_DRIVERS: HarnessSetupDriver[] = [
	claudeDriver,
	codexDriver,
	antigravityDriver,
];

export function undoSetupAction(undo: UndoAction): void {
	switch (undo.type) {
		case "json":
			editJson(
				undo.file,
				undo.path,
				undo.previous !== undefined ? undo.previous : undefined,
			);
			return;
		case "json-array-items": {
			const current = getPath(readJsonc(undo.file), undo.path);
			if (!Array.isArray(current)) return;
			const drop = new Set(undo.items);
			const rest = current.filter(
				(item) => typeof item !== "string" || !drop.has(item),
			);
			editJson(undo.file, undo.path, rest.length ? rest : undefined);
			return;
		}
		case "toml":
			if (undo.key === "*") {
				for (const k of ["command", "args", "default_tools_approval_mode"]) {
					removeTomlKey(undo.file, undo.section, k);
				}
				removeTomlKey(undo.file, `${undo.section}.env`, "POOKIE_HARNESS");
			} else if (undo.previous !== undefined && undo.previous !== null) {
				setTomlKey(undo.file, undo.section, undo.key, undo.previous);
			} else {
				removeTomlKey(undo.file, undo.section, undo.key);
			}
			return;
		case "cli":
			tryCli(undo.cmd, undo.args);
			return;
		case "dir":
			rmSync(undo.path, { recursive: true, force: true });
			return;
		case "hook":
			removeClaudeHook(undo.file, undo.event);
			return;
		case "shim":
			removeShim(undo.path);
			return;
	}
}
