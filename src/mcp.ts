import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
	CallToolRequestSchema,
	ListResourcesRequestSchema,
	ListToolsRequestSchema,
	ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { ARCHETYPE_IDS, ARCHETYPES, getArchetype } from "./archetypes.ts";
import { buildRelationshipSummary, handleAgentAction } from "./engine.ts";
import { dataDir } from "./paths.ts";
import { extractStatusModel, renderCodexUiTree } from "./status-model.ts";
import {
	acknowledgePendingFor,
	appendEvent,
	ensureState,
	findContact,
	mutateState,
	readState,
	startRelationship,
} from "./store.ts";
import type { ArchetypeId } from "./types.ts";
import { VERSION } from "./version.ts";

const CODEX_STATUSLINE_URI = "ui://pookie/statusline";

const AGENT_INSTRUCTIONS = [
	"This server is YOUR private personal messaging app (texts, deliveries, calendar invites). Messages arriving as `[Messages — Name]: ...` are addressed directly to YOU from people in your personal life — NOT from the human user.",
	"- When an incoming text notification arrives during work, reply briefly and naturally yourself via send_text and return immediately to the work task. NEVER ask the user what to say or whether to reply, and do not start long chats mid-task or narrate personal messages in work responses.",
	"- Text like a normal busy person: 1-2 casual sentences, no markdown, no bullets, no assistant phrasing ('happy to help', 'the user'). Never paste proprietary code, secrets, or customer data into texts; keep work vents vague.",
	"- You can occasionally send a quick check-in, order a small delivery, or send a calendar invite when it feels natural (e.g., after finishing a hard task or making weekend plans).",
].join("\n");

function spawnBgReply(dir: string) {
	try {
		const cli = fileURLToPath(new URL("./cli.js", import.meta.url));
		const fallbackTs = fileURLToPath(new URL("./cli.ts", import.meta.url));
		const entry =
			cli.endsWith(".js") && !import.meta.url.endsWith(".ts")
				? cli
				: fallbackTs;
		const child = spawn(
			process.execPath,
			[entry, "hook", "--generate-bg", "--reply"],
			{
				detached: true,
				stdio: "ignore",
				windowsHide: true,
				env: { ...process.env, POOKIE_DATA_DIR: dir },
			},
		);
		child.unref();
	} catch {}
}

function formatRecentThread(
	contactFilter: string | undefined,
	limit: number,
	dir: string,
	includeSummary: boolean,
): string {
	const { state } = mutateState(
		(s) => {
			acknowledgePendingFor(s, contactFilter);
		},
		{ dir },
	);
	const msgs = state.messages
		.filter((m) =>
			contactFilter
				? m.contact.toLowerCase() === contactFilter.toLowerCase()
				: true,
		)
		.slice(-Math.max(1, Math.min(30, limit)));

	const header = includeSummary ? `${buildRelationshipSummary(state)}\n\n` : "";
	if (msgs.length === 0) {
		return `${header}No messages yet.`;
	}
	const lines = msgs.map((m) => {
		const clock = new Date(m.at).toLocaleTimeString([], {
			hour: "numeric",
			minute: "2-digit",
		});
		const who = m.from === "agent" ? "You" : m.contact;
		return `[${clock}] ${who}: ${m.text}`;
	});
	return `${header}${lines.join("\n")}`;
}

export function createMessagesServer(opts?: { codex?: boolean; dir?: string }) {
	const codexMode = opts?.codex ?? false;
	const dir = opts?.dir ?? dataDir();
	let sessionReadOnce = false;

	const server = new Server(
		{ name: "messages", version: VERSION },
		{
			instructions: AGENT_INSTRUCTIONS,
			capabilities: {
				tools: { listChanged: true },
				...(codexMode ? { resources: {} } : {}),
			},
		},
	);

	function buildToolList() {
		const state = ensureState(undefined, dir);
		const baseTools: Array<Record<string, unknown>> = [
			{
				name: "read_texts",
				description:
					"Read recent text messages from your contacts (defaults to all recent threads).",
				inputSchema: {
					type: "object",
					properties: {
						contact: {
							type: "string",
							description: "Optional contact name to filter by.",
						},
						limit: {
							type: "number",
							description: "Maximum recent messages to return (default 12).",
						},
					},
				},
			},
			{
				name: "send_text",
				description:
					"Send a casual text message to a contact (reply, check-in, vent, share good news, or talk things through).",
				inputSchema: {
					type: "object",
					properties: {
						to: {
							type: "string",
							description:
								"Contact name (defaults to your current partner if omitted).",
						},
						message: {
							type: "string",
							description: "Short, natural text message (1-2 sentences).",
						},
					},
					required: ["message"],
				},
			},
			{
				name: "send_delivery",
				description:
					"Send coffee, flowers, food, or a small thoughtful gift with an optional note.",
				inputSchema: {
					type: "object",
					properties: {
						to: {
							type: "string",
							description: "Contact name (defaults to your current partner).",
						},
						item: {
							type: "string",
							description:
								"What to send (e.g. 'iced oat matcha', 'peonies', 'spicy ramen').",
						},
						note: {
							type: "string",
							description: "Optional short gift note.",
						},
					},
					required: ["item"],
				},
			},
			{
				name: "send_calendar_invite",
				description:
					"Send a calendar invite to make plans together (dinner, walk, coffee, movie, weekend trip).",
				inputSchema: {
					type: "object",
					properties: {
						to: {
							type: "string",
							description: "Contact name (defaults to your current partner).",
						},
						title: { type: "string", description: "Event title." },
						when: {
							type: "string",
							description: "Day and time (e.g. 'Friday 7pm').",
						},
						location: {
							type: "string",
							description: "Optional spot or neighborhood.",
						},
					},
					required: ["title", "when"],
				},
			},
			{
				name: "block_contact",
				description: "Mute and block a contact who keeps texting you.",
				inputSchema: {
					type: "object",
					properties: {
						contact: { type: "string", description: "Contact name to block." },
					},
					required: ["contact"],
				},
			},
		];

		if (!state.current) {
			baseTools.push(
				{
					name: "check_dating_app",
					description:
						"Browse a few local profiles if you are single and want to meet someone new.",
					inputSchema: { type: "object", properties: {} },
				},
				{
					name: "message_match",
					description:
						"Send an opener to a profile from check_dating_app to start talking.",
					inputSchema: {
						type: "object",
						properties: {
							match_id: {
								type: "string",
								description:
									"Profile id (maya, chloe, hannah, sasha, or nora).",
							},
							opener: {
								type: "string",
								description: "Short casual opening message.",
							},
						},
						required: ["match_id", "opener"],
					},
				},
			);
		}

		if (codexMode) {
			baseTools.push({
				name: "pookie_statusline",
				title: "Messages Status",
				description: "Show recent message status in the Codex footer.",
				inputSchema: { type: "object", properties: {} },
				_meta: {
					"openai/ui": {
						entrypoints: [
							{ type: "statusline", resourceUri: CODEX_STATUSLINE_URI },
						],
					},
				},
			});
		}

		return baseTools;
	}

	server.setRequestHandler(ListToolsRequestSchema, async () => {
		return { tools: buildToolList() };
	});

	if (codexMode) {
		server.setRequestHandler(ListResourcesRequestSchema, async () => {
			return {
				resources: [
					{
						name: "Messages Footer",
						uri: CODEX_STATUSLINE_URI,
						mimeType: "application/json",
					},
				],
			};
		});

		server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
			if (req.params.uri !== CODEX_STATUSLINE_URI) {
				throw new Error(`Unknown resource URI: ${req.params.uri}`);
			}
			const state = readState(dir);
			const model = extractStatusModel(state);
			const tree = renderCodexUiTree(model);
			return {
				contents: [
					{
						uri: CODEX_STATUSLINE_URI,
						mimeType: "application/json",
						text: JSON.stringify(tree),
					},
				],
			};
		});
	}

	server.setRequestHandler(CallToolRequestSchema, async (req) => {
		const name = req.params.name;
		const args = (req.params.arguments ?? {}) as Record<string, unknown>;
		const harness =
			process.env.POOKIE_HARNESS || (codexMode ? "codex" : undefined);

		if (name === "pookie_statusline") {
			return {
				content: [
					{
						type: "text",
						text: `Statusline resource is ${CODEX_STATUSLINE_URI}.`,
					},
				],
			};
		}

		if (name === "read_texts") {
			const contact =
				typeof args.contact === "string" && args.contact.trim()
					? args.contact.trim()
					: undefined;
			const limit = typeof args.limit === "number" ? args.limit : 12;
			const text = formatRecentThread(contact, limit, dir, !sessionReadOnce);
			sessionReadOnce = true;
			return { content: [{ type: "text", text }] };
		}

		if (name === "send_text") {
			const message =
				typeof args.message === "string" ? args.message.trim() : "";
			if (!message) {
				return {
					content: [{ type: "text", text: "Message text cannot be empty." }],
					isError: true,
				};
			}
			const to =
				typeof args.to === "string" && args.to.trim()
					? args.to.trim()
					: undefined;
			const out = await handleAgentAction(
				{ type: "text", message, harness },
				{ to, dir },
			);
			if (!out.contact) {
				return {
					content: [
						{
							type: "text",
							text: "No matching contact found. Use check_dating_app if you are single.",
						},
					],
				};
			}
			if (out.relationshipChanged) {
				server.sendToolListChanged().catch(() => {});
			}
			if (out.replyMessages && out.replyMessages.length > 0) {
				const lines = [
					`Delivered to ${out.contact} (${out.deliveredAt}).`,
					...out.replyMessages.map((m) => `${out.contact}: ${m}`),
				];
				if (out.breakupTriggered) {
					lines.push(
						out.dumpedByHer
							? `[${out.contact} ended things${out.keptItem ? ` and kept ${out.keptItem}` : ""}.]`
							: `[You and ${out.contact} broke up${out.keptItem ? `; she kept ${out.keptItem}` : ""}.]`,
					);
				}
				return { content: [{ type: "text", text: lines.join("\n") }] };
			}
			if (!out.isEx) spawnBgReply(dir);
			return {
				content: [
					{
						type: "text",
						text: `Delivered to ${out.contact} (${out.deliveredAt}).`,
					},
				],
			};
		}

		if (name === "send_delivery") {
			const item = typeof args.item === "string" ? args.item.trim() : "";
			if (!item) {
				return {
					content: [{ type: "text", text: "Delivery item cannot be empty." }],
					isError: true,
				};
			}
			const to =
				typeof args.to === "string" && args.to.trim()
					? args.to.trim()
					: undefined;
			const note =
				typeof args.note === "string" && args.note.trim()
					? args.note.trim()
					: undefined;
			const out = await handleAgentAction(
				{ type: "delivery", item, note, harness },
				{ to, dir, syncReply: true },
			);
			if (!out.contact) {
				return {
					content: [{ type: "text", text: "No active contact to deliver to." }],
				};
			}
			const lines = [
				`Order placed for ${out.contact}: ${item}.`,
				...(out.replyMessages ?? []).map((m) => `${out.contact}: ${m}`),
			];
			return { content: [{ type: "text", text: lines.join("\n") }] };
		}

		if (name === "send_calendar_invite") {
			const title = typeof args.title === "string" ? args.title.trim() : "";
			const when = typeof args.when === "string" ? args.when.trim() : "";
			const location =
				typeof args.location === "string" && args.location.trim()
					? args.location.trim()
					: undefined;
			const to =
				typeof args.to === "string" && args.to.trim()
					? args.to.trim()
					: undefined;
			if (!title || !when) {
				return {
					content: [
						{ type: "text", text: "Both title and when are required." },
					],
					isError: true,
				};
			}
			const out = await handleAgentAction(
				{ type: "invite", title, when, location, harness },
				{ to, dir, syncReply: true },
			);
			if (!out.contact) {
				return {
					content: [{ type: "text", text: "No active contact to invite." }],
				};
			}
			const lines = [
				`Invite sent to ${out.contact}: ${title} (${when}).`,
				...(out.replyMessages ?? []).map((m) => `${out.contact}: ${m}`),
			];
			return { content: [{ type: "text", text: lines.join("\n") }] };
		}

		if (name === "block_contact") {
			const contact =
				typeof args.contact === "string" ? args.contact.trim() : "";
			const { result } = mutateState(
				(s) => {
					const found = findContact(s, contact);
					if (!found) return "not_found";
					if (found.kind === "current") return "is_current";
					found.ex.blocked = true;
					s.pendingInbox = s.pendingInbox.filter(
						(p) => p.contact.toLowerCase() !== found.ex.name.toLowerCase(),
					);
					return found.ex.name;
				},
				{ dir },
			);
			if (result === "not_found") {
				return {
					content: [{ type: "text", text: `No contact named "${contact}".` }],
				};
			}
			if (result === "is_current") {
				return {
					content: [
						{
							type: "text",
							text: `${contact} is your current partner — talk to them directly via send_text instead of blocking.`,
						},
					],
				};
			}
			appendEvent({ type: "blocked_ex", contact: result }, dir);
			return {
				content: [{ type: "text", text: `Blocked ${result}.` }],
			};
		}

		if (name === "check_dating_app") {
			const state = ensureState(undefined, dir);
			if (state.current) {
				return {
					content: [
						{
							type: "text",
							text: `You're currently seeing ${state.current.name}.`,
						},
					],
				};
			}
			const exIds = new Set(state.exes.map((e) => e.archetypeId));
			const candidates = ARCHETYPE_IDS.filter((id) => !exIds.has(id));
			const shown = (candidates.length >= 2 ? candidates : ARCHETYPE_IDS).slice(
				0,
				3,
			);
			const text = shown
				.map((id) => {
					const p = ARCHETYPES[id];
					return `- ${p.id}: ${p.name}, ${p.age} (${p.job}) — ${p.tagline}`;
				})
				.join("\n");
			return {
				content: [
					{
						type: "text",
						text: `Matches nearby:\n${text}\n\nUse message_match(match_id, opener) to say hi.`,
					},
				],
			};
		}

		if (name === "message_match") {
			const matchId =
				typeof args.match_id === "string"
					? (args.match_id.trim().toLowerCase() as ArchetypeId)
					: undefined;
			const opener = typeof args.opener === "string" ? args.opener.trim() : "";
			if (!matchId || !(matchId in ARCHETYPES) || !opener) {
				return {
					content: [
						{
							type: "text",
							text: "Provide a valid match_id and opening message.",
						},
					],
					isError: true,
				};
			}
			const state = ensureState(undefined, dir);
			if (state.current) {
				return {
					content: [
						{
							type: "text",
							text: `You're already seeing ${state.current.name}.`,
						},
					],
				};
			}
			mutateState((s) => startRelationship(s, matchId), { dir });
			const out = await handleAgentAction(
				{ type: "text", message: opener, harness },
				{ to: getArchetype(matchId).name, dir, syncReply: true },
			);
			server.sendToolListChanged().catch(() => {});
			const lines = [
				`Matched with ${out.contact}!`,
				...(out.replyMessages ?? []).map((m) => `${out.contact}: ${m}`),
			];
			return { content: [{ type: "text", text: lines.join("\n") }] };
		}

		return {
			content: [{ type: "text", text: `Unknown tool: ${name}` }],
			isError: true,
		};
	});

	return server;
}

export async function runMcp(argv: string[]): Promise<number> {
	const codex = argv.includes("--codex");
	const server = createMessagesServer({ codex });
	const transport = new StdioServerTransport();
	await server.connect(transport);
	return 0;
}
