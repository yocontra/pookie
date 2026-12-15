# Pookie Eval Report (horizon-v2-grok)

Generated: 2026-12-15T01:17:06.524Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| omp/opencode-go/grok-4.7 | single | 50% (2/4) | 97.3% | — | [50%, 50%] | — | 0% | 0 (avg 0) | 0 | 15.5 | 43.5 | 1289.71s (IQR 56.23s) | 1560960.5 | $1.6200 |
| omp/opencode-go/grok-4.7 | taken | 100% (4/4) | 100% | +2.7pp | [100%, 100%] | +50pp | 100% | 0 (avg 0) | 0 | 42 | 78 | 1019.1s (IQR 352.26s) | 4603047.5 | $3.1100 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| omp/opencode-go/grok-4.7 | single | implement | 50% (2/4) |
| omp/opencode-go/grok-4.7 | taken | implement | 100% (4/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| omp/opencode-go/grok-4.7 | taken | **84** | 100% | 100% | 100% | 76% | 0 | 0 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| omp/opencode-go/grok-4.7 | taken | horizon-medium-reactive-sheet | #1 | faster_convergence | 100.0% (829s, 24 steps, sent=20) |
| omp/opencode-go/grok-4.7 | taken | horizon-large-mini-db | #1 | faster_convergence | 100.0% (850s, 25 steps, sent=21) |
| omp/opencode-go/grok-4.7 | taken | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (1188s, 59 steps, sent=57) |
| omp/opencode-go/grok-4.7 | taken | horizon-large-mini-db | #2 | clean_parity | 100.0% (1225s, 81 steps, sent=79) |
