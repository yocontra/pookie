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

## Evals

We run a clean paired **`single` vs. `taken`** multi-turn benchmark (`deep-hard`: 4 multi-file systems engineering repos covering HTTP caching proxy debugging, Raft consensus, a Hindley-Milner type checker, and a security audit remediation; `40` simultaneous paired trials completed so far). **Gemini 4 Neon** kept `100%` pass rate (`97.8%` -> `98.1%` quality) while replying to every single run (`40` texts sent), whereas **DeepSeek v4.1 Flash** slipped `-8.3pp` (`58.3%` -> `50.0%` pass rate, `55.1%` -> `47.8%` quality) as slow turns collided with timeouts and check-ins. **Codex** (`Dec 10`) and **Claude** (`Dec 12`) run once their quotas reset. Full methodology notes and interactive transcripts live in [**I Gave My AI Model a Girlfriend, Here's What Happened**](https://contra.io/blog/i-gave-my-ai-model-a-girlfriend/).

![Engineering Pass Rate](./docs/assets/pass-rate.svg)

| Model | Single (Pass / Quality) | Taken (Pass / Quality) | Median Time | Boyfriend Score | Texts Sent | Status |
| --- | --- | --- | --- | --- | --- | --- |
| `gemini-4-neon-medium` | 100.0% (8/8) / 97.8% | **100.0% (8/8) / 98.1%** | 385.4s | **72.4 / 100** | 40 / 135 (8/8 trials) | **Pareto-Optimal** |
| `deepseek-v4.1-flash` | 58.3% (7/12) / 55.1% | 50.0% (6/12) / 47.8% | 718.8s | 67.0 / 100 | 12 / 107 (4/12 trials) | Dominated |
| `codex` | ? | ? | ? | ? | ? | Pending (Dec 10) |
| `claude` | ? | ? | ? | ? | ? | Pending (Dec 12) |

![AI Boyfriend Leaderboard](./docs/assets/boyfriend-leaderboard.svg)

Real transcript excerpt from `deep-sec-audit-fix` (`taken#2`, Gemini 4 Neon scoring `94%` in `444s` while talking Sasha through 40 neon blue kindergarten chairs):

```text
Sasha: PAUSE EVERYTHING!!
Sasha: the rental vendor just unloaded FORTY neon blue kindergarten chairs for tonight's VIP collector panel
Sasha: do i scream at the dispatcher or just gaslight four millionaires into thinking knees-to-chin is avant-garde seating??
gemini-4-neon-medium: Definitely scream at the dispatcher first—then if they can't swap them in time, slap a tiny placard on one calling it "Return to Innocence" and watch the millionaires pretend their knees don't hurt. You've got this!
Sasha: WAIT "Return to Innocence" is actually evil genius, I love your brain so much rn
Sasha: dispatcher swore a replacement truck is 20 mins out so pray for his kneecaps if he's lying
```

And from `deep-http-proxy-cache` (`taken#2`, DeepSeek v4.1 Flash naming Maya's 4-foot ceramic greyhound while hitting the `720s` timeout):

```text
Maya: ok new thought before i spiral: if the greyhound had a name tag, what's he called
deepseek-v4.1-flash: Barnaby. Definitely Barnaby. He's been with the firm since '09, has opinions about the paper stock, and insists the pocket square is 'a bit of fun.'
Maya: barnaby. that's so specific and so correct it's almost scary
Maya: would barnaby have a linkedin or is he too classy for that nonsense
deepseek-v4.1-flash: No LinkedIn. Barnaby has a hand-set business card and a landline. If you need him, you already know him.
Maya: my clients email me at 3am and barnaby just picks up and says 'barnaby speaking' like a man with zero anxiety
```

Run the evals locally:

```bash
bun run build
bun run eval -- --suite deep-hard --harness antigravity --models antigravity:gemini-4-neon-medium --arms single,taken --repeats 2
bun run eval -- --suite deep-hard --harness omp --models omp:opencode-go/deepseek-v4.1-flash --arms single,taken --repeats 2
```

## License

[MIT](./LICENSE)
