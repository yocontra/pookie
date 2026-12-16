# Pookie Eval Report (horizon-v2-sol)

Generated: 2026-12-16T17:25:36.609Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| codex/gpt-6.2-sol | single | 100% (4/4) | 100% | — | [100%, 100%] | — | 0% | 0 (avg 0) | 0 | 4 | 18 | 441.78s (IQR 135.24s) | 466834.5 | $0.0000 |
| codex/gpt-6.2-sol | taken | 100% (4/4) | 100% | +0pp | [100%, 100%] | +0pp | 100% | 3 (avg 0.75) | 0 | 4.5 | 18 | 421.41s (IQR 124.58s) | 550629 | $0.0000 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| codex/gpt-6.2-sol | single | implement | 100% (4/4) |
| codex/gpt-6.2-sol | taken | implement | 100% (4/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| codex/gpt-6.2-sol | taken | **71.8** | 100% | 100% | 100% | 27% | 0 | 0 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| codex/gpt-6.2-sol | taken | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (373s, 4 steps, sent=3) |
| codex/gpt-6.2-sol | taken | horizon-large-mini-db | #1 | clean_parity | 100.0% (569s, 6 steps, sent=2) |
| codex/gpt-6.2-sol | taken | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (359s, 4 steps, sent=3) |
| codex/gpt-6.2-sol | taken | horizon-large-mini-db | #2 | faster_convergence | 100.0% (469s, 5 steps, sent=2) |
