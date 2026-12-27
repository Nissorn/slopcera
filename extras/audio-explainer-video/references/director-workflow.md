# Director Workflow for Long Lectures (`>= 12 min`)

Load this reference **only** for long recordings (`>= 12 min`). For short audio (`< 12 min`), author `storyboard.json` directly in a single pass.

> **100% Apple Silicon (macOS M4) native:** runs end-to-end with Node.js, local `faster-whisper`, Chromium WebCodecs H.264, and Homebrew FFmpeg — zero NVIDIA, CUDA, or Slurm dependencies.

Sharding keeps every LLM context small and deterministic: one Director plans act boundaries, parallel Act Storyboarders write isolated scene chunks, and a 1-turn Fresh-Context Critic inspects only QC artifacts.

## `plan.json` Schema

```json
{
  "title": "Demo: Sharded 2-Act Lecture",
  "audioPath": "/abs/path/to/audio.m4a",
  "silent": false,
  "fps": 30,
  "duration": 1824.5,
  "subtitlesFile": "segments.json",
  "defaultTheme": "clean-whiteboard",
  "hookFormula": "Divergence Gap",
  "glossary": {
    "Loss": "ค่าความคลาดเคลื่อน",
    "LR": "Learning Rate"
  },
  "varietyBudget": {
    "maxSharePerType": 0.30,
    "maxConsecutive": 2
  },
  "customBeats": [
    { "module": "scenes/loss_basin.js", "concept": "gradient oscillation", "actId": "act-02" }
  ],
  "acts": [
    { "id": "act-01", "title": "แนวคิดหลัก", "chapter": "1 · แนวคิด", "start": 0, "end": 612, "goal": "เห็นภาพสมการและตัวแปร" },
    { "id": "act-02", "title": "การประยุกต์", "chapter": "2 · ประยุกต์", "start": 612, "end": 1824.5, "goal": "คำนวณจริงและเทียบกับดัก" }
  ]
}
```

- `audioPath` / `silent`: use an absolute path for real episodes; set `"audioPath": null, "silent": true` only for narration-free demos (see [examples/sharded-demo/plan.json](../examples/sharded-demo/plan.json)).
- `fps`, `duration`, `subtitlesFile`: copied verbatim into merged `storyboard.json` (`duration` matches source audio).
- `defaultTheme`, `hookFormula`, `glossary`: shared palette, opening frame formula (scene 0), and canonical term spellings enforced across all acts.
- `varietyBudget`: `{ maxSharePerType, maxConsecutive }` — `merge-acts.mjs` warns when any non-`custom` archetype exceeds its share or consecutive run limit.
- `customBeats`: optional `[{ module, concept, actId }]` reserving ~20% hero beats for `"type": "custom"` modules.
- `acts`: contiguous, non-overlapping `[start, end]` windows covering `0` to `duration` (`id` matches `/^[a-z0-9_-]+$/i`).

## 3-Stage Runnable Workflow

### Stage 1 — Director (`plan.json` + Transcript Slices)

Read `episodes/<slug>/transcript_sentences.txt` **only** (never `segments.json`) plus optional glossary notes. Write `episodes/<slug>/plan.json`, then slice the transcript per act (1.0 s boundary padding added automatically):

```bash
node .agents/skills/audio-explainer-video/scripts/slice-transcript.mjs \
  "episodes/<slug>/plan.json" \
  "episodes/<slug>/transcript_sentences.txt" \
  "episodes/<slug>/slices"
```

### Stage 2 — Parallel Act Storyboarders + Merge + Validate

Fan out **one subagent per act** in parallel. Each storyboarder reads **only** `plan.json` and `slices/<act.id>.txt`, then writes `acts/<act.id>.json` (`{ "scenes": [...] }`) with `stepCues` (never hand-typed `steps[]` floats on real episodes). For any entry in `customBeats`, also spawn a Custom Scene Coder that loads [custom-scenes.md](./custom-scenes.md) and writes `episodes/<slug>/scenes/*.js`.

Merge all act files, snap seams (`<= 0.05 s`), resolve `stepCues` against `segments.json`, and run strict validation:

```bash
node .agents/skills/audio-explainer-video/scripts/merge-acts.mjs \
  "episodes/<slug>/plan.json" \
  "episodes/<slug>/acts" \
  "episodes/<slug>/storyboard.json" \
  --segments "episodes/<slug>/segments.json"

node .agents/skills/audio-explainer-video/scripts/validate.mjs \
  "episodes/<slug>/storyboard.json" \
  --audit-sync "episodes/<slug>/segments.json" \
  --layout-check --strict-layout \
  --shots "build/qc/steps" \
  --json-report "build/qc/validate-report.json"
```

### Stage 3 — Fresh-Context Checklist Critic + Optional `hard_versions`

After rendering (`render.mjs`), run a **1-turn fresh-context reviewer** using [critic-checklist.md](./critic-checklist.md). Pass it **only** `build/qc/sync-check-grid.png`, `build/qc/contact-act-*.png`, `build/qc/crop-1to1-text.png`, any flagged `steps-scene-*.png`, and `build/qc/validate-report.json`. Bound fixes to **`<= 3` repair passes**.

For the **1–2 densest technical scenes** (`hard_versions`), author an alternate layout in `episodes/<slug>/alt-scene-<idx>.json`, render a blind side-by-side contact sheet, and pick the clearer layout with the `INFOKEEP` gate (`understands` + `fits`):

```bash
node .agents/skills/audio-explainer-video/scripts/compare-candidates.mjs \
  "episodes/<slug>/storyboard.json" \
  --scene <idx> \
  --alt "episodes/<slug>/alt-scene-<idx>.json" \
  --out "build/qc/compare-scene-<idx>.png" \
  --blind
```

Replace the scene only if the alternate unambiguously wins both `understands` and `fits`, then re-run `validate.mjs` and rebuild the affected cached chunk.

## Copyable Subagent Prompt Templates

### Act Storyboarder

```text
Author ONLY episodes/<slug>/acts/<act.id>.json as { "scenes": [...] }.
Read ONLY episodes/<slug>/plan.json, episodes/<slug>/slices/<act.id>.txt,
and references/storyboard-schema.md. Never read segments.json or other acts.
Rules: cover [<start>, <end>] continuously (8–25 s scenes, >= 3 s min);
use plan.defaultTheme, glossary spellings, and varietyBudget; if this is
act-01, open scene 0 with plan.hookFormula; emit stepCues (exact spoken
quotes) instead of guessing raw steps[] floats; place customBeats modules
at their assigned concept.
```

### Fresh-Context Critic

```text
Run a 1-turn visual & sync critique using references/critic-checklist.md.
Inspect ONLY: build/qc/sync-check-grid.png, build/qc/contact-act-*.png,
build/qc/crop-1to1-text.png, flagged build/qc/steps/steps-scene-*.png,
and build/qc/validate-report.json. Do NOT read segments.json or transcripts.
Apply all 12 checklist items and the INFOKEEP gate (understands + fits).
Return ONLY a JSON array:
[{ "scene": <idx>, "item": <1-12>, "severity": "high|med|low", "fix": "<concrete fix>" }]
```
