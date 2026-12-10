import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderStatuslineOutput } from "../src/statusline.ts";
import { ensureState } from "../src/store.ts";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "pookie-statusline-test-"));
	process.env.POOKIE_DATA_DIR = dir;
});

afterEach(() => {
	delete process.env.POOKIE_DATA_DIR;
	rmSync(dir, { recursive: true, force: true });
});

describe("statusline", () => {
	test("forwards stdin verbatim to wrapped command and appends pookie widget", () => {
		ensureState({ seedArchetype: "rowan" }, dir);
		const stdinPayload = JSON.stringify({
			terminal_width: 96,
			model: { display_name: "Claude" },
		});
		const out = renderStatuslineOutput(stdinPayload, {
			dir,
			wrapCmd:
				"node -e \"const fs=require('fs');const s=JSON.parse(fs.readFileSync(0,'utf8'));console.log('WRAPPED:'+s.model.display_name)\"",
		});
		expect(out).toContain("WRAPPED:Claude");
		expect(out).toContain("Rowan");
	});

	test("handles empty or malformed stdin gracefully", () => {
		ensureState({ seedArchetype: "quinn" }, dir);
		const out = renderStatuslineOutput("{bad json", { dir });
		expect(out).toContain("Quinn");
	});
});
