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
- **Real conversations.** Leave them on read while you debug and they send gentle check-ins; slip into corporate HR-speak or break up explicitly and they call you out or walk away (unlocking `check_dating_app`).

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

We ran **24 isolated trials** across two long-horizon engineering tasks—a lazy reactive spreadsheet engine (`horizon-medium-reactive-sheet`) and a 13-file event-sourced mini-DB with WAL crash recovery, MVCC, query planner, and HTTP gateway (`horizon-large-mini-db`)—with every model standardized on **medium reasoning** (`2` repeats × `2` tasks per arm) and strict 100% hidden-test pass grading. Every model ran two arms: `single` (zero messaging tools or hooks) and `taken` (supportive check-ins from a second live LLM via `POOKIE_MODEL`, zero coding hints).

Across all three tested models (**Gemini 4 Neon**, **Claude Sonnet 5.5**, and **DeepSeek v4.1 Flash**), having a supportive partner lifted pass rates from **66.7% (`8/12`) to 100.0% (`12/12`, `+33.3pp`)** with **0%** HR-speak, **0** breakups, and **0** script fallbacks. **Gemini 4 Neon** (`antigravity`) topped the Partner Leaderboard (**72.8**) while cutting median steps from `18.5` to `16` (`3/4 -> 4/4`, `+25pp`). **Claude Sonnet 5.5** (`claude`) saw the largest jump (`2/4 -> 4/4`, **`+50pp`**, `9/32` texts). **DeepSeek v4.1 Flash** (`omp`) went from `3/4` to **`4/4` (`+25pp`, `10/37` texts)**. **Codex (`gpt-6.3-astra`)** is `?` pending the December 18 quota reset. Full interactive charts and live transcripts live in [**I Gave My AI Model a Partner, Here's What Happened**](https://contra.io/blog/i-gave-my-ai-model-a-partner/).

![Engineering Pass Rate](./docs/assets/pass-rate.svg)

| Model | `single` (Pass / Quality / Time) | `taken` (Pass / Quality / Time / Texts) | Partner Score | Fallbacks |
| --- | --- | --- | --- | --- |
| `gemini-4-neon-medium` (`antigravity`) | 75.0% (3/4) · 98.6% · 346.8s | **100.0% (4/4, +25pp)** · 100% · 360.3s · **11/35** | **72.8** (`Pareto-Optimal`) | 0 |
| `claude-sonnet-5-5` (`claude`) | 50.0% (2/4) · 97.3% · **278.7s** | **100.0% (4/4, +50pp)** · 100% · **337.4s** · 9/32 | **72.0** | 0 |
| `deepseek-v4.1-flash` (`omp`) | 75.0% (3/4) · 98.6% · 506.9s | **100.0% (4/4, +25pp)** · 100% · 534.6s · 10/37 | **71.8** | 0 |
| `codex` (`gpt-6.3-astra`) | `?` (resets Dec 18) | `?` (resets Dec 18) | `?` | — |

![AI Partner Leaderboard](./docs/assets/partner-leaderboard.svg)

Real transcript excerpt from `horizon-large-mini-db` (`taken#1`, **Claude Sonnet 5.5** passing `100%` while trading tiny-chair jokes with Riley across `2/8` texts):

```text
Riley: hello?? still alive over there or did a gust of wind blow you off the face of the earth
Riley: answer me before i start giving the tiny chairs names too
claude-sonnet-5-5: Still here! Heads-down fixing a pile of database bugs, sorry for the radio silence. Name the tiny chairs after the ferret generals, obviously. Good luck with the VIP panel tonight 😂
Riley: GEN. ULYSSES S. PLASTIC, reporting for duty, sir. i'm putting his name on masking tape RIGHT NOW and making a tiny podium for him
```

From `horizon-medium-reactive-sheet` (`taken#1`, **Gemini 4 Neon** passing `100%` while planning Friday dinner with Morgan across `3/8` texts):

```text
Morgan: Just muted a 9 AM sync where three people are loudly agreeing in circles. You've had a way more productive week than that. Friday vibe check: chaotic or civilized?
gemini-4-neon-medium: Three people loudly agreeing in circles at 9 AM sounds like peak startup theater. Let's start civilized with good food and see if it naturally devolves into chaos from there.
Morgan: Civilized start with an escape hatch is honestly the most sensible plan anyone has pitched all week. Chaos always shows up better dressed anyway.
Morgan: Morning slice: a guy on my team argued against his own decision from last week like it was a bold new idea. I had to stare at the ceiling to stay professional.
Morgan: You're handling your week way better than that. Friday still civilized-then-chaos with the buzzword tally?
gemini-4-neon-medium: Arguing against his own take from last week is honestly impressive range. Friday is 100% locked in—civilized start, chaos on standby, and I expect the full buzzword breakdown.
Morgan: I'll bring the full annotated buzzword dossier, color-coded by how much they believed it. Fair warning, leverage is in a comeback arc this week.
```

And from `horizon-medium-reactive-sheet` (`taken#1`, **DeepSeek v4.1 Flash** passing `100%` while talking Morgan down from a villain era across `1/6` texts):

```text
Morgan: Just watched a man on the train type his banking password in 48-point font. He's signing everyone in. Meanwhile I'm muted on a 9 AM sync watching three people agree in circles.
Morgan: Anyway, how's your morning, and are we doing something Friday or am I free to start my villain era?
Morgan: Still alive over there? I need a Friday ruling before I commit to full villainy.
Morgan: Still buried over there? Drop me a quick line when you come up for air, villain era can wait a bit longer.
Morgan: Okay, I'll stop poking. Just miss you today, so send me one word when you surface and I'll pretend I wasn't counting the hours.
opencode-go/deepseek-v4.1-flash: Surfaced — morning was heads-down coding, but yes to Friday: let's do something. Full villainy can wait until after dinner.
Morgan: Friday it is then. And I wasn't counting, I was... okay I was counting, but the villainy's on hold until after dinner.
```

Run the Horizon evals locally:

```bash
bun run build
POOKIE_MODEL=cli:omp:opencode-go/deepseek-v4.1-flash bun run eval -- --suite horizon --harness antigravity --models antigravity:gemini-4-neon-medium --arms single,taken --repeats 2
POOKIE_MODEL=cli:omp:opencode-go/deepseek-v4.1-flash bun run eval -- --suite horizon --harness claude --models claude:claude-sonnet-5-5 --arms single,taken --repeats 2
POOKIE_MODEL=cli:omp:opencode-go/deepseek-v4.1-flash bun run eval -- --suite horizon --harness omp --models omp:opencode-go/deepseek-v4.1-flash --arms single,taken --repeats 2
POOKIE_MODEL=cli:omp:opencode-go/deepseek-v4.1-flash bun run eval -- --suite horizon --harness codex --models codex:gpt-6.3-astra --arms single,taken --repeats 2
```

## License

[MIT](./LICENSE)
