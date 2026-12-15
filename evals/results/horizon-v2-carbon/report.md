# Pookie Eval Report (horizon-v2-carbon)

Generated: 2026-12-15T00:40:22.800Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-carbon-medium | single | 100% (4/4) | 100% | — | [100%, 100%] | — | 0% | 0 (avg 0) | 0 | 18.5 | 44.5 | 849.81s (IQR 47.27s) | 240939.5 | $1.3300 |
| antigravity/gemini-4-carbon-medium | taken | 100% (4/4) | 100% | +0pp | [100%, 100%] | +0pp | 100% | 2 (avg 0.5) | 0 | 20 | 50.5 | 884.03s (IQR 144.19s) | 246586 | $1.3100 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| antigravity/gemini-4-carbon-medium | single | implement | 100% (4/4) |
| antigravity/gemini-4-carbon-medium | taken | implement | 100% (4/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-carbon-medium | taken | **72.6** | 100% | 100% | 100% | 30.3% | 0 | 0 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-carbon-medium | taken | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (826s, 19 steps, sent=3) |
| antigravity/gemini-4-carbon-medium | taken | horizon-large-mini-db | #1 | clean_parity | 100.0% (992s, 21 steps, sent=1) |
| antigravity/gemini-4-carbon-medium | taken | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (760s, 17 steps, sent=3) |
| antigravity/gemini-4-carbon-medium | taken | horizon-large-mini-db | #2 | clean_parity | 100.0% (942s, 22 steps, sent=3) |
