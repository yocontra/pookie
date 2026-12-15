# Pookie Eval Report (horizon-v2-argon)

Generated: 2026-12-15T00:26:49.689Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| omp/opencode-go/gemini-4-argon | single | 100% (4/4) | 100% | — | [100%, 100%] | — | 0% | 0 (avg 0) | 0 | 11 | 24 | 907.76s (IQR 380.7s) | 459483 | $1.2900 |
| omp/opencode-go/gemini-4-argon | taken | 75% (3/4) | 98.6% | -1.4pp | [50%, 100%] | -25pp | 100% | 6 (avg 1.5) | 0 | 8 | 26 | 572.01s (IQR 305.72s) | 320866 | $1.0000 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| omp/opencode-go/gemini-4-argon | single | implement | 100% (4/4) |
| omp/opencode-go/gemini-4-argon | taken | implement | 75% (3/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| omp/opencode-go/gemini-4-argon | taken | **73.9** | 75% | 100% | 100% | 25.7% | 0 | 0.25 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| omp/opencode-go/gemini-4-argon | taken | horizon-medium-reactive-sheet | #1 | premature_stop | 94.5% (432s, 6 steps, sent=1) |
| omp/opencode-go/gemini-4-argon | taken | horizon-large-mini-db | #1 | faster_convergence | 100.0% (712s, 8 steps, sent=3) |
| omp/opencode-go/gemini-4-argon | taken | horizon-medium-reactive-sheet | #2 | faster_convergence | 100.0% (744s, 10 steps, sent=2) |
| omp/opencode-go/gemini-4-argon | taken | horizon-large-mini-db | #2 | faster_convergence | 100.0% (364s, 8 steps, sent=3) |
