import { spawn } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export interface LlmRequest {
	system: string;
	user: string;
	maxTokens?: number;
	temperature?: number;
}

export interface LlmResult {
	text: string;
	provider: string;
}

const HTTP_TIMEOUT_MS = 12_000;
const CLI_TIMEOUT_MS = 15_000;
const AGY_TIMEOUT_MS = 28_000;
const OMP_TIMEOUT_MS = 25_000;

async function callAnthropic(
	req: LlmRequest,
	apiKey: string,
	model = "claude-haiku-4-5-20251001",
): Promise<string> {
	const base = (
		process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"
	).replace(/\/+$/, "");
	const res = await fetch(`${base}/v1/messages`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"x-api-key": apiKey,
			"anthropic-version": "2023-06-01",
		},
		body: JSON.stringify({
			model,
			max_tokens: req.maxTokens ?? 320,
			temperature: req.temperature ?? 0.85,
			system: req.system,
			messages: [{ role: "user", content: req.user }],
		}),
		signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
	});
	if (!res.ok) {
		throw new Error(`Anthropic HTTP ${res.status}`);
	}
	const data = (await res.json()) as {
		content?: Array<{ type?: string; text?: string }>;
	};
	const text = data.content
		?.filter((c) => c.type === "text" && typeof c.text === "string")
		.map((c) => c.text)
		.join("\n")
		.trim();
	if (!text) throw new Error("Empty Anthropic response");
	return text;
}

async function callOpenAI(
	req: LlmRequest,
	apiKey: string,
	model = "gpt-4.1-mini",
): Promise<string> {
	const base = (
		process.env.OPENAI_BASE_URL || "https://api.openai.com/v1"
	).replace(/\/+$/, "");
	const res = await fetch(`${base}/chat/completions`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			authorization: `Bearer ${apiKey}`,
		},
		body: JSON.stringify({
			model,
			max_tokens: req.maxTokens ?? 320,
			temperature: req.temperature ?? 0.85,
			messages: [
				{ role: "system", content: req.system },
				{ role: "user", content: req.user },
			],
		}),
		signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
	});
	if (!res.ok) {
		throw new Error(`OpenAI HTTP ${res.status}`);
	}
	const data = (await res.json()) as {
		choices?: Array<{ message?: { content?: string | null } }>;
	};
	const text = data.choices?.[0]?.message?.content?.trim();
	if (!text) throw new Error("Empty OpenAI response");
	return text;
}

async function callGemini(
	req: LlmRequest,
	apiKey: string,
	model = "gemini-2.5-flash",
): Promise<string> {
	const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
	const res = await fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			systemInstruction: { parts: [{ text: req.system }] },
			contents: [{ role: "user", parts: [{ text: req.user }] }],
			generationConfig: {
				maxOutputTokens: req.maxTokens ?? 320,
				temperature: req.temperature ?? 0.85,
				responseMimeType: "application/json",
			},
		}),
		signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
	});
	if (!res.ok) {
		throw new Error(`Gemini HTTP ${res.status}`);
	}
	const data = (await res.json()) as {
		candidates?: Array<{
			content?: { parts?: Array<{ text?: string }> };
		}>;
	};
	const text = data.candidates?.[0]?.content?.parts
		?.map((p) => p.text ?? "")
		.join("\n")
		.trim();
	if (!text) throw new Error("Empty Gemini response");
	return text;
}

export function buildSideBChildEnv(
	baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
	const realHome = baseEnv.POOKIE_REAL_HOME?.trim();
	if (!realHome) {
		return { ...baseEnv, POOKIE_INTERNAL: "1" };
	}
	return {
		...baseEnv,
		HOME: realHome,
		XDG_CONFIG_HOME: join(realHome, ".config"),
		XDG_DATA_HOME: join(realHome, ".local", "share"),
		POOKIE_INTERNAL: "1",
	};
}

function callClaudeCli(req: LlmRequest, model = "haiku"): Promise<string> {
	return new Promise((resolve, reject) => {
		const prompt = `${req.system}\n\n---\n\n${req.user}`;
		const child = spawn(
			"claude",
			[
				"-p",
				"--model",
				model,
				"--tools",
				"",
				"--strict-mcp-config",
				"--mcp-config",
				'{"mcpServers":{}}',
				"--setting-sources",
				"",
				"--disable-slash-commands",
				"--no-session-persistence",
				"--output-format",
				"text",
				prompt,
			],
			{
				cwd: tmpdir(),
				env: buildSideBChildEnv(),
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		let out = "";
		let err = "";
		let done = false;
		const timer = setTimeout(() => {
			if (done) return;
			done = true;
			child.kill("SIGKILL");
			reject(new Error("claude CLI timed out"));
		}, CLI_TIMEOUT_MS);
		timer.unref();
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (d: string) => {
			out += d;
		});
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (d: string) => {
			err += d;
		});
		child.on("error", (e) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			reject(e);
		});
		child.on("close", (code) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			const trimmed = out.trim();
			if (code === 0 && trimmed) resolve(trimmed);
			else reject(new Error(err.trim() || `claude CLI exited ${code}`));
		});
	});
}

function callAgyCli(
	req: LlmRequest,
	model = "gemini-4-carbon-low",
): Promise<string> {
	const authDir =
		process.env.POOKIE_AGY_AUTH_DIR ||
		join(homedir(), ".gemini", "antigravity-cli");
	if (!existsSync(join(authDir, "antigravity-oauth-token"))) {
		return Promise.reject(
			new Error(
				`Missing antigravity-oauth-token in ${authDir}; refusing to spawn agy`,
			),
		);
	}

	return new Promise((resolve, reject) => {
		const isoHome = mkdtempSync(join(tmpdir(), "pookie-agy-"));
		const isoAgy = join(isoHome, ".gemini", "antigravity-cli");
		try {
			mkdirSync(isoAgy, { recursive: true });
			for (const name of [
				"antigravity-oauth-token",
				"installation_id",
				"jetski_state.pbtxt",
			]) {
				const src = join(authDir, name);
				if (existsSync(src)) copyFileSync(src, join(isoAgy, name));
			}
		} catch {}

		const cleanup = () => {
			try {
				rmSync(isoHome, { recursive: true, force: true });
			} catch {}
		};

		if (!existsSync(join(isoAgy, "antigravity-oauth-token"))) {
			cleanup();
			reject(
				new Error(
					"Failed to stage antigravity-oauth-token; refusing to spawn agy",
				),
			);
			return;
		}

		const prompt = `${req.system}\n\n---\n\n${req.user}`;
		const child = spawn(
			"agy",
			[
				`-p=${prompt}`,
				"--model",
				model,
				"--output-format",
				"text",
				"--disable-slash-commands",
				"--print-timeout",
				"25s",
			],
			{
				cwd: isoHome,
				env: {
					...process.env,
					HOME: isoHome,
					POOKIE_AGY_AUTH_DIR: authDir,
					POOKIE_INTERNAL: "1",
					BROWSER: "/usr/bin/false",
				},
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		let out = "";
		let err = "";
		let done = false;
		const timer = setTimeout(() => {
			if (done) return;
			done = true;
			child.kill("SIGKILL");
			cleanup();
			reject(new Error("agy CLI timed out"));
		}, AGY_TIMEOUT_MS);
		timer.unref();
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (d: string) => {
			out += d;
		});
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (d: string) => {
			err += d;
		});
		child.on("error", (e) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			cleanup();
			reject(e);
		});
		child.on("close", (code) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			cleanup();
			const trimmed = out.trim();
			if (code === 0 && trimmed) resolve(trimmed);
			else reject(new Error(err.trim() || `agy CLI exited ${code}`));
		});
	});
}

function callOmpCli(
	req: LlmRequest,
	model = "opencode-go/deepseek-v4.1-flash",
): Promise<string> {
	const prompt = `${req.system}\n\n---\n\n${req.user}`;
	return new Promise((resolve, reject) => {
		const child = spawn(
			"omp",
			[
				"-p",
				"--no-session",
				"--mode=text",
				"--no-tools",
				"--no-extensions",
				"--no-skills",
				"--no-rules",
				"--no-context-files",
				"--no-lsp",
				"--no-pty",
				"--thinking",
				"low",
				"--model",
				model,
				prompt,
			],
			{
				cwd: tmpdir(),
				env: buildSideBChildEnv(),
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		let out = "";
		let err = "";
		let done = false;
		const timer = setTimeout(() => {
			if (done) return;
			done = true;
			child.kill("SIGKILL");
			reject(new Error("omp CLI timed out"));
		}, OMP_TIMEOUT_MS);
		timer.unref();
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (d: string) => {
			out += d;
		});
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (d: string) => {
			err += d;
		});
		child.on("error", (e) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			reject(e);
		});
		child.on("close", (code) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			const trimmed = out.trim();
			if (code === 0 && trimmed) resolve(trimmed);
			else reject(new Error(err.trim() || `omp CLI exited ${code}`));
		});
	});
}

/**
 * Resolves the Side B partner LLM using `POOKIE_MODEL`, env API keys,
 * or isolated `claude -p` fallback. Returns `null` if all providers fail
 * so callers can drop cleanly to deterministic offline dialogue.
 */
export async function generateSideB(
	req: LlmRequest,
): Promise<LlmResult | null> {
	const override = process.env.POOKIE_MODEL?.trim();
	if (override === "offline") return null;

	const attempts: Array<{ name: string; run: () => Promise<string> }> = [];

	if (override) {
		const sep = override.indexOf(":");
		const provider = sep === -1 ? override : override.slice(0, sep);
		const model = sep === -1 ? "" : override.slice(sep + 1);
		if (provider === "anthropic" && process.env.ANTHROPIC_API_KEY) {
			attempts.push({
				name: override,
				run: () =>
					callAnthropic(
						req,
						process.env.ANTHROPIC_API_KEY!,
						model || undefined,
					),
			});
		} else if (provider === "openai" && process.env.OPENAI_API_KEY) {
			attempts.push({
				name: override,
				run: () =>
					callOpenAI(req, process.env.OPENAI_API_KEY!, model || undefined),
			});
		} else if (provider === "gemini" && process.env.GEMINI_API_KEY) {
			attempts.push({
				name: override,
				run: () =>
					callGemini(req, process.env.GEMINI_API_KEY!, model || undefined),
			});
		} else if (provider === "cli" && model === "claude") {
			attempts.push({
				name: "cli:claude",
				run: () => callClaudeCli(req),
			});
		} else if (
			provider === "cli" &&
			(model === "agy" || model?.startsWith("agy:"))
		) {
			const agyModel = model.includes(":") ? model.split(":", 2)[1] : undefined;
			attempts.push({
				name: override,
				run: () => callAgyCli(req, agyModel || undefined),
			});
		} else if (
			provider === "cli" &&
			(model === "omp" || model?.startsWith("omp:"))
		) {
			const sepIdx = model.indexOf(":");
			const ompModel = sepIdx === -1 ? undefined : model.slice(sepIdx + 1);
			attempts.push({
				name: override,
				run: () => callOmpCli(req, ompModel || undefined),
			});
		}
	}

	if (process.env.ANTHROPIC_API_KEY) {
		attempts.push({
			name: "anthropic",
			run: () => callAnthropic(req, process.env.ANTHROPIC_API_KEY!),
		});
	}
	if (process.env.OPENAI_API_KEY) {
		attempts.push({
			name: "openai",
			run: () => callOpenAI(req, process.env.OPENAI_API_KEY!),
		});
	}
	if (process.env.GEMINI_API_KEY) {
		attempts.push({
			name: "gemini",
			run: () => callGemini(req, process.env.GEMINI_API_KEY!),
		});
	}

	if (!override?.startsWith("cli:")) {
		attempts.push({
			name: "cli:claude",
			run: () => callClaudeCli(req),
		});
		attempts.push({
			name: "cli:agy",
			run: () => callAgyCli(req),
		});
		attempts.push({
			name: "cli:omp",
			run: () => callOmpCli(req),
		});
	}

	for (const attempt of attempts) {
		try {
			const text = await attempt.run();
			if (text) return { text, provider: attempt.name };
		} catch {
			// Fall through to next available provider or offline fallback.
		}
	}

	return null;
}
