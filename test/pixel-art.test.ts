import { describe, expect, test } from "bun:test";
import { ARCHETYPE_IDS } from "../src/archetypes.ts";
import {
	renderMiniSprite,
	renderPixelLogo,
	renderPixelPortrait,
	type SpriteExpression,
} from "../src/pixel-art.ts";
import {
	displayWidth,
	extractStatusModel,
	renderAnsiWidget,
	renderCodexUiTree,
} from "../src/status-model.ts";
import {
	renderStatuslineOutput,
	renderStatuslinePreview,
} from "../src/statusline.ts";
import {
	createInitialState,
	enqueuePendingText,
	transitionToBreakup,
} from "../src/store.ts";

describe("pixel-art and status-model", () => {
	test("renders 6-row portrait and 2-row mini sprite for every archetype and expression", () => {
		const expressions: SpriteExpression[] = [
			"warm",
			"happy",
			"blushing",
			"typing",
			"side_eye",
			"hurt",
			"dumped",
			"ex_drama",
			"single",
		];
		for (const id of ARCHETYPE_IDS) {
			for (const exp of expressions) {
				const rows = renderPixelPortrait(id, exp, 2);
				expect(rows.length).toBe(6);
				const mini = renderMiniSprite(id, exp, 5);
				expect(mini.length).toBe(2);
			}
		}
		expect(renderPixelLogo(0).length).toBe(3);
	});

	test("renderAnsiWidget switches cleanly between wide and narrow modes", () => {
		const state = createInitialState({ seedArchetype: "chloe" });
		const model = extractStatusModel(state);
		const wide = renderAnsiWidget(model, { width: 100, frameIndex: 1 });
		expect(wide.length).toBe(6);
		const narrow = renderAnsiWidget(model, { width: 60, frameIndex: 1 });
		expect(narrow.length).toBe(2);
	});

	test("handles agentState error, emoji alignment in wide box, POOKIE_NO_ANIMATION, and preview", () => {
		const state = createInitialState({ seedArchetype: "maya" });
		enqueuePendingText(state, {
			contact: "Maya",
			isEx: false,
			messages: ["stopppp you saved dinner 😭❤️🎉"],
			expectsReply: true,
		});
		const model = extractStatusModel(state, { agentState: "error" });
		expect(model.expression).toBe("hurt");
		expect(model.unreadCount).toBe(1);

		const wide = renderAnsiWidget(model, { width: 92, frameIndex: 0 });
		const widths = wide.map((line) => displayWidth(line));
		for (const w of widths) {
			expect(w).toBe(widths[0]);
		}

		const prevEnv = process.env.POOKIE_NO_ANIMATION;
		process.env.POOKIE_NO_ANIMATION = "1";
		try {
			const out1 = renderStatuslineOutput("", { nowMs: 1_000_000 });
			const out2 = renderStatuslineOutput("", { nowMs: 1_000_600 });
			expect(out1).toBe(out2);
		} finally {
			if (prevEnv === undefined) delete process.env.POOKIE_NO_ANIMATION;
			else process.env.POOKIE_NO_ANIMATION = prevEnv;
		}

		const preview = renderStatuslinePreview();
		for (const name of ["Maya", "Chloe", "Hannah", "Sasha", "Nora"]) {
			expect(preview).toContain(name);
		}
	});

	test("renderCodexUiTree emits only valid statusline.d.ts node types, unread badge, and ex alert", () => {
		const state = createInitialState({ seedArchetype: "sasha" });
		transitionToBreakup(state, {
			reason: "Too busy",
			initiatedBy: "agent",
			keptItem: "the $35 brass duck lamp",
		});
		enqueuePendingText(state, {
			contact: "Sasha",
			isEx: true,
			messages: ["keeping the brass duck lamp btw"],
			expectsReply: false,
		});
		enqueuePendingText(state, {
			contact: "Sasha",
			isEx: true,
			messages: ["pls"],
			expectsReply: false,
		});
		state.messages.push({
			id: "m1",
			contact: "Sasha",
			from: "ex",
			text: "keeping the brass duck lamp btw",
			at: new Date().toISOString(),
			kind: "text",
		});
		const model = extractStatusModel(state);
		const tree = renderCodexUiTree(model);
		expect(tree.type).toBe("row");
		const allowed = new Set(["row", "text", "bold", "italic", "underline"]);
		for (const child of tree.children) {
			if (child && typeof child === "object") {
				expect(allowed.has(child.type)).toBe(true);
			}
		}
		const serialized = JSON.stringify(tree);
		expect(serialized).toContain("brass duck lamp");
		expect(serialized).toContain("● 2");
		expect(serialized).toContain("just now");
		expect(serialized).not.toContain("\x1b[");
	});
});
