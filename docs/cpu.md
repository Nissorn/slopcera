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

## Not yet measured

Ticket #3 added these on-demand routes. They need a deploy and a `wrangler tail` run before they get a row above. Each does one D1 batch and small JSON or HTML work, but that is unmeasured.

- `/learning` and `/account` (pages), `/` (now reads the session).
- `/api/learner/courses/:slug` (one batch of four reads) and `POST /api/progress` (one write, plus one read when the write changes no row).
- `/signin`, `/auth/google/callback` (one outbound fetch to Google, one D1 batch, SHA-256), `/signout`, `/learning/enroll`, `/account/background`, `/account/delete`.
