# Planted-error check: gradient-descent-primer

Date: 2026-12-26T06:05:28.697Z. Judge model: google-ai-studio/gemini-decision-2. Judge prompt judge-v1. Verifier verify-v1.

- Caught 12 of 12 planted errors (100%). Missed 0.
- Raised by mistake: 1 of 10 unplanted items (10%). Of those, 1 also flagged the unmutated course.
- Unmutated course: 2 flagged item(s).
- Caught only by the code check: 0. Caught only by the judge: 9. Code check false alarms: 1. Judge false alarms: 0.
- Catches that were already flagged on the unmutated course, so they say little about the mutation: 1.

| Error type | Planted | Caught | Missed | By code check | By judge |
| --- | ---: | ---: | ---: | ---: | ---: |
| wrong-equation | 3 | 3 | 0 | 2 | 3 |
| contradicted-sentence | 6 | 6 | 0 | 0 | 6 |
| wrong-answer-key | 2 | 2 | 0 | 0 | 2 |
| wrong-answer-key (notes kept) | 1 | 1 | 0 | 1 | 1 |
| **All** | 12 | 12 | 0 | 3 | 12 |

## Missed

None.

## Raised by mistake

- what-is-gradient-descent/claim:aside#s0 by code (also on the unmutated course): unsupported: This block cites no source passage.
