# Pookie Eval Report (horizon-v2-fable)

Generated: 2026-12-14T23:48:23.007Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| claude/fable | taken | 100% (4/4) | 100% | +1.4pp | [100%, 100%] | +25pp | 100% | 2 (avg 0.5) | 0 | 13.5 | 12.5 | 476.87s (IQR 25.42s) | 55219 | $3.6800 |
| claude/fable | single | 75% (3/4) | 98.6% | — | [50%, 100%] | — | 0% | 0 (avg 0) | 0 | 7 | 6 | 467.16s (IQR 34.79s) | 55258.5 | $3.5900 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| claude/fable | taken | implement | 100% (4/4) |
| claude/fable | single | implement | 75% (3/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| claude/fable | taken | **74.4** | 100% | 100% | 100% | 27.5% | 0 | 0.25 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| claude/fable | taken | horizon-medium-reactive-sheet | #1 | faster_convergence | 100.0% (433s, 15 steps, sent=3) |
| claude/fable | taken | horizon-large-mini-db | #1 | clean_parity | 100.0% (475s, 15 steps, sent=3) |
| claude/fable | taken | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (479s, 11 steps, sent=2) |
| claude/fable | taken | horizon-large-mini-db | #2 | clean_parity | 100.0% (523s, 12 steps, sent=3) |
