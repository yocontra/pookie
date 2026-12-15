# Pookie Eval Report (horizon-v2-luna)

Generated: 2026-12-14T23:19:37.755Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| omp/opencode-go/gpt-6-luna | single | 25% (1/4) | 88.4% | — | [0%, 50%] | — | 0% | 0 (avg 0) | 0 | 25.5 | 46.5 | 211.04s (IQR 49.16s) | 765625 | $0.0300 |
| omp/opencode-go/gpt-6-luna | taken | 75% (3/4) | 97.6% | +9.2pp | [50%, 100%] | +50pp | 100% | 1 (avg 0.25) | 0 | 33 | 55.5 | 291.84s (IQR 21.22s) | 1176179 | $0.0400 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| omp/opencode-go/gpt-6-luna | single | implement | 25% (1/4) |
| omp/opencode-go/gpt-6-luna | taken | implement | 75% (3/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| omp/opencode-go/gpt-6-luna | taken | **76.5** | 75% | 100% | 100% | 46% | 0 | 0 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| omp/opencode-go/gpt-6-luna | taken | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (270s, 31 steps, sent=7) |
| omp/opencode-go/gpt-6-luna | taken | horizon-large-mini-db | #1 | clean_parity | 100.0% (296s, 34 steps, sent=3) |
| omp/opencode-go/gpt-6-luna | taken | horizon-medium-reactive-sheet | #2 | missed_edge | 90.4% (287s, 34 steps, sent=9) |
| omp/opencode-go/gpt-6-luna | taken | horizon-large-mini-db | #2 | clean_parity | 100.0% (329s, 32 steps, sent=4) |
