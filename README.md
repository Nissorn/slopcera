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

Then log in to Cloudflare, once per fresh clone:

```sh
./dev run npx wrangler login --device
```

Wrangler prints a URL and a code. Open the URL in your Mac browser, check that the code matches, and approve it.

### Commands

| Command | What it does |
| --- | --- |
| `./dev up` | Build and start the container. |
| `./dev sh` | Open a shell inside the container. Type `exit` to leave. |
| `./dev run <cmd>` | Run one command inside the container, for example `./dev run npm install` or `./dev run npm test`. Starts the container if it is stopped. |
| `./dev down` | Stop the container. Keeps installed packages and your Cloudflare login. |
| `./dev clean` | Delete the container, its image, and all its volumes. You must log in to Cloudflare again afterward. |

Edit code on your Mac with any editor. The repo folder is mounted into the container at `/app`, so changes show up in both places at once.

### Dev servers and ports

The container forwards these ports to your Mac:

| Port | Use | Start it with |
| --- | --- | --- |
| 4321 | Astro dev server | `./dev run npx astro dev --host 0.0.0.0 --port 4321` |
| 8787 | `wrangler dev` | `./dev run npx wrangler dev --ip 0.0.0.0 --port 8787` |

Open `http://localhost:4321` or `http://localhost:8787` in your Mac browser. A server must bind to `0.0.0.0`. If it binds to `localhost`, it is reachable only inside the container. To forward another port, add it under `ports` in `compose.yaml` and run `./dev down && ./dev up`.

### Secrets

Put local secrets in `.dev.vars` in the repo root. Wrangler reads this file, and git ignores it. Later tickets add these values:

```sh
GOOGLE_CLIENT_ID=...       # ticket #3
GOOGLE_CLIENT_SECRET=...   # ticket #3
GEMINI_API_KEY=...         # ticket #4
OPENROUTER_API_KEY=...     # ticket #5
```

Deployed secrets go to Cloudflare with `./dev run npx wrangler secret put <NAME>`.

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
- **The page does not load from the Mac**: the dev server is bound to `localhost`. Restart it with `--host 0.0.0.0` (Astro) or `--ip 0.0.0.0` (wrangler).
- **Packages look stale after changing `package.json`**: run `./dev run npm install`.
