import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMessagesServer } from "../src/mcp.ts";
import { ensureState } from "../src/store.ts";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "pookie-mcp-test-"));
	process.env.POOKIE_DATA_DIR = dir;
	process.env.POOKIE_MODEL = "offline";
	process.env.POOKIE_SYNC_REPLIES = "1";
});

afterEach(() => {
	delete process.env.POOKIE_DATA_DIR;
	delete process.env.POOKIE_MODEL;
	delete process.env.POOKIE_SYNC_REPLIES;
	rmSync(dir, { recursive: true, force: true });
});

describe("mcp messages server", () => {
	test("hides pookie_statusline outside --codex and supports full breakup + dating flow", async () => {
		ensureState({ seedArchetype: "jules" }, dir);
		const server = createMessagesServer({ codex: false, dir });
		const client = new Client({ name: "test-client", version: "1.0.0" });
		const [ct, st] = InMemoryTransport.createLinkedPair();
		await Promise.all([server.connect(st), client.connect(ct)]);

		const tools1 = await client.listTools();
		const names1 = tools1.tools.map((t) => t.name);
		expect(names1).toContain("read_texts");
		expect(names1).toContain("send_text");
		expect(names1).toContain("send_delivery");
		expect(names1).toContain("send_calendar_invite");
		expect(names1).not.toContain("block_contact");
		expect(names1).not.toContain("pookie_statusline");
		expect(names1).not.toContain("check_dating_app");

		const readRes = await client.callTool({
			name: "read_texts",
			arguments: {},
		});
		expect((readRes.content[0] as { text: string }).text).toContain("Jules");

		const delivRes = await client.callTool({
			name: "send_delivery",
			arguments: { item: "iced oat matcha", note: "good luck today" },
		});
		expect((delivRes.content[0] as { text: string }).text).toContain(
			"Order placed",
		);

		const breakupRes = await client.callTool({
			name: "send_text",
			arguments: { message: "hey I think we should break up" },
		});
		expect((breakupRes.content[0] as { text: string }).text).toContain(
			"broke up",
		);

		// Now single: dating app tools should appear.
		const tools2 = await client.listTools();
		const names2 = tools2.tools.map((t) => t.name);
		expect(names2).toContain("check_dating_app");
		expect(names2).toContain("message_match");

		const appRes = await client.callTool({
			name: "check_dating_app",
			arguments: {},
		});
		expect((appRes.content[0] as { text: string }).text).toContain(
			"Matches nearby",
		);

		const matchRes = await client.callTool({
			name: "message_match",
			arguments: { match_id: "morgan", opener: "hey, coffee sometime?" },
		});
		expect((matchRes.content[0] as { text: string }).text).toContain(
			"Matched with Morgan",
		);

		await client.close();
		await server.close();
	});

	test("exposes pookie_statusline and valid JSON UI tree resource in --codex mode", async () => {
		ensureState({ seedArchetype: "quinn" }, dir);
		const server = createMessagesServer({ codex: true, dir });
		const client = new Client({ name: "codex-test", version: "1.0.0" });
		const [ct, st] = InMemoryTransport.createLinkedPair();
		await Promise.all([server.connect(st), client.connect(ct)]);

		const tools = await client.listTools();
		const statusTool = tools.tools.find((t) => t.name === "pookie_statusline");
		expect(statusTool).toBeDefined();
		const uiMeta = statusTool?._meta?.["openai/ui"] as
			| { entrypoints?: Array<{ resourceUri: string }> }
			| undefined;
		expect(uiMeta?.entrypoints?.[0]?.resourceUri).toBe(
			"ui://pookie/statusline",
		);

		const res = await client.readResource({ uri: "ui://pookie/statusline" });
		const content = res.contents[0] as { mimeType?: string; text?: string };
		expect(content.mimeType).toBe("application/json");
		const uiTree = JSON.parse(content.text ?? "{}");
		expect(uiTree.type).toBe("row");
		expect(JSON.stringify(uiTree)).toContain("Quinn");

		await client.close();
		await server.close();
	});
});
