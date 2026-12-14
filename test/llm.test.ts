import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSideBChildEnv, generateSideB } from "../src/llm.ts";

let emptyAuthDir: string;

beforeEach(() => {
	emptyAuthDir = mkdtempSync(join(tmpdir(), "pookie-no-agy-auth-"));
});

afterEach(() => {
	delete process.env.POOKIE_MODEL;
	delete process.env.POOKIE_AGY_AUTH_DIR;
	rmSync(emptyAuthDir, { recursive: true, force: true });
});

describe("llm auth guards", () => {
	test("refuses to spawn agy when antigravity-oauth-token is missing", async () => {
		process.env.POOKIE_MODEL = "cli:agy:gemini-4-carbon-low";
		process.env.POOKIE_AGY_AUTH_DIR = emptyAuthDir;
		const started = Date.now();
		const res = await generateSideB({
			system: "sys",
			user: "hi",
		});
		const elapsedMs = Date.now() - started;
		expect(res).toBeNull();
		expect(elapsedMs).toBeLessThan(1000);
	});

	test("buildSideBChildEnv restores HOME and XDG paths from POOKIE_REAL_HOME", () => {
		const env = buildSideBChildEnv({
			HOME: "/tmp/sandbox-home",
			XDG_CONFIG_HOME: "/tmp/sandbox-home/.config",
			POOKIE_REAL_HOME: "/Users/alice",
		});
		expect(env.HOME).toBe("/Users/alice");
		expect(env.XDG_CONFIG_HOME).toBe("/Users/alice/.config");
		expect(env.XDG_DATA_HOME).toBe("/Users/alice/.local/share");
		expect(env.POOKIE_INTERNAL).toBe("1");
	});
});
