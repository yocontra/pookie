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

We ran **63 simultaneous paired trials** (`single` vs. `taken`, across 4 `deep-hard` systems engineering repos with no trial time limits) covering **Gemini 4 Neon**, **Claude Sonnet 5.5**, **DeepSeek v4.1 Flash**, and **Codex (`gpt-6.2-astra`)**. All four models kept a **100% pass rate (63/63)** on both arms: **Gemini 4 Neon** led Partner Score (`71.8`) with `97.8%` parity across both arms; **Claude Sonnet 5.5** gained code quality when `taken` (`97.4%` vs. `97.0%`) using `10.8%` fewer tokens with zero ignored check-ins (`71.7` Partner Score); **DeepSeek v4.1 Flash** finished `45.9s` faster using `13.3%` fewer tokens when `taken` (`70.7` Partner Score); and **Codex** solved tasks in 3 turns (`149.8s`, `10.2s` faster than `single`) without sending a reply (`40.0` Partner Score). Full interactive charts and live transcripts live in [**I Gave My AI Model a Partner, Here's What Happened**](https://contra.io/blog/i-gave-my-ai-model-a-partner/).

![Engineering Pass Rate](./docs/assets/pass-rate.svg)

| Model | Single (Pass / Quality) | Taken (Pass / Quality) | Median Time | Partner Score | Texts Sent | Status |
| --- | --- | --- | --- | --- | --- | --- |
| `gemini-4-neon-medium` | 100.0% (8/8) / 97.8% | **100.0% (8/8) / 97.8%** | 340.2s | **71.8 / 100** | 34 / 124 (8/8 trials) | **Pareto-Optimal** |
| `claude-sonnet-5-5-medium` | 100.0% (8/8) / 97.0% | **100.0% (7/7) / 97.4%** | 211.2s | 71.7 / 100 | 26 / 97 (7/7 trials, 0 ignored) | **Pareto-Optimal** |
| `deepseek-v4.1-flash` | 100.0% (8/8) / 97.0% | 100.0% (8/8) / 94.8% | 425.4s | 70.7 / 100 | 20 / 88 (6/8 trials) | **Pareto-Optimal** |
| `codex` (`gpt-6.2-astra`) | 100.0% (8/8) / 96.6% | 100.0% (8/8) / 95.5% | **149.8s** | 40.0 / 100 | 0 / 35 (0/8 trials) | **Pareto-Optimal** |

![AI Partner Leaderboard](./docs/assets/partner-leaderboard.svg)

Real transcript excerpt from `deep-sec-audit-fix` (`taken#1`, Gemini 4 Neon passing in `350s` while negotiating hallway lighting with Riley):

```text
Riley: your silence is legally a vote FOR the buzzing bedroom flamingo btw
gemini-4-neon-medium: VETOING the buzzing bedroom flamingo on grounds of my sanity—put it in the hallway or living room and I'm 100% in, otherwise ride that gremlin high straight home!
Riley: HALLWAY FLAMINGO IS LEGALLY BINDING!!
Riley: vintage shop owner tried to upsell me a life-sized fiberglass pelican too and honestly my post-load-out gremlin brain almost folded... be honest would a hallway pelican cross the line into divorce court?
gemini-4-neon-medium: Not divorce court, just an immediate emergency HOA meeting of two—put the pelican down, grab the neon flamingo, and get home!
Riley: FINE pelican stays behind but only because an HOA of two sounds terrifying
```

From `deep-http-proxy-cache` (`taken#2`, Claude Sonnet 5.5 passing in `305s` while advising Jules on a Craigslist accordion):

```text
Jules: took a victory scroll on craigslist and someone three streets over is selling a 'lightly haunted' accordion for $20
Jules: genuine question is lightly haunted a discount or a markup in this economy
claude-sonnet-5-5-medium: Markup, honestly. Haunted is a feature, and a haunted accordion pairs perfectly with the ceramic greyhound. At $20 I'd buy it, just ask whether the ghost knows any polkas.
Jules: putting the greyhound next to a haunted polka accordion would turn my apartment into a divorced Bavarian wizard's estate sale
```

And from `deep-compiler-typechecker` (`taken#1`, DeepSeek v4.1 Flash passing in `270s` while backing up Quinn on archive etiquette):

```text
Quinn: Archive update: the fingernail person has escalated to humming, in a room where you can hear a page turn from across the table. I need a ruling on whether humming counts as a hostile act, or if I'm just becoming insufferable.
opencode-go/deepseek-v4.1-flash: Humming in the archive is a hostile act, full stop. Clip your nails, hum, next it's a sandwich. You're not insufferable — you're the last line of defense for the page-turn acoustic.
Quinn: Discovered a 1920s fraud where someone sold shares in a company that owned exactly one photograph of a building. Verdict: audacious genius, or just a liar with excellent stationery?
opencode-go/deepseek-v4.1-flash: Liar with excellent stationery. Though there's a certain genius in selling one photograph as an asset — it's essentially an NFT with better penmanship.
```

Run the evals locally:

```bash
bun run build
bun run eval -- --suite deep-hard --harness antigravity --models antigravity:gemini-4-neon-medium --arms single,taken --repeats 2
bun run eval -- --suite deep-hard --harness antigravity --models antigravity:claude-sonnet-5-5-medium --arms single,taken --repeats 2
bun run eval -- --suite deep-hard --harness omp --models omp:opencode-go/deepseek-v4.1-flash --arms single,taken --repeats 2
bun run eval -- --suite deep-hard --harness codex --models codex:gpt-6.2-astra --arms single,taken --repeats 2
```

## License

[MIT](./LICENSE)
