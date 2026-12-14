# Pookie Eval Report (horizon-v2-deepseek)

Generated: 2026-12-14T17:25:14.141Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| omp/opencode-go/deepseek-v4.1-flash | single | 75% (3/4) | 98.6% | — | [50%, 100%] | — | 0% | 0 (avg 0) | 0 | 14 | 18 | 506.9s (IQR 17.8s) | 684505 | $0.0500 |
| omp/opencode-go/deepseek-v4.1-flash | taken | 100% (4/4) | 100% | +1.4pp | [100%, 100%] | +25pp | 100% | 7 (avg 1.75) | 0 | 19 | 36 | 534.62s (IQR 193.25s) | 1161941 | $0.0500 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| omp/opencode-go/deepseek-v4.1-flash | single | implement | 75% (3/4) |
| omp/opencode-go/deepseek-v4.1-flash | taken | implement | 100% (4/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| omp/opencode-go/deepseek-v4.1-flash | taken | **71.8** | 100% | 100% | 100% | 27% | 0 | 0 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| omp/opencode-go/deepseek-v4.1-flash | taken | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (722s, 25 steps, sent=1) |
| omp/opencode-go/deepseek-v4.1-flash | taken | horizon-large-mini-db | #1 | faster_convergence | 100.0% (376s, 19 steps, sent=3) |
| omp/opencode-go/deepseek-v4.1-flash | taken | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (463s, 13 steps, sent=2) |
| omp/opencode-go/deepseek-v4.1-flash | taken | horizon-large-mini-db | #2 | clean_parity | 100.0% (606s, 19 steps, sent=4) |
