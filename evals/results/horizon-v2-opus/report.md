# Pookie Eval Report (horizon-v2-opus)

Generated: 2026-12-14T23:13:53.165Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| claude/claude-opus-5-5 | single | 0% (0/4) | 94.9% | — | [0%, 0%] | — | 0% | 0 (avg 0) | 0 | 15.5 | 14.5 | 435.41s (IQR 112.38s) | 56611.5 | $1.9400 |
| claude/claude-opus-5-5 | taken | 100% (4/4) | 100% | +5.1pp | [100%, 100%] | +100pp | 100% | 2 (avg 0.5) | 0 | 19 | 18 | 412.19s (IQR 59.74s) | 53112 | $1.9700 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| claude/claude-opus-5-5 | single | implement | 0% (0/4) |
| claude/claude-opus-5-5 | taken | implement | 100% (4/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| claude/claude-opus-5-5 | taken | **75** | 100% | 100% | 100% | 40% | 0 | 0 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| claude/claude-opus-5-5 | taken | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (392s, 18 steps, sent=4) |
| claude/claude-opus-5-5 | taken | horizon-large-mini-db | #1 | clean_parity | 100.0% (485s, 24 steps, sent=3) |
| claude/claude-opus-5-5 | taken | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (369s, 17 steps, sent=3) |
| claude/claude-opus-5-5 | taken | horizon-large-mini-db | #2 | clean_parity | 100.0% (433s, 20 steps, sent=4) |
