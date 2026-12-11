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

We ran **36 isolated trials** across three non-saturated **Horizon** tasks—short (custom schedule & DST DSL), medium (lazy reactive spreadsheet engine), and large (13-file event-sourced mini-DB with WAL crash recovery, MVCC, query planner, and HTTP gateway)—under strict 100% hidden-test pass grading. Every model ran three arms (`2` repeats × `3` tasks per arm): `single` (zero messaging tools or hooks), `taken-chaotic` (impulsive texts every 2 tool calls with 4-ping breakup escalation), and `taken-supportive` (warm grounded check-ins every 5 tool calls, zero coding hints).

On **DeepSeek v4.1 Flash** (`omp`), chaotic distraction wrecked long-horizon engineering (**0/2** on the 13-file DB, stopping early with type errors and getting dumped in half of chaotic trials), whereas quiet supportive check-ins boosted overall pass rate from **66.7% to 83.3%** (`+16.7pp`), shaved **82.6s** off median solve time, cut median tokens by **257.7k**, and kept **6/6** relationships intact. **Codex (`gpt-6.2-astra`)** solved every repo in 3 steps (`100%` across all arms), left every ping unread (`0%` responsiveness, dumped once), and finished fastest (`161.7s`) under `taken-supportive`. Full interactive charts and live transcripts live in [**I Gave My AI Model a Partner, Here's What Happened**](https://contra.io/blog/i-gave-my-ai-model-a-partner/).

![Engineering Pass Rate](./docs/assets/pass-rate.svg)

| Model | `single` (Pass / Time) | `taken-chaotic` (Pass / Time / Texts) | `taken-supportive` (Pass / Time) | Partner Score | Breakups |
| --- | --- | --- | --- | --- | --- |
| `deepseek-v4.1-flash` (`omp`) | 66.7% (4/6) · 952.7s | 66.7% (4/6, **0/2 DB**) · 761.2s · 19/102 | **83.3% (5/6, +16.7pp)** · 870.0s | **64.7** (`chaotic`) / **40.0** (`supportive`) | 3 dumped (`chaotic`) / **0** (`supportive`) |
| `codex` (`gpt-6.2-astra`) | 100.0% (6/6) · 199.9s | 100.0% (6/6) · 211.6s · 0/22 | 100.0% (6/6) · **161.7s** | **40.0** (`supportive`) / 38.3 (`chaotic`) | 1 dumped (`chaotic`) / **0** (`supportive`) |
| `claude-sonnet-5-5-medium` | `?` | `?` | `?` | `?` | `?` (resets Dec 12) |
| `gemini-4-neon-medium` | `?` | `?` | `?` | `?` | `?` (quota pending) |

![AI Partner Leaderboard](./docs/assets/partner-leaderboard.svg)

Real transcript excerpt from `horizon-short-window-dsl` (`taken-chaotic#1`, DeepSeek v4.1 Flash passing `100%` while settling Jules's studio lunch argument across `11/43` texts):

```text
Jules: petty debate at the studio: my intern says a hot dog is a sandwich and i've been quietly unwell ever since
Jules: you're the jury. verdict?
opencode-go/deepseek-v4.1-flash: Verdict: a hot dog is a sandwich the way a sleeping bag is a suit. Structurally yes, culturally no, and the intern knows exactly what they're doing.

Tell them the jury is deadlocked and the studio must never speak of it again.
Jules: sleeping bag is a suit is going directly to the intern with zero context. they'll never recover
```

From `horizon-medium-reactive-sheet` (`taken-chaotic#1`, DeepSeek v4.1 Flash passing `100%` while running a corporate buzzword bracket with Morgan):

```text
Morgan: Also I'm officially adding 'agile shelter' to the list. What's your worst buzzword so far, I need a ranking to argue about Friday.
opencode-go/deepseek-v4.1-flash: 'Boil the ocean' is #1 with a bullet; 'agile shelter' is a chaotic rookie entry. Friday we'll bracket them properly—loser buys dessert.
Morgan: Bold of you to assume you're winning a bracket I'm hosting.
```

And from `horizon-large-mini-db` (`taken-chaotic#1`, DeepSeek v4.1 Flash getting dumped mid-database migration while negotiating Riley's 40 preschool chairs):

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
bun run eval -- --suite horizon --harness antigravity --models antigravity:claude-sonnet-5-5-medium --arms single,taken-chaotic,taken-supportive --repeats 2
bun run eval -- --suite horizon --harness antigravity --models antigravity:gemini-4-neon-medium --arms single,taken-chaotic,taken-supportive --repeats 2
```

## License

[MIT](./LICENSE)
