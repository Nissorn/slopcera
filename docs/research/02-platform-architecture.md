# Slopsera platform architecture: hosting, data, and cost

Scope: the web platform, hosting, and data slice of Slopsera for ForgeHacks (build week ending with submission on December 28, 2026). The AI pipeline (PDF parsing, model choice, verification) and idea validation are covered in other documents. Where this document touches the pipeline, it only names the hosting constraint the pipeline must fit.

All sources were read on 2026-12-23. Free-tier numbers change often. Re-check the pricing links in [Sources](#sources) before you depend on a number. Labels used below:

- **Sourced** means the number or fact comes from the linked page.
- **Derived** means arithmetic on sourced numbers.
- **Estimate** means a guess with its inputs stated.
- **Unverified** means I could not confirm it from a primary source.

## Recommendation

Use Cloudflare for everything. Run one Astro app on Workers with static assets, D1 for data, Workflows for the compile job, AI Gateway in front of every LLM call, and the Agents SDK `createMcpHandler` for the MCP server in the same Worker. Pre-render lessons (markdown, KaTeX, code highlighting) to HTML at publish time. Build the seed courses into static assets so the demo catalog keeps working even if the dynamic quota runs out.

Four facts drove the choice:

1. Static asset requests on Workers are free and unlimited on every plan ([Workers pricing][cf-pricing], sourced). The seeded catalog cannot be taken down by judge traffic or billed for it.
2. Workflows steps have unlimited wall-clock time, and time spent waiting on network I/O does not count as CPU time ([Workflows limits][cf-wf-limits], sourced). A 1-5 minute chain of LLM calls fits without any timeout work-around. Vercel Hobby caps a function at 300 seconds ([Vercel duration][v-duration], sourced), and Supabase Edge Functions on Free cap at 150 seconds ([Supabase function limits][sb-fn-limits], sourced).
3. The Workers Free plan fails closed. Over the daily limit, Workers returns Error 1027 and the counter resets at 00:00 UTC ([Workers limits][cf-limits], sourced). There is no bill and no 30-day pause. Vercel Hobby can pause a team for up to 30 days after it exceeds a limit ([Vercel Hobby][v-hobby], sourced). Supabase Free pauses projects after one week of inactivity ([Supabase pricing][sb-pricing], sourced), which is a real risk if judging happens weeks after submission.
4. AI Gateway caching, rate limiting, and spend caps are free core features ([AI Gateway pricing][cf-aig-pricing], sourced). That covers the AI spend cap without writing a billing system.

The main risk is the Workers Free CPU limit of 10 ms per invocation, which also applies per Workflow step ([Workers limits][cf-limits], [Workflows limits][cf-wf-limits], sourced). Network waits do not count, but rendering a long lesson with KaTeX or parsing a PDF inside a Worker may exceed 10 ms (unverified, not measured). The fix is to keep heavy CPU work out of the Worker (see [Gotchas](#gotchas)) or to pay $5/month for Workers Paid, which raises the default to 30 seconds of CPU per invocation ([Workers pricing][cf-pricing], sourced). I recommend measuring this on day 1 with `wrangler tail` and upgrading if `exceededCpu` appears. The upgrade is reversible.

## Stack comparison

Four candidate stacks, with the free-tier numbers that matter for Slopsera. Every number links to the page it came from.

| Dimension | (a) Cloudflare: Workers + D1 + R2 + Workflows + KV + AI Gateway | (b) Vercel Hobby + Supabase Free | (c) Vercel Hobby or Netlify Free + Neon or Turso + Clerk | (d) Static-first: Astro static build + tiny API |
| --- | --- | --- | --- | --- |
| Dynamic requests | 100,000/day, reset 00:00 UTC ([cf-limits]) | 1,000,000 function invocations/month ([v-hobby]) | Vercel as (b). Netlify: 300 credits/month, 2 credits per 10k web requests ([nl-pricing]) | Only the AI and publish API is dynamic. Host it on any of (a)-(c) |
| Static requests | Free and unlimited ([cf-pricing]) | 1,000,000 CDN requests, 100 GB transfer/month ([v-hobby]) | Netlify bandwidth is 20 credits per GB ([nl-pricing]) | Same as the host |
| CPU per request | 10 ms CPU on Free. 30 s default, 5 min max on Paid ([cf-limits]) | 4 active CPU-hours/month ([v-hobby]) | Vercel as (b) | Same as the host |
| Function timeout | HTTP: no wall-clock limit while the client is connected. Queue consumer and cron: 15 min ([cf-limits]) | 300 s on Hobby ([v-duration]). Supabase Edge Functions: 150 s wall clock and 2 s CPU on Free ([sb-fn-limits]) | Netlify: 60 s sync, 15 min background ([nl-fn-config]) | Same as the host |
| Long-job runner | Workflows: unlimited wall time per step, 3,000 steps/day, 100 concurrent instances on Free ([cf-wf-limits], [cf-pricing]) | Vercel Workflows: 50,000 events/month on Hobby ([v-hobby]). Or Inngest Free: 50k executions/month, 5 concurrent steps ([inngest]) | Netlify background functions run 15 min on Free ([nl-bg]). Or Trigger.dev Free: $5 credits/month, 20 concurrent runs, no max duration ([trigger]) | Needs one of the runners on the left |
| Database | D1: 500 MB per database, 5 GB per account, 5M rows read/day, 100k rows written/day ([cf-d1-limits], [cf-pricing]) | Postgres: 500 MB, 5 GB egress, 2 active projects ([sb-pricing]) | Neon: 1 GB storage and 100 CU-hours per project, 5 GB egress ([neon]). Turso: 5 GB, 500M rows read and 10M written per month ([turso]) | Course JSON in git. No database for the catalog |
| File storage | R2: 10 GB-month, 1M Class A, 10M Class B ops, free egress ([cf-pricing]) | Supabase: 1 GB ([sb-pricing]) | Vercel Blob (Hobby storage, [v-hobby]). Numbers not checked | Repo or object storage |
| Vector search | Vectorize: 5M stored and 30M queried dimensions/month ([cf-pricing]) | pgvector in the same Postgres (not checked on a primary page) | pgvector on Neon (not checked) | None |
| Auth | Build it: edit tokens or GitHub OAuth | Supabase Auth: 50,000 MAU ([sb-pricing]) | Clerk Hobby: 50,000 MRU per app ([clerk]) | None for readers |
| Cold start | V8 isolates, which Cloudflare says start about 100 times faster than a Node process in a container ([cf-how]) | Fluid compute pre-warms production functions and caches bytecode ([v-fluid]). Supabase Free: paused after 1 week idle ([sb-pricing]) | Neon scales to zero after 5 min and restarts in "a few hundred milliseconds" ([neon]) | None for static pages |
| Over-limit behavior | Fails with an error, resets daily ([cf-limits]) | Vercel Hobby may pause up to 30 days ([v-hobby]) | Netlify Free stops at the credit limit (assumed from the credit model, unverified) | Static pages keep working |
| Remote MCP | `createMcpHandler`, stateless, same Worker ([cf-mcp-handler]) | `mcp-handler` in a Next.js route, 300 s per tool call on Hobby ([v-mcp]) | Same as (b) on Vercel | Needs the API host |
| DX for a 1-week build (judgment) | One repo, one `wrangler` config, local emulation of D1 and Workflows. Workflows API is new to most people | Most familiar stack. Supabase gives auth and storage for free. Two dashboards | Three or four vendors and dashboards to wire | Fastest to a demo. Creator publishing needs a rebuild per course |
| Lock-in (judgment) | D1 is SQLite, so the schema moves to Turso or libSQL. Workflows and bindings are Cloudflare-only | Postgres and Next.js are portable. Supabase Auth is not | Low per piece, high wiring cost | Lowest |

The table cites short reference names. They resolve to the URLs in [Sources](#sources).

### Why not the others

**Vercel + Supabase (b).** It is the most familiar stack and would work. Two things count against it here. The compile job can exceed the 300 second Hobby function limit at the 5 minute end, so it needs Vercel Workflows or Inngest anyway. The Supabase one-week inactivity pause can take the demo offline during judging unless someone pings it ([Supabase pricing][sb-pricing], sourced).

**Vercel or Netlify + Neon or Turso + Clerk (c).** Each free tier is generous, but this stack has the most moving parts for a one-week build. Netlify Free has 300 credits per month, and each production deploy costs 15 credits ([Netlify pricing][nl-pricing], sourced). That allows at most 20 production deploys per month if nothing else spends credits (derived). A hackathon team deploys more than that in the final two days.

**Static-first (d).** This is the right rendering strategy and the wrong whole architecture. A static catalog survives any traffic. But creators and external agents publish through the app and the MCP server, and a git commit plus rebuild per course is slow and needs a write token to the repo. Cloudflare Pages Free allows 500 builds per month ([Pages limits][cf-pages-limits], sourced), which is enough, but the flow is awkward. The recommendation keeps the static part of (d) for seed courses and moves user-published courses to D1 with pre-rendered HTML.

## Run the compile job as a Cloudflare Workflow

The compile job is several LLM calls over 1-5 minutes. Each platform handles this differently:

- **Cloudflare Workflows.** Each `step.do()` is retried on failure and its result is saved, so a crash resumes at the last finished step. Wall-clock time per step is unlimited. CPU time per step is 10 ms on Free. Free allows 1,024 steps per Workflow, 100 concurrent instances, 3,000 steps per day, and 3 days of instance state retention ([Workflows limits][cf-wf-limits], [Workers pricing][cf-pricing], sourced). The pricing page says Cloudflare will not bill steps and storage before a start date in its billing changelog ([Workers pricing][cf-pricing], sourced).
- **Cloudflare Queues.** Now included on Workers Free with 10,000 operations per day and 24-hour retention ([Workers pricing][cf-pricing], sourced). A consumer invocation can run 15 minutes ([Workers limits][cf-limits], sourced). It works, but you write the step state and retries yourself.
- **Vercel Functions and Vercel Workflows.** Hobby allows 300 seconds per function and no extended duration. Pro allows 800 seconds, or 1,800 seconds in beta ([Vercel duration][v-duration], sourced). Vercel Workflows saves completed step results and resumes after a crash, with 50,000 events per month on Hobby ([Vercel Workflows][v-workflows], [Vercel Hobby][v-hobby], sourced).
- **Supabase Edge Functions.** 150 seconds wall clock and 2 seconds CPU on Free, 400 seconds on Pro ([Supabase function limits][sb-fn-limits], sourced). Too short for one function. You would chain functions.
- **Inngest Free.** 50,000 executions per month and 5 concurrent steps. Execution pauses at the quota until you upgrade ([Inngest pricing][inngest], sourced). Steps run inside your own functions, so each step still has the host's timeout (inferred from how Inngest works, not checked on a primary page).
- **Trigger.dev Free.** $5 of usage credits per month and 20 concurrent runs. Runs have no maximum duration. Compute on the small-1x machine is $0.0000338 per second plus $0.000025 per run ([Trigger.dev pricing][trigger], sourced). A 3-minute run costs about $0.0061 (derived), so $5 covers about 800 runs per month (derived). It adds a second vendor and a second deploy.

**Pick Workflows.** It runs in the same Worker as the app, so it reads and writes D1 through bindings with no extra credentials. Suggested step layout, one LLM call per step so each step stays small and retryable:

1. `load-chunks`: read the source chunks for the course from D1.
2. `outline`: one LLM call that returns the lesson list.
3. `lesson-<n>`: one LLM call per lesson for body, quiz, and citations. Write the draft row to D1 inside the step.
4. `verify-<n>`: verification calls (owned by the AI pipeline document).
5. `render-<n>`: markdown to HTML for one lesson. Keep it per lesson to stay under the CPU limit.
6. `finish`: set `compile_job.status = 'ready'`.

A 10-lesson course uses about 32 steps (derived from the layout above). At 3,000 steps per day, Free allows about 90 compiles per day (derived). Make each step idempotent with upserts keyed by `(course_id, position)`, because Workflows retries a failed step.

Two limits are unclear. The Workflows limits page lists Free subrequests as "50/request" per Workflow instance ([Workflows limits][cf-wf-limits], sourced), but it does not say whether the 50 counts per step invocation or per whole instance (unverified). If it counts per instance, a compile with more than about 50 LLM calls fails on Free. D1 queries count against a separate limit of 50 per invocation on Free ([D1 limits][cf-d1-limits], sourced). Both reasons favour few calls per step and batched D1 writes.

## Host the MCP server in the same Worker

The cheapest remote MCP server is a route in the app Worker. The Agents SDK `createMcpHandler` builds a fresh MCP server per request, so it needs no Durable Object, session, or WebSocket ([Cloudflare MCP server][cf-mcp-handler], sourced). The older `McpAgent` class is now marked deprecated and feature-frozen ([Cloudflare Agents docs index][cf-agents-llms], sourced). Do not start on `McpAgent`.

Cost: each MCP call is one Worker request and counts toward the 100,000 per day Free limit (derived from [Workers limits][cf-limits]). The handler docs say CORS headers are not authentication and the endpoint needs OAuth or another layer ([Cloudflare MCP server][cf-mcp-handler], sourced). The docs show a pattern that reads a `Bearer` token, verifies it, and passes `authInfo` to the handler. For the hackathon, verify the bearer token against a hashed creator API token in D1 and skip OAuth.

Suggested tools: `import_course` (takes the same JSON schema as the HTTP import endpoint and creates a draft), `get_course_schema`, `get_draft_status`, and `publish_course`. Publishing through MCP should create a draft, and the creator token decides whether it can publish.

Vercel is the alternative. It documents `mcp-handler` in a Next.js route at `/api/mcp`, with each tool call limited by the function duration, 300 seconds on Hobby ([Vercel MCP][v-mcp], sourced).

## Render math at publish time with KaTeX

Use `remark-math` plus `rehype-katex` and run it once when a lesson is published. Store the HTML in `lesson.body_html`.

- `rehype-katex` renders math at compile time, so the page needs no client-side JavaScript for math ([rehype-katex readme][rehype-katex], sourced). The page still needs `katex.css` ([remark-math readme][remark-math], sourced).
- `katex.renderToString` produces HTML on the server ([KaTeX API][katex-api], sourced).
- `rehype-mathjax` also renders at compile time. Its SVG output build is about 566 KB and its CHTML build is about 154 KB, against about 1 KB for its browser-only build ([rehype-mathjax readme][rehype-mathjax], sourced). That size goes into the Worker bundle if you render in the Worker. The Worker size limit is 64 MiB ([Workers limits][cf-limits], sourced), so it fits, but more code means more CPU per render (inferred).
- KaTeX supports less LaTeX than MathJax (unverified on a primary page this session). LLM-written math sometimes uses unsupported macros. Set `throwOnError: false`, which shows invalid input as red source text instead of failing ([KaTeX API][katex-api], sourced). Flag lessons with render errors in the verification report.

Pre-rendering is the important decision, not the library. It moves CPU out of the reader's request, which matters with a 10 ms CPU budget per request on Workers Free ([Workers limits][cf-limits], sourced). It also makes every reader see the same output. Render in the `render-<n>` Workflow step. If that step exceeds 10 ms CPU on Free, render in the creator's browser during review and upload the HTML with the draft, or move to Workers Paid.

For seed courses, render at build time. Astro's content collections run the same remark and rehype plugins at build, and the pages ship as static assets. Cloudflare documents Astro on Workers ([Cloudflare Astro guide][cf-astro], sourced). Next.js on Workers now goes through vinext ([Cloudflare Next.js guide][cf-next], sourced), which is less proven for a one-week build (judgment).

Quizzes run in the browser. Ship the quiz items in the page as JSON and grade on the client. Reading and quizzing then cost one Worker request per page and zero for static seed pages.

## Cache and cap every live AI call

Two features call the LLM while a learner reads. Both have small input spaces if you design for it.

**Wrong-answer diagnosis has a finite key.** The input is `(quiz_item_id, chosen_option, background)`. With 4 options and one correct answer, each quiz item has 3 possible wrong answers (derived). You can precompute all diagnoses during compile and make this feature zero live calls. If you keep it live, the first learner per key pays and everyone after reads the cache.

**Explainer on highlighted text.** The input is open-ended. To raise the hit rate:

- Snap the highlight to the enclosing sentence or block, then hash the normalized text.
- Make `background` a fixed list, for example `cs`, `biology`, `finance`, `high-school`. Free text never hits the cache and may contain personal data.
- Key: `sha256(kind | lesson_id | lesson_version | span_hash | background | prompt_version | model)`. Include `lesson_version` so edits invalidate old answers.

**Where to store the cache.** Use a D1 table, not KV. KV Free allows 1,000 writes per day and 1 write per second per key ([KV limits][cf-kv-limits], sourced). D1 Free allows 100,000 rows written per day ([Workers pricing][cf-pricing], sourced). Also pass the same key to AI Gateway with `cf-aig-cache-key` and `cf-aig-cache-ttl` ([AI Gateway caching][cf-aig-cache], sourced). AI Gateway's default cache key includes the provider `Authorization` header ([AI Gateway caching][cf-aig-cache], sourced), so without a custom key, BYOK users and the server key would never share entries. The cache TTL can be up to 1 month ([AI Gateway limits][cf-aig-limits], sourced). The D1 table is the durable copy.

**Rate limits, in three layers:**

1. Per IP at the Worker. The Workers Rate Limiting binding takes any string key, so use `explain:${CF-Connecting-IP}`. The period must be 10 or 60 seconds, the limit applies per Cloudflare location, and counts are approximate and eventually consistent ([Rate Limiting binding][cf-ratelimit], sourced). Whether this binding is free on Workers Free is not stated on that page (unverified). Treat it as a soft limit.
2. Per gateway at AI Gateway. Gateway rate limiting supports fixed or sliding windows and returns 429 over the limit ([AI Gateway rate limiting][cf-aig-rl], sourced). Set one global ceiling, for example 60 requests per minute (estimate, tune after the first day).
3. Spend caps with AI Gateway policies. A policy can cap spend for everyone or per user and send alerts near the cap. Cached responses do not count toward the budget ([AI Gateway policies][cf-aig-policies], sourced). The first policy you publish turns on enforcement, and requests that match no policy get 403 ([AI Gateway policies][cf-aig-policies], sourced). Add an "Everyone, all models" spend cap first. Pass a per-IP hash in `cf-aig-metadata` if you want per-visitor caps ([AI Gateway policies][cf-aig-policies], sourced).

Put Cloudflare Turnstile on the compile and import endpoints. The Free plan allows 20 widgets and unlimited challenges ([Turnstile plans][cf-turnstile], sourced).

**Bring your own key without storing it.** Keep the key in the browser (`sessionStorage`), send it in a request header to the Worker over HTTPS, and have the Worker forward it as the provider `Authorization` header through AI Gateway. AI Gateway forwards a provider authorization header if you send one ([AI Gateway BYOK][cf-aig-byok], sourced). Set `cf-aig-collect-log: false` on these requests so AI Gateway does not store the log ([AI Gateway logging][cf-aig-logging], sourced). Never write the key to D1, and strip it from any error you log. Note that AI Gateway's own "BYOK" feature stores your keys in Secrets Store ([AI Gateway BYOK][cf-aig-byok], sourced). That feature is for the server key, not for learner keys. BYOK requests should skip the server spend cap but keep the per-IP rate limit.

## Use anonymous creators with edit tokens

Readers never log in. For creators, the lightest acceptable option is an anonymous creator account with a secret token:

- "Start a course" creates a `creator` row and returns a random 32-byte token once. Store only its SHA-256 hash.
- The browser keeps the token in `localStorage` and sends it as `Authorization: Bearer`. The same token works for the HTTP import endpoint and the MCP server.
- Show the token with a "save this" warning. A lost token means a lost edit right. That is acceptable for a demo.

Add GitHub OAuth only if time allows, for display names and token recovery. GitHub's web application flow is the standard flow for browser apps, and GitHub does not support the implicit grant ([GitHub OAuth docs][gh-oauth], sourced). Magic links need an email sender, which is another vendor (judgment). Hosted auth such as Clerk Hobby (50,000 MRU per app, [Clerk pricing][clerk]) or Supabase Auth (50,000 MAU on Free, [Supabase pricing][sb-pricing]) is fine on stack (b) or (c), but on Cloudflare it adds a vendor for a feature judges will not test.

## Keep the data model to ten tables

All tables live in one D1 database. D1 supports the SQLite JSON functions and FTS5 full-text search ([D1 SQL statements][cf-d1-sql], sourced), so quiz options can be JSON and catalog search needs no extra service. Each D1 row can hold up to 2 MB ([D1 limits][cf-d1-limits], sourced), which is enough for a rendered lesson.

```sql
CREATE TABLE creator (
  id TEXT PRIMARY KEY,
  display_name TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  github_login TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE course (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  creator_id TEXT NOT NULL REFERENCES creator(id),
  title TEXT NOT NULL,
  summary TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'hidden')),
  version INTEGER NOT NULL DEFAULT 1,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('pdf', 'import', 'mcp', 'seed')),
  published_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE lesson (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES course(id),
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  body_md TEXT NOT NULL,
  body_html TEXT,
  youtube_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (course_id, position)
);

CREATE TABLE source_chunk (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES course(id),
  doc_name TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  page_from INTEGER,
  page_to INTEGER,
  text TEXT NOT NULL,
  UNIQUE (course_id, doc_name, ordinal)
);

CREATE TABLE citation (
  id TEXT PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lesson(id),
  chunk_id TEXT REFERENCES source_chunk(id),
  url TEXT,
  quote TEXT,
  marker TEXT NOT NULL
);

CREATE TABLE quiz_item (
  id TEXT PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lesson(id),
  position INTEGER NOT NULL,
  stem_md TEXT NOT NULL,
  options_json TEXT NOT NULL,
  answer_index INTEGER NOT NULL,
  explanation_md TEXT,
  UNIQUE (lesson_id, position)
);

CREATE TABLE compile_job (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES course(id),
  workflow_instance_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'ready', 'failed')),
  current_step TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE verification_report (
  id TEXT PRIMARY KEY,
  compile_job_id TEXT NOT NULL REFERENCES compile_job(id),
  lesson_id TEXT REFERENCES lesson(id),
  verdict TEXT NOT NULL CHECK (verdict IN ('pass', 'warn', 'fail')),
  findings_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE flag (
  id TEXT PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lesson(id),
  quiz_item_id TEXT REFERENCES quiz_item(id),
  kind TEXT NOT NULL CHECK (kind IN ('factual', 'citation', 'quiz', 'render', 'other')),
  note TEXT,
  reporter_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected')),
  created_at INTEGER NOT NULL
);

CREATE TABLE ai_cache (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('explain', 'diagnose')),
  lesson_id TEXT NOT NULL,
  response_json TEXT NOT NULL,
  model TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
```

Notes on the shape:

- `compile_job` and `creator` are the two tables beyond the list in the brief. The UI needs a job status to poll, and edit rights need an owner.
- `source_chunk` stores extracted text only. Store original PDFs in R2 only if the AI pipeline needs them later. R2 Free has 10 GB-month of storage and free egress ([Workers pricing][cf-pricing], sourced).
- `reporter_hash` is a salted hash of the IP so flags can be de-duplicated without storing IPs.
- The JSON-schema import endpoint and the MCP `import_course` tool write the same rows as a compile job, so there is one publish path.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    R[Reader: lesson page, client-side quiz]
    C[Creator: PDF text extraction, review, publish]
  end
  A[External agent] -->|MCP over Streamable HTTP, bearer token| W

  subgraph Cloudflare
    S[Static assets: seed courses, JS, CSS, katex.css]
    W[Worker: Astro SSR, JSON API, /mcp via createMcpHandler]
    RL[Rate Limiting binding, Turnstile]
    WF[Workflow: compile job, one LLM call per step]
    D[(D1: courses, lessons, quiz, chunks, flags, ai_cache)]
    R2[(R2: optional original PDFs)]
    G[AI Gateway: cache, rate limit, spend policy]
  end
  P[LLM provider]

  R -->|seed pages| S
  R -->|published pages, explain, diagnose, flag| W
  C -->|upload chunks, start compile| W
  W --> RL
  W --> D
  W --> R2
  W -->|create instance| WF
  WF --> D
  WF --> G
  W -->|cache miss only| G
  G --> P
```

## Monthly cost estimates

Every figure in this section is an estimate. The inputs are listed so you can redo the math. LLM cost depends on the model the AI pipeline document picks, so I show it as a formula with two example prices.

Formula: LLM cost = input tokens in millions × input price + output tokens in millions × output price.

Example prices:

- Workers AI `@cf/meta/llama-3.1-8b-instruct-fp8-fast` is $0.045 per million input tokens and $0.384 per million output tokens ([Workers AI pricing][cf-wai], sourced). Workers AI includes 10,000 Neurons per day on Free and Paid, and usage above that needs Workers Paid ([Workers AI pricing][cf-wai], sourced).
- A placeholder frontier model at $3 per million input and $15 per million output. This is a hypothetical price for sensitivity only, not a quote.

### Demo traffic

Inputs (estimates): 2,000 page views per day during judging, 20 compiles in total, 500 explain or diagnose requests in total with a 50% cache hit rate. Each compile is 30 LLM calls of 4,000 input and 1,500 output tokens. Each live AI call is 2,000 input and 500 output tokens.

| Item | Usage (derived from the inputs) | Free-tier limit | Cost |
| --- | --- | --- | --- |
| Worker requests | About 2,500 per day | 100,000 per day ([cf-limits]) | $0 |
| Workflow steps | About 640 in total | 3,000 per day ([cf-pricing]) | $0 |
| D1 storage | Under 50 MB (estimate) | 500 MB per database ([cf-d1-limits]) | $0 |
| LLM tokens | 2.9M input, 1.025M output | None | $0.52 at the Workers AI example price. $24.08 at the placeholder price |
| **Total** | | | **$0 platform, plus LLM spend** |

The Workers AI line is about 47,700 Neurons in total (derived from the Neuron rates on [Workers AI pricing][cf-wai]). Spread over 5 or more days it fits the 10,000 Neurons per day free allocation. In a single day it does not, and Workers Free cannot pay for the overage ([Workers AI pricing][cf-wai], sourced).

### 10,000 monthly learners

Inputs (estimates): each learner views 30 lesson pages, so 300,000 dynamic page views per month, or about 10,000 per day. 20% of learners make 5 explain calls and 20% make 5 diagnose calls, which is 20,000 calls with a 40% cache hit rate. 200 courses are compiled per month. Token sizes as above. Average Worker CPU is 5 ms per request.

| Item | Usage (derived from the inputs) | Included amount | Cost on Free | Cost on Paid |
| --- | --- | --- | --- | --- |
| Workers Paid subscription | | | $0 | $5.00 ([cf-pricing]) |
| Worker requests | About 320,000 per month, about 11,000 per day | Free: 100,000 per day. Paid: 10M per month ([cf-pricing]) | $0 | $0 |
| Worker CPU | About 1.6M CPU-ms per month | Paid: 30M CPU-ms per month ([cf-pricing]) | Fits only if each request stays under 10 ms | $0 |
| Workflow steps | About 6,400 per month | Free: 3,000 per day. Paid: 500,000 per month ([cf-pricing]) | $0 | $0 |
| D1 rows read | About 6M per month at 20 rows per page | Free: 5M per day ([cf-pricing]) | $0 | $0 |
| LLM tokens | 48M input, 15M output | None | $7.92 at the Workers AI price. That is about 24,000 Neurons per day, over the 10,000 free, so it needs Paid | Same |
| LLM tokens, placeholder model | 48M input, 15M output | None | $369 | Same |
| **Total** | | | **$0 platform**, if CPU fits | **$5 platform**, plus LLM spend |

What the table shows: at 10,000 learners the platform stays at $0 to $5 per month. The LLM bill is the only number that grows, and compiles account for half of its input tokens (derived from 24M of the 48M). That is why the spend cap, the cache, and BYOK for creators matter more than the hosting choice. Precomputing diagnoses at compile time would remove about half of the live calls (derived from the 10,000 diagnose calls out of 20,000).

## Gotchas

- **Workers Caching hits are billed.** Responses served from Workers Caching count as Worker requests, including on static assets that use it ([Workers pricing][cf-pricing], sourced). Do not turn it on for seed pages. Static assets are already free.
- **The Cache API may do nothing on `workers.dev`.** The docs say Workers on custom domains have working cache operations ([Cache API][cf-cache-api], sourced). That implies `*.workers.dev` does not (inferred). Use D1 for the AI cache, or attach a custom domain.
- **KV is the wrong cache on Free.** KV Free allows 1,000 writes per day ([KV limits][cf-kv-limits], sourced).
- **Heavy CPU belongs in the browser.** PDF text extraction with pdf.js in the creator's browser keeps it off the 10 ms Worker budget. pdf.js is Mozilla's PDF renderer for the web ([pdf.js][pdfjs], sourced). Coordinate this with the AI pipeline document, which owns PDF parsing.
- **Workflow state expires.** Free keeps completed instance state for 3 days ([Workflows limits][cf-wf-limits], sourced). Write results to D1 inside each step. Do not read old results back from the Workflow.
- **Daily reset at 00:00 UTC.** That is 07:00 in Bangkok. A traffic spike late in the UTC day can exhaust the dynamic quota until the reset ([Workers limits][cf-limits], sourced). Static seed pages keep working.
- **The first AI Gateway policy blocks everything it does not match** ([AI Gateway policies][cf-aig-policies], sourced). Publish the catch-all spend cap first.
- **New AI Gateway accounts log to Workers Logs.** Accounts that created their first gateway on or after September 24, 2026 follow Workers Logs pricing and retention ([AI Gateway pricing][cf-aig-pricing], sourced). Check retention before you rely on gateway logs for debugging.
- **R2 price change.** R2 Standard storage goes to $0.0185 per GB-month on January 1, 2027 ([Workers pricing][cf-pricing], sourced). This does not affect the free 10 GB.

## Unverified items

- Whether the Workflows Free subrequest limit of 50 counts per step or per instance.
- Whether the Workers Rate Limiting binding is available on Workers Free at no cost.
- Whether KaTeX rendering of one lesson and JSON parsing of one LLM response stay under 10 ms CPU. This needs a measurement on day 1.
- KaTeX's LaTeX coverage compared with MathJax. I did not open a primary comparison.
- Netlify Free behavior at the credit limit.
- Vercel Blob Hobby storage numbers and pgvector availability on Supabase Free and Neon Free.
- Inngest step timeouts inside host functions.

## Sources

All read on 2026-12-23.

- [cf-limits]: https://developers.cloudflare.com/workers/platform/limits/
- [cf-pricing]: https://developers.cloudflare.com/workers/platform/pricing/
- [cf-wf-limits]: https://developers.cloudflare.com/workflows/reference/limits/
- [cf-d1-limits]: https://developers.cloudflare.com/d1/platform/limits/
- [cf-d1-sql]: https://developers.cloudflare.com/d1/sql-api/sql-statements/
- [cf-kv-limits]: https://developers.cloudflare.com/kv/platform/limits/
- [cf-pages-limits]: https://developers.cloudflare.com/pages/platform/limits/
- [cf-how]: https://developers.cloudflare.com/workers/reference/how-workers-works/
- [cf-cache-api]: https://developers.cloudflare.com/workers/runtime-apis/cache/
- [cf-ratelimit]: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- [cf-turnstile]: https://developers.cloudflare.com/turnstile/plans/
- [cf-wai]: https://developers.cloudflare.com/workers-ai/platform/pricing/
- [cf-aig-pricing]: https://developers.cloudflare.com/ai-gateway/reference/pricing/
- [cf-aig-limits]: https://developers.cloudflare.com/ai-gateway/reference/limits/
- [cf-aig-cache]: https://developers.cloudflare.com/ai-gateway/features/caching/
- [cf-aig-rl]: https://developers.cloudflare.com/ai-gateway/features/rate-limiting/
- [cf-aig-policies]: https://developers.cloudflare.com/ai-gateway/features/policies/
- [cf-aig-byok]: https://developers.cloudflare.com/ai-gateway/configuration/bring-your-own-keys/
- [cf-aig-logging]: https://developers.cloudflare.com/ai-gateway/observability/logging/
- [cf-mcp-handler]: https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/
- [cf-agents-llms]: https://developers.cloudflare.com/agents/llms.txt
- [cf-astro]: https://developers.cloudflare.com/workers/framework-guides/web-apps/astro/
- [cf-next]: https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/
- [v-hobby]: https://vercel.com/docs/plans/hobby
- [v-duration]: https://vercel.com/docs/functions/configuring-functions/duration
- [v-fluid]: https://vercel.com/docs/fluid-compute
- [v-workflows]: https://vercel.com/docs/workflows
- [v-mcp]: https://vercel.com/docs/mcp/build
- [sb-pricing]: https://supabase.com/pricing
- [sb-fn-limits]: https://supabase.com/docs/guides/functions/limits
- [neon]: https://neon.com/pricing
- [turso]: https://turso.tech/pricing
- [nl-pricing]: https://www.netlify.com/pricing/
- [nl-fn-config]: https://docs.netlify.com/build/functions/configuration/
- [nl-bg]: https://docs.netlify.com/build/functions/background-functions/
- [inngest]: https://www.inngest.com/pricing
- [trigger]: https://trigger.dev/pricing
- [clerk]: https://clerk.com/pricing
- [gh-oauth]: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
- [katex-api]: https://katex.org/docs/api.html
- [remark-math]: https://github.com/remarkjs/remark-math
- [rehype-katex]: https://github.com/remarkjs/remark-math/tree/main/packages/rehype-katex
- [rehype-mathjax]: https://github.com/remarkjs/remark-math/tree/main/packages/rehype-mathjax
- [pdfjs]: https://mozilla.github.io/pdf.js/

[cf-limits]: https://developers.cloudflare.com/workers/platform/limits/
[cf-pricing]: https://developers.cloudflare.com/workers/platform/pricing/
[cf-wf-limits]: https://developers.cloudflare.com/workflows/reference/limits/
[cf-d1-limits]: https://developers.cloudflare.com/d1/platform/limits/
[cf-d1-sql]: https://developers.cloudflare.com/d1/sql-api/sql-statements/
[cf-kv-limits]: https://developers.cloudflare.com/kv/platform/limits/
[cf-pages-limits]: https://developers.cloudflare.com/pages/platform/limits/
[cf-how]: https://developers.cloudflare.com/workers/reference/how-workers-works/
[cf-cache-api]: https://developers.cloudflare.com/workers/runtime-apis/cache/
[cf-ratelimit]: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
[cf-turnstile]: https://developers.cloudflare.com/turnstile/plans/
[cf-wai]: https://developers.cloudflare.com/workers-ai/platform/pricing/
[cf-aig-pricing]: https://developers.cloudflare.com/ai-gateway/reference/pricing/
[cf-aig-limits]: https://developers.cloudflare.com/ai-gateway/reference/limits/
[cf-aig-cache]: https://developers.cloudflare.com/ai-gateway/features/caching/
[cf-aig-rl]: https://developers.cloudflare.com/ai-gateway/features/rate-limiting/
[cf-aig-policies]: https://developers.cloudflare.com/ai-gateway/features/policies/
[cf-aig-byok]: https://developers.cloudflare.com/ai-gateway/configuration/bring-your-own-keys/
[cf-aig-logging]: https://developers.cloudflare.com/ai-gateway/observability/logging/
[cf-mcp-handler]: https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/
[cf-agents-llms]: https://developers.cloudflare.com/agents/llms.txt
[cf-astro]: https://developers.cloudflare.com/workers/framework-guides/web-apps/astro/
[cf-next]: https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/
[v-hobby]: https://vercel.com/docs/plans/hobby
[v-duration]: https://vercel.com/docs/functions/configuring-functions/duration
[v-fluid]: https://vercel.com/docs/fluid-compute
[v-workflows]: https://vercel.com/docs/workflows
[v-mcp]: https://vercel.com/docs/mcp/build
[sb-pricing]: https://supabase.com/pricing
[sb-fn-limits]: https://supabase.com/docs/guides/functions/limits
[neon]: https://neon.com/pricing
[turso]: https://turso.tech/pricing
[nl-pricing]: https://www.netlify.com/pricing/
[nl-fn-config]: https://docs.netlify.com/build/functions/configuration/
[nl-bg]: https://docs.netlify.com/build/functions/background-functions/
[inngest]: https://www.inngest.com/pricing
[trigger]: https://trigger.dev/pricing
[clerk]: https://clerk.com/pricing
[gh-oauth]: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
[katex-api]: https://katex.org/docs/api.html
[remark-math]: https://github.com/remarkjs/remark-math
[rehype-katex]: https://github.com/remarkjs/remark-math/tree/main/packages/rehype-katex
[rehype-mathjax]: https://github.com/remarkjs/remark-math/tree/main/packages/rehype-mathjax
[pdfjs]: https://mozilla.github.io/pdf.js/
