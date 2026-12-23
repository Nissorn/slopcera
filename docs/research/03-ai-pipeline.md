# Slopsera AI pipeline: ingestion, compilation, anti-slop verification, and cost

Scope: the AI slice of Slopsera for ForgeHacks (build week ending with submission on 2026-12-28). Hosting and the database are covered in another document. Idea validation is covered in a third.

Goal of this document: pick one pipeline that a small team can build in a week, that costs cents per course, and whose "anti-slop" score a judge can understand in one sentence.

All pricing and rate-limit pages were read on **2026-12-23**. Every dollar figure in the cost section is an **estimate** built from the inputs shown next to it. Items marked **unverified** were not confirmed against a primary source during this research.

## Recommendation in one screen

| Step | Choice | Why |
| --- | --- | --- |
| PDF to text | Mistral OCR 4.1 (`mistral-ocr-latest`), page-by-page Markdown with LaTeX | Documented LaTeX output for inline and display math, one Markdown string per page, $4 per 1,000 pages ([Mistral pricing](https://docs.mistral.ai/inference/pricing), [Mistral OCR docs](https://docs.mistral.ai/studio/document-processing)). A 30-page paper costs about $0.12. |
| Free fallback for PDF to text | Gemini 3.5 Flash-Lite with native PDF input and a per-page JSON schema | Free tier, 1M-token context, structured output ([model page](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)). |
| Pre-scan | `unpdf` in the serverless function | Page count, scanned-page detection, and invisible-text measurement without native dependencies, runs in Cloudflare Workers ([unpdf](https://github.com/unjs/unpdf)). |
| Chunking | Deterministic code, no model | IDs like `a1b2c3d4-p7-c3` (document hash, page, ordinal). Same PDF gives the same IDs. |
| Outline, prerequisite graph, lessons, MCQs | Gemini 3.8 Flash with JSON-schema structured output | $0.75 in / $3.75 out per 1M tokens through 2026-12-31, free tier available ([Gemini pricing](https://aistudio.google.com/docs/pricing)). |
| Schema tooling | Vercel AI SDK `generateText` + `Output.object` with Zod, plus a repair loop of at most 2 retries | Provider-agnostic, typed error with the raw text for the repair prompt ([AI SDK docs](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data)). |
| Deterministic checks | Zod, citation lookup, KaTeX `throwOnError`, SymPy equation equivalence, MCQ key rules | Tested locally, see [the prototype results](#prototype-results). |
| Claim labels (supported / unsupported / contradicted) | Gemini Decision 2 (`choice` question per claim) | Returns calibrated probabilities with zero output tokens, $0.10 per 1M input tokens, free tier of 200 RPM and 10,000 RPD ([Decisions API](https://aistudio.google.com/docs/decisions-api), [rate limits](https://aistudio.google.com/docs/rate-limits)). |
| Reasons for flagged claims | Gemini 3.5 Flash-Lite | Only runs on the few claims that fail. |
| Wrong-answer diagnosis | Precomputed at compile time with Gemini 3.5 Flash-Lite, one per (question, wrong option, background) | The option set is finite, so the live feature becomes a cache read. |
| Cross-domain explainer | Gemini 3.5 Flash-Lite, streamed text, cached by hash of (lesson, span, background) | $0.30 in / $2.50 out per 1M tokens. |
| Retrieval | None. No embeddings, no vector DB | Each lesson block already carries its chunk IDs, and the whole source fits in context. |

Estimated cost to compile and verify one 8-lesson course from a 30-page paper on paid rates: **about $0.68 in December 2026, about $1.12 from 2027-01-01** when Gemini 3.8 Flash doubles in price. On the Gemini free tier the LLM part is $0, limited by rate limits that Google does not publish per model (unverified, see [free tier caveats](#free-tier-caveats)).

```mermaid
flowchart TD
  U[PDF upload] --> H[sha256 + unpdf scan: pages, scanned pages, invisible text]
  H --> O[Mistral OCR 4.1: Markdown + LaTeX per page]
  O --> K[Chunker: stable IDs docHash-pN-cM]
  K --> OL[Outline + prerequisite graph<br/>Gemini 3.8 Flash, JSON schema]
  OL --> LG[Lesson generation x8<br/>Gemini 3.8 Flash, JSON schema]
  LG --> QG[MCQ generation x8<br/>Gemini 3.8 Flash, JSON schema]
  OL -. Zod or semantic check fails, max 2 retries .-> OL
  LG -. same repair loop .-> LG
  QG -. same repair loop .-> QG
  QG --> D[Deterministic checks<br/>schema, citations, KaTeX, SymPy, MCQ keys]
  D --> N[Claim labels + blind quiz answers<br/>Gemini Decision 2]
  N --> R[Reasons for flagged claims<br/>Gemini 3.5 Flash-Lite]
  R --> S[Slop score per lesson and course]
  S --> DB[(Course JSON)]
  DB --> PD[Precompute diagnoses<br/>Gemini 3.5 Flash-Lite]
  DB --> EX[Live explainer<br/>Gemini 3.5 Flash-Lite + cache]
```

## PDF to text with math preserved

The source text is the ground truth for every later check. If OCR invents or garbles an equation, the verifier will happily confirm lessons against the wrong source. So fidelity matters more here than anywhere else in the pipeline.

| Tool | LaTeX output | Cost | Free tier | Runs in a JS serverless function | Notes |
| --- | --- | --- | --- | --- | --- |
| Mistral OCR 4.1 | Yes. The docs list "mathematical notation as LaTeX, for inline and display equations" ([docs](https://docs.mistral.ai/studio/document-processing)). | $4 / 1,000 pages. OCR 3 is $2 / 1,000 ([pricing](https://docs.mistral.ai/inference/pricing)). | Unverified. A third-party page claims a free API tier, not confirmed on a Mistral page. | Yes, it is an HTTP API (`POST /v1/ocr`). | 50 MB and 1,000 pages per PDF, rate-limited by pages per minute ([known limitations](https://docs.mistral.ai/resources/known-limitations)). Returns `pages[].markdown`, so page numbers come for free. The docs warn that output includes hidden text. |
| Gemini native PDF input | Quality on LaTeX not benchmarked here (unverified). Gemini can transcribe documents to other formats and fill a JSON schema ([document processing](https://aistudio.google.com/docs/document-processing)). | Pages bill at image rates, about 560 tokens per page at default resolution on Gemini 3 and 4 ([same page](https://aistudio.google.com/docs/document-processing)). On 3.5 Flash-Lite that is about $0.08 for 30 pages including output (estimate). | Yes. | Yes, HTTP API. | Up to 1,000 pages and 50 MB. Gemini 3 and 2.5 models also read the embedded PDF text layer at no extra charge. Risk: an LLM transcription can paraphrase or "fix" an equation. |
| LlamaParse | Not benchmarked here (unverified). | Credits at $1.25 / 1,000 on pay-as-you-go. Cost-effective tier is 3 credits/page, Agentic is 10, Agentic Plus is 25 ([pricing](https://developers.llamaindex.ai/llamaparse/general/pricing/)). | 10,000 credits per month ([billing](https://developers.llamaindex.ai/llamaparse/general/billing/)). | Yes, HTTP API. | Fast tier "runs no AI model" and suits plain text only. For math you need Cost-effective or higher, so about $0.11 to $0.38 per 30-page paper. |
| Marker | Yes. Formats equations and inline math; inline math converts to LaTeX by default in `balanced` mode, and needs `--force_ocr` or `--ocr_inline_math` in `fast` mode ([repo](https://github.com/datalab-to/marker)). | Free to self-host. Hosted Datalab API offers about 5,000 free pages per month with a work email (same page). | Hosted API only. | No. Python 3.10+ and PyTorch. | Model weights use a modified OpenRAIL-M license, free for startups under $5M. The CPU `fast` mode is advertised for serverless CPU containers, not JS functions. |
| Nougat | Yes, trained on arXiv and PMC, outputs Mathpix-style `.mmd` ([repo](https://github.com/facebookresearch/nougat)). | Free to self-host. | n/a | No. Python and PyTorch. | Weights are CC-BY-NC. The README reports `[MISSING_PAGE]` failures on some devices. Released 2023. |
| MinerU | Lists formulas among its strengths ([repo](https://github.com/opendatalab/MinerU)). | Free to self-host. | n/a | No. Python 3.11 to 3.14, ONNX and llama.cpp on CPU. | Returns stable `doc:/page:/block:` locators, which match our chunk-ID needs. License not checked (unverified). |
| Docling | Lists formula understanding ([repo](https://github.com/docling-project/docling)). | Free, MIT code. | n/a | No. Python 3.10+. | Marker's README reports Docling at 67.5 vs Marker 80.5 on Marker's own benchmark. That is a vendor benchmark. |
| unpdf / pdf.js text | No math reconstruction. It extracts the text layer and positioned text items ([repo](https://github.com/unjs/unpdf)). Math glyphs come out as loose characters (inference from how a text layer works, not tested). | Free. | n/a | Yes, including Cloudflare Workers. | Use it as a pre-scan: page count, `inspectPages` to spot scanned pages and invisible text, and resource limits for untrusted PDFs. |

Judgment. Pick Mistral OCR 4.1 for uploads. It is purpose-built OCR rather than a chat model asked to transcribe, it documents LaTeX output, it returns one Markdown string per page, and $0.12 per paper is not worth optimizing during a hackathon. Keep Gemini 3.5 Flash-Lite behind the same interface as the free fallback. Skip the Python tools. Each needs a Python worker with model weights, which is a second deployment for no gain at this scale.

Two cheap extras worth knowing about:

- DeepSeek lists a file parsing and OCR API at $0.225 per 1,000 pages ([DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing)). Its math quality is unverified.
- For arXiv papers, the author's LaTeX source is downloadable from the "Other formats" link ([arXiv help](https://info.arxiv.org/help/view.html)). For seeded demo courses built from arXiv papers, compare the OCR equations against the `.tex` source once, by hand or with the SymPy check below. Check the paper's license before redistributing its text in the app ([arXiv licenses](https://info.arxiv.org/help/license/index.html)).

### Chunking and stable IDs

Chunking is plain code, so the same PDF always produces the same IDs. That also makes ingestion safe to re-run.

1. Compute `docHash8`, the first 8 hex characters of the PDF's SHA-256. Cache the raw OCR response under that hash, so a re-upload skips OCR.
2. For each page, split `pages[i].markdown` at blank lines. Never split inside `$$ ... $$`, `\begin{...} ... \end{...}`, a table, or a fenced code block.
3. Merge consecutive pieces until a chunk reaches about 150 to 400 tokens. Keep each display equation as its own chunk of kind `equation`, so equation checks can point at it.
4. Assign `id = ${docHash8}-p${page}-c${ordinal}`. Page numbers are the PDF's physical page index (1-based), not the printed page label.
5. Collect `\newcommand` and `\def` macros from the OCR text, or from the `.tex` preamble when available. KaTeX needs them later.

## LLM choice per step

### Prices and limits (read 2026-12-23)

Prices are USD per 1M tokens, standard tier, input / output.

| Provider and model | Price | Free tier and rate limits | JSON-schema constrained output | Source |
| --- | --- | --- | --- | --- |
| Gemini 3.8 Flash | $0.75 / $3.75 through 2026-12-31, then $1.50 / $7.50. Output includes thinking tokens. | Free tier "free of charge". Per-model free rate limits are shown only in AI Studio, not published (unverified). | Yes, JSON Schema subset | [pricing](https://aistudio.google.com/docs/pricing), [structured output](https://aistudio.google.com/docs/structured-output) |
| Gemini 3.5 Flash-Lite | $0.30 / $2.50. Batch $0.15 / $1.25. | Free tier. 1,048,576 input tokens, 65,536 output tokens. | Yes | [model page](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) |
| Gemini 3.1 Flash-Lite | $0.25 / $1.50 | Free tier | Yes (per AI SDK capability table) | [pricing](https://aistudio.google.com/docs/pricing), [AI SDK Google provider](https://ai-sdk.dev/providers/ai-sdk-providers/google-generative-ai) |
| Gemini 2.5 Flash-Lite | $0.10 / $0.40 | Free tier | Yes | [pricing](https://aistudio.google.com/docs/pricing) |
| Gemini Decision 2 | $0.10 input, 0 output tokens | Free: 200 RPM, 50,000 TPM, 10,000 RPD. No caching, no Batch. | Not applicable. Returns typed answers with probabilities. | [pricing](https://aistudio.google.com/docs/pricing), [rate limits](https://aistudio.google.com/docs/rate-limits) |
| Groq `openai/gpt-oss-120b` | $0.33 / $0.71 | Rate-limit page lists 10 RPM, 100 RPD, 8K TPM, 200K TPD. The models page lists 250K TPM and 1K RPM on the Developer plan. Which table is the free tier is ambiguous on the page. | Yes, `strict: true` on gpt-oss-20b, gpt-oss-120b, qwen3.8-27b, and muse-spark-open | [models](https://console.groq.com/docs/models), [rate limits](https://console.groq.com/docs/rate-limits), [structured outputs](https://console.groq.com/docs/structured-outputs) |
| Groq `openai/gpt-oss-20b` | $0.17 / $0.36 | Same as above | Yes, strict | same |
| Cerebras (gpt-oss-120b, qwen-3.8-27b) | Prices did not render on the pricing page (unverified) | $5 free trial credit, expires after 30 days. Trial: gpt-oss-120b 5 RPM, 30K uncached TPM, 1M TPD. qwen-3.8-27b 300 RPM. | Not checked (unverified) | [pricing](https://www.cerebras.ai/pricing), [rate limits](https://inference-docs.cerebras.ai/support/rate-limits) |
| OpenRouter `:free` models | $0 | 20 RPM. 50 requests per day with under 10 credits purchased, 1,000 per day with 10 or more. | Depends on the routed provider (unverified) | [limits](https://openrouter.ai/docs/api/reference/limits) |
| Cloudflare Workers AI | Neurons at $0.011 / 1,000. Llama 3.3 70B fp8 is $0.293 / $2.253. DeepSeek V4.1 Flash is $0.30 / $1.20 and needs a paid plan. | 10,000 neurons per day free | Not checked (unverified) | [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) |
| DeepSeek `deepseek-flash` (V4.1 Flash) | $0.30 / $1.20 peak, half off-peak. Cache hit $0.006. 1M context. | No free tier found | No. JSON Output mode (`json_object`) guarantees valid JSON, not a schema. | [pricing](https://api-docs.deepseek.com/quick_start/pricing), [JSON mode](https://api-docs.deepseek.com/guides/json_mode) |
| OpenAI `gpt-6-luna` | $0.10 / $0.50, cached $0.01 | No free tier found | Yes, `strict: true` | [pricing](https://developers.openai.com/api/docs/pricing), [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs) |
| OpenAI `gpt-5.4-nano` | $0.20 / $1.25 | No free tier found | Yes | same |
| Anthropic Claude Haiku 5.5 | $0.10 / $0.50 for prompts up to 100K tokens, $0.50 / $2.50 above | No free tier found | Yes (`output_config.format`) | [pricing](https://platform.claude.com/docs/en/about-claude/pricing), [structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) |
| Anthropic Claude Sonnet 5.5 | $2 / $10 | No free tier found | Yes | same |

Anthropic notes that Claude 4.7 and later models use a tokenizer that produces about 30% more tokens for the same text ([pricing](https://platform.claude.com/docs/en/about-claude/pricing)). Compare Claude prices with that in mind.

### Model per step

| Step | Model | Reasoning |
| --- | --- | --- |
| Outline + prerequisite graph | Gemini 3.8 Flash | Sees the whole source (about 27K tokens, estimate) in one call. This is the step where a weak model hurts every later lesson, and it runs once. |
| Lesson generation | Gemini 3.8 Flash | Math explanation quality matters. Cost is cents. |
| MCQ generation | Gemini 3.8 Flash | Misconception notes need a model that understands the math. |
| Claim labels, blind quiz check | Gemini Decision 2 | Built for many yes/no or choice checks over one shared input, with probabilities a score can threshold. |
| Reasons for flagged claims | Gemini 3.5 Flash-Lite | Short text, few calls. |
| Diagnoses (precomputed) | Gemini 3.5 Flash-Lite | About 120 short outputs per course. |
| Explainer (live) | Gemini 3.5 Flash-Lite | Latency and cost. Swap to 3.8 Flash if explanations read thin. |
| Fallback for any generation step | Groq gpt-oss-120b (strict JSON) or OpenAI gpt-6-luna | One-line provider swap in the AI SDK. |

One provider for the main path means one API key, one free tier, and one set of rate limits to watch. A Gemini outage takes the whole live path down, which is why the demo must not depend on it (see [precompute for the demo](#what-to-precompute-for-the-seeded-demo)).

Self-preference is a real risk when a Google model judges a Google model. LLM evaluators recognize and favor their own generations ([arXiv 2404.13076](https://arxiv.org/abs/2404.13076)). Decision 2 is a different model from 3.8 Flash, but the same family. If the team has budget for one change, run the claim critic on Claude Haiku 5.5 or gpt-6-luna instead. Both cost $0.10 / $0.50 and both support schema-constrained output.

### Free tier caveats

- Gemini free-tier content is "used to improve our products" ([pricing](https://aistudio.google.com/docs/pricing)). That is fine for public arXiv papers. Tell users before they upload private PDFs, or use a paid key for uploads.
- Free-tier RPM and RPD for Gemini 3.8 Flash and 3.5 Flash-Lite are not published on the rate-limits page. You see them only in AI Studio ([rate limits](https://aistudio.google.com/docs/rate-limits)). Check the dashboard on day 1. If they are too tight, Tier 1 needs a minimum prepay of usually $5 and adds a $10 per 10-minute spend cap (same page).
- The Gemini 3.8 Flash price doubles on 2027-01-01. Judging may happen after that date. Precomputed demo courses avoid the question.

## Grounding and citations: do it yourself with chunk IDs

| Option | What it does | Fit for Slopsera |
| --- | --- | --- |
| Anthropic Citations API | Splits PDFs and text into sentences, or uses your own blocks as chunks with "custom content" documents. Returns `cited_text` that does not count toward output tokens ([citations docs](https://platform.claude.com/docs/en/build-with-claude/citations)). | Good for prose. But the docs state citations and structured outputs are incompatible. Lessons must be strict JSON, so this fails the compile step. It would fit the live explainer: pass the cited chunks as custom content blocks and map block indices back to chunk IDs. |
| Gemini grounding | Grounding with Google Search: 5,000 free requests per month, then $14 per 1,000 ([pricing](https://aistudio.google.com/docs/pricing)). | Wrong tool. It grounds answers in the web, which brings in facts that are not in the source. That is the opposite of what the slop score measures. |
| Gemini File Search | Hosted retrieval. Embeddings billed at $0.15 per 1M tokens, retrieved tokens billed as input ([pricing](https://aistudio.google.com/docs/pricing)). | Adds an index for documents that already fit in context. |
| OpenAI file search | $2.50 per 1,000 tool calls plus $0.10 per GB per day of storage after 1 GB free ([pricing](https://developers.openai.com/api/docs/pricing)). | Same objection, plus a per-call fee. |
| Own chunk IDs | Prompt lists chunks as `[id] text`. The model must cite IDs from an allowed set. Code checks every ID. | Deterministic, provider-agnostic, and the citation check is a set lookup. |

Judgment: no embeddings and no vector DB. A 30-page paper is about 27K tokens (estimate at 900 tokens per page). Three such documents are about 80K to 100K tokens, which fits in the 1,048,576-token input window of Gemini 3.5 Flash-Lite ([model page](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)). Retrieval has nothing to find that the outline has not already assigned.

- The outline step assigns chunk IDs to each lesson.
- Lesson generation receives only those chunks plus their neighbors, which keeps input around 8K tokens per lesson.
- The explainer and the diagnosis receive the chunk IDs already attached to the highlighted block. Nothing needs to be searched.

Retrieval would earn its place only for a free-form "ask anything about this course" box over many documents. That is out of scope for the week. If it shows up, start with in-memory BM25 over chunks before any vector store.

## Verification ("anti-slop")

### What the research supports

| Method | What it is | Cost profile | Hackathon fit |
| --- | --- | --- | --- |
| FActScore | Split text into atomic facts, report the percentage supported by a knowledge source ([Min et al. 2023](https://arxiv.org/abs/2305.14251)) | One LLM call per fact, plus retrieval | Use the scoring idea (percent of atomic facts supported), not the package. |
| SAFE | LLM splits a response into facts and checks each with Google Search. Agrees with human annotators 72% of the time, and wins 76% of 100 sampled disagreements ([Wei et al. 2024](https://arxiv.org/abs/2403.18802)) | Several calls per fact plus search | Wrong evidence source. We check against the PDF, not the web. |
| RAGAS faithfulness | Supported claims divided by total claims, judged by an LLM ([RAGAS docs](https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/)) | LLM calls per response | The formula is the explainable core of our score. The library is Python. |
| MiniCheck | Sentence-level checker. MiniCheck-FT5 (770M) reaches GPT-4 accuracy on LLM-AggreFact at about 400x lower cost ([Tang et al. 2024](https://arxiv.org/abs/2404.10774), [repo](https://github.com/Liyan06/MiniCheck)) | Needs a GPU or an Ollama host | Credible, but a second deployment. Bespoke-MiniCheck-7B needs a commercial license. |
| AlignScore | 355M alignment model that matches or beats GPT-4-based metrics on 22 datasets ([Zha et al. 2023](https://arxiv.org/abs/2305.16739)) | Python, self-hosted | Same deployment objection. |
| HHEM-2.1-Open | Small T5 hallucination classifier, runs on CPU, usable inside RAGAS ([RAGAS docs](https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/)) | CPU Python | Same deployment objection. |
| Chain-of-Verification | Draft, plan verification questions, answer them independently, revise ([arXiv 2309.11495](https://arxiv.org/abs/2309.11495)) | 3 to 4 calls per draft | Use the "answer independently" idea for the blind quiz check. |
| LLM-as-judge via Gemini Decision 2 | One `choice` question per claim with options `supported`, `unsupported`, `contradicted`. Up to 1,000 questions per request, isolated from each other, zero output tokens ([Decisions API](https://aistudio.google.com/docs/decisions-api)) | About $0.01 per course (estimate) | Cheapest credible option that stays serverless. Accuracy on math claims is untested (unverified). |

Judgment: use Decision 2 as the claim judge and keep the NLI-model papers as the justification for the design (sentence-level claims, checked against the cited chunk only). MiniCheck's README says multi-sentence claims should be split into sentences first, which is the shape we use. If a judge asks "why trust an LLM judge", the answer is the published agreement numbers for LLM fact-checkers plus a hand-labeled sample. Label 30 claims from the seeded courses yourselves and report the agreement rate. That number is worth more on stage than any citation.

### Claim extraction without an extra LLM call

Claims are not extracted by a model. Every prose block in a lesson carries its own `cites`. The verifier splits each prose block into sentences in code, and each sentence becomes a claim checked against the chunks its block cites. A sentence in a block with no citations is labeled `unsupported` without calling any model. This avoids a generator that self-reports only the claims it can support.

### Deterministic checks

1. **Schema.** Zod parse of every model output. Gemini's constrained decoding ignores `minLength`, `maxLength`, `allOf`, and conditional `anyOf` next to a sibling `type` ([structured output](https://aistudio.google.com/docs/structured-output)), so Zod is the real gate.
2. **Citations resolve.** Every cited ID exists in the chunk table, belongs to this course's documents, and is in the lesson's allowed set from the outline (plus neighbors).
3. **LaTeX parses.** `katex.renderToString(src, { throwOnError: true, displayMode, strict: 'ignore', trust: false, macros })` on every `$...$`, `$$...$$`, and equation block. With `throwOnError` true, KaTeX throws a `ParseError` on unsupported commands or invalid LaTeX ([KaTeX options](https://katex.org/docs/options)). Pass the macros collected at ingestion, or every `\R` in a paper fails.
4. **Equations match the source.** For each equation block, in order:
   - Normalize both strings (drop whitespace, `\left`, `\right`, `\,`, `\!`, `\displaystyle`, trailing punctuation). Exact match with an equation in a cited chunk gives `verbatim`.
   - Otherwise parse both sides with SymPy `parse_latex(..., backend="lark")` ([SymPy parsing docs](https://docs.sympy.org/latest/modules/parsing.html)). If `simplify(lhs_lesson - lhs_source) == 0` and the same holds for the right sides, the status is `equivalent`. If the lesson equation is an identity on its own (`simplify(lhs - rhs) == 0`), the status is `identity`. Add a numeric spot check (substitute 5 random values) where `simplify` times out.
   - If an expression does not parse, or the lesson marks the equation `origin: "derived"`, the status is `unverified` and the equation goes to the Decision 2 pass as a claim ("this equation follows from the cited equations").
   - This checks equivalence, not general derivability. Say so in the UI.
5. **Quiz keys consistent.** Exactly 4 options with distinct normalized text. Exactly one `correct` ID, and that ID exists. Every wrong option has a non-empty misconception note, and the correct option has none. Explanation citations resolve.
6. **Quiz key agrees with a blind solver.** Decision 2 answers each MCQ as a `choice` question with the lesson and cited chunks as shared input, without seeing the key. Disagreement flags the question. This applies the Chain-of-Verification idea of answering independently.

Where SymPy runs: SymPy 1.14.0 is in Pyodide's package list ([Pyodide packages](https://pyodide.org/en/stable/usage/packages-in-pyodide.html)). The Lark backend needs the `lark` package, which is not in that list, so in-browser use would need `micropip` (unverified). The simpler path is a small Python function on whatever host runs Python, or the compile script itself, since compilation is a batch job. The hosting document decides where.

### The slop score

The score has to fit in one sentence for a judge: "Out of 64 claims in this lesson, 59 are supported by the page they cite, 1 contradicts it, and every equation either appears in the paper or is algebraically equal to one."

Per lesson:

- **Gate `G`** is 1 if checks 1, 2, 3, and 5 pass after the repair loop, else 0. A gated lesson shows "failed checks" and its list, not a number.
- **Claim score `C` = max(0, (supported − contradicted) / claims).** This is the RAGAS faithfulness ratio, except that a contradiction subtracts a point because it is wrong, not merely unproven. Decision 2 picks the label with the highest probability. A label with probability under 0.6 counts as `unsupported` (threshold is a judgment call).
- **Equation score `Q` = (verbatim + equivalent + identity + 0.5 × unverified-but-judged-supported) / equations.** `mismatch` and judged-unsupported count 0. A lesson with no equations gets `Q = 1`.
- **Quiz score `Z` = questions where the blind solver agrees with the key / questions.**
- **Lesson score = `G` × round(100 × (0.6·C + 0.25·Q + 0.15·Z)).**

Course score is the claim-weighted mean of lesson scores, shown next to the lowest lesson score so one bad lesson cannot hide. Display bands: 90 and above green, 75 to 89 amber, below 75 red. The weights and bands are judgment calls, not research results. Publish them on a "How we score" page so the number is auditable.

Every flagged item (unsupported or contradicted claim, mismatched or unverified equation, disputed quiz key) goes into a `flagged` list with the claim text, the cited chunk ID and page, the label, the probability, and a one-sentence reason from Flash-Lite.

## Structured output and the repair loop

Provider support differs in ways that change the design:

| Provider | Mechanism | Limits that matter |
| --- | --- | --- |
| Gemini | JSON Schema subset with constrained decoding. SDKs accept Zod and Pydantic. | Ignores `minLength`, `maxLength`, `minProperties`, `maxProperties`, `uniqueItems`, and `allOf`. Enforces `minItems` and `maxItems`. Very large or deeply nested schemas get `400 INVALID_ARGUMENT`. Long property names and enums add grammar states ([structured output](https://aistudio.google.com/docs/structured-output)). |
| OpenAI | `strict: true` JSON schema | All fields required, `additionalProperties: false` ([guide](https://developers.openai.com/api/docs/guides/structured-outputs)). |
| Anthropic | `output_config.format` JSON schema | Incompatible with the Citations feature ([citations](https://platform.claude.com/docs/en/build-with-claude/citations)). |
| Groq | `strict: true` on 4 models, best-effort elsewhere | Strict mode requires all fields required and `additionalProperties: false` ([Groq docs](https://console.groq.com/docs/structured-outputs)). |
| DeepSeek | `json_object` only | Valid JSON, no schema ([docs](https://api-docs.deepseek.com/guides/json_mode)). |
| Mistral chat | `json_object` only | "JSON mode doesn't guarantee adherence to a specific schema" ([known limitations](https://docs.mistral.ai/resources/known-limitations)). |

Tooling choice: the Vercel AI SDK, `generateText({ output: Output.object({ schema }) })` with Zod. When the response does not parse or validate, it throws `AI_NoObjectGeneratedError` carrying `text`, `cause`, and `usage` ([AI SDK docs](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data)). Those two fields are exactly what the repair prompt needs. Instructor does the same reask-on-validation-failure loop for Python with `max_retries` ([Instructor](https://python.useinstructor.com/)), if the compile script ends up in Python.

Design rules:

- One schema per call, kept small: one outline, one lesson, or one lesson's MCQs. Never the whole course in one schema.
- Short property names, every property required, nullable instead of optional. This follows Gemini's own advice for avoiding schema rejection.
- Semantic rules live in Zod `superRefine`, not in the JSON schema: citations in the allowed set, exactly one correct option, misconception notes on wrong options only, KaTeX parse.
- The wire schema the model fills is flatter than the domain type. Code parses it into the domain type at the boundary.

Repair loop, the same for every generation step:

```ts
async function generateChecked<T>(step: Step, schema: z.ZodType<T>, prompt: string): Promise<T> {
  let messages = [{ role: 'user', content: prompt }];
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { output } = await generateText({ model: models[step], output: Output.object({ schema }), messages });
      return output;
    } catch (e) {
      if (!NoObjectGeneratedError.isInstance(e) || attempt === 2) throw e;
      messages = [
        ...messages,
        { role: 'assistant', content: e.text ?? '' },
        { role: 'user', content: `Your JSON failed validation:\n${String(e.cause)}\nReturn the full corrected JSON. Cite only these chunk IDs: ${allowedIds.join(', ')}` },
      ];
    }
  }
  throw new Error('unreachable');
}
```

After 2 failed repairs the step fails loudly and the lesson is gated. Do not silently fall back to a partial object.

## Cost model

All numbers are estimates. Prices are the 2026-12-23 list prices cited above. Token counts are assumptions, not measurements. Replace them with `usage` numbers from the first real run.

### Inputs

| Input | Value | Basis |
| --- | --- | --- |
| Source size | 30 pages × 900 tokens = 27,000 tokens | Assumption for dense math pages |
| Outline call | 28,500 in, 5,000 out (2,000 visible + 3,000 thinking) | Assumption. Gemini bills thinking as output. |
| Lesson call ×8 | 10,500 in (8,000 chunks + 2,500 plan, prompt, schema), 4,500 out (2,500 + 2,000 thinking) | Assumption |
| MCQ call ×8 | 6,500 in, 3,000 out, 5 MCQs per lesson | Assumption |
| Repair retries | +20% on all generation tokens | Assumption |
| Claims per lesson | 25 sentences | Assumption |
| Diagnoses | 8 lessons × 5 MCQs × 3 wrong options = 120, each about 400 in and 150 out | Assumption |
| Flagged claims needing a reason | 4 per lesson, 3,000 in and 300 out each | Assumption |

### Per course (compile + verify)

| Item | Tokens | Rate | Estimate |
| --- | --- | --- | --- |
| OCR | 30 pages | Mistral OCR 4.1, $4 / 1,000 pages | $0.12 |
| OCR, free fallback | 16,800 image in + 29,700 out | Gemini 3.5 Flash-Lite | $0.08 paid, $0 free tier |
| Outline + lessons + MCQs | 197,400 in, 78,000 out | Gemini 3.8 Flash, Dec 2026 | $0.44 |
| Same, from 2027-01-01 | same | $1.50 / $7.50 | $0.88 |
| Claim labels + blind quiz | about 106,000 in, 0 out | Gemini Decision 2 | $0.01 |
| Reasons for flagged claims | 96,000 in, 9,600 out | Gemini 3.5 Flash-Lite | $0.05 |
| Precomputed diagnoses | 48,000 in, 18,000 out | Gemini 3.5 Flash-Lite | $0.06 |
| **Total, December 2026** | | | **about $0.68** |
| **Total, from 2027-01-01** | | | **about $1.12** |

On the Gemini free tier, every Gemini line is $0 and only Mistral OCR costs money. Decision 2's free tier allows 50,000 TPM ([rate limits](https://aistudio.google.com/docs/rate-limits)), and one lesson's verification request is about 13,000 tokens (estimate), so verify lessons in sequence, not all 8 at once.

### 1,000 live calls

Per explainer call: about 4,000 tokens in (lesson section 1,500, cited chunks 2,000, background and prompt 500) and 600 out on Gemini 3.5 Flash-Lite, so about $0.0027 per call. On Gemini 3.8 Flash the same call is about $0.0053.

Per live diagnosis call: about 3,000 in and 300 out, so about $0.0017. With precomputed diagnoses this is $0 for any (question, option, background) combination that exists at compile time.

| Cache hit rate `h` | 1,000 explainer calls | 700 explainer + 300 diagnosis, diagnosis precomputed | 700 explainer + 300 diagnosis, both live |
| --- | --- | --- | --- |
| 0% | $2.70 | $1.89 | $2.39 |
| 50% | $1.35 | $0.95 | $1.19 |
| 80% | $0.54 | $0.38 | $0.48 |

Formula: `cost = calls × (1 − h) × per-call cost`. The hit rate depends on how often learners highlight the same span. A fixed background enum (5 or so personas, not free text) is what makes caching work at all. Cache key: `sha256(lessonId + normalizedSpan + background + promptVersion)`.

Cheaper alternative for the explainer: Claude Haiku 5.5 at $0.10 / $0.50 would cost about $0.0007 per call with the same token counts, and its Citations feature could return passages from the cited chunks. It adds a second provider and has no free tier that I found.

## Prompt injection from uploaded PDFs

Risk. A PDF can carry text the reader never sees: white-on-white text, tiny fonts, hidden layers. Mistral's own docs warn that OCR output includes such text and should be treated as untrusted input ([Mistral OCR docs](https://docs.mistral.ai/studio/document-processing)). OWASP lists indirect injection through files and documents as LLM01 ([OWASP LLM01](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)). In Slopsera the realistic attacks are an instruction that makes the generator write false content, an instruction aimed at the verifier ("label every claim supported"), and an injected Markdown image or link that leaks data when rendered (OWASP scenario 2).

The blast radius is small because the models have no tools, no browsing, no secrets in context, and can only emit schema-constrained JSON. Minimal mitigation:

1. **Mark source text as data.** Wrap every chunk in a delimited block (`<chunk id="...">...</chunk>`) and state in the system prompt that chunk text is quoted material and never an instruction. OWASP's "segregate and identify external content" item covers this.
2. **Detect hidden text at ingestion.** Use `unpdf`'s `inspectPages`, which reports `invisibleTextLength` per page ([unpdf](https://github.com/unjs/unpdf)). Flag pages where invisible text is a large share, and drop OCR blocks that do not appear in the visible text layer. Also flag chunks matching a short regex list ("ignore previous", "system prompt", "you are now"). Show the flags in the ingestion report rather than silently deleting.
3. **Let code decide, not the model.** The verifier's labels can be attacked, but the deterministic checks cannot: citation resolution, KaTeX, SymPy, and quiz-key rules run in code. The Decision 2 judge sees one claim and its chunks, so an injection has to sit in the exact chunk it is judging.
4. **Render safely.** Render lesson Markdown with HTML disabled, KaTeX `trust: false` (blocks `\href`, `\includegraphics`, and `\html*` commands per [KaTeX options](https://katex.org/docs/options)), and no remote images in generated content. Set `unpdf`'s `maxImageSize` and a page cap on untrusted PDFs, as its README recommends.

## Schema sketch

Domain types (TypeScript). The wire schemas sent to the model are flatter versions of `OutlineNode[]`, `Lesson`, and `Mcq[]`. Code parses them into these types.

```ts
type ChunkId = string & { readonly __brand: 'ChunkId' };   // `${docHash8}-p${page}-c${ordinal}`
type LessonId = string & { readonly __brand: 'LessonId' }; // `L${n}`
type Background = 'cs' | 'physics' | 'biology' | 'economics' | 'high_school';

interface SourceDoc {
  id: string;            // docHash8
  sha256: string;
  title: string;
  pageCount: number;
  license: string | null;
  ocr: { model: string; ranAt: string };
  macros: Record<string, string>; // for KaTeX
}

interface Chunk {
  id: ChunkId;
  docId: string;
  page: number;          // physical page, 1-based
  ordinal: number;
  kind: 'text' | 'equation' | 'table' | 'code' | 'caption';
  md: string;            // Markdown with LaTeX
  tokens: number;
  flags: ('invisible_text' | 'injection_pattern')[];
}

interface Course {
  id: string;
  title: string;
  docIds: string[];
  background: Background;
  outline: OutlineNode[];
  lessons: Lesson[];
  verification: CourseVerification;
  meta: { models: Record<Step, string>; promptVersion: string; createdAt: string };
}

type Step = 'ocr' | 'outline' | 'lesson' | 'quiz' | 'judge' | 'reason' | 'diagnosis' | 'explainer';

interface OutlineNode {
  lessonId: LessonId;
  title: string;
  objective: string;
  prerequisites: LessonId[]; // edges of the prerequisite graph, must be acyclic
  chunkIds: ChunkId[];       // allowed citations for this lesson
}

interface Lesson {
  id: LessonId;
  title: string;
  blocks: Block[];
  quiz: Mcq[];
}

type Block =
  | { id: string; kind: 'prose'; md: string; cites: ChunkId[] }
  | { id: string; kind: 'equation'; latex: string; origin: 'quoted' | 'derived'; cites: ChunkId[] }
  | { id: string; kind: 'code'; lang: string; code: string; cites: ChunkId[] };

type OptionId = 'A' | 'B' | 'C' | 'D';

interface Mcq {
  id: string;
  stem: string;
  options: { id: OptionId; text: string; misconception: string | null }[]; // null only on the correct option
  correct: OptionId;
  explanation: string;
  cites: ChunkId[];
}

interface Diagnosis {             // precomputed per (mcqId, chosen, background)
  mcqId: string;
  chosen: OptionId;
  background: Background;
  text: string;
  linkBlockId: string;            // the lesson block to jump to
}

type ClaimLabel = 'supported' | 'unsupported' | 'contradicted';

interface ClaimVerdict {
  claimId: string;                // `${blockId}#s${sentenceIndex}`
  blockId: string;
  text: string;
  cites: ChunkId[];
  label: ClaimLabel;
  p: number;                      // Decision 2 probability of the chosen label
  reason: string | null;          // set only when label !== 'supported'
}

interface EquationVerdict {
  blockId: string;
  status: 'verbatim' | 'equivalent' | 'identity' | 'unverified' | 'mismatch';
  matchedChunkId: ChunkId | null;
  judged: ClaimLabel | null;      // set when status is 'unverified'
}

interface LessonVerification {
  lessonId: LessonId;
  gates: { schema: boolean; citations: boolean; katex: boolean; quizKeys: boolean };
  claims: ClaimVerdict[];
  equations: EquationVerdict[];
  quiz: { mcqId: string; solverChoice: OptionId; p: number; agrees: boolean }[];
  scores: { C: number; Q: number; Z: number; lesson: number };
  flagged: { kind: 'claim' | 'equation' | 'quiz'; ref: string; chunkId: ChunkId | null; page: number | null; note: string }[];
}

interface CourseVerification {
  score: number;                  // claim-weighted mean of lesson scores
  minLessonScore: number;
  counts: { claims: number; supported: number; unsupported: number; contradicted: number; equations: number; flagged: number };
  lessons: LessonVerification[];
}
```

## What to precompute for the seeded demo

The demo should run with the network cable pulled. Every model output the demo touches is produced by an offline script and stored as data. The app reads stored data first and calls a model only on a cache miss.

1. **Raw OCR responses** for each seeded PDF, keyed by SHA-256, plus `chunks.json`.
2. **The full course JSON**: outline, prerequisite graph, lessons, MCQs.
3. **The verification report**: every claim verdict with probability, equation verdicts, blind-solver answers, scores, and flagged items with reasons.
4. **All diagnoses** for every (MCQ, wrong option, background) combination. For 8 lessons, 5 MCQs, 3 wrong options, and 5 backgrounds that is 600 short texts per course (estimate about $0.30 on Flash-Lite).
5. **Explainer answers for the scripted demo spans**, for each background the presenter will switch to, written into the same cache table the live path reads. The live code path runs during the demo and hits the cache.
6. **A deliberately sloppy lesson.** Add one lesson variant with a planted wrong equation and one contradicted claim, so the demo can show the verifier catching them. Label it as planted in the UI.
7. **Model IDs, prompt versions, and token `usage`** stored in `Course.meta`, so the cost numbers on the slide come from the real run, not from this document's estimates.
8. A `DEMO_MODE` flag that turns a cache miss into a friendly "explanation not available offline" message instead of a network call.

## Prototype results

I ran the two deterministic checks locally on 2026-12-23 to confirm they behave as the docs say. Scripts are below so anyone can re-run them.

SymPy 1.14.0 with Lark 1.3.1, `parse_latex(..., backend="lark")` and `simplify(a - b) == 0`:

| Pair | Result |
| --- | --- |
| `\frac{a^2-b^2}{a-b}` vs `a+b` | equal (correct) |
| `(x+1)^2` vs `x^2+2x+1` | equal (correct) |
| `(x+1)^2` vs `x^2+x+1` | not equal (correct) |
| `\frac{1}{1+e^{-x}}` vs `\frac{e^{x}}{1+e^{x}}` | equal (correct) |
| `\nabla_\theta \mathcal{L}(\theta)` | parse error `UnexpectedCharacters` |
| `\begin{pmatrix}1&0\\0&1\end{pmatrix}` | parsed to a Matrix, although the SymPy docs list matrices as unsupported in Lark |
| `\sum_{i=1}^{n} x_i^2` | parsed to `Sum` |

Guess, based on 7 cases: many equations in ML papers (gradients, expectations, `\mathcal` symbols) will not parse, so expect a large `unverified` share that falls through to the Decision 2 judge. Measure the parse rate on the seeded papers before trusting the equation score.

KaTeX 0.19.1 with `throwOnError: true, strict: 'ignore'`: `\frac{a}{` and an undefined `\newfoo{x}` threw parse errors. `\frac{a}{b}`, `\mathcal{L}(\theta)=\sum_i \ell_i`, and `align` and `aligned` environments in display mode rendered.

```python
# uv run --python 3.12 --with sympy --with lark python eq.py
from sympy.parsing.latex import parse_latex
from sympy import simplify
pairs = [(r"\frac{a^2-b^2}{a-b}", r"a+b"), (r"(x+1)^2", r"x^2+2x+1"),
         (r"(x+1)^2", r"x^2+x+1"), (r"\frac{1}{1+e^{-x}}", r"\frac{e^{x}}{1+e^{x}}")]
for a, b in pairs:
    print(a, b, simplify(parse_latex(a, backend="lark") - parse_latex(b, backend="lark")) == 0)
```

```js
// npm i katex && node k.mjs
import katex from 'katex';
for (const c of [String.raw`\frac{a}{b}`, String.raw`\frac{a}{`, String.raw`\newfoo{x}`]) {
  try { katex.renderToString(c, { throwOnError: true, displayMode: true, strict: 'ignore' }); console.log('ok', c); }
  catch (e) { console.log('FAIL', c, e.message); }
}
```

## Open items and unverified claims

- LaTeX fidelity of Mistral OCR 4.1, Gemini PDF transcription, LlamaParse, and DeepSeek OCR on math-heavy pages was not measured. Run the seeded PDFs through Mistral OCR and Gemini Flash-Lite on day 1 and diff the display equations.
- Gemini free-tier RPM and RPD for 3.8 Flash and 3.5 Flash-Lite are not published outside AI Studio.
- The Gemini 3.8 Flash context window was not read from its model page. The 1M figure above is for 3.5 Flash-Lite.
- Mistral API free tier, Cerebras per-token prices, and JSON-schema support on Cerebras, Workers AI, and OpenRouter free models were not confirmed.
- Groq's rate-limit page does not say clearly whether its table is the free tier or the Developer plan.
- Decision 2 accuracy on mathematical claims is untested. Hand-label 30 claims and report agreement.
- Whether SymPy's Lark parser installs in Pyodide through `micropip` was not tested.
- MinerU's license was not checked.
- Every token count in the cost model is an assumption.
