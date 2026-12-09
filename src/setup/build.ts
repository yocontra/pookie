import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readlinkSync,
	renameSync,
	rmSync,
	symlinkSync,
	utimesSync,
} from "node:fs";
import { join } from "node:path";
import { dirFingerprint } from "./fingerprint.ts";

const ENTRIES = [
	"package.json",
	"dist",
	"skills",
	"plugin",
	".claude-plugin",
	".codex-plugin",
	"README.md",
	"LICENSE",
];

const present = (source: string) =>
	ENTRIES.filter((name) => existsSync(join(source, name)));

export function buildIsCurrent(
	source: string,
	root: string,
	version: string,
): boolean {
	try {
		const target = readlinkSync(join(root, "current"));
		const digest = dirFingerprint(source, present(source));
		const base = `${version}-${digest}`;
		if (target !== base && !target.startsWith(`${base}-`)) return false;
		return dirFingerprint(join(root, target)) === digest;
	} catch {
		return false;
	}
}

export function installBuild(
	source: string,
	root: string,
	version: string,
): { current: string; changed: boolean } {
	if (!existsSync(join(source, "dist", "cli.js"))) {
		throw new Error(
			`No build found at ${join(source, "dist", "cli.js")}. Run \`bun run build\` first.`,
		);
	}
	mkdirSync(root, { recursive: true });
	const stage = mkdtempSync(join(root, ".setup-"));
	const current = join(root, "current");
	try {
		const copy = join(stage, "package");
		mkdirSync(copy);
		for (const name of present(source)) {
			cpSync(join(source, name), join(copy, name), {
				recursive: true,
				verbatimSymlinks: true,
			});
		}
		const digest = dirFingerprint(copy);
		const base = `${version}-${digest}`;
		let build = base;
		for (let attempt = 1; ; attempt++) {
			const target = join(root, build);
			try {
				renameSync(copy, target);
				break;
			} catch (err) {
				if (
					!["ENOTEMPTY", "EEXIST", "ENOTDIR"].includes(
						(err as NodeJS.ErrnoException).code ?? "",
					)
				) {
					throw err;
				}
			}
			if (
				lstatSync(target).isDirectory() &&
				dirFingerprint(target) === digest
			) {
				const now = new Date();
				utimesSync(target, now, now);
				break;
			}
			build = `${base}-${attempt}`;
		}

		let previous: string | undefined;
		try {
			previous = readlinkSync(current);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
		}
		const link = join(stage, "current");
		symlinkSync(build, link);
		renameSync(link, current);

		// Keep current + previous build, prune older ones.
		for (const entry of readdirSync(root)) {
			if (
				entry === "current" ||
				entry === build ||
				entry === previous ||
				entry.startsWith(".")
			) {
				continue;
			}
			rmSync(join(root, entry), { recursive: true, force: true });
		}
		return { current, changed: previous !== build };
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}
