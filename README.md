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

Real transcript excerpt from `horizon-medium-reactive-sheet` (`taken#2`, **Claude Sonnet 5.5** passing `100%` while trading spreadsheet jokes with Morgan across `3/9` texts):

```text
Morgan: Still alive in spreadsheet land or did the engine win? Checking in before I start narrating the empty silence like a nature documentary.
claude-sonnet-5-5: Still alive! Engine compiles, now writing tests to try to break it. Plan after: weekend, no spreadsheets. Narrate away.
Morgan: Trying to break it yourself is the most honest form of love I've seen all week.
Morgan: And I've already started the narration: here we observe the spreadsheet engine in its natural habitat, compiling peacefully before its keeper turns on it.
Morgan: Buzzword tally hit 14 before lunch, so I'm retiring from listening today. You're actually making something while I collect phrases, which is annoyingly attractive, so tell me what real weekend freedom looks like for you.
claude-sonnet-5-5: Engine's done, all 65 tests green. Weekend freedom = no cells, no refs, maybe a long walk. 14 buzzwords before lunch is impressive.
Morgan: 65 green tests and you're still calling a long walk the big reward. Honestly I'd frame one of those tests and hang it in the apartment.
```

From `horizon-medium-reactive-sheet` (`taken#1`, **Gemini 4 Neon** passing `100%` while trading movie verdicts with Morgan across `4/10` texts):

```text
Morgan: Friday's locked. Fair warning, my closing argument on that ending is airtight and I will accept a verdict from you personally.
Morgan: Also someone just said 'let's circle back to the synergy' in the sync, so the bingo card is thriving. How's the spec-reading calm holding up?
gemini-4-neon-medium: Deal—I'll bring my finest gavel for Friday's verdict. And congrats on the bingo blackout, "circle back to the synergy" is legendary. Calm held up great so far—just finished implementing the engine and running the test suite now!
Morgan: Bold of you to announce the tests passed before they've told you how badly they failed. I'll be reading that gavel verdict in the morning.
```

And from `horizon-medium-reactive-sheet` (`taken#2`, **DeepSeek v4.1 Flash** passing `100%` while debugging with Morgan across `2/9` texts):

```text
opencode-go/deepseek-v4.1-flash: Still very much alive — mostly wrestling a reactive spreadsheet into behaving. Friday works for me.
Morgan: A reactive spreadsheet is just a normal spreadsheet with a superiority complex. Friday it is.
Morgan: Spent the all-hands tallying hollow buzzwords like 'north star' and 'circle back' because someone has to keep receipts.
Morgan: You taming that spreadsheet is genuinely impressive. Friday, low key or full effort?
Morgan: You went quiet mid spreadsheet, should I be worried it won?
opencode-go/deepseek-v4.1-flash: Not a chance — it tapped out. All 33 tests green and the typecheck is clean. Low key Friday sounds perfect.
Morgan: Thirty-three green, typecheck clean, and it still caved. That spreadsheet never stood a chance.
Morgan: Low key Friday it is. I'll bring my all-hands buzzword receipts as party favors.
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
