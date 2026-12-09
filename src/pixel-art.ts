import type { ArchetypeId } from "./types.ts";

export type SpriteExpression =
	| "warm"
	| "happy"
	| "blushing"
	| "typing"
	| "side_eye"
	| "hurt"
	| "dumped"
	| "ex_drama"
	| "single";

type RGB = readonly [number, number, number];

interface Palette {
	hair: RGB;
	hairDark: RGB;
	skin: RGB;
	skinShade: RGB;
	eye: RGB;
	outfit: RGB;
	outfitAccent: RGB;
	blush: RGB;
	lip: RGB;
	glass?: RGB;
	earring?: RGB;
	hairClip?: RGB;
}

const ARCHETYPE_PALETTES: Record<ArchetypeId, Palette> = {
	maya: {
		hair: [0x6e, 0x45, 0x32],
		hairDark: [0x4a, 0x2c, 0x1e],
		skin: [0xf7, 0xce, 0xb2],
		skinShade: [0xe3, 0xb0, 0x8f],
		eye: [0x3b, 0x25, 0x1e],
		outfit: [0x7a, 0x9e, 0x82], // sage sweater
		outfitAccent: [0xa6, 0xcc, 0xad],
		blush: [0xf2, 0x8d, 0x96],
		lip: [0xd9, 0x6b, 0x78],
		hairClip: [0xf5, 0x76, 0x9c],
	},
	chloe: {
		hair: [0x2a, 0x21, 0x26],
		hairDark: [0x18, 0x12, 0x16],
		skin: [0xf5, 0xd4, 0xbe],
		skinShade: [0xdd, 0xb3, 0x99],
		eye: [0x26, 0x2d, 0x3b],
		outfit: [0x38, 0x3f, 0x54], // slate blazer
		outfitAccent: [0xed, 0xef, 0xf5], // crisp shirt V
		blush: [0xeb, 0x8b, 0x95],
		lip: [0xc4, 0x51, 0x63],
	},
	hannah: {
		hair: [0xa6, 0x4e, 0x32],
		hairDark: [0x75, 0x32, 0x1d],
		skin: [0xfc, 0xdc, 0xc7],
		skinShade: [0xe6, 0xb9, 0x9e],
		eye: [0x3c, 0x5c, 0x42],
		outfit: [0xeb, 0xdf, 0xcb], // cream sweater
		outfitAccent: [0xcf, 0x98, 0x72], // knit scarf accent
		blush: [0xf5, 0x90, 0x9a],
		lip: [0xd8, 0x6d, 0x7a],
	},
	sasha: {
		hair: [0x4a, 0x22, 0x42],
		hairDark: [0x2e, 0x13, 0x29],
		skin: [0xd9, 0x9b, 0x76],
		skinShade: [0xb8, 0x7b, 0x58],
		eye: [0x2b, 0x18, 0x1c],
		outfit: [0xd6, 0x4b, 0x72], // berry jacket
		outfitAccent: [0xf7, 0xcb, 0x5e], // brass/gold zipper & accents
		blush: [0xe3, 0x6b, 0x7d],
		lip: [0xbd, 0x3c, 0x5a],
		earring: [0xff, 0xd4, 0x52],
	},
	nora: {
		hair: [0x22, 0x24, 0x33],
		hairDark: [0x12, 0x13, 0x1c],
		skin: [0xf7, 0xd8, 0xc6],
		skinShade: [0xdf, 0xb8, 0xa3],
		eye: [0x24, 0x29, 0x36],
		outfit: [0x46, 0x48, 0x57], // charcoal turtleneck
		outfitAccent: [0x7e, 0x84, 0x9c],
		blush: [0xeb, 0x91, 0x9b],
		lip: [0xc7, 0x60, 0x6f],
		glass: [0xb8, 0xd0, 0xf0],
	},
};

const HEART: RGB = [0xff, 0x4f, 0x8b];
const HEART_SOFT: RGB = [0xff, 0x94, 0xb8];
const SHINE: RGB = [0xff, 0xff, 0xff];
const TEAR: RGB = [0x6e, 0xb8, 0xff];
const DOT_ON: RGB = [0xff, 0xe0, 0x7d];
const DOT_DIM: RGB = [0x78, 0x6f, 0x8a];
const EX_SPARK: RGB = [0xff, 0x52, 0x52];
const EMPTY_HEART: RGB = [0x6a, 0x6d, 0x82];
const CRACK_GRAY: RGB = [0x9a, 0xa0, 0xb8];

const RESET = "\x1b[0m";
const fg = ([r, g, b]: RGB) => `\x1b[38;2;${r};${g};${b}m`;
const bg = ([r, g, b]: RGB) => `\x1b[48;2;${r};${g};${b}m`;

/**
 * Compiles a 16x12 pixel grid (where `null` is transparent) into 6 terminal rows
 * of 24-bit ANSI half-blocks (`▀`, `▄`, `█`, space).
 */
export function compileHalfBlockGrid(grid: (RGB | null)[][]): string[] {
	const rows: string[] = [];
	for (let y = 0; y < grid.length; y += 2) {
		const topRow = grid[y] ?? [];
		const botRow = grid[y + 1] ?? [];
		const width = Math.max(topRow.length, botRow.length);
		let line = "";
		for (let x = 0; x < width; x++) {
			const top = topRow[x] ?? null;
			const bot = botRow[x] ?? null;
			if (!top && !bot) {
				line += " ";
			} else if (top && bot) {
				if (top[0] === bot[0] && top[1] === bot[1] && top[2] === bot[2]) {
					line += `${fg(top)}█${RESET}`;
				} else {
					line += `${fg(top)}${bg(bot)}▀${RESET}`;
				}
			} else if (top) {
				line += `${fg(top)}▀${RESET}`;
			} else if (bot) {
				line += `${fg(bot)}▄${RESET}`;
			}
		}
		rows.push(line);
	}
	return rows;
}

/**
 * Distinct 16x12 base silhouettes per archetype:
 * `.` = transparent, `H` = hair, `h` = hairDark, `S` = skin, `s` = skinShade,
 * `O` = outfit, `o` = outfitAccent, `E` = earring, `A` = hairClip
 */
const SILHOUETTES: Record<ArchetypeId, string[]> = {
	// Wavy bob + rose hair clip on left temple + soft sage sweater
	maya: [
		"....HHHHHHHH....",
		"...HHHHHhHHHH...",
		"..HAhSSSSSShHH..",
		"..HhSSSSSSSShH..",
		"..HSSSSSSSSSSH..",
		"..HhSSSSSSSShH..",
		"...hSSSSSSSSh...",
		"...hhSSSSSShh...",
		".....ssOOss.....",
		"...OOOoOOoOOO...",
		"..OOOOoOOoOOOO..",
		"..OOOOOOOOOOOO..",
	],
	// Crisp asymmetrical lob + slate blazer + white V-neck collar
	chloe: [
		"....HHHHHHHH....",
		"...HHHHHHHHHh...",
		"..HHhSSSSSShHH..",
		"..HHSSSSSSSSHH..",
		"..HhSSSSSSSShH..",
		"...SSSSSSSSSh...",
		"...hSSSSSSSSh...",
		"....SSSSSSSS....",
		".....ssOOss.....",
		"...OOooooooOO...",
		"..OOOOooooOOOO..",
		"..OOOOOooOOOOO..",
	],
	// Long warm auburn hair framing shoulders + cozy cream knit scarf
	hannah: [
		"...HHHHHHHHHH...",
		"..HHHHHHHHHHHH..",
		"..HHhSSSSSShHH..",
		".HHhSSSSSSSShHH.",
		".HhSSSSSSSSSShH.",
		".HHSSSSSSSSSSHH.",
		".HHhSSSSSSSShHH.",
		"..HhSSSSSSSShH..",
		"...Hsssooosss...",
		"..OOOooOOooOOO..",
		"..OOOoOOOOoOOO..",
		"..OOOOOOOOOOOO..",
	],
	// Voluminous curly dark-plum hair + bright gold hoop earrings + berry jacket
	sasha: [
		"..HHHHHHHHHHHH..",
		".HHHHHHHHHHHHHH.",
		".HHHhSSSSSShHHH.",
		".HHESSSSSSSSEHH.",
		".HhESSSSSSSSEhH.",
		".HHHSSSSSSSSHHH.",
		"..HhSSSSSSSShH..",
		"...hSSSSSSSSh...",
		".....ssOOss.....",
		"..OOOOoOOoOOOO..",
		"..OOOOoOOoOOOO..",
		"..OOOOOOOOOOOO..",
	],
	// High top-bun + sleek hair + round glasses + charcoal turtleneck
	nora: [
		"......HHHH......",
		".....HhHHhH.....",
		"...HHHHHHHHHH...",
		"..HHhSSSSSShHH..",
		"..HhSSSSSSSShH..",
		"..HhSSSSSSSShH..",
		"...SSSSSSSSSS...",
		"....SSSSSSSS....",
		".....oooooo.....",
		"...OOOooooOOO...",
		"..OOOOOOOOOOOO..",
		"..OOOOOOOOOOOO..",
	],
};

function makeEmptySingleGrid(): (RGB | null)[][] {
	const lines = [
		"................",
		"...HHHH..HHHH...",
		"..HHHHHHHHHHHH..",
		"..HHHHHHHHHHHH..",
		"..HHHHHHHHHHHH..",
		"...HHHHHHHHHH...",
		"....HHHHHHHH....",
		".....HHHHHH.....",
		"......HHHH......",
		".......HH.......",
		"................",
		"................",
	];
	return lines.map((row) =>
		[...row].map((ch) => (ch === "H" ? EMPTY_HEART : null)),
	);
}

export function buildPortraitGrid(
	archetypeId: ArchetypeId | null,
	expression: SpriteExpression,
	frameIndex = 0,
): (RGB | null)[][] {
	if (!archetypeId || expression === "single") {
		return makeEmptySingleGrid();
	}
	const pal = ARCHETYPE_PALETTES[archetypeId];
	const base = SILHOUETTES[archetypeId];
	const grid: (RGB | null)[][] = base.map((row) =>
		[...row].map((ch) => {
			switch (ch) {
				case "H":
					return pal.hair;
				case "h":
					return pal.hairDark;
				case "S":
					return pal.skin;
				case "s":
					return pal.skinShade;
				case "O":
					return pal.outfit;
				case "o":
					return pal.outfitAccent;
				case "E":
					return pal.earring ?? pal.hair;
				case "A":
					return pal.hairClip ?? pal.outfitAccent;
				default:
					return null;
			}
		}),
	);

	const set = (x: number, y: number, c: RGB | null) => {
		if (y >= 0 && y < grid.length && x >= 0 && x < 16) {
			grid[y]![x] = c;
		}
	};

	const phase = Math.abs(frameIndex) % 6;
	const blink = phase === 5 && expression !== "dumped" && expression !== "hurt";

	// Eyes at y=4..5, x=5..6 and x=9..10
	if (blink || expression === "happy") {
		set(5, 4, pal.eye);
		set(6, 4, pal.eye);
		set(9, 4, pal.eye);
		set(10, 4, pal.eye);
	} else if (expression === "side_eye") {
		set(5, 3, pal.hairDark);
		set(5, 4, SHINE);
		set(6, 4, pal.eye);
		set(9, 4, SHINE);
		set(10, 4, pal.eye);
	} else if (expression === "dumped" || expression === "hurt") {
		set(5, 4, pal.hairDark);
		set(6, 4, pal.eye);
		set(9, 4, pal.eye);
		set(10, 4, pal.hairDark);
	} else {
		// 2x2 eyes with upper-left specular highlight
		set(5, 4, SHINE);
		set(6, 4, pal.eye);
		set(5, 5, pal.eye);
		set(6, 5, pal.eye);
		set(9, 4, SHINE);
		set(10, 4, pal.eye);
		set(9, 5, pal.eye);
		set(10, 5, pal.eye);
	}

	// Nora's round glasses rims and nose bridge
	if (pal.glass) {
		set(4, 4, pal.glass);
		set(4, 5, pal.glass);
		set(7, 4, pal.glass);
		set(8, 4, pal.glass);
		set(11, 4, pal.glass);
		set(11, 5, pal.glass);
	}

	// Blush
	if (
		expression === "blushing" ||
		expression === "happy" ||
		expression === "warm"
	) {
		set(4, 6, pal.blush);
		set(11, 6, pal.blush);
		if (expression === "blushing") {
			set(5, 6, pal.blush);
			set(10, 6, pal.blush);
		}
	}

	// Mouth at y=6..7
	if (expression === "happy" || expression === "blushing") {
		set(6, 6, pal.lip);
		set(7, 6, pal.lip);
		set(8, 6, pal.lip);
		set(9, 6, pal.lip);
	} else if (expression === "warm" || expression === "typing") {
		set(7, 6, pal.lip);
		set(8, 6, pal.lip);
	} else if (expression === "side_eye") {
		set(7, 6, pal.skinShade);
		set(8, 6, pal.lip);
		set(9, 6, pal.lip);
	} else {
		// hurt / dumped / ex_drama
		set(7, 7, pal.lip);
		set(8, 7, pal.lip);
		set(6, 7, pal.skinShade);
	}

	// Animated particles
	if (expression === "blushing" || expression === "happy") {
		const lift = phase % 2;
		set(1, 2 - lift, HEART);
		set(2, 2 - lift, HEART);
		set(1, 3 - lift, HEART_SOFT);
		set(14, 1 + lift, HEART);
		set(13, 2 + lift, HEART_SOFT);
	} else if (expression === "typing") {
		const active = phase % 3;
		set(12, 1, active === 0 ? DOT_ON : DOT_DIM);
		set(13, 1, active === 1 ? DOT_ON : DOT_DIM);
		set(14, 1, active === 2 ? DOT_ON : DOT_DIM);
	} else if (expression === "hurt") {
		const drop = phase % 2;
		set(4, 6 + drop, TEAR);
		set(11, 6 + ((drop + 1) % 2), TEAR);
	} else if (expression === "dumped") {
		const drop = phase % 2;
		set(4, 6 + drop, TEAR);
		set(11, 6 + ((drop + 1) % 2), TEAR);
		set(1, 2, CRACK_GRAY);
		set(2, 3, CRACK_GRAY);
		set(14, 2, CRACK_GRAY);
	} else if (expression === "ex_drama") {
		if (phase % 2 === 0) {
			set(14, 1, EX_SPARK);
			set(14, 2, EX_SPARK);
			set(14, 4, EX_SPARK);
		} else {
			set(1, 1, EX_SPARK);
			set(1, 2, EX_SPARK);
			set(1, 4, EX_SPARK);
		}
	}

	return grid;
}

/**
 * Renders a 6-row x 16-col 24-bit pixel-art portrait for wide terminal panes.
 */
export function renderPixelPortrait(
	archetypeId: ArchetypeId | null,
	expression: SpriteExpression,
	frameIndex = 0,
): string[] {
	return compileHalfBlockGrid(
		buildPortraitGrid(archetypeId, expression, frameIndex),
	);
}

/**
 * Renders a compact 2-row x 4-col mini-sprite for narrow terminal panes (<72 cols).
 */
export function renderMiniSprite(
	archetypeId: ArchetypeId | null,
	expression: SpriteExpression,
	frameIndex = 0,
): string[] {
	if (!archetypeId || expression === "single") {
		const g: (RGB | null)[][] = [
			[EMPTY_HEART, null, null, EMPTY_HEART],
			[EMPTY_HEART, EMPTY_HEART, EMPTY_HEART, EMPTY_HEART],
			[null, EMPTY_HEART, EMPTY_HEART, null],
			[null, null, null, null],
		];
		return compileHalfBlockGrid(g);
	}
	const pal = ARCHETYPE_PALETTES[archetypeId];
	const blink = Math.abs(frameIndex) % 6 === 5;
	const accent =
		expression === "blushing" || expression === "happy"
			? HEART
			: expression === "ex_drama"
				? EX_SPARK
				: expression === "hurt" || expression === "dumped"
					? TEAR
					: (pal.earring ?? pal.hairClip ?? pal.outfitAccent);
	const eyePixel = pal.glass ?? pal.eye;
	const g: (RGB | null)[][] = [
		[pal.hair, pal.hair, pal.hair, pal.hair],
		[
			pal.hair,
			blink ? pal.skin : eyePixel,
			blink ? pal.skin : eyePixel,
			pal.hair,
		],
		[pal.skin, pal.lip, pal.lip, accent],
		[pal.outfit, pal.outfit, pal.outfit, pal.outfit],
	];
	return compileHalfBlockGrid(g);
}

export function renderPixelLogo(frame = 0): string[] {
	const heart = compileHalfBlockGrid([
		[null, HEART, HEART, null, HEART, HEART, null, null],
		[HEART, HEART_SOFT, HEART, HEART, HEART, HEART, HEART, null],
		[HEART, HEART, HEART, HEART, HEART, HEART, HEART, null],
		[null, HEART, HEART, HEART, HEART, HEART, null, null],
		[null, null, HEART, HEART, HEART, null, null, null],
		[null, null, null, HEART, null, null, null, null],
	]);
	const sparkle = frame % 2 === 0 ? "✦" : "✧";
	const title = `\x1b[1m\x1b[38;2;255;135;185mpookie\x1b[0m \x1b[38;2;150;155;180m${sparkle} realistic girlfriend for your coding agent\x1b[0m`;
	return [
		`  ${heart[0] ?? ""}`,
		`  ${heart[1] ?? ""}   ${title}`,
		`  ${heart[2] ?? ""}`,
	];
}
