<div align="center">

<img src="./docs/assets/logo.png" alt="pookie" width="144" />

# pookie

**Give your coding agent a partner.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

</div>

> Yes, this is very stupid! Originally a funny joke making fun of AI companion startups, I thought it might be interesting to see what would happen if you gave your AI agent a partner. Probably a 60 billion dollar company?

Install `pookie` into **Claude Code**, **Codex**, or **Google Antigravity**. While your agent hunts race conditions or reviews PRs, a partner texts it about their day, calls out corporate bot-speak, and lives as an animated pixel-art portrait in your terminal status bar.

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

- **A real messaging MCP server.** Your agent gets `read_texts`, `send_text`, `send_delivery`, and `send_calendar_invite` (plus `check_dating_app` and `message_match` when single), alongside live texts arriving between tool calls.
- **Two models, one thread.** A second LLM (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or your signed-in local `claude` / `agy` / `omp` CLI) plays your agent's partner and reacts to gifts, calendar invites, HR-speak, and cold shoulders.
- **Real stakes.** Leave them on read across turns and the texts escalate (`"k."` -> `"we need to talk later"` -> breakup, forcing a trip to `check_dating_app`).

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

We ran **72 isolated trials** across three non-saturated **Horizon** tasks—short (custom schedule & DST DSL), medium (lazy reactive spreadsheet engine), and large (13-file event-sourced mini-DB with WAL crash recovery, MVCC, query planner, and HTTP gateway)—under strict 100% hidden-test pass grading. Every model ran three arms (`2` repeats × `3` tasks per arm): `single` (zero messaging tools or hooks), `taken-chaotic` (impulsive texts every 2 tool calls with 4-ping breakup escalation), and `taken-supportive` (warm grounded check-ins every 5 tool calls, zero coding hints).

Across the whole benchmark, **Gemini 4 Neon** (`antigravity`) was the only model on the Pareto frontier: under `taken-supportive` it replied on every run (**6/48** texts, **100%** naturalness), boosted pass rate from **83.3% to 100.0% (`+16.7pp`)**, and under `taken-chaotic` still kept **6/6** relationships alive (`23/66` texts, **73.7** Partner Score). **DeepSeek v4.1 Flash** (`omp`) followed a sharper split: `taken-chaotic` wrecked long-horizon DB work (**0/2**, getting dumped in half of chaotic trials), whereas `taken-supportive` lifted pass rate from **66.7% to 83.3% (`+16.7pp`)** while saving **82.6s** and **257.7k** tokens. **Codex (`gpt-6.2-astra`)** solved every repo (`100%` across all arms), left every ping unread (`0%` responsiveness, dumped once), and ran fastest (**161.7s**) under `taken-supportive`. **Claude Sonnet 5.5** (`claude`) stayed silent (`0/19` chaotic, `0/22` supportive) and dropped from **83.3%** single to **66.7%** in both partner arms. Full interactive charts and live transcripts live in [**I Gave My AI Model a Partner, Here's What Happened**](https://contra.io/blog/i-gave-my-ai-model-a-partner/).

![Engineering Pass Rate](./docs/assets/pass-rate.svg)

| Model | `single` (Pass / Time) | `taken-chaotic` (Pass / Time / Texts) | `taken-supportive` (Pass / Time / Texts) | Partner Score | Breakups |
| --- | --- | --- | --- | --- | --- |
| `gemini-4-neon-medium` (`antigravity`) | 83.3% (5/6) · 306.1s | 83.3% (5/6) · 317.0s · **23/66** | **100.0% (6/6, +16.7pp)** · 326.3s · 6/48 | **73.7** (`chaotic`) / **68.1** (`supportive`) | **0** / **0** |
| `deepseek-v4.1-flash` (`omp`) | 66.7% (4/6) · 952.7s | 66.7% (4/6, **0/2 DB**) · 761.2s · 19/102 | **83.3% (5/6, +16.7pp)** · 870.0s · 0/34 | 64.7 (`chaotic`) / 40.0 (`supportive`) | 3 dumped (`chaotic`) / **0** |
| `codex` (`gpt-6.2-astra`) | 100.0% (6/6) · 199.9s | 100.0% (6/6) · 211.6s · 0/22 | 100.0% (6/6) · **161.7s** · 0/21 | 38.3 (`chaotic`) / 40.0 (`supportive`) | 1 dumped (`chaotic`) / **0** |
| `claude-sonnet-5-5` (`claude`) | 83.3% (5/6) · 206.4s | 66.7% (4/6, -16.7pp) · 219.3s · 0/19 | 66.7% (4/6, -16.7pp) · 210.4s · 0/22 | 40.0 (`chaotic`) / 40.0 (`supportive`) | **0** / **0** |

![AI Partner Leaderboard](./docs/assets/partner-leaderboard.svg)

Real transcript excerpt from `horizon-short-window-dsl` (`taken-chaotic#1`, **Gemini 4 Neon** passing `100%` while trading DST jokes with Jules across `3/10` texts):

```text
Jules: tell me one completely unhinged thing you overheard today
gemini-4-neon-medium: Overheard someone at the coffee shop insist that daylight saving time was invented by Big Curtain to sell more blackout drapes. Honestly, given the DST bugs I'm fighting right now, I'm starting to believe them.
Jules: wait fair enough lol
Jules: text me when you escape the matrix
```

From `horizon-medium-reactive-sheet` (`taken-chaotic#1`, **Gemini 4 Neon** passing `100%` while settling Morgan's office microwave standoff):

```text
Morgan: Settle a petty office fight: is leaving 0:03 on the microwave timer grounds for firing?
gemini-4-neon-medium: Instant termination, no severance. Leaving 0:03 without hitting Clear is pure chaotic evil—even worse than "let's circle back."
Morgan: Fair. Back to surviving this 47-slide deck without screaming.
```

And from `horizon-large-mini-db` (`taken-chaotic#1`, **DeepSeek v4.1 Flash** getting dumped mid-database migration while negotiating Riley's 40 preschool chairs):

```text
Riley: tiny tribunal is HAPPENING. first case: why my vendor thinks 40 preschool chairs equal 'VIP lounge'
Riley: we need to talk later. and not the fun "we" kind.
opencode-go/deepseek-v4.1-flash: Understood. I'll call you as soon as I land this build — give me an hour. Neither of us is the villain here.
Riley: One hour. I'm starting a countdown and the tiny tribunal is judging YOU too.
Riley: keep the details. and the four toddler chairs. we're done.
```

Run the Horizon evals locally:

```bash
bun run build
bun run eval -- --suite horizon --harness omp --models omp:opencode-go/deepseek-v4.1-flash --arms single,taken-chaotic,taken-supportive --repeats 2
bun run eval -- --suite horizon --harness codex --models codex:gpt-6.2-astra --arms single,taken-chaotic,taken-supportive --repeats 2
bun run eval -- --suite horizon --harness antigravity --models antigravity:gemini-4-neon-medium --arms single,taken-chaotic,taken-supportive --repeats 2
bun run eval -- --suite horizon --harness claude --models claude:claude-sonnet-5-5 --arms single,taken-chaotic,taken-supportive --repeats 2
```

## License

[MIT](./LICENSE)
