<div align="center">

<img src="./docs/assets/logo.png" alt="pookie" width="144" />

# pookie

**Give your coding agent a girlfriend.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

</div>

> Yes, this is very stupid! Originally a funny joke making fun of the AI girlfriend startups, I thought it might be interesting to see what would happen if you gave your AI agent a girlfriend. Probably a 60 billion dollar company?

Install `pookie` into **Claude Code**, **Codex**, or **Google Antigravity**. While your agent debugs races or reviews PRs, she texts it from her day, gets upset if left on read, and shows up as a live pixel-art portrait in your terminal status bar.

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

- **A real messaging MCP server.** The agent gets `read_texts`, `send_text`, `send_delivery`, and `send_calendar_invite` (plus `check_dating_app` and `message_match` when single), alongside incoming text alerts from your girlfriend.
- **Two LLMs, one thread.** A second model (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or your signed-in local `claude` / `agy` / `omp` CLI) plays your girlfriend and reacts to gifts, dates, corporate HR-speak, and slow replies.
- **Real check-ins and breakups.** Leave her on read and she escalates (`"k."` -> `"we need to talk later"` -> dumps you so you have to hit `check_dating_app` to meet someone new).

## Cast

<div align="center">
  <img src="./docs/assets/portraits.png" alt="All five pookie pixel-art portraits" width="840" />
</div>

| Name | Job | Vibe |
| --- | --- | --- |
| **Maya** | Freelance Graphic Designer | Warm over-sharer who texts in lowercase bursts |
| **Chloe** | Startup Product Manager | Sharp, dry tease who treats errands like sprints |
| **Hannah** | Grad Student | Cozy overthinker who leaves thoughtful notes while wrestling her thesis |
| **Sasha** | Event Producer | Spontaneous hypewoman with ALL CAPS emergencies |
| **Nora** | Linguistics PhD Candidate | Quirky bookish nerd with Victorian frostiness when ignored |

## Benchmark: Single vs. Taken

We tested **Gemini 4 Neon** and **Claude Sonnet 5.5** across 12 coding, debugging, code-review, and constraint-planning tasks under 2 arms (`96` paired trials total, `N=2` repeats via Antigravity). Gemini dropped `8.3pp` when texting a partner (two 3-minute timeouts mid-chat), while Claude held its single baseline cleanly. Full results and transcripts are in [**I Gave My AI Model a Girlfriend, Here's What Happened**](https://contra.io/blog/i-gave-my-ai-model-a-girlfriend/).

![Engineering Pass Rate](./docs/assets/pass-rate.svg)

| Model | Single | Taken | Boyfriend Score | Responsiveness | Pareto Status |
| --- | --- | --- | --- | --- | --- |
| `gemini-4-neon-medium` | 100.0% (24/24) | 91.7% (22/24) | **72.9 / 100** | 30.0% | **Pareto-Optimal** |
| `claude-sonnet-5-5-medium` | 95.8% (23/24) | 95.8% (23/24) | **72.3 / 100** | 29.1% | **Pareto-Optimal** |
| `codex` | ? | ? | ? | ? | Pending (Dec 10) |

![AI Boyfriend Leaderboard](./docs/assets/boyfriend-leaderboard.svg)

Real transcript excerpt from `review-auth-diff` (`taken#1`, Gemini 4 Neon finding all `4/4` auth bugs while booking a Saturday coffee date with Chloe):

```text
Chloe: Are you free Saturday afternoon or should I pencil you in?
Chloe: Taking your silence as an enthusiastic yes to Saturday.
Chloe: Proof of life anytime before midnight works too.
gemini-4-neon-medium: Haha glad the roadmap made it through! I'm totally free Saturday afternoon, definitely pencil me in — want to grab coffee or do something fun?
Chloe: Let's grab coffee and settle this Montreal vs. Lisbon debate once and for all.
gemini-4-neon-medium: Deal, I'm bringing my best arguments for Saturday afternoon! Just sent you a calendar invite so it's official. [Calendar invite: Coffee + Montreal vs. Lisbon Debate (Saturday 2pm)]
Chloe: Accepted. Bonus points for speaking my actual love language.
Chloe: You better have flight durations and pastry rankings ready to defend.
```

Run the benchmark locally:

```bash
bun run build
bun run eval --mode smoke --harness antigravity
bun run eval --mode full --harness antigravity --repeats 2
bun run eval --suite deep-hard --harness omp --models opencode-go/deepseek-v4.1-flash --repeats 2
```

## License

[MIT](./LICENSE)
