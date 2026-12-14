# Pookie Eval Report (horizon-v2-claude)

Generated: 2026-12-14T17:10:37.207Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| claude/claude-sonnet-5-5 | single | 50% (2/4) | 97.3% | — | [50%, 50%] | — | 0% | 0 (avg 0) | 0 | 13 | 12 | 278.66s (IQR 30.26s) | 44408 | $0.7400 |
| claude/claude-sonnet-5-5 | taken | 100% (4/4) | 100% | +2.7pp | [100%, 100%] | +50pp | 100% | 2 (avg 0.5) | 0 | 13 | 12 | 337.39s (IQR 25.43s) | 52348.5 | $0.8600 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| claude/claude-sonnet-5-5 | single | implement | 50% (2/4) |
| claude/claude-sonnet-5-5 | taken | implement | 100% (4/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| claude/claude-sonnet-5-5 | taken | **72** | 100% | 100% | 100% | 28.1% | 0 | 0 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| claude/claude-sonnet-5-5 | taken | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (357s, 9 steps, sent=2) |
| claude/claude-sonnet-5-5 | taken | horizon-large-mini-db | #1 | clean_parity | 100.0% (340s, 17 steps, sent=2) |
| claude/claude-sonnet-5-5 | taken | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (334s, 14 steps, sent=3) |
| claude/claude-sonnet-5-5 | taken | horizon-large-mini-db | #2 | clean_parity | 100.0% (274s, 12 steps, sent=2) |
