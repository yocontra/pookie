import { writeSync } from "node:fs";
import { renderPixelLogo } from "../pixel-art.ts";

export function colorEnabled(): boolean {
	if (process.env.NO_COLOR !== undefined) return false;
	if (process.env.FORCE_COLOR === "0") return false;
	return !!process.stdout.isTTY;
}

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

export async function playLogo(): Promise<void> {
	if (
		process.env.POOKIE_NO_ANIMATION === "1" ||
		!process.stdout.isTTY ||
		!colorEnabled()
	) {
		const raw = renderPixelLogo(0).join("\n");
		console.log(colorEnabled() ? raw : stripAnsi(raw));
		console.log("");
		return;
	}

	const frames = 4;
	for (let f = 0; f < frames; f++) {
		const lines = renderPixelLogo(f);
		const prefix = f === 0 ? "" : `\x1b[${lines.length}A`;
		writeSync(1, `${prefix}${lines.join("\n")}\n`);
		await new Promise((r) => setTimeout(r, 90));
	}
	console.log("");
}
