<div align="center">

<img src="docs/media/title.png" alt="Slopsera" width="300">

**AI video fills social feeds with slop. Slopsera uses it to teach you what you choose, with your own AI agent.**

[Live site](https://slopcera.nskrvyt.workers.dev) · [Example course in Thai](https://slopcera.nskrvyt.workers.dev/courses/battery-pinn-thai/) · [Video skill](#2-video-skills) · [Course skill](#3-course-skill) · [How it works](#how-it-works)

![MIT license](https://img.shields.io/badge/license-MIT-1f1f1e) ![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20Free-f38020) ![MCP](https://img.shields.io/badge/MCP-12%20tools-8a5cf6) ![Built for ForgeHacks](https://img.shields.io/badge/built%20for-ForgeHacks%20Dec%202026-4f8cff)

<img src="docs/media/01-home.png" alt="The Slopsera home page" width="900">

</div>

## What it is

Slopsera is a community micro-course platform. A course is a short set of lessons made from papers, each with text, a quiz, and optionally a video. Every sentence, equation, and quiz answer passes a **slop check** against the source before the course is published.

It has three parts:

1. A [website](#1-the-website) where you find, take, and publish courses.
2. [Video skills](#2-video-skills) that your agent runs on your computer.
3. A [course skill](#3-course-skill) that turns your PDFs into lessons and quizzes.

## Quick start

Paste this into an AI agent such as Kiro CLI or Antigravity CLI (`agy`):

```text
Set up Slopsera for me. Read https://slopcera.nskrvyt.workers.dev/agent/setup.md and follow it.
Show me every choice it offers, then wait for my pick.
```

The agent offers to answer questions about a course, write a course from your PDFs, or make a lesson video.

## 1. The website

<table>
<tr>
<td width="50%"><img src="docs/media/06-video-lesson.png" alt="A lesson with a video and checked text"></td>
<td width="50%"><img src="docs/media/08-slop-check.png" alt="The slop check catching a sign error"></td>
</tr>
<tr>
<td><b>Video, text, and quiz.</b> Watch, read, and test yourself in one lesson.</td>
<td><b>Slop check.</b> A contradicted sentence or a wrong answer key blocks publishing.</td>
</tr>
<tr>
<td><img src="docs/media/11-misconception.png" alt="Quiz feedback naming a likely misconception"></td>
<td><img src="docs/media/12-explain.png" alt="An explanation of a highlighted phrase"></td>
</tr>
<tr>
<td><b>Wrong-answer feedback.</b> Names the likely misconception and links to the part that clears it up.</td>
<td><b>Explain.</b> Highlight a phrase to get it explained for your background.</td>
</tr>
<tr>
<td><img src="docs/media/13-terminal.png" alt="A Kiro CLI session reading a lesson and recording a quiz answer"></td>
<td><img src="docs/media/14-progress.png" alt="The My learning dashboard"></td>
</tr>
<tr>
<td><b>Study with your agent.</b> Over MCP it reads lessons with citations and records your answers.</td>
<td><b>Your pace.</b> Choose lessons per week and resume where you stopped.</td>
</tr>
</table>

## 2. Video skills

A skill is a folder of instructions and scripts that your agent follows. Both video skills render on your own computer, so the video and the style stay yours. Both are built for Apple Silicon Macs.

<img src="docs/media/02-your-visuals.png" alt="Frames from Thai battery lessons" width="900">

| | [`slopsera-vid`](skills/slopsera-vid/SKILL.md) | [`audio-explainer-video`](extras/audio-explainer-video/SKILL.md) |
| --- | --- | --- |
| **Starts from** | A published Slopsera lesson | Thai audio you already have, such as a NotebookLM audio overview or a recording |
| **Voice** | Your recordings, a speech API, or the Mac system voice | The audio itself |
| **Visuals** | Clean text and equation cards of checked sentences | Themes, diagrams, equations, circuits, and custom JavaScript scenes |
| **Slop checked** | Yes, except words you change | No |

The Thai course was made with `audio-explainer-video`, from NotebookLM audio.

### Make a video of a checked lesson

```sh
cd skills/slopsera-vid && npm ci
node scripts/narration.mjs <course> <lesson> ~/videos/my-lesson
# Edit the "say" lines in narration.json, then pick a voice.
node scripts/voice.mjs ~/videos/my-lesson --tts          # or --takes <your recordings>
node scripts/render.mjs ~/videos/my-lesson/storyboard.json ~/videos/my-lesson/lesson.mp4
```

For `--tts`, put `TTS_API_KEY` in `skills/slopsera-vid/.env`. It works with Google Gemini by default. Set `TTS_PROVIDER=openai` for a service with OpenAI's `/audio/speech` route.

### Make a video from audio

See [`extras/audio-explainer-video`](extras/audio-explainer-video/README.md).

<img src="docs/media/03-styles.png" alt="Four visual themes" width="900">

### Why not only NotebookLM

NotebookLM makes good audio, and we use it. Its video overviews let you [pick a style and review notes before rendering](https://support.google.com/gemininotebook/answer/16454555). That help page lists no way to edit a video after it renders. With these skills each scene is a few lines of JSON or JavaScript in your folder. You ask your agent to change one scene and render again.

<img src="docs/media/04-edit-and-render.png" alt="Editing one narration line and rendering again" width="900">

## 3. Course skill

[`slopsera-course`](skills/slopsera-course/SKILL.md) lets your own agent write a course from one to three PDFs.

1. A script on your computer splits each PDF into numbered passages. The agent cannot change them.
2. The agent proposes an outline and waits for your approval.
3. It writes lessons and quizzes that cite passages, then uploads a draft.
4. Slopsera runs the slop check. The agent fixes what fails, three rounds at most.
5. You read the draft on the website and publish it. The agent has no publish tool.

You can also compile a course in the browser from **Creator**, using Slopsera's free models.

<img src="docs/media/07-your-agent.png" alt="The prompt that connects your AI agent" width="900">

## How it works

```mermaid
flowchart LR
  subgraph you["Your computer"]
    agent["Your AI agent"]
    course["Course skill"]
    video["Video skills"]
  end
  subgraph worker["Cloudflare Worker"]
    web["Web app (Astro)"]
    mcp["MCP server"]
    check["Slop check and publish gate"]
    flow["Compile Workflow"]
  end
  store[("D1 and R2")]
  gateway["AI Gateway"]
  models["Gemini free tier<br>OpenRouter free models"]
  youtube["Your YouTube channel"]

  agent --> course -->|drafts| mcp
  agent -->|MCP| mcp
  agent --> video --> youtube
  youtube -->|link| web
  web --> store
  mcp --> store
  web --> flow --> gateway
  mcp --> check --> gateway --> models
  web --> check
```

| Step | Model |
| --- | --- |
| Read PDF pages, outline, lessons, quizzes, explanations | `gemini-3.5-flash-lite` |
| Judge each sentence and answer each quiz without the key | `gemini-decision-2`, then `gemini-decision-1` |
| Fallback when rate limited | `z-ai/glm-5.3:free` on OpenRouter |
| Speech for lesson videos, with your key | `gemini-3.8-flash-lite-tts` |
| Transcribe audio for `audio-explainer-video`, on your Mac | Whisper large-v3-turbo |

Model IDs live only in [`config/models.json`](config/models.json).

**Accuracy.** In our test the check caught 43 of 43 planted errors and flagged 0 of 49 unchanged items. The test is small and we wrote the errors ourselves. See [`eval/results/summary.md`](eval/results/summary.md).

**Free tier.** Every service runs on a free tier. Each request fits in 10 ms of CPU time, so the browser does the heavy work such as math rendering.

## Run it yourself

You need Docker or [OrbStack](https://orbstack.dev). No API key is needed for the demo.

```sh
git clone https://github.com/Nissorn/slopcera.git && cd slopcera
./dev run npm install
./dev run npm run demo     # http://localhost:8787, with saved model answers
```

The [developer guide](docs/development.md) covers secrets, tests, and deployment.

| Folder | What is in it |
| --- | --- |
| `src/` | Web app, MCP server, slop check, compile workflow |
| `skills/` | The course skill and the lesson video skill |
| `extras/` | The audio-to-video skill |
| `docs/` | Design system, research, developer guide |
| `eval/` | The planted-error test |

## What's next

A community around it: share a course, copy someone's video and restyle it, and discuss lessons together.

## License

[MIT](LICENSE) for the code. Course content keeps the license of its source paper, which each course shows.
