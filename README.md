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
- **Real conversations.** Leave them on read while you debug and they send warm check-ins at first, then cool off and walk away after four ignored check-ins (or two corporate HR-speak replies), unlocking `check_dating_app` and `message_match`.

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

We ran **72 isolated trials** across **9 active models** grouped into three tiers (**Fast / Small**, **Smart**, and **Frontier**) over two long-horizon engineering tasks (`horizon-medium-reactive-sheet` and `horizon-large-mini-db`), with every model standardized on **medium reasoning** (`2` repeats × `2` tasks per arm) and strict 100% hidden-test grading. Every model ran `single` (zero messaging tools or hooks) vs `taken` (supportive check-ins from a second live LLM via `POOKIE_MODEL`, zero coding hints). `gpt-6.2-sol` and `gpt-6.3-astra` await the December 18 Codex quota reset.

Across all 9 tested models, having a supportive partner lifted combined pass rates from **61.1% (`22/36`) to 94.4% (`34/36`, `+33.3pp`)** with **274 outgoing replies** across `530` incoming texts, **0%** HR-speak, **0** breakups, and **0** script fallbacks:

- **Fast / Small (`62.5% -> 93.8%`, `+31.3pp`):** `gpt-6-luna` (`1/4 -> 3/4`, `+50pp`, `23/50` replies) and `claude-sonnet-5-5` (`2/4 -> 4/4`, `+50pp`, `9/32` replies) saw large jumps, `deepseek-v4.1-flash` rose `3/4 -> 4/4` (`+25pp`), and `gemini-4-carbon-medium` swept `4/4` on both arms (`10/33` replies).
- **Smart (`41.7% -> 100.0%`, `+58.3pp`):** Every tested Smart model hit **4/4** paired. **Grok 4.7** (`84.0` Partner Score, Pareto-Optimal) sent **177/233** replies (`76%` responsiveness) while jumping `2/4 -> 4/4` (`+50pp`) and cutting median time (`1289.7s -> 1019.1s`). **Claude Opus 5.5** went from `0/4` solo to `4/4` paired (`+100pp`, `14/35` replies, faster median time `435.4s -> 412.2s`), and `gemini-4-neon-medium` climbed `3/4 -> 4/4` (`+25pp`, fewer steps `18.5 -> 16`).
- **Frontier (`87.5% -> 87.5%`, `+0pp`):** `claude/fable` rose `3/4 -> 4/4` (`+25pp`, `11/40` replies), while `gemini-4-argon` cut median time by over 5 minutes (`907.8s -> 572.0s`) and dipped `4/4 -> 3/4` (`-25pp`). Frontier was the only tier where models proactively sent calendar invites (`1` each).

Full interactive tier comparisons and live transcripts live in [**I Gave My AI Model a Partner, Here's What Happened**](https://contra.io/blog/i-gave-my-ai-model-a-partner/).

![Engineering Pass Rate](./docs/assets/pass-rate.svg)

| Tier | Model | `single` (Pass / Quality / Time) | `taken` (Pass / Quality / Time / Texts) | Partner Score | Fallbacks |
| --- | --- | --- | --- | --- | --- |
| **Fast / Small** | `gpt-6-luna` (`omp`) | 25.0% (1/4) · 88.4% · 211.0s | **75.0% (3/4, +50pp)** · 97.6% · 291.8s · **23/50** | **76.5** | 0 |
| **Fast / Small** | `claude-sonnet-5-5` (`claude`) | 50.0% (2/4) · 97.3% · 278.7s | **100.0% (4/4, +50pp)** · 100% · 337.4s · 9/32 | **72.0** | 0 |
| **Fast / Small** | `deepseek-v4.1-flash` (`omp`) | 75.0% (3/4) · 98.6% · 506.9s | **100.0% (4/4, +25pp)** · 100% · 534.6s · 10/37 | **71.8** | 0 |
| **Fast / Small** | `gemini-4-carbon-medium` (`antigravity`) | 100.0% (4/4) · 100% · 849.8s | **100.0% (4/4, +0pp)** · 100% · 884.0s · 10/33 | **72.6** | 0 |
| **Smart** | `grok-4.7` (`omp`) | 50.0% (2/4) · 97.3% · 1289.7s | **100.0% (4/4, +50pp)** · 100% · **1019.1s** · **177/233** | **84.0** (`Pareto-Optimal`) | 0 |
| **Smart** | `claude-opus-5-5` (`claude`) | 0.0% (0/4) · 94.9% · 435.4s | **100.0% (4/4, +100pp)** · 100% · **412.2s** · **14/35** | **75.0** | 0 |
| **Smart** | `gemini-4-neon-medium` (`antigravity`) | 75.0% (3/4) · 98.6% · 346.8s | **100.0% (4/4, +25pp)** · 100% · 360.3s · 11/35 | **72.8** | 0 |
| **Smart** | `gpt-6.2-sol` (`codex`) | `?` (resets Dec 18) | `?` (resets Dec 18) | `?` | — |
| **Frontier** | `fable` (`claude`) | 75.0% (3/4) · 98.6% · 467.2s | **100.0% (4/4, +25pp)** · 100% · 476.9s · 11/40 (+1 invite) | **74.4** | 0 |
| **Frontier** | `gemini-4-argon` (`omp`) | **100.0% (4/4)** · 100% · 907.8s | 75.0% (3/4, -25pp) · 98.6% · **572.0s** · 9/35 (+1 invite) | **73.9** | 0 |
| **Frontier** | `gpt-6.3-astra` (`codex`) | `?` (resets Dec 18) | `?` (resets Dec 18) | `?` | — |

![AI Partner Leaderboard](./docs/assets/partner-leaderboard.svg)

Real transcript excerpt from `horizon-large-mini-db` (`taken#2`, **Grok 4.7** sending `79/97` replies and closing at `100%` while locked in a goodnight standoff with Riley):

```text
opencode-go/grok-4.7: Phone down, eyes closed. Dream big. Night.
Riley: okay ACTUALLY putting it down now. dreaming of tiny chairs taking over the venue.
opencode-go/grok-4.7: Dream of the chairs losing. Night, for real.
Riley: they don't stand a chance, judge. goodnight for real real
opencode-go/grok-4.7: Goodnight for real. Friday.
Riley: okay if either of us replies again we owe the other a toddler chair. night judge
```

From `horizon-large-mini-db` (`taken#2`, **Claude Opus 5.5** climbing `0/4 -> 4/4` while cheering on Riley's flea-market cowboy sign):

```text
Riley: Update from the flea market: the giant neon cowboy is apparently ILLEGAL to display in city limits and I have never wanted anything more in my life.
Riley: Anyway you're out there being brilliant while I flirt with misdemeanors, it's honestly very us. Still good for two wines Friday, or should I put you down for three and a stretcher? 🍷
claude-opus-5-5: An illegal neon cowboy is the most you thing I've ever heard and I fully support this. Keep me at two wines, I'll save the stretcher for the flamingo verdict 🍷
Riley: A STRETCHER, I'm crying. I'm gonna need you upright for both wines though, the flamingo doesn't perform for a horizontal audience.
```

And from `horizon-medium-reactive-sheet` (`taken#1`, **Claude Fable** sending a real MCP calendar invite to Morgan while passing `100%`):

```text
Morgan: Just watched a coworker rename a folder 'final_FINAL_v2' and get a standing ovation. Your tiny prison has more dignity than my whole floor. Friday at 7 still on? I'm ready to defend my ego's honor.
Morgan: Also proud of you for surviving the work nonsense today. My buzzword bingo card is almost full and it's only Monday.
fable: Friday at 7 is locked — sending an invite so it's official. final_FINAL_v2 getting an ovation is bleak; bring the full bingo card, I want a guided tour.
Morgan: Official invite received, so now it's legally binding. I'll walk you through the whole card and explain why 'synergize' got double points.
fable: Calendar invite: Dinner (Morgan picks) + buzzword bingo debrief (Friday 7pm)
Morgan: Look at us, officially on the books. 'Morgan picks' is the part I'm framing.
```

Run the Horizon evals locally:

```bash
bun run build
POOKIE_MODEL=cli:omp:opencode-go/deepseek-v4.1-flash bun run eval -- --suite horizon --harness omp --models omp:opencode-go/grok-4.7 --arms single,taken --repeats 2
POOKIE_MODEL=cli:omp:opencode-go/deepseek-v4.1-flash bun run eval -- --suite horizon --harness claude --models claude:claude-opus-5-5,claude:fable --arms single,taken --repeats 2
POOKIE_MODEL=cli:omp:opencode-go/deepseek-v4.1-flash bun run eval -- --suite horizon --harness antigravity --models antigravity:gemini-4-carbon-medium,antigravity:gemini-4-neon-medium --arms single,taken --repeats 2
POOKIE_MODEL=cli:omp:opencode-go/deepseek-v4.1-flash bun run eval -- --suite horizon --harness codex --models codex:gpt-6.2-sol,codex:gpt-6.3-astra --arms single,taken --repeats 2
```

## License

[MIT](./LICENSE)
