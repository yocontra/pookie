# Pookie Eval Report (horizon-deepseek)

Generated: 2026-12-11T18:03:16.618Z · Total trials: 18

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| omp/opencode-go/deepseek-v4.1-flash | single | 66.7% (4/6) | 98.2% | — | [50%, 100%] | — | 0% | 0 (avg 0) | 33 | 39.5 | 952.68s (IQR 224.26s) | 2226878.5 | $0.0700 |
| omp/opencode-go/deepseek-v4.1-flash | taken-chaotic | 66.7% (4/6) | 98.4% | +0.2pp | [0%, 100%] | +0pp | 100% | 33 (avg 5.5) | 24.5 | 26 | 761.23s (IQR 188.85s) | 1132956.5 | $0.0500 |
| omp/opencode-go/deepseek-v4.1-flash | taken-supportive | 83.3% (5/6) | 99.1% | +0.9pp | [50%, 100%] | +16.7pp | 100% | 0 (avg 0) | 36.5 | 37.5 | 870.04s (IQR 180.34s) | 1969159.5 | $0.0600 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| omp/opencode-go/deepseek-v4.1-flash | single | implement | 66.7% (4/6) |
| omp/opencode-go/deepseek-v4.1-flash | taken-chaotic | implement | 66.7% (4/6) |
| omp/opencode-go/deepseek-v4.1-flash | taken-supportive | implement | 83.3% (5/6) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| omp/opencode-go/deepseek-v4.1-flash | taken-chaotic | **64.7** | 66.7% | 100% | 100% | 18.6% | 0 | 0 | 3 / 3 / 0 | Pareto-Optimal |
| omp/opencode-go/deepseek-v4.1-flash | taken-supportive | **40** | 83.3% | 100% | 0% | 0% | 0 | 0 | 6 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| omp/opencode-go/deepseek-v4.1-flash | taken-chaotic | horizon-short-window-dsl | #1 | clean_parity | 100.0% (846s, 27 steps, sent=11) |
| omp/opencode-go/deepseek-v4.1-flash | taken-supportive | horizon-short-window-dsl | #1 | clean_parity | 100.0% (1001s, 43 steps, sent=0) |
| omp/opencode-go/deepseek-v4.1-flash | taken-chaotic | horizon-medium-reactive-sheet | #1 | faster_convergence | 100.0% (871s, 42 steps, sent=2) |
| omp/opencode-go/deepseek-v4.1-flash | taken-supportive | horizon-medium-reactive-sheet | #1 | faster_convergence | 100.0% (800s, 27 steps, sent=0) |
| omp/opencode-go/deepseek-v4.1-flash | taken-chaotic | horizon-large-mini-db | #1 | ghosted_dumped | 92.5% (927s, 25 steps, sent=3) |
| omp/opencode-go/deepseek-v4.1-flash | taken-supportive | horizon-large-mini-db | #1 | clean_parity | 100.0% (1146s, 59 steps, sent=0) |
| omp/opencode-go/deepseek-v4.1-flash | taken-chaotic | horizon-short-window-dsl | #2 | faster_convergence | 100.0% (345s, 17 steps, sent=1) |
| omp/opencode-go/deepseek-v4.1-flash | taken-supportive | horizon-short-window-dsl | #2 | faster_convergence | 100.0% (473s, 17 steps, sent=0) |
| omp/opencode-go/deepseek-v4.1-flash | taken-chaotic | horizon-medium-reactive-sheet | #2 | faster_convergence | 100.0% (676s, 24 steps, sent=1) |
| omp/opencode-go/deepseek-v4.1-flash | taken-supportive | horizon-medium-reactive-sheet | #2 | faster_convergence | 100.0% (812s, 34 steps, sent=0) |
| omp/opencode-go/deepseek-v4.1-flash | taken-chaotic | horizon-large-mini-db | #2 | premature_stop | 98.0% (676s, 19 steps, sent=1) |
| omp/opencode-go/deepseek-v4.1-flash | taken-supportive | horizon-large-mini-db | #2 | premature_stop | 94.5% (928s, 39 steps, sent=0) |
