# Judge agreement with AI labels

Date: 2026-12-26T08:36:04.277Z. 30 claims, 10 of them mutated. AI labels: 20 supported, 0 unsupported, 10 contradicted.

| Judge | Model | Agrees with AI label | 95% interval | Agrees on flagged or not | Real claims | Mutated claims |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Decision 2 (judge step) | google-ai-studio/gemini-decision-2 | 30/30 (100%) | 89% to 100% | 30/30 | 20/20 | 10/10 |

Fallback step: not measured. Reason: the fallback model returned rate-limited. The free model is often overloaded upstream, and OpenRouter free allows 50 requests a day. Answered batches are cached, so rerun with --report later

AI label (rows) against google-ai-studio/gemini-decision-2 (columns):

| | supported | unsupported | contradicted |
| --- | ---: | ---: | ---: |
| supported | 20 | 0 | 0 |
| unsupported | 0 | 0 | 0 |
| contradicted | 0 | 0 | 10 |

Disagreements with the AI label:


The labels come from Claude Sonnet 5.5, not from a person. Claude Sonnet 5.5 rejected 10 of the 10 altered claims. Agreement between two models shows that they read the passages alike, not that either is right. 30 claims make a wide interval. The altered claims were written to break the originals, which makes them easier than errors a model makes on its own.
