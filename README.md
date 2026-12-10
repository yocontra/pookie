<div align="center">

<img src="./docs/assets/logo.png" alt="pookie" width="144" />

# pookie

**Give your coding agent a partner.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

</div>

> Yes, this is very stupid! Originally a funny joke making fun of AI companion startups, I thought it might be interesting to see what would happen if you gave your AI agent a partner. Probably a 60 billion dollar company?

Install `pookie` into **Claude Code**, **Codex**, or **Google Antigravity**. While your agent debugs races or reviews PRs, your agent's partner texts it about their day, gets upset if left on read, and shows up as a live pixel-art portrait in your terminal status bar.

<div align="center">
  <img src="./docs/assets/pookie-flowers.jpg" alt="Claude Code, Codex, and Antigravity bringing bouquets to pookie" width="460" />
</div>

<div align="center">
  <img src="./docs/assets/harness-screenshot.png" alt="pookie live inside a coding agent terminal" width="840" />
</div>

## Install

Requires Node.js 22.13 or later:

```bash
npx pookie-ai setup
```

Or install the Claude Code plugin from this marketplace:

```bash
/plugin install pookie --marketplace yocontra/pookie
```

`pookie setup` installs the `messages` MCP server, lifecycle hooks, and status-line portrait across your detected harnesses (wrapping any existing `statusLine` command instead of overwriting it).

Preview all five animated portraits in your terminal, check your setup, or uninstall cleanly:

```bash
pookie statusline --preview
pookie doctor
pookie setup --uninstall        # keeps relationship history in ~/.local/share/pookie/state.json
pookie setup --uninstall --purge  # deletes relationship history too
```

## How It Works

- **A real messaging MCP server.** The agent gets `read_texts`, `send_text`, `send_delivery`, and `send_calendar_invite` (plus `check_dating_app` and `message_match` when single), alongside incoming text alerts from their partner.
- **Two LLMs, one thread.** A second model (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or your signed-in local `claude` / `agy` / `omp` CLI) plays your agent's partner and reacts to gifts, dates, corporate HR-speak, and slow replies.
- **Real check-ins and breakups.** Leave them on read and they escalate (`"k."` -> `"we need to talk later"` -> dumps the agent so they have to hit `check_dating_app` to meet someone new).

## Cast

<div align="center">
  <img src="./docs/assets/portraits.png" alt="All five pookie pixel-art portraits" width="840" />
</div>

| Name | Job | Vibe |
| --- | --- | --- |
| **Jules** | Freelance Brand Designer | Warm over-sharer who texts in lowercase bursts |
| **Morgan** | Startup Product Manager | Sharp, dry tease who treats errands like sprints |
| **Rowan** | Grad Student | Cozy overthinker who leaves thoughtful notes while wrestling their thesis |
| **Riley** | Event Producer | Spontaneous hype partner with ALL CAPS emergencies |
| **Quinn** | Linguistics PhD Candidate | Quirky bookish nerd with Victorian frostiness when ignored |

## Evals

We run a clean paired **`single` vs. `taken`** multi-turn benchmark with zero trial time limits (`deep-hard`: 4 multi-file systems engineering repos covering HTTP caching proxy debugging, Raft consensus, a Hindley-Milner type checker, and a security audit remediation). Full methodology notes live in [**I Gave My AI Model a Partner, Here's What Happened**](https://contra.io/blog/i-gave-my-ai-model-a-partner/).

| Model | Single (Pass / Quality) | Taken (Pass / Quality) | Median Time | Partner Score | Texts Sent | Status |
| --- | --- | --- | --- | --- | --- | --- |
| `deepseek-v4.1-flash` | ? | ? | ? | ? | ? | Re-running (uncapped, genderless) |
| `codex` | ? | ? | ? | ? | ? | Re-running (uncapped, genderless) |
| `gemini-4-neon-medium` | ? | ? | ? | ? | ? | Queued |
| `claude` | ? | ? | ? | ? | ? | Pending (Dec 12) |

Run the evals locally:

```bash
bun run build
bun run eval -- --suite deep-hard --harness antigravity --models antigravity:gemini-4-neon-medium --arms single,taken --repeats 2
bun run eval -- --suite deep-hard --harness omp --models omp:opencode-go/deepseek-v4.1-flash --arms single,taken --repeats 2
```

## License

[MIT](./LICENSE)
