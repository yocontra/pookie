import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateSideB } from "../src/llm.ts";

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
});
