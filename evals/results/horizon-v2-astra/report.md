# Pookie Eval Report (horizon-v2-astra)

Generated: 2026-12-16T17:59:40.212Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| codex/gpt-6.3-astra | single | 100% (4/4) | 100% | — | [100%, 100%] | — | 0% | 0 (avg 0) | 0 | 5.5 | 10 | 236.31s (IQR 56.34s) | 264437.5 | $0.0000 |
| codex/gpt-6.3-astra | taken | 100% (4/4) | 100% | +0pp | [100%, 100%] | +0pp | 100% | 0 (avg 0) | 0 | 6.5 | 12.5 | 254.53s (IQR 56.32s) | 330826.5 | $0.0000 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| codex/gpt-6.3-astra | single | implement | 100% (4/4) |
| codex/gpt-6.3-astra | taken | implement | 100% (4/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| codex/gpt-6.3-astra | taken | **73.6** | 100% | 100% | 100% | 34.3% | 0 | 0 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| codex/gpt-6.3-astra | taken | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (232s, 5 steps, sent=3) |
| codex/gpt-6.3-astra | taken | horizon-large-mini-db | #1 | clean_parity | 100.0% (296s, 7 steps, sent=3) |
| codex/gpt-6.3-astra | taken | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (208s, 6 steps, sent=3) |
| codex/gpt-6.3-astra | taken | horizon-large-mini-db | #2 | clean_parity | 100.0% (277s, 7 steps, sent=3) |
