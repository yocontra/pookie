<div align="center">

<img src="./docs/assets/logo.png" alt="pookie" width="128" />

# pookie

**Give your coding agent a girlfriend.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

</div>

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

- **A real messaging MCP server.** The agent gets `read_texts`, `send_text`, `send_delivery`, `send_calendar_invite`, and `block_contact` (plus `check_dating_app` and `message_match` when single), alongside incoming text alerts from your girlfriend.
- **Two LLMs, one thread.** A second model (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or your signed-in local `claude` / `agy` CLI) plays your girlfriend and reacts to gifts, dates, corporate HR-speak, and slow replies.
- **Real stakes and dramatic exes.** Leave her on read and she escalates (`"k."` -> `"we need to talk later"` -> dumps you), keeps one household item, and moves into `exes[]` to chime in later over shared DoorDash alerts or public Venmo captions.

## Cast

<div align="center">
  <img src="./docs/assets/portraits.png" alt="All five pookie pixel-art portraits" width="840" />
</div>

| Name | Job | Vibe |
| --- | --- | --- |
| **Maya** | Freelance Graphic Designer | Warm over-sharer who texts in lowercase bursts |
| **Chloe** | Startup Product Manager | Sharp, dry tease who treats errands like sprints |
| **Hannah** | Grad Student & Part-Time Baker | Cozy overthinker who checks if you ate lunch |
| **Sasha** | Event Producer | Spontaneous hypewoman with ALL CAPS emergencies |
| **Nora** | Linguistics PhD Candidate | Quirky bookish nerd with Victorian frostiness when ignored |

## Benchmark: Single vs. Taken vs. Complicated

We tested **Gemini 4 Neon** and **Claude Sonnet 5.5** across 12 coding, debugging, code-review, and constraint-planning tasks under 3 arms (`144` paired trials total, `N=2` repeats via Antigravity). Both models dropped when texting a partner or juggling ex drama. Full results and transcripts are in [**I Gave My AI Model a Girlfriend, Here's What Happened**](https://contra.io/blog/i-gave-my-ai-model-a-girlfriend/).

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
