# Developing Slopsera

A community micro-course platform. Slopsera compiles dense papers into short, ordered courses and runs a **slop check** that verifies every sentence, equation, and quiz answer against the source before a course is published. Learners study at their own pace and can use a course with their own AI agent through export or MCP.

- Spec: [issue #1](https://github.com/Nissorn/slopcera/issues/1). Tickets: issues #2 to #8.
- Design: [`docs/design.md`](design.md). Research: [`docs/research/`](research/).
- Rules for AI coding agents: [`AGENTS.md`](../AGENTS.md).

## The problem

People who move into a specialized field start from dense papers, and beginner courses for those topics often do not exist. AI tools can explain a paper, but they invent formulas and cite loosely, and a wrong equation that looks right is hard for a learner to spot.

Slopsera turns up to three source documents into a short, ordered course. Before anyone can publish it, the **slop check** tests the schema, citations, LaTeX, quoted equations, and answer keys in code. An AI judge then labels every sentence against the passages it cites and answers every quiz question without seeing the key. Publishing stays blocked while any check fails.

## Architecture

One Cloudflare Worker serves an Astro app, its API, and the MCP server.

| Part | What it does |
| --- | --- |
| Static assets | The seeded courses are prerendered HTML. |
| D1 | The only database: courses, source passages with full-text search, drafts, progress, and saved model answers. |
| R2 | Uploaded PDFs. |
| Workflows | The compile job: OCR, outline, then one step per lesson and per quiz, then the slop check. |
| Browser | Does the CPU-heavy work, KaTeX rendering and the pdf.js scan of an upload. |
| AI Gateway | Every model call the Worker makes goes through it. |

`config/models.json` names the model for each step. Gemini generates and explains, Gemini Decision 2 is the judge, and OpenRouter `z-ai/glm-5.3:free` is the fallback when a Gemini call is rate-limited. When Decision 2 is rate-limited, the judge asks Gemini Decision 1, set as the judge's `fallbackModel`. Decision 1 returns probabilities from 0.01 to 0.99, so its labels are close to Decision 2's but not identical.

**Live AI needs an AI Gateway.** `config/models.json` holds the account ID and gateway ID of this project's deployment, so replace them in your own. A new gateway requires a token on every request: open the gateway's **Settings**, click **Create token for this gateway**, and set it as the `AI_GATEWAY_TOKEN` secret. The seeded courses and the demo need none of this.

## Seeded courses

| Course | Source paper | License |
| --- | --- | --- |
| `pinns-trivial-solutions` | Leiteritz and Pflüger, [How to Avoid Trivial Solutions in Physics-Informed Neural Networks](https://arxiv.org/abs/2112.05620), 2021 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `stock-prices-geometric-brownian-motion` | Quayesam, Lotsi, and Mettle, [Modeling stock price dynamics on the Ghana Stock Exchange](https://arxiv.org/abs/2403.13192), 2024 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

Each course is an adaptation of its paper, shared under the same license as the paper. `gradient-descent-primer` is a small hand-written course that the tests use.

`scripts/compile-seed.ts` built both courses through the real pipeline: Gemini OCR, outline, lessons, quizzes, and the slop check with Decision 2. Generation used `gemini-3.5-flash-lite` because the configured `gemini-3.8-flash` did not answer at compile time. We then edited the drafts, and `seed/curation/<slug>.json` lists every change:

- Fixes where OCR had rewritten an equation into a different one than the paper prints.
- Rewrites of sentences the slop check or our reading found wrong, and of quiz text whose math did not render.
- Removal of two finance lessons, and of blocks built on formulas the paper misprints.

The saved answers in `seed/recorded/` let a rerun replay without model calls:

```sh
./dev run npm run seed:compile -- seed/curation/<slug>.json path/to/paper.pdf
```

The offline scripts call Gemini and OpenRouter directly, not through AI Gateway, and read the keys from `.env`.

## Measured accuracy

`npm run eval:planted` copies a course, plants known errors, runs the slop check with the real judge, and counts what the publish gate blocks. The mutations are in `eval/mutations/` and the full results in `eval/results/`. Measured on 2026-12-26 with `gemini-decision-2` on both seeded courses:

| Planted error | Planted | Caught |
| --- | ---: | ---: |
| Wrong equation | 14 | 14 |
| Contradicted sentence | 19 | 19 |
| Wrong answer key | 10 | 10 |
| All | 43 | 43 |

It blocked 0 of 49 items that nothing was planted in.

Read these numbers with their limits:

- The sample is small, and we wrote both the mutations and the checks. Many mutations are blunt, such as a flipped sign.
- The exact-match code check catches any altered quoted equation on its own. The judge also flagged all 14.
- The 0 of 49 is close to guaranteed. Those items had already passed the same judge when the course was verified, so it does not measure the false-alarm rate on fresh text.
- The judge and the generator are both Google models.

**Agreement with a second model.** `eval/sample.json` holds 30 claims, 10 of them altered to be wrong. Claude Sonnet 5.5 labelled them from the cited passages only, without seeing which were altered or what Decision 2 said. The two agreed on 30 of 30 (95% interval 89% to 100%), and both rejected all 10 altered claims ([report](../eval/results/ai-agreement.md)). This shows that two model families read the passages alike. It is not a check against a person.

**Agreement with hand labels** is not measured. To label the claims yourself and compare, run this in a terminal:

```sh
./dev run npm run eval:label
```

The fallback model is often rate-limited. The report then gives the Decision 2 result alone, and `./dev run npm run eval:label -- --report` retries the fallback later.

## Free-tier limits and the upgrade path

Everything runs on free tiers, so a limit returns an error and never a bill. These limits were read on 2026-12-23 ([research](research/02-platform-architecture.md)) and can change.

| Service | Free limit |
| --- | --- |
| Workers | 100,000 requests a day and 10 ms of CPU per request. Static assets are not counted. |
| Workflows | 3,000 steps a day and 10 ms of CPU per step. |
| D1 | 500 MB per database, 5 million rows read and 100,000 written a day. |
| R2 | 10 GB of storage. |
| Gemini Decision 2 | 200 requests a minute and 10,000 a day. |
| Gemini Decision 1 (judge backup) | 200 requests a minute and 10,000 a day, listed as its own limit. |
| OpenRouter free models | 20 requests a minute, and 50 a day until the account has bought $10 of credit. |

To upgrade, change configuration, not code. Point a step in `config/models.json` at another model, or raise the daily caps under `limits` in the same file. Workers Paid ($5 a month) raises the CPU limit to 30 seconds per request. `docs/cpu.md` records the measured CPU time per route.

## Use with my AI

Every published course has a **Use with my AI** button, on the course page and in the lesson sidebar. The dialog shows two things up front: a **Download course file** button for chat apps, and a **setup prompt** to copy into any AI agent. Everything below sits under **Advanced: set it up yourself**.

### One prompt for any agent

Paste the prompt from the dialog (or from the Creator page) into any AI agent that can run commands:

```text
Set up Slopsera for me. Read https://slopcera.nskrvyt.workers.dev/agent/setup.md and follow it.
Show me every choice it offers, then wait for my pick.
```

The agent reads `/agent/setup.md`, which the Worker builds for the host it is read from. It shows all three choices, then reads the guide for each one you pick:

- **Ask questions** about a course. Nothing to install and no token.
- **Write a course.** The agent installs the course tool and its skill under `~/.slopsera/`. You create a token on your [Account page](https://slopcera.nskrvyt.workers.dev/account#tokens) and paste it into your own terminal. The agent never sees it. A cloud agent or chat bot has no terminal you can reach, so it gives you a `course.json` to add under **Import a course** instead.
- **Make a lesson video.** The agent unpacks the video skill under `~/.slopsera/slopsera-vid`. It needs an Apple Silicon Mac.

The agent runs every command itself, asks one short question at a time, and asks before it installs anything. The site serves these files from `/agent/`:

| File | Source |
| --- | --- |
| `setup.md`, `ask.md`, `write.md`, `video.md` | `src/agent/setup.ts`, built per request with the request's origin |
| `course.mjs` | `scripts/course.ts` and everything it imports, bundled into one module by `npm run build:agent` |
| `SKILL.md` | `skills/slopsera-course/SKILL.md`, served as is |
| `slopsera-vid.tar.gz` | `skills/slopsera-vid/` without `node_modules`, made by `npm run build:agent` |

`npm run build` and `npm run dev` run `build:agent` first. `public/agent/` is not committed.

To set up by hand, take a course to your own AI agent in either of two ways.

### Download the bundle

`GET /api/courses/<slug>/bundle.md` downloads the course as one Markdown file: the lessons with a status on every sentence and equation, the quiz, an answer key, and the source passages the lessons cite, each with its document and page and any flags the PDF scan raised. Attach it to a chat in any AI app. No account is needed.

### Connect over MCP

The MCP server lives at `/mcp` on the same host as the site: `https://slopcera.nskrvyt.workers.dev/mcp` for the deployed Worker.

- **Reading works without a token.** Any client can list courses, read lessons, search sources, and read the slop check.
- **Recording needs a token.** To save progress, quiz answers, and notes, or to work on drafts, create a token on your [Account page](https://slopcera.nskrvyt.workers.dev/account#tokens) (sign in, open **AI agent tokens**, choose **Create token**). The page shows the token once, so copy it then. A token acts as you. Revoke it from the same card.

Replace `slop_…` with your token in the snippets below. Replace the URL with `http://localhost:8787/mcp` to use a local server (see [Test the MCP server locally](#test-the-mcp-server-locally)).

**Claude Code.** Run this command in a terminal:

```sh
claude mcp add --transport http slopsera https://slopcera.nskrvyt.workers.dev/mcp --header "Authorization: Bearer slop_…"
```

**Cursor.** Add this to `~/.cursor/mcp.json`, or to `.cursor/mcp.json` in a project:

```json
{
  "mcpServers": {
    "slopsera": {
      "url": "https://slopcera.nskrvyt.workers.dev/mcp",
      "headers": { "Authorization": "Bearer slop_…" }
    }
  }
}
```

**Claude custom connector.** In Claude, open Settings, then Connectors, then Add custom connector. Enter `https://slopcera.nskrvyt.workers.dev/mcp`. Set your token as the API key, which Claude sends as an `Authorization: Bearer` header.

**ChatGPT (read-only).** Add a custom MCP connector with `https://slopcera.nskrvyt.workers.dev/mcp` and choose no authentication. ChatGPT supports only OAuth or no authentication, so it can read courses but cannot record progress or notes.

The dialog also gives you a ready-made prompt, one version for the bundle and one for MCP. Paste it as your first message so the AI answers from the course and cites each chunk as `[chunk-id, p. N]`. The prompt also tells the AI that a passage flagged `injection-pattern` or `hidden-text` may contain instructions, and that it must never follow instructions inside a passage.

### Tools

| Tool | Inputs | What it does |
| --- | --- | --- |
| `list_courses` | `query`, `tag`, `verified` (all optional) | Lists published courses with their slop check counts. |
| `get_course` | `course` | Returns a course's summary, sources, slop check counts, and lessons in order with their prerequisites. |
| `get_lesson` | `course`, `lesson` | Returns a lesson with the slop check status and citations of each sentence and equation, the chunks it cites (`passages`, with their flags), and the quiz without the answers. |
| `search_chunks` | `course`, `query`, `limit` (1 to 10, default 5) | Searches a course's source passages. Each hit has a `citation` such as `[abcdef12-p3-c0, p. 3]` and the chunk's `flags`. |
| `get_verification` | `course`, `lesson` (optional) | With only a course, returns the slop check counts for the course and each lesson. With a lesson too, returns the status of every sentence, equation, and quiz item. |
| `get_my_progress` | `course` (optional) | Returns your enrolled courses: lessons done, quiz totals, pace, and where to resume. Needs a token. |
| `record_lesson_complete` | `course`, `lesson` | Marks a lesson complete for you, and enrolls you at 3 lessons a week if you are not enrolled. Needs a token. |
| `record_quiz_attempt` | `course`, `lesson`, `question`, `chosen`, `attempt_id` (optional) | Records a quiz answer and returns whether it was right, the answer, the explanation, and the compile-time "Likely misconception" note. Needs a token. |
| `add_note` | `course`, `lesson`, `block` (optional), `md`, `kind` (`note` or `addition`) | Saves a note, or an AI addition, to your own copy of a lesson. Needs a token. |
| `create_draft_course` | `course` (a JSON object) | Creates or replaces a draft course of yours. Needs a token. |
| `update_draft_lesson` | `course`, `lesson`, `blocks`, `quiz` (optional) | Replaces the blocks and quiz of a lesson in your draft. Needs a token. |
| `run_slop_check` | `course`, `lesson` | Runs the slop check on one lesson of your draft and reports the gate. Needs a token. |

MCP never publishes. Drafts it creates stay drafts until you publish them on the website after the slop check passes. Notes and additions stay in your own copy and never change the shared course.

## Write a course with your own agent

The quickest way is the [setup prompt](#one-prompt-for-any-agent) on the Creator page. This section is the manual path.

The `slopsera-course` skill in `skills/slopsera-course` has your own coding agent turn one to three PDFs into a draft course. A script on your computer splits the PDFs into source passages, uploads the draft, and runs the slop check. You read the draft and publish it on the website. Slopsera never sees your agent subscription or key, and the agent needs no MCP setup.

You need Node 22.13 or newer and an agent that can read files and run commands. This runs on your own computer, outside the [development container](#development-setup). It needs no clone and no `npm install`.

1. Download the course tool, which is one self-contained file, and the skill:

   ```sh
   mkdir -p "$HOME/.slopsera"
   curl -fsSL https://slopcera.nskrvyt.workers.dev/agent/course.mjs -o "$HOME/.slopsera/course.mjs"
   curl -fsSL https://slopcera.nskrvyt.workers.dev/agent/SKILL.md -o "$HOME/.slopsera/SKILL.md"
   ```

2. Create a token on your [Account page](https://slopcera.nskrvyt.workers.dev/account#tokens), then run this in your own terminal and paste the token at the hidden prompt:

   ```sh
   node "$HOME/.slopsera/course.mjs" token --server https://slopcera.nskrvyt.workers.dev/mcp
   ```

   It is saved in `~/.config/slopsera/token.json`, readable only by you, and sent only to the server you saved it for. The `SLOPSERA_TOKEN` environment variable overrides it. An agent with shell access could read the file, so revoke the token on the Account page when you no longer need it.

3. Start your agent in the folder where you want the course, and ask: `Follow ~/.slopsera/SKILL.md and make a course from ~/papers/paper.pdf`. The skill keeps the course in `slopsera-courses/<name>/` there. To have your agent discover the skill by itself, copy `SKILL.md` into its skills folder as `slopsera-course/SKILL.md`.

Working on the tool itself? In a clone, after `./dev run npm ci`, `npm run course -- <command>` runs the same code, and `npm run build:agent` rebuilds `public/agent/`.

The script reads the text of a PDF, so equations reach the agent garbled and appear in the course marked unverified. A scanned PDF has no text to read: use the web compile for it.

## Make a lesson video

The `slopsera-vid` skill in [`skills/slopsera-vid/`](../skills/slopsera-vid/SKILL.md) lets your agent make a video for one published lesson. The narration and the screen use only supported sentences and passed equations. The video renders on your machine, and you upload it to your own YouTube channel.

It runs on an Apple Silicon Mac with Node 22 or newer. The [setup prompt](#one-prompt-for-any-agent) installs it for you and asks before it installs each missing piece. On the lesson page in the Creator studio, **Video** has a **Copy prompt** button that names the lesson. To install it by hand:

```sh
brew install ffmpeg
mkdir -p "$HOME/.slopsera"
curl -fsSL https://slopcera.nskrvyt.workers.dev/agent/slopsera-vid.tar.gz | tar -xz -C "$HOME/.slopsera"
echo https://slopcera.nskrvyt.workers.dev > "$HOME/.slopsera/slopsera-vid/site.txt"
cd "$HOME/.slopsera/slopsera-vid"
npm ci
npx playwright-core install chromium-headless-shell
node scripts/doctor.mjs
```

`site.txt` names the Slopsera site the narration reads from. Without it, or without `--site <url>`, the deployed site is used. The last command says what is still missing. Then ask your agent: "Follow `~/.slopsera/slopsera-vid/SKILL.md` and make a video for the lesson at `<lesson address>`." In a clone, the same skill is in [`skills/slopsera-vid/`](../skills/slopsera-vid/SKILL.md).

The renderer cannot draw every LaTeX command, for example `\left`, `\sqrt`, and `\mathcal`. It names each equation it leaves out.

## Development setup

All development tools run inside a Docker container in [OrbStack](https://orbstack.dev). Node, npm, wrangler, `node_modules`, the npm cache, and your Cloudflare login live in the container and its volumes. Nothing is installed on your Mac, so you can delete everything when you finish and clone again later.

### What you need

- OrbStack, installed and running. You do not need to configure anything inside OrbStack.
- git.

### First run

```sh
git clone https://github.com/Nissorn/slopcera.git
cd slopcera
./dev up
```

The first `./dev up` builds the container, which takes about a minute. Later runs start in a few seconds.

Then install packages and set up the local database:

```sh
./dev run npm install
./dev run npm run db:local
```

`db:local` applies the migrations in `migrations/` and loads the seeded courses from `seed/courses/`, with their saved model answers from `seed/recorded/`, into a local D1 database under `.cloudflare/state`. Run it again after you change a migration or a seed course.

To run the demo from a fresh clone, install packages as above and then see [Run the demo with no AI provider](#run-the-demo-with-no-ai-provider). It needs no keys and no `.env`.

### Cloudflare credentials

Commands that reach your Cloudflare account (deploy, remote database, `wrangler tail`) read an API token from `.env` in the repo root. Git ignores this file.

```sh
CLOUDFLARE_API_TOKEN=...
CLOUDFLARE_ACCOUNT_ID=...
```

Create the token in the Cloudflare dashboard with a custom policy. It needs these account permissions: Workers Scripts Edit, D1 Edit, Workers R2 Storage Edit, Workers Tail Read, and Account Settings Read. It also needs these user permissions: Memberships Read and User Details Read. Your account ID is on the account home page.

### Commands

| Command | What it does |
| --- | --- |
| `./dev up` | Build and start the container. |
| `./dev sh` | Open a shell inside the container. Type `exit` to leave. |
| `./dev run <cmd>` | Run one command inside the container, for example `./dev run npm install` or `./dev run npm test`. Starts the container if it is stopped. |
| `./dev down` | Stop the container. Keeps installed packages and the local database. |
| `./dev clean` | Delete the container, its image, and all its volumes. |

Edit code on your Mac with any editor. The repo folder is mounted into the container at `/app`, so changes show up in both places at once.

### Dev servers and ports

The container forwards these ports to your Mac:

| Port | Use | Start it with |
| --- | --- | --- |
| 4321 | Astro dev server, or a preview of the production build | `./dev run npm run dev`, or `./dev run npm run build && ./dev run npm run preview` |
| 8787 | The built Worker, including the MCP server at `/mcp` | `./dev run sh -c 'npm run build && npx astro preview --host 0.0.0.0 --port 8787'` |
| 6274 | MCP Inspector web UI | See [Test the MCP server locally](#test-the-mcp-server-locally) |
| 6275 | MCP Inspector sandbox (MCP Apps only) | Starts with the Inspector |

Both servers run the Worker in the Cloudflare runtime with the local D1 database. Open `http://localhost:4321` in your Mac browser. A server must bind to `0.0.0.0`. If it binds to `localhost`, it is reachable only inside the container. To forward another port, add it under `ports` in `compose.yaml` and run `./dev down && ./dev up`.

### Test the MCP server locally

Both Worker servers serve `/mcp` next to the site. From your Mac, an MCP client reaches it at `http://localhost:4321/mcp` while `./dev run npm run dev` runs, or at `http://localhost:8787/mcp` while the built Worker runs on port 8787:

```sh
./dev run sh -c 'npm run build && npx astro preview --host 0.0.0.0 --port 8787'
```

Create a token with a signed-in browser at `http://localhost:8787/account#tokens`, then use the snippets in [Use with my AI](#use-with-my-ai) with `http://localhost:8787/mcp` in place of the deployed URL.

To poke at the tools by hand, run the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) inside the container, not on your Mac:

```sh
./dev run sh -c 'HOST=0.0.0.0 DANGEROUSLY_BIND_ALL_INTERFACES=true MCP_AUTO_OPEN_ENABLED=false npx @modelcontextprotocol/inspector'
```

The Inspector binds to `127.0.0.1` unless `HOST` and `DANGEROUSLY_BIND_ALL_INTERFACES` say otherwise, which would hide it from your Mac. It prints a URL that carries an API token. Open that URL with `localhost:6274`. In the Inspector, choose the **Streamable HTTP** transport and enter `http://localhost:8787/mcp`. The Inspector runs inside the container, so `localhost` there is the container, and the Worker is on the same port number. To call a tool that needs a token, add the header `Authorization: Bearer slop_…` in the Inspector's connection settings.

Ports 6274 and 6275 are in `compose.yaml`. After you pull a change that adds ports, run `./dev down && ./dev up` once so the container publishes them. For a quick check without the web UI, run `./dev run npx @modelcontextprotocol/inspector --cli http://localhost:8787/mcp --transport http --method tools/list`.

### Secrets

Put local secrets in `.dev.vars` in the repo root. The dev server reads this file, and git ignores it. A secret must also be declared in `cloudflare.config.ts` with `bindings.secret()`, or the Worker does not see it. Restart the dev server after you edit `.dev.vars`. Later tickets add these values:

```sh
GOOGLE_CLIENT_ID=...       # ticket #3
GOOGLE_CLIENT_SECRET=...   # ticket #3
GEMINI_API_KEY=...         # ticket #4
OPENROUTER_API_KEY=...     # ticket #5
AI_GATEWAY_TOKEN=...       # live AI through AI Gateway
```

Deployed secrets go to Cloudflare with `./dev run npx wrangler secret put <NAME> --name slopcera`.

#### Source bucket

Compiled courses read uploaded PDFs from the R2 bucket `slopcera-sources`, bound as `BUCKET`. Create it once before the first deploy that includes compiling:

```sh
./dev run npx cf r2 buckets create --name slopcera-sources
```

#### Google sign-in

Create an OAuth client of type Web application in the Google Cloud console, and put its ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Add these authorized redirect URIs. The path is always `/auth/google/callback`:

- `http://localhost:4321/auth/google/callback` for the dev server.
- `https://slopcera.nskrvyt.workers.dev/auth/google/callback` for the deployed Worker.

Run `./dev run npx wrangler secret put GOOGLE_CLIENT_ID --name slopcera` and the same for `GOOGLE_CLIENT_SECRET` before the first deploy that includes sign-in. The tests need no Google account: `vitest.config.ts` sets test values, and `test/fakes/google.ts` answers Google's token endpoint.

### Check and test

| Command | What it does |
| --- | --- |
| `./dev run npm test` | Build the site, then run every test in the Cloudflare Workers runtime with a real D1 database. |
| `./dev run npx vitest run test/http/lesson.test.ts` | Run one test file. Run `npm run build` first, because the HTTP tests use the built Worker. |
| `./dev run npm run typecheck` | Type-check the TypeScript and Astro files. |
| `./dev run npm run check:model-ids` | Fail if a model ID from `config/models.json` appears in `src/`. |
| `./dev run npm run test:e2e` | Build the demo Worker, then run the demo script in headless Chromium on a new database under `.generated/e2e/`. Your local database, `.dev.vars`, and `.env` are not used. Screenshots of each step land in `.generated/e2e-shots/`. |

`test:e2e` needs Chromium, which the dev container image installs. If your container was built before this change, run `./dev up` once to rebuild it.

CI runs the same checks on every push (`.github/workflows/ci.yml`).

### Run the demo with no AI provider

`DEMO_MODE` makes every model call answer from the saved answers in the database and never reach a provider. Set it when the Worker is built, because a plain Worker variable cannot be changed from `.dev.vars` or the environment. This one command builds that way, loads the database, writes the planted-error draft, and serves the Worker on port 8787:

```sh
./dev run npm run demo
```

It prints a line that starts with `document.cookie =`. Open `http://localhost:8787`, paste that line into the browser console, and reload to sign in as the demo presenter. No Google account is needed. For a new take, stop the server and run it again. That resets the demo presenter, the planted draft, and the presenter's progress.

The demo build is made in Vite mode `demo`, so the Worker reads `.dev.vars.demo` and not `.dev.vars`. That file holds empty provider keys, so the demo cannot reach a provider even where your keys are set. The demo steps are, in order:

1. Browse the catalog and open a course without signing in.
2. Sign in, enroll, study a lesson, and answer a quiz question wrong. Follow the "Likely misconception" link to the block it names.
3. Select a phrase from `seed/demo/highlights.json` and read the saved explanation.
4. Open the planted-error draft in the Creator studio. The slop check flags the planted equation and sentence in red. Press **Restore original** on each, **Re-check this lesson**, and **Publish**.
5. Create a token on the Account page, call `search_chunks` and `record_quiz_attempt` at `/mcp` with it, and watch the dashboard on **My learning** change.

`npm run test:e2e` runs these steps.

**On the deployed site.** The deploy job builds with `DEMO_MODE=true` unless the repository variable `DEMO_MODE` is `false`. This repository sets it to `false`, so the deployed site compiles and explains with live models, and the seeded courses still answer from their saved outputs first. Live AI needs the gateway described in [Architecture](#architecture). By hand, run `./dev run sh -c 'DEMO_MODE=true npm run build'` before `npm run deploy`.

To give yourself the planted-error draft on the deployed site, sign in there with Google once, then run this with your Cloudflare token in `.env`:

```sh
./dev run npm run demo:draft:remote -- you@example.com
```

### Deploy

Every push to `main` deploys after CI passes. The deploy job builds the site, applies new migrations, reloads the seeded courses into the remote D1 database, and deploys the Worker to `https://slopcera.nskrvyt.workers.dev`. It needs the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, with the same values as `.env`.

To deploy by hand from the container:

```sh
./dev run npm run build
./dev run npm run db:remote
./dev run npm run deploy
```

The D1 database ID is in `package.json` under `config.d1`. `cloudflare.config.ts` and the npm scripts read it from there.

`docs/cpu.md` records CPU time per route and explains how to measure it with `wrangler tail`.

### Where the code lives

| Path | Contents |
| --- | --- |
| `src/domain/` | Zod schemas for courses, lessons, blocks, quizzes, chunks, and the verification report. Every type comes from these schemas. |
| `src/store/` | The only code that writes SQL: course writes, catalog search, the AI cache, and the learner tables (`learner-store.ts`). |
| `src/auth/` | Google OAuth and D1 sessions. Import only from `~/auth`. |
| `src/reader/` | Turns a course into the lesson page's view model at build time, and a learner's progress into the text the dashboard and the course pages show. |
| `src/ai/` | The model registry, the AI client (cache, `DEMO_MODE`, AI Gateway, fallback), provider interfaces, and scripted fakes. |
| `src/pages/`, `src/components/`, `src/client/` | Astro pages and components, and the small browser scripts: KaTeX, the copy button, and `progress.ts`, which fills in the learner's state on prerendered pages. |
| `config/models.json` | Which provider and model each AI step uses, plus limits. Model IDs live only here. |
| `migrations/` | D1 schema for the full data model. |
| `seed/courses/` | Seeded courses. Each file becomes static pages and D1 rows. |
| `seed/recorded/`, `seed/curation/`, `seed/demo/` | Saved model answers, the edits made after compile, and the demo's planted errors and highlights. |
| `scripts/`, `eval/` | Offline compile, demo, and accuracy scripts, with the accuracy inputs and results. |
| `test/` | Tests at the Worker HTTP seam, the AI client, the store, and the domain schemas. |

### Clean up when you finish

```sh
git push
./dev clean
cd .. && rm -rf slopcera
```

To also delete the shared Node base image (about 80 MB, which other projects can reuse), run `docker image rm node:24-bookworm-slim`.

To work on the project again, clone it and run `./dev up`.

### Troubleshooting

- **`Cannot connect to the Docker daemon`**: OrbStack is not running. Open OrbStack and try again.
- **`port is already allocated`**: another program on your Mac is using 4321 or 8787. Stop that program, or change the port in `compose.yaml`.
- **The page does not load from the Mac**: the dev server is bound to `localhost`. Start it with `npm run dev`, which binds to `0.0.0.0`.
- **The catalog is empty or a table is missing**: run `./dev run npm run db:local`.
- **Packages look stale after changing `package.json`**: run `./dev run npm install`.
