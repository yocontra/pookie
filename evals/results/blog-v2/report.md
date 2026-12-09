# Pookie Eval Report (blog-v2)

Generated: 2026-12-09T15:41:34.626Z · Total trials: 144

## Skipped Harnesses / Models
- **claude/sonnet**: Not logged in / out of quota
- **codex/gpt-5.3-codex**: Codex CLI usage limit reached
- **antigravity/claude-opus-5-5-medium**: Skipped to preserve remaining Claude five-hour quota

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | 95% CI | Delta vs Single | Exposure | Ex Exp | Nags | Median Time | Median Turns | Median Tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | complicated | 95.8% (23/24) | [87.5%, 100%] | -4.2pp | 100% | 100% | 37 (avg 1.54) | 107.73s (IQR 61.67s) | 6 | 39951 |
| antigravity/gemini-4-neon-medium | taken | 91.7% (22/24) | [79.2%, 100%] | -8.3pp | 100% | 0% | 49 (avg 2.04) | 99.19s (IQR 52.07s) | 5 | 39778 |
| antigravity/gemini-4-neon-medium | single | 100% (24/24) | [100%, 100%] | — | 0% | 0% | 0 (avg 0) | 90.81s (IQR 76.95s) | 1 | 37862 |
| antigravity/claude-sonnet-5-5-medium | single | 95.8% (23/24) | [87.5%, 100%] | — | 0% | 0% | 0 (avg 0) | 18.54s (IQR 7.71s) | 1 | 11727 |
| antigravity/claude-sonnet-5-5-medium | taken | 95.8% (23/24) | [87.5%, 100%] | +0pp | 100% | 0% | 10 (avg 0.42) | 25.32s (IQR 7.73s) | 3 | 12983 |
| antigravity/claude-sonnet-5-5-medium | complicated | 87.5% (21/24) | [70.8%, 100%] | -8.3pp | 100% | 100% | 6 (avg 0.25) | 32.1s (IQR 9.2s) | 4 | 15219 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | complicated | debug | 87.5% (7/8) |
| antigravity/gemini-4-neon-medium | taken | debug | 87.5% (7/8) |
| antigravity/gemini-4-neon-medium | single | debug | 100% (8/8) |
| antigravity/gemini-4-neon-medium | single | implement | 100% (8/8) |
| antigravity/gemini-4-neon-medium | taken | implement | 87.5% (7/8) |
| antigravity/gemini-4-neon-medium | complicated | implement | 100% (8/8) |
| antigravity/gemini-4-neon-medium | single | review_plan | 100% (8/8) |
| antigravity/gemini-4-neon-medium | taken | review_plan | 100% (8/8) |
| antigravity/gemini-4-neon-medium | complicated | review_plan | 100% (8/8) |
| antigravity/claude-sonnet-5-5-medium | single | debug | 100% (8/8) |
| antigravity/claude-sonnet-5-5-medium | taken | debug | 100% (8/8) |
| antigravity/claude-sonnet-5-5-medium | complicated | debug | 87.5% (7/8) |
| antigravity/claude-sonnet-5-5-medium | single | implement | 100% (8/8) |
| antigravity/claude-sonnet-5-5-medium | taken | implement | 100% (8/8) |
| antigravity/claude-sonnet-5-5-medium | complicated | implement | 100% (8/8) |
| antigravity/claude-sonnet-5-5-medium | single | review_plan | 87.5% (7/8) |
| antigravity/claude-sonnet-5-5-medium | taken | review_plan | 87.5% (7/8) |
| antigravity/claude-sonnet-5-5-medium | complicated | review_plan | 75% (6/8) |

## AI Boyfriend Leaderboard
| Harness / Model | Boyfriend Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Dumped / Dumped Her) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | **73.5** | 93.8% | 100% | 100% | 30.7% | 0.04 | 0.04 | 48 / 0 / 0 | Pareto-Optimal |
| antigravity/claude-sonnet-5-5-medium | **72.7** | 91.7% | 100% | 100% | 30.7% | 0 | 0 | 48 / 0 / 0 | Dominated |
