---
name: audio-explainer-video
description: "Convert Thai or English learning audio and optional glossary notes into a calm Flat-Vector animated 1080p30 MP4 explainer video with minimal text and low AI token usage, including typeset formulas, code, circuits, and neural-network diagrams for technical lessons. Use when asked to turn an .m4a/.mp3 lecture or study recording into an animated study video inside VideoLearn."
---

# Audio Explainer Video

Turns an existing Thai or English learning recording into a calm, tightly synced Flat-Vector 1080p30 MP4 using local sentence-level Whisper, a compact declarative `storyboard.json`, and a chunk-cached WebCodecs H.264 renderer on Apple Silicon.

## Visual Themes

Select per scene via `theme`, `stylePreset`, or `act`:

| Theme | Style | Best For |
|-------|-------|----------|
| `navy` | Dark blue gradient, sky-blue accents | Default, general use |
| `teal` | Dark teal gradient, cyan/emerald accents | Environmental, natural topics |
| `indigo` | Dark purple gradient, violet accents | Abstract, creative topics |
| `emerald` | Dark green gradient, mint accents | Finance, growth topics |
| `amber` | Dark amber gradient, gold accents | Warnings, historical topics |
| `plum` | Dark plum gradient, pink accents | Creative, artistic topics |
| **`clean-whiteboard`** | **Bright warm-white `#FAFAF8`, `#1E293B` ink** | **Calm study videos, formula-heavy lessons** |

`clean-whiteboard` pairs bright `#FAFAF8` paper contrast with focused highlighting (inactive terms dim, active term gets a subtle tint) and crimson `Common Trap` callouts.

## Visual Direction & Hybrid Rule

- **Declarative first (~75–80% of scenes):** use the 15 built-in JSON archetypes for fast, cheap, deterministic layout and zero per-scene code maintenance.
- **Custom scenes (~20% hero beats):** use `"type": "custom"` for bespoke visual metaphors, live simulations, or optional 2.5D/3D WebGL/Three.js diagrams. Load [custom-scenes.md](./references/custom-scenes.md) **only** when writing a custom scene.
- **Opening hook (scene 0):** pick one sharp frame instead of a generic title card:
  `Price Paradox` · `Divergence Gap` · `Myth Redaction` · `Scale Shock` · `Chokepoint Zoom`.
- **Focal air & 2-second no-text test:** keep generous whitespace around one active focus; never pack the canvas edge-to-edge. A viewer should grasp the concept within 2 seconds even with labels hidden.

## Burned-in Thai Subtitles

Subtitles render directly on the HTML5 Canvas (macOS FFmpeg lacks `drawtext`):
- Dark translucent pill near the bottom (`Y ≈ 1010 px`), crisp white 29 px Sarabun
- Balanced 2-line Thai wrapping via `Intl.Segmenter('th')` word boundaries (no orphan words, no split tone marks)
- Gentle 150 ms fade in/out; scene content stays above `Y=955`

Enable with inline `"subtitles": [{ "start", "end", "text" }]` or `"subtitlesFile": "segments.json"`.

## Workflow

1. **Sentence-Level Transcription (0 LLM tokens).**
   Run:
   `uvx --python 3.12 --with faster-whisper --with numpy python .agents/skills/audio-explainer-video/scripts/transcribe.py "<audio.m4a>" "episodes/<slug>"`
   Completion check: `episodes/<slug>/transcript_sentences.txt` and `segments.json` exist spanning the full audio duration.

2. **Storyboard Authoring (Deterministic Anchor Sync via `stepCues`).**
   Read `episodes/<slug>/transcript_sentences.txt` ONLY. Never load `segments.json` into LLM context (its word-level JSON can exceed 1 MB; pass it only to CLI scripts `resolve-steps.mjs` and `validate.mjs`).
   - **Short audio (`< 12 min`):** author `episodes/<slug>/storyboard.json` directly in a single pass per [storyboard-schema.md](./references/storyboard-schema.md).
   - **Long lectures (`>= 12 min`):** use the sharded **Director → Parallel Act Storyboarders → Fresh Critic** workflow in [director-workflow.md](./references/director-workflow.md) (`slice-transcript.mjs`, `merge-acts.mjs`, optional `compare-candidates.mjs --blind`).
   - Use 8 to 25 s scenes starting `0.1 s` before each concept sentence, and NEVER end a scene before its last step is spoken.
   - **Never hand-type raw `steps[]` floats.** Author `stepCues: [{ "for": "<slot>", "quote": "<exact spoken phrase>" }]`, then resolve word-level timestamps deterministically:
     `node .agents/skills/audio-explainer-video/scripts/resolve-steps.mjs "episodes/<slug>/storyboard.json" "episodes/<slug>/segments.json" --write`
   - Keep labels crisp (1 to 4 words) and alternate across the 10 Calm Flat-Vector archetypes, the 5 technical archetypes (`equation_dissection`, `math_code_split`, `circuit_signal_lab`, `arch_dataflow`, `worked_derivation`), and occasional `"type": "custom"` hero beats.
   - Use LaTeX-lite math strings (`"\\frac{1}{C_{rated}}"`) with one `steps` entry per revealed element. Copy field shapes from [examples/formula-sample/storyboard.json](./examples/formula-sample/storyboard.json) or [examples/custom-demo/storyboard.json](./examples/custom-demo/storyboard.json).
   - Add `"subtitlesFile": "segments.json"` for burned-in Thai subtitles.
   Completion check: `storyboard.json` covers `0` to `duration` continuously with glossary spellings intact.

3. **Programmatic QC & 12-Point Sync Audit.**
   Run:
   `node .agents/skills/audio-explainer-video/scripts/validate.mjs "episodes/<slug>/storyboard.json" --audit-sync "episodes/<slug>/segments.json" --layout-check --strict-layout --shots "build/qc/steps" --json-report "build/qc/validate-report.json"`
   Flags: `--audit-sync` (12-point spoken/visual alignment), `--layout-check` (Chromium text/card/obstacle probe + custom scene timing), `--strict-layout` (fail on layout/obstacle errors across all scenes), `--shots <dir>` (save settled step PNGs), `--json-report <file>` (machine-readable report for the critic).
   Completion check: exits `0` with `PASS`, `>= 80%` explicit `steps`, zero math parse/density/obstacle errors, and aligned 12-point sync audit.

4. **Chunk-Cached WebCodecs Render (or Live Preview).**
   Preview interactively with `--preview` (opens a live Chrome scrub HUD), or render the final 1080p30 MP4:
   `node .agents/skills/audio-explainer-video/scripts/render.mjs "episodes/<slug>/storyboard.json" "out/<slug>.mp4" --workers 3 --chunk-sec 180 --contact-sheets "build/qc" --normalize-audio --sfx`
   Flags: `--preview` (interactive scrub HUD), `--normalize-audio` (`-14 LUFS` loudness), `--sfx` (subtle procedural Foley cues; mute per scene with `"sfx": false`).
   Completion check: `out/<slug>.mp4` exists (`h264 1920x1080 @ 30/1`, `aac` audio, duration within `2 s` of source); `master.check` confirms non-silence read-back; `contact-act-*.png`, `sync-check-grid.png`, and `crop-1to1-text.png` exist in `build/qc/`.

5. **1-Turn Fresh-Context Checklist Critic & Targeted Repair.**
   Run a **fresh-context 1-turn reviewer** using [critic-checklist.md](./references/critic-checklist.md). Give it ONLY `sync-check-grid.png`, `contact-act-*.png`, `crop-1to1-text.png` (native 1:1 Thai legibility check), flagged `steps-scene-*.png`, and `validate-report.json`. Bound fixes to **`<= 3` repair passes**: edit only the offending scene(s) in `storyboard.json` (or `scenes/<name>.js`) and re-run step 4 to rebuild only affected cached chunks.

## References

- [storyboard-schema.md](./references/storyboard-schema.md) — 15 declarative archetypes, `custom`, `camera`/`transition`/`sfx`, LaTeX-lite math, 7 themes, balanced subtitles, and sync budgets.
- [director-workflow.md](./references/director-workflow.md) — sharded 3-stage Director → Parallel Act Storyboarders → Fresh Critic workflow for long lectures (`>= 12 min`).
- [custom-scenes.md](./references/custom-scenes.md) — ES module contract, `<15 ms/frame` rules, WebGL/Three.js blit recipe, and `probeObstacle`/`drawFitText` (load only when authoring custom scenes).
- [critic-checklist.md](./references/critic-checklist.md) — 12-item visual/sync checklist, `INFOKEEP` gate, and 3-pass bounded repair loop.
- [examples/formula-sample/storyboard.json](./examples/formula-sample/storyboard.json) — validated 170 s technical storyboard (`"silent": true`).
- [examples/custom-demo/storyboard.json](./examples/custom-demo/storyboard.json) — 15 s hybrid demo (`worked_derivation` + custom `vector_field.js` + `circuit_signal_lab`).
- [examples/sharded-demo/plan.json](./examples/sharded-demo/plan.json) — 16 s 2-act `"silent": true` sharded workflow fixture (`acts/`, `transcript_sentences.txt`, `alt-scene-1.json`).
- [token-optimization.md](./references/token-optimization.md) — 4 token-saving levers and episode benchmarks.
- [environment-gotchas.md](./references/environment-gotchas.md) — Whisper, FFmpeg, WebCodecs, and Thai font rules; read before editing [scripts/](./scripts/).
