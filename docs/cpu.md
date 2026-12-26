# CPU time per route

Workers Free allows 10 ms of CPU time per request. This file records the measured CPU time of each route on the deployed Worker. Add a row when you add a route, and measure again when a route changes.

## How to measure

1. Deploy, then start a tail inside the container:

   ```sh
   ./dev run bash -c 'npx wrangler tail slopcera --format json > /app/.generated/tail.jsonl'
   ```

2. Send requests to each route from another terminal, for example 20 rounds with `curl`.
3. Stop the tail and summarize it:

   ```sh
   ./dev run node scripts/cpu-report.mjs < .generated/tail.jsonl
   ```

The tail delivers a sample of events under load, so the request count in the table is smaller than the number of requests sent.

## Results

Measured on 2026-12-23 against version `0e920e07` at `https://slopcera.nskrvyt.workers.dev`, on Workers Free, from Thailand. The database is in APAC.

| Route | Requests | Status | CPU median (ms) | CPU max (ms) | Wall median (ms) |
| --- | --- | --- | --- | --- | --- |
| `/` | 12 | 200 | 1 | 3 | 38 |
| `/?q=` | 30 | 200 | 2 | 4 | 74 |
| `/?tag=` | 10 | 200 | 2 | 2 | 74 |
| Unknown path (404) | 6 | 404 | 0 | 2 | 1 |

Every route stays under 10 ms. The course overview and lesson pages are static assets. In 210 requests to a lesson page, the tail recorded no Worker invocation, so those pages use no Worker CPU time and do not count toward the daily request limit.

## Ticket #7 routes

Measured on 2026-12-26 against version `228e3eb9`, on the seed course, from Thailand. Every response body was checked for errors. An earlier run with too few samples saw one `get_verification` request at 7 ms.

| Route | Requests | Status | CPU median (ms) | CPU max (ms) | Wall median (ms) |
| --- | --- | --- | --- | --- | --- |
| POST /mcp `tools/list` | 9 | 200 | 3 | 5 | 4 |
| POST /mcp `list_courses` | 8 | 200 | 2 | 2 | 38 |
| POST /mcp `get_course` | 9 | 200 | 2 | 3 | 73 |
| POST /mcp `get_lesson` | 9 | 200 | 2 | 4 | 74 |
| POST /mcp `get_verification` | 9 | 200 | 2 | 4 | 73 |
| POST /mcp `search_chunks` | 7 | 200 | 2 | 2 | 37 |
| POST /mcp, unknown token | 10 | 401 | 0 | 1 | 35 |
| `/api/courses/:slug/bundle.md` | 8 | 200 | 2 | 3 | 108 |
| `/api/courses/:slug/bundle.md`, matching ETag | 7 | 304 | 0 | 1 | 35 |

The seed course is small, with three lessons. A larger course costs more for the bundle.

The signed-in routes below ran once each, on the same version, while an Antigravity CLI client went through a learner session. One sample shows the order of size and gives no median.

| Route | Requests | Status | CPU (ms) | Wall (ms) |
| --- | --- | --- | --- | --- |
| POST /mcp `record_quiz_attempt` | 1 | 200 | 7 | 289 |
| POST /mcp `record_lesson_complete` | 1 | 200 | 4 | 114 |
| POST /mcp `add_note` | 1 | 200 | 5 | 229 |
| POST /mcp `get_my_progress` | 1 | 200 | 5 | 85 |
| `/account/tokens/revoke` | 1 | 303 | 2 | 77 |
| `/account`, signed in | 3 | 200 | 2 max | 75 max |

## Not yet measured

Ticket #3 added these on-demand routes. They need a deploy and a `wrangler tail` run before they get a row above. Each does one D1 batch and small JSON or HTML work, but that is unmeasured.

- `/learning` and `/account` (pages), `/` (now reads the session).
- `/api/learner/courses/:slug` (one batch of four reads) and `POST /api/progress` (one write, plus one read when the write changes no row).
- `/signin`, `/auth/google/callback` (one outbound fetch to Google, one D1 batch, SHA-256), `/signout`, `/learning/enroll`, `/account/background`, `/account/delete`.

Ticket #4 added these routes. They also need a deploy and a `wrangler tail` run. What should dominate each:

- `POST /api/create/courses` (import): `JSON.parse` and the Zod `DraftCourse` parse of the whole course, which grows with course size, then one read batch and one write batch of 10 statements.
- `POST /create/:course/:lesson/check`: KaTeX `renderToString` over the one lesson's math spans (the LaTeX check), sentence splitting, and SHA-256 of the lesson input. The judge call and D1 reads and writes are I/O. `./dev run npm run cpu:latex` prints a Node proxy of the LaTeX check per lesson; it is not a Worker measurement.
- `GET /create/:course/` (review): `JSON.parse` of every lesson's stored report and blocks, one SHA-256 per lesson, and the publish gate. Grows with lesson count.
- `GET /create/:course/:lesson/` (report) and `GET /create/:course/preview/:lesson/`: one lesson's rows and its cited chunks, rendered to HTML. No KaTeX on the server.
- `POST /create/:course/:lesson/blocks`, `/accept`, `/youtube`: one or two small batches. The first edit after a publish copies the version's rows in one batch of 5 statements.
- `POST /create/:course/publish`: the review work above, then one batch of 5 statements.
- `/courses/:slug/` and `/courses/:slug/:lesson/` for community courses (on demand): two D1 round trips, `JSON.parse` of one lesson, its quiz, and its report extracted in SQL from the version report. No Zod, no Shiki (code renders as plain `<pre>`), no server-side KaTeX. Seed slugs are forwarded to static assets.
- `/schema/course.v1.json` is prerendered and uses no Worker CPU.

Ticket #5 added these routes and the compile Workflow. They also need a deploy and a `wrangler tail` run, because CPU time shows only on the deployed Worker. What should dominate each:

- `PUT /api/create/uploads/{sha256}`: the session lookup, header checks, one R2 `head`, and a streamed R2 `put`. R2 checks the SHA-256, so the Worker should not hash the body. The streamed copy of up to 30 MB is what to watch.
- `GET /api/create/arxiv/{id}`: the session lookup, one outbound fetch to arXiv, and the response body streamed to the browser without parsing. The stream of up to 30 MB is what to watch.
- `POST /api/create/compiles`: `JSON.parse` and the Zod parse of the request with its per-page text (a body of at most 4 MB, usually a few hundred KB), one write of the page text to R2 per source, one guarded D1 insert, and `Workflow.create`.
- `GET /api/create/compiles/{id}`: one D1 read and a small JSON view.
- `POST /create/{slug}/{lesson}/recompile`: one D1 read for the lesson, one guarded insert, and `Workflow.create`.
- `/create/new` and `/create/compiles/{id}` (pages): the session lookup, one or two small D1 reads, and small HTML.
- Workflow steps, one row each once measured. Each step runs as its own invocation with its own 10 ms of CPU time, so measure them separately. The model call and every D1 query are I/O. What should dominate:
  - `read:{sha8}`: one D1 read for a stored source.
  - `ocr:{sha8}`: the Gemini Files upload and `generateContent` call are I/O. The CPU cost is JSON parsing of the transcription and the chunker (`src/compile/chunk.ts`) over every page, which grows with page count, then the chunk batch write.
  - `plain:{sha8}`: the chunker over the browser text and the same batch write, with no model call.
  - `outline`: the prompt over every chunk of the sources, one JSON parse and one Zod parse of the answer, and the SHA-256 for the cache key.
  - `lesson:{slug}` and `quiz:{slug}`: the prompt over the lesson's chunks, one JSON parse and one Zod parse of the answer, and the SHA-256 for the cache key.
  - `draft`: `parseDraftCourse` over the whole course (the heaviest Zod parse in the compile), then the `importDraft` write.
  - `check:{slug}`: KaTeX over the lesson's math spans and sentence splitting, as in `POST /create/:course/:lesson/check`.
  - `replace`: one lesson's rows in one batch.
  - `ready`: one D1 update.

Ticket #7 added these, which need a signed-in user or a token and are not measured yet:

- `POST /mcp` creator tools (`create_draft_course`, `update_draft_lesson`, `run_slop_check`). `run_slop_check` runs the same lesson check as the web check route, including KaTeX.
- `POST /account/tokens`, which creates a token.
