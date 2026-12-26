# Planted-error accuracy

Courses: pinns-trivial-solutions, stock-prices-geometric-brownian-motion.
- pinns-trivial-solutions: 2026-12-26T06:52:54.428Z, judge google-ai-studio/gemini-decision-2, caught 22 of 22, raised by mistake 0.
- stock-prices-geometric-brownian-motion: 2026-12-26T06:54:50.286Z, judge google-ai-studio/gemini-decision-2, caught 21 of 21, raised by mistake 0.

- Caught 43 of 43 planted errors (100%). Missed 0.
- Raised by mistake: 0 of 49 unplanted items (0%). Of those, 0 also flagged the unmutated course.
- Unmutated course: 0 flagged item(s).
- Caught only by the code check: 0. Caught only by the judge: 29. Code check false alarms: 0. Judge false alarms: 0.
- Catches that were already flagged on the unmutated course, so they say little about the mutation: 0.

| Error type | Planted | Caught | Missed | By code check | By judge |
| --- | ---: | ---: | ---: | ---: | ---: |
| wrong-equation | 14 | 14 | 0 | 14 | 14 |
| contradicted-sentence | 19 | 19 | 0 | 0 | 19 |
| wrong-answer-key | 10 | 10 | 0 | 0 | 10 |
| **All** | 43 | 43 | 0 | 14 | 43 |

How to read it: a planted error counts as caught when the publish gate blocks on that item. A quoted equation that is altered always fails the exact-match code check, so those rows measure the code check, not the judge. Counts are small, so a single item moves a rate by several points. The mutations were hand-written by the team that wrote the checks.
