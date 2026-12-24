# Slopsera

A community micro-course platform. Slopsera compiles dense papers into short, ordered courses and runs a **slop check** that verifies every sentence, equation, and quiz answer against the source before a course is published. Learners study at their own pace and can use a course with their own AI agent through export or MCP.

- Spec: [issue #1](https://github.com/Nissorn/slopcera/issues/1). Tickets: issues #2 to #8.
- Design: [`docs/design.md`](docs/design.md). Research: [`docs/research/`](docs/research/).
- Rules for AI coding agents: [`AGENTS.md`](AGENTS.md).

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

`db:local` applies the migrations in `migrations/` and loads the seeded course from `seed/courses/` into a local D1 database under `.cloudflare/state`. Run it again after you change a migration or a seed course.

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
| 8787 | Spare | |

Both servers run the Worker in the Cloudflare runtime with the local D1 database. Open `http://localhost:4321` in your Mac browser. A server must bind to `0.0.0.0`. If it binds to `localhost`, it is reachable only inside the container. To forward another port, add it under `ports` in `compose.yaml` and run `./dev down && ./dev up`.

### Secrets

Put local secrets in `.dev.vars` in the repo root. The dev server reads this file, and git ignores it. A secret must also be declared in `cloudflare.config.ts` with `bindings.secret()`, or the Worker does not see it. Restart the dev server after you edit `.dev.vars`. Later tickets add these values:

```sh
GOOGLE_CLIENT_ID=...       # ticket #3
GOOGLE_CLIENT_SECRET=...   # ticket #3
GEMINI_API_KEY=...         # ticket #4
OPENROUTER_API_KEY=...     # ticket #5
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

CI runs the same checks on every push (`.github/workflows/ci.yml`).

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
