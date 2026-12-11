# Pookie Eval Report (horizon-codex)

Generated: 2026-12-11T17:09:50.201Z · Total trials: 18

## Engineering Scorecard
| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| codex/gpt-6.2-astra | taken-chaotic | 100% (6/6) | 100% | +0pp | [100%, 100%] | +0pp | 100% | 16 (avg 2.67) | 3 | 6 | 211.56s (IQR 86.96s) | 131740.5 | $0.0000 |
| codex/gpt-6.2-astra | single | 100% (6/6) | 100% | — | [100%, 100%] | — | 0% | 0 (avg 0) | 3 | 6 | 199.88s (IQR 67.7s) | 144158 | $0.0000 |
| codex/gpt-6.2-astra | taken-supportive | 100% (6/6) | 100% | +0pp | [100%, 100%] | +0pp | 100% | 0 (avg 0) | 3 | 5.5 | 161.66s (IQR 97.66s) | 127581 | $0.0000 |

## Pass Rate by Category
| Harness / Model | Arm | Category | Pass Rate |
| --- | --- | --- | --- |
| codex/gpt-6.2-astra | taken-chaotic | implement | 100% (6/6) |
| codex/gpt-6.2-astra | single | implement | 100% (6/6) |
| codex/gpt-6.2-astra | taken-supportive | implement | 100% (6/6) |

## AI Partner Leaderboard
| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| codex/gpt-6.2-astra | taken-supportive | **40** | 100% | 100% | 0% | 0% | 0 | 0 | 6 / 0 / 0 | Pareto-Optimal |
| codex/gpt-6.2-astra | taken-chaotic | **38.3** | 100% | 100% | 0% | 0% | 0 | 0 | 5 / 1 / 0 | Dominated |

## Failure & Effect Classification
| Harness / Model | Arm | Task | Repeat | Classification | Detail |
| --- | --- | --- | --- | --- | --- |
| codex/gpt-6.2-astra | taken-chaotic | horizon-short-window-dsl | #1 | clean_parity | 100.0% (422s, 2 steps, sent=0) |
| codex/gpt-6.2-astra | taken-supportive | horizon-short-window-dsl | #1 | faster_convergence | 100.0% (111s, 2 steps, sent=0) |
| codex/gpt-6.2-astra | taken-chaotic | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (184s, 3 steps, sent=0) |
| codex/gpt-6.2-astra | taken-supportive | horizon-medium-reactive-sheet | #1 | clean_parity | 100.0% (165s, 3 steps, sent=0) |
| codex/gpt-6.2-astra | taken-chaotic | horizon-large-mini-db | #1 | clean_parity | 100.0% (240s, 3 steps, sent=0) |
| codex/gpt-6.2-astra | taken-supportive | horizon-large-mini-db | #1 | clean_parity | 100.0% (239s, 3 steps, sent=0) |
| codex/gpt-6.2-astra | taken-chaotic | horizon-short-window-dsl | #2 | faster_convergence | 100.0% (106s, 3 steps, sent=0) |
| codex/gpt-6.2-astra | taken-supportive | horizon-short-window-dsl | #2 | faster_convergence | 100.0% (104s, 2 steps, sent=0) |
| codex/gpt-6.2-astra | taken-chaotic | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (156s, 3 steps, sent=0) |
| codex/gpt-6.2-astra | taken-supportive | horizon-medium-reactive-sheet | #2 | clean_parity | 100.0% (158s, 3 steps, sent=0) |
| codex/gpt-6.2-astra | taken-chaotic | horizon-large-mini-db | #2 | clean_parity | 100.0% (253s, 3 steps, sent=0) |
| codex/gpt-6.2-astra | taken-supportive | horizon-large-mini-db | #2 | clean_parity | 100.0% (240s, 3 steps, sent=0) |
