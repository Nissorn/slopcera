# Fresh-Context Visual & Sync Critic Checklist

Run a **1-turn fresh-context reviewer** after rendering. Pass it **ONLY**:
1. `build/qc/sync-check-grid.png`
2. `build/qc/contact-act-*.png`
3. `build/qc/crop-1to1-text.png` (native 1:1 Thai legibility check)
4. Any flagged `build/qc/steps/steps-scene-*.png`
5. `build/qc/validate-report.json`

Do **not** load raw `segments.json` or the entire transcript into the critic context.

## 12-Item Checklist

1. **Thai shaping & tone marks (1:1):** In `crop-1to1-text.png`, vowels/tone marks are crisp with zero clipping, overlap, or tofu boxes.
2. **Balanced 2-line subtitles:** Long Thai subtitles split evenly across `Intl.Segmenter('th')` word boundaries; never leave a dangling 1-word orphan line.
3. **Subtitle safe zone:** No scene text, legend, or axis label dips below `Y=955` (only the subtitle pill belongs there).
4. **`clean-whiteboard` contrast:** Dark wires, edges, axes, and trap text read effortlessly against `#FAFAF8` with no washed-out gray-on-white strokes.
5. **Zero collisions:** No badge/label/diagram overlaps anywhere, including zero `OBSTACLE_OVERLAP` findings in `validate-report.json`.
6. **Focal air:** Generous breathing room with **one** clear visual anchor per beat (no edge-to-edge clutter).
7. **2-second no-text test:** Ignoring all labels, the visual geometry alone still signals the scene's core concept within 2 seconds.
8. **Opening hook (scene 0):** Uses a sharp `Price Paradox`, `Divergence Gap`, `Myth Redaction`, `Scale Shock`, or `Chokepoint Zoom` frame — not a sleepy generic title card.
9. **Layout variety:** Adjacent beats alternate archetypes/compositions; no monotonous streak of identical cards.
10. **Calm pacing & transitions:** Motion and transitions (`fade`, `crossdissolve`, `slide`, `cut`) feel steady — no jitter, no abrupt mid-thought cut.
11. **Spoken/visual sync:** In `sync-check-grid.png`, each active highlight, revealed term, or focus marker matches the spoken phrase at that timestamp.
12. **Custom scenes clean & fast:** Zero console errors, `< 15 ms/frame` (fail if `> 40 ms`), non-blank canvas, and visible deterministic motion between steps.

## `INFOKEEP` Gate for Every Overlay / Badge

Keep an overlay, callout, or pill **only** if it passes both axes:
- **`understands`** — adds information not already obvious from the image itself.
- **`fits`** — integrates cleanly in the frame without adding clutter or crowding focal air.

Drop or merge any badge that fails either axis.

## Bounded Repair Loop (`<= 3` Passes)

1. Emit findings strictly as a compact JSON array:
   ```json
   [{ "scene": 1, "item": 5, "severity": "high", "fix": "Move right legend 24px right outside vector-field probe box." }]
   ```
   (`severity`: `"high"` blocks ship; `"med"` should fix if trivial; `"low"` optional.)
2. Patch **only** the offending scene(s) in `storyboard.json` or `scenes/<name>.js`.
3. Re-run `validate.mjs --layout-check --strict-layout` and `render.mjs` (only dirty cached chunks rebuild).
4. Stop as soon as zero `"high"` items remain — **hard cap at 3 repair passes**. If blockers persist after pass 3, stop and report them explicitly instead of looping.
