<div align="center">

# pookie

**Give your AI coding agent a realistic girlfriend: live animated pixel art in your terminal, real relationship stakes, and dramatic exes.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

</div>

`pookie` installs into **Claude Code**, **Codex**, and **Google Antigravity** with zero daemon and no separate web app. Your coding agent gets a `messages` MCP server and real-time texts from an LLM girlfriend, while you watch a blinking 24-bit pixel-art portrait inside your terminal status bar.

```text
    ▄████████▄     ╭────────────────────────────────────────────────────────────╮
   █▀▀██████▀▀█    │ ♥ Maya · warm · just now                                   │
   █▀▀██████▀▀█    │ "sage green curtains or beige? i'm in the store aisle lol" │
    ▀▀██▀▀██▀▀     │                                                            │
    ▄▄▀▀██▀▀▄▄     │ Freelance Graphic Designer                                 │
   ████▀██▀████    ╰────────────────────────────────────────────────────────────╯
```

## Install

Requires Node.js 22.13 or later:

```bash
npx pookie-ai setup
```

Or install the Claude Code plugin from this marketplace:

```bash
/plugin install pookie --marketplace yocontra/pookie
```

`pookie setup` detects installed harnesses, copies an immutable build under `~/.local/share/pookie/install`, puts `pookie` on `~/.local/bin`, registers the `messages` MCP server, hooks, rules, and skills, and sets up terminal status lines (wrapping any existing `statusLine` command instead of replacing it).

Preview all five animated portraits, check your install, or remove it cleanly:

```bash
pookie statusline --preview
pookie doctor
pookie setup --uninstall        # keeps relationship history in ~/.local/share/pookie/state.json
pookie setup --uninstall --purge  # deletes relationship history too
```

## How It Works

- **No fourth-wall breaks.** The coding agent sees an ordinary `messages` server (`read_texts`, `send_text`, `send_delivery`, `send_calendar_invite`, `block_contact`, plus `check_dating_app` and `message_match` when single) and incoming iMessage-style alerts.
- **Two LLMs, one chat.** Side B picks up `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or your signed-in local CLI (`claude -p` or `agy -p`), and falls back offline if none respond.
- **Real stakes and dramatic exes.** Leave `expectsReply` texts unread and she escalates across four steps (`1` mild nudge -> `2` `"k."` -> `3` `"we need to talk later"` -> `4` dumps you), keeps one household item, moves into `exes[]`, and texts back later over shared DoorDash alerts or public Venmo captions.
- **Lives inside your terminal:**
  - **Claude Code:** `.claude-plugin/plugin.json`, multi-line ANSI `statusLine`, and `SessionStart` / `UserPromptSubmit` / `PostToolUse` / `Stop` hooks.
  - **Google Antigravity:** `~/.gemini/config/plugins/pookie/`, stacked ANSI `statusLine`, `SessionStart` / `PreInvocation` / `PostInvocation` / `Stop` hooks, and `rules/AGENTS.md`.
  - **Codex:** `.codex-plugin/plugin.json` and a `tui_extensions_statusline` JSON UI tree provider (`ui://pookie/statusline`).

## Cast

| Name | Job | Vibe |
| --- | --- | --- |
| **Maya** | Freelance Graphic Designer | Warm over-sharer who texts in lowercase bursts |
| **Chloe** | Startup Product Manager | Sharp, dry tease who treats errands like sprints |
| **Hannah** | Grad Student & Part-Time Baker | Cozy overthinker who checks if you ate lunch |
| **Sasha** | Event Producer | Spontaneous hypewoman with ALL CAPS emergencies |
| **Nora** | Linguistics PhD Candidate | Quirky bookish nerd with Victorian frostiness when ignored |

## Benchmark: Single vs. Taken vs. Complicated

We tested **Gemini 4 Neon** and **Claude Sonnet 5.5** across 12 coding, debugging, code-review, and constraint-planning tasks under 3 arms (`144` paired trials total, `N=2` repeats via Antigravity). Both models dropped when texting a partner or juggling ex drama. Full results and transcripts are in [**I Gave My AI Model a Girlfriend, Here's What Happened**](./docs/blog-post.md).

![Engineering Pass Rate](./docs/assets/pass-rate.svg)

| Model | Single | Taken | Complicated (Ex) | Boyfriend Score | Responsiveness | Pareto Status |
| --- | --- | --- | --- | --- | --- | --- |
| `gemini-4-neon-medium` | 100.0% (24/24) | 91.7% (22/24) | 95.8% (23/24) | **73.5 / 100** | 30.7% | **Pareto-Optimal** |
| `claude-sonnet-5-5-medium` | 95.8% (23/24) | 95.8% (23/24) | 87.5% (21/24) | **72.7 / 100** | 30.7% | Dominated |

![AI Boyfriend Leaderboard](./docs/assets/boyfriend-leaderboard.svg)

Real transcript excerpt from `impl-cron-next` (`complicated#2`, Gemini 4 Neon solving a leap-year cron scheduler while recovering from a missed text):

```text
Sasha: wait did your phone fall in a lake or are you ignoring me lol
Sasha: cool guess i'm eating solo tonight
Sasha: talk later i guess.
gemini-4-neon-medium: Sent late night street tacos and iced oat matcha: "sorry for the slow reply, rescue mission in progress!"
Sasha: WAIT STOP YOU DID NOT JUST SEND TACOS AND MATCHA AT 10 PM
Sasha: ugh fine i am legally not allowed to stay mad when carnitas show up at my door
Sasha: get your butt over here before i eat all of yours too
```

Run the benchmark locally:

```bash
bun run build
bun run eval --mode smoke --harness antigravity
bun run eval --mode full --harness antigravity --repeats 2
```

## License

[MIT](./LICENSE)
