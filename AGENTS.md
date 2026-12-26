# Slopsera

Slopsera is a community micro-course platform. It compiles dense papers into short, ordered courses. A **slop check** verifies every sentence, equation, and quiz answer against the source before publishing. Learners study at their own pace and can use a course with their own AI agent through export or MCP. The product is "Slopsera". The repo is `slopcera`.

## Where things are

- **Spec**: GitHub issue #1 (`gh issue view 1 --repo Nissorn/slopcera`). Read it before any feature work. It owns the user stories, modules, data model, and test seams.
- **Tickets**: issues #2 to #8, sub-issues of #1 with native "blocked by" links. Before you start a ticket, read its body and comments, and check that every blocker is closed.
- **Design**: `docs/design.md`. Read it before you build or change any UI. It owns colors, the type scale, the nav, layout, and motion. The visual reference is prototype variant D on the `prototype/ui-design` branch.
- **Research**: `docs/research/`. Read `02-platform-architecture.md` for Cloudflare free-tier limits and `03-ai-pipeline.md` for models, the slop check method, and prompt-injection handling.

## Invariants

These rules hold across every ticket. The spec explains why.

- **Free tier only.** Every service runs on its free tier: Cloudflare Workers Free, D1, R2, Workflows, AI Gateway, the Gemini API free tier, OpenRouter free models, and Google OAuth. Each Worker request and each Workflow step fits in 10 ms of CPU time. Model calls and D1 queries are I/O, so they do not count. Send CPU-heavy work to the browser: KaTeX rendering and the pdf.js pre-scan run there. Measure CPU time with `wrangler tail` when you add a route or a step.
- **Upgrade by configuration.** Code asks the model registry for each step's model (`ocr`, `outline`, `lesson`, `quiz`, `judge`, `explainer`, `fallback`), so model IDs live only in configuration. Every server-side model call goes through AI Gateway. Daily caps and rate limits are configuration values.
- **One path to publish.** A course reaches `published` only through the web publish gate. Imports, MCP drafts, and compiles all write the same draft rows and go through the same slop check. MCP tools create and edit drafts and never publish.
- **The shared course changes only through a creator edit that passes the slop check again.** Learner notes and agent additions are personal items, shown as the learner's own.
- **Wrong-answer feedback reads the misconception notes written at compile time.** It makes no live model call. The UI calls it "Likely misconception".
- **The gradient marks AI and verification moments only.** Primary buttons are ink black. `docs/design.md` lists where the gradient goes.

## How to work

- Work on one ticket per branch, cut from `main`. Open a PR that names the ticket, and check every acceptance criterion before you open it.
- Test at the two seams the spec names: the slop check interface with a scripted fake judge, and the Worker's HTTP and MCP interface in the Cloudflare Workers test pool with a fake model gateway. Assert what a caller observes.
- The `prototype/ui-design` branch holds throwaway reference code. Rebuild components properly in the app, and keep that branch out of `main`.

## Dev environment

Node, npm, and wrangler run only inside the OrbStack container, never on the Mac. Edit files on the Mac as usual; the repo is mounted at `/app`. This container-only rule is for developing this repo: the skills under `skills/` run on the creator's own machine.

- Run every Node command through `./dev run`, for example `./dev run npm install` or `./dev run npx wrangler d1 migrations apply DB --local`. `./dev sh` opens a shell.
- `node_modules`, `.wrangler`, the npm cache, and the wrangler login live in Docker volumes. Do not install anything globally on the Mac.
- Bind dev servers to all interfaces so the Mac browser can reach them: `astro dev --host 0.0.0.0 --port 4321`, `wrangler dev --ip 0.0.0.0 --port 8787`. To expose a new port, add it to `compose.yaml`.
- Log in to Cloudflare with `./dev run npx wrangler login --device`, which needs no callback port, or put `CLOUDFLARE_API_TOKEN` in `.env`, which is gitignored.
