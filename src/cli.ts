#!/usr/bin/env node

import { VERSION } from "./version.ts";

const HELP = `pookie v${VERSION} - a realistic girlfriend for your AI coding agent

Usage:
  pookie setup [options]       Configure Claude Code, Codex, and Antigravity
  pookie doctor                Check installed plugins, shims, and configs
  pookie mcp [--codex]         Run stdio MCP server ("messages")
  pookie hook [--claude|--antigravity]
  pookie statusline [--preview] [--wrap <cmd>]
  pookie --version | --help
`;

async function main() {
	const [cmd, ...rest] = process.argv.slice(2);
	if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
		console.log(HELP);
		process.exit(0);
	}
	if (cmd === "-v" || cmd === "--version") {
		console.log(VERSION);
		process.exit(0);
	}
	switch (cmd) {
		case "statusline": {
			const { runStatusline } = await import("./statusline.ts");
			process.exitCode = await runStatusline(rest);
			break;
		}
		case "hook": {
			const { runHook } = await import("./hook.ts");
			process.exitCode = await runHook(rest);
			break;
		}
		case "mcp": {
			const { runMcp } = await import("./mcp.ts");
			process.exitCode = await runMcp(rest);
			break;
		}
		case "setup": {
			const { runSetup } = await import("./setup/index.ts");
			process.exitCode = await runSetup(rest);
			break;
		}
		case "doctor": {
			const { runDoctor } = await import("./setup/doctor.ts");
			process.exitCode = await runDoctor(rest);
			break;
		}
		default:
			console.error(
				`Unknown command: ${cmd}\nRun \`pookie --help\` for usage.`,
			);
			process.exitCode = 1;
	}
}

await main();
