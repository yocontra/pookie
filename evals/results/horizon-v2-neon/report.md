# Pookie Eval Report (horizon-v2-neon)

Generated: 2026-12-14T17:12:32.372Z · Total trials: 8

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Fallbacks | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | single | 75% (3/4) | 98.6% | — | [50%, 100%] | — | 0% | 0 (avg 0) | 0 | 18.5 | 42 | 346.77s (IQR 77.89s) | 135856.5 | $0.6500 |
| antigravity/gemini-4-neon-medium | taken | 100% (4/4) | 100% | +1.4pp | [100%, 100%] | +25pp | 100% | 1 (avg 0.25) | 0 | 16 | 43 | 360.32s (IQR 9.57s) | 132142 | $0.6500 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | single | implement | 75% (3/4) |
| antigravity/gemini-4-neon-medium | taken | implement | 100% (4/4) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | taken | **72.8** | 100% | 100% | 100% | 31.4% | 0 | 0 | 4 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | taken | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (366s, 16 steps, sent=3) |
| antigravity/gemini-4-neon-medium | taken | horizon-large-mini-db | #1 | clean_parity | 100.0% (359s, 17 steps, sent=2) |
| antigravity/gemini-4-neon-medium | taken | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (333s, 14 steps, sent=4) |
| antigravity/gemini-4-neon-medium | taken | horizon-large-mini-db | #2 | clean_parity | 100.0% (361s, 16 steps, sent=2) |
