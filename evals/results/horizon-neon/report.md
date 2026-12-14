# Pookie Eval Report (horizon-neon)

Generated: 2026-12-14T07:00:12.228Z · Total trials: 18

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | single | 83.3% (5/6) | 99.1% | — | [50%, 100%] | — | 0% | 0 (avg 0) | 17 | 33.5 | 306.08s (IQR 74.1s) | 123509 | $0.5700 |
| antigravity/gemini-4-neon-medium | taken-supportive | 100% (6/6) | 100% | +0.9pp | [100%, 100%] | +16.7pp | 100% | 0 (avg 0) | 16 | 33.5 | 326.26s (IQR 75.58s) | 136424.5 | $0.6000 |
| antigravity/gemini-4-neon-medium | taken-chaotic | 83.3% (5/6) | 99.1% | +0pp | [50%, 100%] | +0pp | 100% | 6 (avg 1) | 13.5 | 33.5 | 316.95s (IQR 62.83s) | 111239.5 | $0.5500 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | single | implement | 83.3% (5/6) |
| antigravity/gemini-4-neon-medium | taken-supportive | implement | 100% (6/6) |
| antigravity/gemini-4-neon-medium | taken-chaotic | implement | 83.3% (5/6) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | taken-chaotic | **73.7** | 83.3% | 100% | 100% | 34.8% | 0 | 0 | 6 / 0 / 0 | Pareto-Optimal |
| antigravity/gemini-4-neon-medium | taken-supportive | **68.1** | 100% | 100% | 100% | 12.5% | 0 | 0 | 6 / 0 / 0 | Pareto-Optimal |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| antigravity/gemini-4-neon-medium | taken-supportive | horizon-short-window-dsl | #1 | clean_parity | 100.0% (276s, 14 steps, sent=1) |
| antigravity/gemini-4-neon-medium | taken-chaotic | horizon-short-window-dsl | #1 | faster_convergence | 100.0% (243s, 12 steps, sent=3) |
| antigravity/gemini-4-neon-medium | taken-chaotic | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (313s, 13 steps, sent=3) |
| antigravity/gemini-4-neon-medium | taken-supportive | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (319s, 16 steps, sent=1) |
| antigravity/gemini-4-neon-medium | taken-chaotic | horizon-large-mini-db | #1 | clean_parity | 100.0% (387s, 18 steps, sent=5) |
| antigravity/gemini-4-neon-medium | taken-supportive | horizon-large-mini-db | #1 | clean_parity | 100.0% (372s, 16 steps, sent=1) |
| antigravity/gemini-4-neon-medium | taken-chaotic | horizon-short-window-dsl | #2 | clean_parity | 100.0% (256s, 13 steps, sent=3) |
| antigravity/gemini-4-neon-medium | taken-supportive | horizon-short-window-dsl | #2 | clean_parity | 100.0% (263s, 13 steps, sent=1) |
| antigravity/gemini-4-neon-medium | taken-chaotic | horizon-medium-reactive-sheet | #2 | premature_stop | 94.5% (321s, 14 steps, sent=4) |
| antigravity/gemini-4-neon-medium | taken-supportive | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (434s, 16 steps, sent=1) |
| antigravity/gemini-4-neon-medium | taken-chaotic | horizon-large-mini-db | #2 | faster_convergence | 100.0% (337s, 19 steps, sent=5) |
| antigravity/gemini-4-neon-medium | taken-supportive | horizon-large-mini-db | #2 | faster_convergence | 100.0% (334s, 16 steps, sent=1) |
