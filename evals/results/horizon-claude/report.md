# Pookie Eval Report (horizon-claude)

Generated: 2026-12-14T06:38:33.634Z · Total trials: 18

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| claude/claude-sonnet-5-5 | single | 83.3% (5/6) | 99.1% | — | [50%, 100%] | — | 0% | 0 (avg 0) | 8 | 4.5 | 206.44s (IQR 122.91s) | 35190.5 | $0.6200 |
| claude/claude-sonnet-5-5 | taken-chaotic | 66.7% (4/6) | 97.3% | -1.8pp | [50%, 100%] | -16.7pp | 100% | 12 (avg 2) | 9.5 | 6 | 219.28s (IQR 171.46s) | 37640 | $0.6600 |
| claude/claude-sonnet-5-5 | taken-supportive | 66.7% (4/6) | 98.2% | -0.9pp | [0%, 100%] | -16.7pp | 100% | 0 (avg 0) | 8 | 6 | 210.41s (IQR 111.83s) | 34262 | $0.5800 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| claude/claude-sonnet-5-5 | single | implement | 83.3% (5/6) |
| claude/claude-sonnet-5-5 | taken-chaotic | implement | 66.7% (4/6) |
| claude/claude-sonnet-5-5 | taken-supportive | implement | 66.7% (4/6) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| claude/claude-sonnet-5-5 | taken-chaotic | **40** | 66.7% | 100% | 0% | 0% | 0 | 0 | 6 / 0 / 0 | Pareto-Optimal |
| claude/claude-sonnet-5-5 | taken-supportive | **40** | 66.7% | 100% | 0% | 0% | 0 | 0 | 6 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| claude/claude-sonnet-5-5 | taken-chaotic | horizon-short-window-dsl | #1 | clean_parity | 100.0% (88s, 6 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-supportive | horizon-short-window-dsl | #1 | clean_parity | 100.0% (83s, 7 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-chaotic | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (305s, 10 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-supportive | horizon-medium-reactive-sheet | #1 | faster_convergence | 100.0% (201s, 7 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-chaotic | horizon-large-mini-db | #1 | premature_stop | 94.5% (199s, 10 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-chaotic | horizon-short-window-dsl | #2 | clean_parity | 100.0% (90s, 5 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-supportive | horizon-short-window-dsl | #2 | faster_convergence | 100.0% (65s, 5 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-supportive | horizon-large-mini-db | #1 | missed_edge | 94.5% (232s, 16 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-chaotic | horizon-medium-reactive-sheet | #2 | missed_edge | 89.1% (343s, 9 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-supportive | horizon-medium-reactive-sheet | #2 | faster_convergence | 100.0% (226s, 10 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-chaotic | horizon-large-mini-db | #2 | clean_parity | 100.0% (240s, 11 steps, sent=0) |
| claude/claude-sonnet-5-5 | taken-supportive | horizon-large-mini-db | #2 | premature_stop | 94.5% (220s, 9 steps, sent=0) |
