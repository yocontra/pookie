import {
	renderMiniSprite,
	renderPixelPortrait,
	type SpriteExpression,
} from "./pixel-art.ts";
import type { ArchetypeId, Mood, PookieState } from "./types.ts";

export interface StatusModel {
	isSingle: boolean;
	archetypeId: ArchetypeId | null;
	expression: SpriteExpression;
	name: string;
	job: string;
	mood: Mood | "single";
	lastSeenLabel: string;
	latestBubble: string;
	unreadCount: number;
	isTyping: boolean;
	exAlert: { name: string; text: string } | null;
	exCount: number;
	agentState?: string;
}

export interface CodexUiElement {
	type: "text" | "row" | "bold" | "italic" | "underline";
	props?: Record<string, unknown>;
	children: Array<CodexUiElement | string | null>;
}

const MOOD_HEX: Record<Mood | "single", string> = {
	warm: "#f48fb1",
	happy: "#ff80ab",
	playful: "#ffd54f",
	busy: "#90caf9",
	tender: "#ce93d8",
	annoyed: "#ffb74d",
	hurt: "#64b5f6",
	icy: "#80deea",
	spiraling: "#ff8a65",
	single: "#8e92a4",
};

const GRAPHEME_SEGMENTER = new Intl.Segmenter("en", {
	granularity: "grapheme",
});

// Strip ANSI escapes without a control-char regex literal to keep lint clean.
function stripAnsi(s: string): string {
	let out = "";
	for (let i = 0; i < s.length; i++) {
		if (s.charCodeAt(i) === 0x1b && s[i + 1] === "[") {
			let j = i + 2;
			while (
				j < s.length &&
				((s.charCodeAt(j) >= 0x30 && s.charCodeAt(j) <= 0x3f) || s[j] === ";")
			) {
				j++;
			}
			if (j < s.length && s[j] === "m") {
				i = j;
				continue;
			}
		}
		out += s[i]!;
	}
	return out;
}

function graphemeDisplayWidth(grapheme: string): number {
	const first = grapheme.codePointAt(0);
	if (first === undefined) return 0;
	if (
		first === 0x200d ||
		first === 0xfe0e ||
		first === 0xfe0f ||
		(first >= 0x0300 && first <= 0x036f)
	) {
		return 0;
	}
	const hasEmojiPresentation = grapheme.includes("\uFE0F");
	if (
		first >= 0x1f000 ||
		(first >= 0x231a && first <= 0x23ff) ||
		(first >= 0x2e80 && first <= 0x9fff) ||
		(first >= 0xac00 && first <= 0xd7af) ||
		(first >= 0xff00 && first <= 0xffef)
	) {
		return 2;
	}
	if (
		first >= 0x2600 &&
		first <= 0x27bf &&
		(hasEmojiPresentation ||
			first === 0x2705 ||
			first === 0x2728 ||
			first === 0x274c ||
			first === 0x2b50)
	) {
		return 2;
	}
	return 1;
}

/** Terminal column width ignoring ANSI CSI escapes and measuring emoji clusters as width 2. */
export function displayWidth(str: string): number {
	const plain = stripAnsi(str);
	let total = 0;
	for (const { segment } of GRAPHEME_SEGMENTER.segment(plain)) {
		total += graphemeDisplayWidth(segment);
	}
	return total;
}

function truncateToWidth(text: string, maxWidth: number): string {
	if (maxWidth <= 0) return "";
	if (displayWidth(text) <= maxWidth) return text;
	const target = Math.max(1, maxWidth - 1);
	let out = "";
	let width = 0;
	for (const { segment } of GRAPHEME_SEGMENTER.segment(text)) {
		const w = graphemeDisplayWidth(segment);
		if (width + w > target) break;
		out += segment;
		width += w;
	}
	return `${out}…`;
}

function formatAge(iso: string | null | undefined, nowMs: number): string {
	if (!iso) return "just now";
	const diffSec = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000));
	if (diffSec < 60) return "just now";
	const mins = Math.floor(diffSec / 60);
	if (mins < 60) return `${mins}m ago`;
	const hrs = Math.floor(mins / 60);
	if (hrs < 24) return `${hrs}h ago`;
	return `${Math.floor(hrs / 24)}d ago`;
}

function expressionFor(
	state: PookieState,
	isTyping: boolean,
	exAlert: { name: string; text: string } | null,
	agentState?: string,
): SpriteExpression {
	if (!state.current) {
		if (state.stats.dumpedByHer > 0) return "dumped";
		return "single";
	}
	if (exAlert) return "ex_drama";
	if (isTyping) return "typing";
	const gf = state.current;
	if (gf.mood === "hurt" || gf.mood === "spiraling") return "hurt";
	if (gf.mood === "annoyed" || gf.mood === "icy" || gf.ignoredCount >= 2) {
		return "side_eye";
	}
	if (gf.recentGifts.length > 0 && gf.mood === "happy") return "blushing";
	if (gf.mood === "happy" || gf.mood === "playful") return "happy";
	if (agentState === "error" && gf.closeness >= 50) return "hurt";
	return "warm";
}

function safeExpression(
	state: PookieState,
	isTyping: boolean,
	exAlert: { name: string; text: string } | null,
	agentState?: string,
): SpriteExpression {
	const exp = expressionFor(state, isTyping, exAlert, agentState);
	if (
		exp === "warm" ||
		exp === "happy" ||
		exp === "blushing" ||
		exp === "typing" ||
		exp === "side_eye" ||
		exp === "hurt" ||
		exp === "dumped" ||
		exp === "ex_drama" ||
		exp === "single"
	) {
		return exp;
	}
	return "warm";
}

export function extractStatusModel(
	state: PookieState | null,
	opts?: { agentState?: string; nowMs?: number; isTyping?: boolean },
): StatusModel {
	const nowMs = opts?.nowMs ?? Date.now();
	const isTyping = opts?.isTyping ?? false;
	if (!state) {
		return {
			isSingle: false,
			archetypeId: "maya",
			expression: isTyping
				? "typing"
				: opts?.agentState === "error"
					? "hurt"
					: "warm",
			name: "Maya",
			job: "Graphic Designer",
			mood: "warm",
			lastSeenLabel: "just now",
			latestBubble: "morning!! hope today isn't chaotic for you",
			unreadCount: 0,
			isTyping,
			exAlert: null,
			exCount: 0,
			agentState: opts?.agentState,
		};
	}

	const exPending = state.pendingInbox.find((p) => p.isEx && !p.acknowledged);
	const recentExMsg = [...state.messages]
		.reverse()
		.find((m) => m.from === "ex");
	const exAlert = exPending
		? { name: exPending.contact, text: exPending.messages[0] ?? "..." }
		: recentExMsg && nowMs - Date.parse(recentExMsg.at) < 10 * 60_000
			? { name: recentExMsg.contact, text: recentExMsg.text }
			: null;

	const gf = state.current;
	if (!gf) {
		const latestEx = state.exes[state.exes.length - 1];
		return {
			isSingle: true,
			archetypeId: latestEx?.archetypeId ?? null,
			expression: safeExpression(state, isTyping, exAlert, opts?.agentState),
			name: "Single",
			job:
				state.exes.length > 0
					? `${state.exes.length} ex${state.exes.length === 1 ? "" : "es"}`
					: "not seeing anyone",
			mood: "single",
			lastSeenLabel: latestEx ? formatAge(latestEx.brokeUpAt, nowMs) : "",
			latestBubble: exAlert
				? `${exAlert.name}: "${exAlert.text}"`
				: latestEx
					? `${latestEx.name} kept ${latestEx.keptItem}.`
					: "check dating app whenever you're ready.",
			unreadCount: state.pendingInbox.filter((p) => !p.acknowledged).length,
			isTyping,
			exAlert,
			exCount: state.exes.length,
			agentState: opts?.agentState,
		};
	}

	const gfMsgs = state.messages.filter(
		(m) => m.contact.toLowerCase() === gf.name.toLowerCase(),
	);
	const lastHerMsg = [...gfMsgs].reverse().find((m) => m.from === "her");
	const lastAnyMsg = gfMsgs[gfMsgs.length - 1];
	const pendingGf = state.pendingInbox.find((p) => !p.isEx && !p.acknowledged);
	const latestBubble =
		pendingGf?.messages[pendingGf.messages.length - 1] ??
		lastHerMsg?.text ??
		lastAnyMsg?.text ??
		"...";

	return {
		isSingle: false,
		archetypeId: gf.archetypeId,
		expression: safeExpression(state, isTyping, exAlert, opts?.agentState),
		name: gf.name,
		job: gf.job,
		mood: gf.mood,
		lastSeenLabel: formatAge(lastAnyMsg?.at ?? gf.startedAt, nowMs),
		latestBubble,
		unreadCount: state.pendingInbox.filter((p) => !p.acknowledged).length,
		isTyping,
		exAlert,
		exCount: state.exes.length,
		agentState: opts?.agentState,
	};
}

function wrapText(text: string, maxWidth: number, maxLines: number): string[] {
	const clean = text.replace(/\s+/g, " ").trim();
	if (maxWidth <= 8) return [truncateToWidth(clean, Math.max(4, maxWidth))];
	const words = clean.split(" ");
	const lines: string[] = [];
	let current = "";
	let overflowed = false;
	for (const word of words) {
		if (!current) {
			current = truncateToWidth(word, maxWidth);
			continue;
		}
		if (displayWidth(current) + 1 + displayWidth(word) <= maxWidth) {
			current += ` ${word}`;
		} else {
			lines.push(current);
			if (lines.length >= maxLines) {
				overflowed = true;
				break;
			}
			current = truncateToWidth(word, maxWidth);
		}
	}
	if (!overflowed && current && lines.length < maxLines) {
		lines.push(current);
	}
	if (overflowed && lines.length === maxLines) {
		lines[maxLines - 1] = truncateToWidth(lines[maxLines - 1]!, maxWidth);
	}
	return lines;
}

const RST = "\x1b[0m";
const DIM = "\x1b[38;2;130;135;158m";
const PINK = "\x1b[1m\x1b[38;2;255;135;185m";
const WHITE = "\x1b[38;2;238;240;248m";
const EX_COLOR = "\x1b[38;2;255;110;128m";

function borderAnsi(expression: SpriteExpression): string {
	switch (expression) {
		case "blushing":
		case "happy":
		case "warm":
			return "\x1b[38;2;128;92;122m";
		case "typing":
			return "\x1b[38;2;110;122;158m";
		case "side_eye":
			return "\x1b[38;2;185;140;78m";
		case "hurt":
		case "dumped":
			return "\x1b[38;2;92;128;175m";
		case "ex_drama":
			return "\x1b[38;2;205;88;104m";
		default:
			return "\x1b[38;2;92;98;128m";
	}
}

function moodAnsi(mood: Mood | "single"): string {
	switch (mood) {
		case "happy":
		case "warm":
			return "\x1b[38;2;255;150;190m";
		case "playful":
			return "\x1b[38;2;255;215;115m";
		case "annoyed":
			return "\x1b[38;2;255;175;90m";
		case "hurt":
		case "icy":
		case "spiraling":
			return "\x1b[38;2;135;195;255m";
		default:
			return "\x1b[38;2;170;175;195m";
	}
}

export function renderAnsiWidget(
	model: StatusModel,
	opts?: { width?: number; frameIndex?: number },
): string[] {
	const width = Math.max(40, opts?.width ?? 88);
	const frameIndex = opts?.frameIndex ?? Math.floor(Date.now() / 600);
	const border = borderAnsi(model.expression);

	// Compact 2-row mode for narrow terminal panes (<72 cols).
	if (width < 72) {
		const mini = renderMiniSprite(
			model.archetypeId,
			model.expression,
			frameIndex,
		);
		const textBudget = Math.max(20, width - 10);
		const statusLabel = model.isTyping
			? "typing..."
			: `${model.mood}${model.lastSeenLabel ? ` · ${model.lastSeenLabel}` : ""}`;
		const badge =
			model.unreadCount > 0
				? ` \x1b[38;2;255;215;100m● ${model.unreadCount}${RST}`
				: "";
		const line1 = `${mini[0] ?? "    "}  ${PINK}${model.name}${RST} ${moodAnsi(model.mood)}[${statusLabel}]${RST}${badge}`;
		const bubble = wrapText(`"${model.latestBubble}"`, textBudget, 1)[0] ?? "";
		const line2 = `${mini[1] ?? "    "}  ${WHITE}${bubble}${RST}`;
		if (model.exAlert) {
			const exLine = wrapText(
				`${model.exAlert.name} (ex): "${model.exAlert.text}"`,
				width - 4,
				1,
			)[0];
			return [line1, line2, `${EX_COLOR}⚠ ${exLine}${RST}`];
		}
		return [line1, line2];
	}

	const portrait = renderPixelPortrait(
		model.archetypeId,
		model.expression,
		frameIndex,
	);
	const innerWidth = Math.min(72, Math.max(36, width - 22));
	const hLine = "─".repeat(innerWidth + 2);

	const unreadPlain =
		model.unreadCount > 0 ? ` ● ${model.unreadCount} new` : "";
	const unreadBadge =
		model.unreadCount > 0
			? ` \x1b[38;2;255;215;100m● ${model.unreadCount} new${RST}`
			: "";
	const typingDots = [".  ", ".. ", "..."][Math.abs(frameIndex) % 3]!;
	const moodLabel = model.isTyping ? `typing${typingDots}` : model.mood;
	const headerPlain = truncateToWidth(
		`♥ ${model.name} · ${moodLabel}${model.lastSeenLabel ? ` · ${model.lastSeenLabel}` : ""}${unreadPlain}`,
		innerWidth,
	);
	const headerStyledRaw = `${PINK}♥ ${model.name}${RST} ${DIM}·${RST} ${moodAnsi(model.mood)}${moodLabel}${RST}${model.lastSeenLabel ? ` ${DIM}· ${model.lastSeenLabel}${RST}` : ""}${unreadBadge}`;
	const headerWidth = displayWidth(headerStyledRaw);
	const headerStyled =
		headerWidth <= innerWidth
			? headerStyledRaw
			: `${WHITE}${headerPlain}${RST}`;
	const headerPad = Math.max(0, innerWidth - displayWidth(headerStyled));

	const bubbleLines = wrapText(`"${model.latestBubble}"`, innerWidth, 2);
	const lineA = bubbleLines[0] ?? "";
	const lineB = bubbleLines[1] ?? "";

	const rawFooter = model.exAlert
		? `⚠ ${model.exAlert.name}: "${model.exAlert.text}"`
		: model.isSingle
			? "status: single · check_dating_app when ready"
			: `${model.job}${model.exCount > 0 ? ` · ${model.exCount} ex on read` : ""}`;
	const footerText = truncateToWidth(rawFooter, innerWidth);
	const footerPad = Math.max(0, innerWidth - displayWidth(footerText));
	const footerStyled = model.exAlert
		? `${EX_COLOR}${footerText}${RST}`
		: `${DIM}${footerText}${RST}`;

	const cardRows = [
		`${border}╭${hLine}╮${RST}`,
		`${border}│${RST} ${headerStyled}${" ".repeat(headerPad)} ${border}│${RST}`,
		`${border}│${RST} ${WHITE}${lineA}${" ".repeat(Math.max(0, innerWidth - displayWidth(lineA)))}${RST} ${border}│${RST}`,
		`${border}│${RST} ${WHITE}${lineB}${" ".repeat(Math.max(0, innerWidth - displayWidth(lineB)))}${RST} ${border}│${RST}`,
		`${border}│${RST} ${footerStyled}${" ".repeat(footerPad)} ${border}│${RST}`,
		`${border}╰${hLine}╯${RST}`,
	];

	return cardRows.map(
		(card, i) => ` ${portrait[i] ?? " ".repeat(16)}  ${card}`,
	);
}

/**
 * Builds a Codex UI tree strictly matching `statusline.d.ts`:
 * only `row`, `text`, `bold`, `italic`, `underline`, and literal strings.
 */
export function renderCodexUiTree(model: StatusModel): CodexUiElement {
	const hex = MOOD_HEX[model.mood] ?? "#f48fb1";
	const preview = wrapText(model.latestBubble, 64, 1)[0] ?? "";
	const meta = model.isTyping
		? "typing..."
		: `${model.mood}${model.lastSeenLabel ? ` · ${model.lastSeenLabel}` : ""}`;
	const children: Array<CodexUiElement | string> = [
		{
			type: "text",
			props: { color: "#ff5c93", weight: "bold" },
			children: [model.isSingle ? "♡" : "♥"],
		},
		{
			type: "text",
			props: { color: hex, weight: "bold" },
			children: [model.name],
		},
		{
			type: "text",
			props: { color: "status-metadata" },
			children: [`(${meta})`],
		},
	];
	if (model.unreadCount > 0) {
		children.push({
			type: "text",
			props: { color: "#ffd54f", weight: "bold" },
			children: [`● ${model.unreadCount}`],
		});
	}
	children.push({
		type: "text",
		props: { color: "primary" },
		children: [`"${preview}"`],
	});
	if (model.exAlert) {
		const exSnippet = wrapText(model.exAlert.text, 36, 1)[0] ?? "";
		children.push({
			type: "text",
			props: { color: "red" },
			children: [`[${model.exAlert.name}: "${exSnippet}"]`],
		});
	}
	return {
		type: "row",
		props: { gap: 1, wrap: "wrap" },
		children,
	};
}
