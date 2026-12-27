# Storyboard JSON Schema (`audio-explainer-video`)

Calm Flat-Vector Living Stage renderer (`1920x1080`, `30 fps`, Thai + English). Minimal text: keep every scene visual, airy, and readable without paragraphs.

## Top-Level Object

```json
{
  "title": "เบื้องหลังปุ่มซื้อหุ้นที่มือใหม่ต้องรู้",
  "audioPath": "/abs/path/to/audio.m4a",
  "fps": 30,
  "duration": 1957.21,
  "subtitles": [
    { "start": 0.0, "end": 3.5, "text": "สวัสดีครับ วันนี้เราจะมาเรียนรู้เรื่อง..." }
  ],
  "scenes": [ ... ]
}
```

- `audioPath` (string, required for real episodes): absolute path to the narration audio.
- `silent` (boolean, optional): `true` marks a narration-free sample or preview storyboard (`audioPath: null`). `validate.mjs` skips the audio check and `render.mjs` muxes a silent AAC track. Never set it on a real episode.
- `subtitles` (array, optional): inline array of `{ start, end, text }` segments for burned-in Thai subtitles. See **Subtitle System** below.
- `subtitlesFile` (string, optional): relative or absolute path to a JSON file containing subtitle segments (Whisper format `{ segments: [...] }` or direct array `[{ start, end, text }]`). Loaded automatically; `subtitles` field takes precedence if both are present.

## Themes / Style Presets

Each scene can specify its visual theme in one of these ways:
- `act` (original): one of the 6 dark palettes: `navy` | `teal` | `indigo` | `emerald` | `amber` | `plum`
- `theme` or `stylePreset` (new): supports all 6 dark palettes plus the **clean-whiteboard** bright theme

### `clean-whiteboard` Theme (E+A Hybrid)

Bright warm-white canvas with focused visual intuition. Ideal for calm, uncluttered study videos:
- **Background**: warm white `#FAFAF8` → `#F5F3F0` gradient
- **Ink**: dark slate `#1E293B` for body text (high contrast, never washed out)
- **Cards**: pure white `#FFFFFF` with subtle `#E2E8F0` borders
- **Primary**: deep blue `#1E40AF` for active/highlighted terms
- **Secondary**: teal `#0D9488` for secondary emphasis
- **Warn**: amber `#D97706` for highlights and callouts
- **Danger**: crimson `#DC2626` for trap/warning callout boxes
- **A-style Visual Intuition**: inactive equation terms dim to `#94A3B8`, active term gets a subtle blue highlight background

```json
{
  "s": 0, "e": 15, "theme": "clean-whiteboard", "type": "equation_dissection",
  "title": "สมการ 2RC ECM", ...
}
```

## Subtitle System (Burned-in Thai/English)

FFmpeg on macOS lacks drawtext/subtitles filters, so subtitles are rendered directly on the HTML5 Canvas in Chromium:

- **Position**: dark translucent pill `rgba(15, 23, 42, 0.88)` centered near the bottom (Y ≈ 1010px)
- **Font**: crisp white `#FFFFFF`, 29px Sarabun, max 2 lines
- **Thai word wrapping**: uses `Intl.Segmenter('th', { granularity: 'word' })` with balanced 2-line wrapping (minimizing line-width difference across word boundaries so lines never leave a dangling 1-word orphan or split combining marks)
- **Fade**: gentle 150ms fade in/out at segment boundaries
- **Safe zone**: when subtitles are enabled, scene content should stay above Y=955 (125px from bottom) to avoid overlap. `validate.mjs --layout-check` reports `SUBTITLE_OVERLAP` errors for violations.

### Inline Subtitles

```json
{
  "subtitles": [
    { "start": 0.0, "end": 3.5, "text": "สวัสดีครับ วันนี้เราจะมาเรียนรู้" },
    { "start": 3.5, "end": 7.2, "text": "เรื่องสมการ ECM ของแบตเตอรี่" }
  ]
}
```

### External Subtitles File (Whisper Output)

```json
{
  "subtitlesFile": "segments.json"
}
```

The file can be Whisper's `{ segments: [...] }` format or a plain array.

## Common Scene Fields

- `s` (number, required): start time in seconds (`scenes[0].s === 0`).
- `e` (number, required): end time in seconds (`scenes[i].s === scenes[i-1].e`, `e - s >= 3`).
- `act` (string, required unless `theme`/`stylePreset` is set): palette key: `navy` | `teal` | `indigo` | `emerald` | `amber` | `plum` | `clean-whiteboard`.
- `chapter` (string, optional): tiny corner breadcrumb, e.g. `"1.1 โครงสร้างตลาดทุน"`.
- `type` (string, required): one of the 10 Calm Flat-Vector archetypes, the 5 technical archetypes below, or `"custom"` (see [custom-scenes.md](./custom-scenes.md)).
- `title` (string, required): crisp headline (`<= 48 chars`, target 2 to 6 words).
- `sub` (string, optional): short accent phrase (`<= 42 chars`).
- `steps` (number[], recommended on all multi-element scenes): monotonically non-decreasing absolute audio timestamps (seconds within `[s, e]`) matching exact `transcript_sentences.txt` cues when each sub-element reveals. `timeline_jump`, `price_chart`, `cycle_loop`, `story_action`, and `formula_visual` all honor explicit `steps`. The 5 technical archetypes **require** `steps`, with exactly one entry per revealed element (see each archetype's step count).
- `camera` (array, optional): subtle virtual camera keyframes `[{ at, x?, y?, zoom?, ease? }]`. `at` must be monotonically non-decreasing (absolute seconds in `[s, e]` or scene-relative seconds in `[0, e - s]`); `x`/`y` default to frame center (`960, 540`); `zoom` is clamped to `[0.5, 3.0]`; `ease` is `"ease"` (default smooth cubic) or `"spring"`.
- `transition` (string, optional): entry transition from the previous scene: `"fade"` (default, `0.28s`) | `"crossdissolve"` (`0.35s`) | `"slide"` (`0.35s`) | `"cut"`.
- `sfx` (boolean, optional): set `false` to mute procedural Foley cues on this scene when rendering with `--sfx`.

## Sync & Text Budgets (Enforced by `validate.mjs`)

- Scene duration: prefer **8 to 22 s** per scene. Hard max **32 s** without explicit `steps`, **45 s** absolute max even with `steps` (**60 s** for technical archetypes, which always carry `steps`).
- Start each scene `0.1 s` before the spoken sentence introduces that concept.
- `title`: max 56 chars (prefer under 38).
- Node / bar / card `label`: max 36 chars (prefer 1 to 4 words).
- No multi-sentence paragraphs on canvas.

## 10 Calm Flat-Vector Archetypes

### 1. `hook_hero`
Centered geometric icon with soft breathing halo rings, bold title, optional subtitle, and up to 4 bottom pills.
- `icon`: icon name (`phone`, `bank`, `exchange`, `shield`, `ledger`, `stock`, `coin`, `clock`, `calendar`, `scale`, `chart`, `trap`, `basket`, `etf`, `globe`, `user`, `lock`, `bolt`, `check`, `split`).
- `pills`: `string[]` (short 1 to 3 word chips).

### 2. `story_action`
Flat breathing character or oversized visual prop synced to narrative beats.
- `mode`: `"phone_buy"` | `"balance_scale"` | `"two_mysteries"` | `"receipt_overflow"`.
- `ticker`, `qty`, `price`, `total`, `extraLabel`, `leftLabel`, `rightLabel`, `badge` (mode-specific short strings).

### 3. `pipeline_flow`
2 to 5 rounded nodes connected by smooth tubes with a calm glowing capsule traveling node-to-node.
- `nodes`: `[{ label, sub?, icon?, color? }]`
- `groups`: optional `[{ from, to, label }]` phase brackets above nodes (0-based inclusive).
- `note`: optional compact bottom pill.

### 4. `order_book`
Dual-side Bid (emerald) vs Ask (coral) horizontal depth ladder with Spread gap badge.
- `asks`: `[{ price, qty, pct }]` (top = highest ask, bottom = best ask).
- `bids`: `[{ price, qty, pct }]` (top = best bid, bottom = lowest bid).
- `spread`: string (e.g. `"0.25 บาท · 58.8 bps"`).
- `modeLabel`: optional pill (`"Limit"` | `"MP-MKT"` | `"ATC"` | `"Tick 0.10"`).
- `sweepLevels`: optional number (highlights top N ask levels swept by a market order).

### 5. `price_chart`
Clean vector line chart drawing smoothly left-to-right, supporting dual series (`raw` dashed coral vs `adjusted` solid emerald) and a vertical event marker.
- `points`: `number[]` (4 to 10 values for primary line).
- `points2`: optional `number[]` (adjusted/comparison solid line).
- `label1`, `label2`: short series names.
- `eventIdx`: optional index for vertical dashed event line.
- `eventLabel`: short label above event line (e.g. `"Split 3:1"` or `"XD"`).
- `yLabels`: optional `[low, high]`.
- `callout`: optional compact bottom takeaway pill.

### 6. `cost_bars`
Animated horizontal bars with crisp values and right-aligned numbers (costs, investor shares, Market Cap vs Free Float, tick comparison).
- `bars`: `[{ label, valueText, pct (0-100), color?: "primary"|"secondary"|"warn"|"danger"|"muted", sub? }]`
- `summary`: optional bottom pill string (e.g. `"รวม 92.3 bps / รอบ"`).

### 7. `compare_split`
Two side-by-side cards contrasting concepts (`left` vs `right` or myth vs reality).
- `left`: `{ label, icon?, tag?, tone?: "good"|"bad"|"neutral", items: string[] }`
- `right`: `{ label, icon?, tag?, tone?: "good"|"bad"|"neutral", items: string[] }`
- `centerBadge`: optional string (default `"vs"`).

### 8. `formula_visual`
Color-coded equation pill blocks animating in sequentially plus an optional worked numeric card below.
- `terms`: `[{ text, tone?: "primary"|"secondary"|"warn"|"danger"|"op" }]`
- `result`: optional string (e.g. `"= ฿42,500"`).
- `example`: optional `{ label, text }`.
- `trapNote`: optional short crimson warning pill.

### 9. `timeline_jump`
3 to 6 horizontal milestones with a glowing marker hopping across nodes as speech advances.
- `items`: `[{ label, sub?, tone?: "primary"|"secondary"|"warn"|"danger" }]`
- `highlightIdx`: optional 0-based milestone index emphasized with accent ring.
- `badge`: optional bottom pill (e.g. `"T+2 วันทำการ"`).

### 10. `cycle_loop`
Supports 3 visual variants via `variant`:
- `variant: "loop"` — 2 or 3 nodes arranged around an animated orbital arbitrage loop (`ETF Price ↔ AP ↔ NAV`). `nodes: [{ label, sub?, icon? }]`, `centerText?`.
- `variant: "layers"` — 2 to 4 nested/stacked hierarchy tiers (`SET 8 Groups / 28 Sectors`, `GICS 11 → 25 → 74 → 163`). `layers: [{ label, sub?, color? }]`.
- `variant: "trap"` — High-contrast crimson/amber **Quant Trap Shield** card with 2 to 4 crisp warning chips. `items: [{ label, fix? }]`.

## Math Strings (`mathtype.js`, LaTeX-lite)

Every field named `m`, `sym`, or `result.m` in a technical scene is a LaTeX-lite math string, typeset on canvas by `scripts/engine/mathtype.js` (STIX Two for math, Sarabun for Thai inside `\text{}`). `validate.mjs` parses each one and fails on unknown commands, unbalanced braces, or double subscripts.

- Scripts: `x_k`, `x^2`, `C_{rated}`, `SoC_p(t+N_p)`; use braces for multi-character scripts.
- Structures: `\frac{a}{b}`, `\int_t^{t+N}`, `\sum`, `\hat{SoC}`, `\bar{x}`, `\text{OCV}` / `\mathrm{MAE}` (upright text, Thai allowed).
- Spacing: `\,` `\;` `\!` `\quad` `\qquad`. Escaped literals: `\%` `\{` `\}` `\_` `\#`.
- Symbols: Greek (`\tau \Delta \lambda \theta \sigma \alpha \beta \mu \eta \omega \pi \phi \partial \nabla \ell`), operators and relations (`\cdot \times \pm \approx \neq \le \ge \to \gets \Rightarrow \mapsto \propto \equiv \in \infty \cdots \ldots`), marks (`\check` ✓, `\cross` ✗).
- JSON escaping: write `"\\frac{1}{C_{rated}}"` (double backslash) inside `storyboard.json`.
- Density budgets: one term `<= 40` glyphs, a whole equation `<= 64` glyphs per row (insert `{ "br": true }` in `terms` to wrap), a derivation line `<= 48` glyphs. Split denser math across steps or scenes.

## 5 Technical / Formula Archetypes (`technical.js`)

Use these for equation-heavy, code, circuit, and neural-network lessons (physics, ML, ComEng). All five share the tone set `primary` | `secondary` | `warn` | `danger` | `muted`, require explicit `steps`, and are probed by `validate.mjs --layout-check` (Thai clipping, text overlap, and card overflow are hard errors for these types). A complete example is [examples/formula-sample/storyboard.json](../examples/formula-sample/storyboard.json).

### 11. `equation_dissection`
One large color-coded equation on top, then a legend table that reveals one row per explained term (symbol, Thai meaning, Python name, unit) with the term glowing in the equation.
- `terms`: array of term objects or operator strings (`"="`, `"-"`, `"+"`). Term object: `{ m, tone?, meaning?, py?, unit?, sym? }` (`sym` overrides the symbol shown in the legend). `{ "br": true }` starts a second equation row. 2 to 16 entries; at most 6 terms carry `meaning`/`py`.
- `columns`: optional 4 legend headers (default `["สัญลักษณ์", "ความหมาย", "Python", "หน่วย"]`).
- `note`: optional sign-convention pill (`<= 36` chars), e.g. `"I > 0 = คายประจุ"`.
- `takeaway`: optional bottom line (`<= 60` chars).
- Steps: one per term with `meaning` or `py`, plus one for `takeaway`.
- Limits: `meaning <= 44`, `py <= 30`, `unit <= 12` chars.

### 12. `math_code_split`
Math pane (left) and syntax-highlighted Python pane (right) with a wire linking each formula term to its code line, plus a tensor inspector showing variable, shape, and value for the active link.
- `terms`: same shape as `equation_dissection` (meanings not needed).
- `code`: 1 to 14 Python lines (`<= 64` chars each).
- `links`: 1 to 6 `{ term, line, var?, shape?, value?, note?, sym?, tone? }`. `term` is a 0-based index into `terms` (must be a non-operator), `line` a 0-based index into `code`.
- `file` (`<= 28` chars, e.g. `"rc_branch.py"`), `mathLabel`, `inspectorLabel`: optional pane captions.
- Steps: one per link.
- Limits: `note <= 40`, `shape <= 20`, `value <= 56`, `var <= 24` chars.

### 13. `circuit_signal_lab`
Animated ECM schematic (left) with live simulated current/voltage/SoC plots (right). A sim cursor sweeps the plots while each focus step highlights a circuit part and labels the plot moment.
- `circuit`: `"2rc"` (default) | `"1rc"` | `"r0"`.
- `params`: `{ r0, r1, c1, r2, c2, capAh, soc0 }` (ohms, farads, Ah, 0..1).
- `profile`: current steps `[[t_sec, I_amp], ...]` (I > 0 = discharge in the ECM sim).
- `simSec`: simulated seconds (default 180). `plots`: 1 to 4 of `I` | `V` | `SoC` | `V1` | `V2` (default `["I", "V", "SoC"]`).
- `focus`: 1 to 6 `{ part, at?, label }`. `part` is `OCV` | `R0` | `RC1` | `RC2` | `I` | `V` | `SoC`; `at` is the sim second the cursor jumps to (monotonic, within `[0, simSec]`); `label <= 30` chars.
- `signNote` (`<= 34` chars), `schematicLabel`: optional captions.
- Steps: one per focus entry.

### 14. `arch_dataflow`
Neural-network / system dataflow on a grid: MLP blocks with animated layer dots, input/output pills, operator circles, loss boxes, typed edges with traveling pulses, an optional autoregressive loop, and a notes strip that advances one note per step.
- `grid`: optional `{ cols, rows }` (inferred from node positions).
- `nodes`: 2 to 10 `{ id, kind, at: [col, row], label?, sub?, m?, layers?, tone?, step? }`. `kind` is `input` | `mlp` | `op` | `output` | `loss` | `block`; `layers` (2 to 6 widths) draws the MLP; `step` is the 0-based reveal step. No two nodes may share a grid cell.
- `edges`: `{ from, to, kind?, label?, step? }`. `kind` is `data` (default) | `grad` (dashed red) | `stopgrad` (red barrier, e.g. `.detach()`) | `loop`. `label` may be math (`<= 20` glyphs) or text (`<= 22` chars).
- `loop`: optional `{ from, to, label?, count?, route?, step? }` autoregressive feedback arc with a `k = 1 / count` counter (`route`: `"above"` default or `"below"`).
- `notes`: optional captions, one per step (`<= 64` chars each).
- Steps: `1 + max(step)` across nodes, edges, loop, and `notes.length - 1`.
- Limits: `label <= 26`, `sub <= 30` chars, node `m <= 30` glyphs.

### 15. `worked_derivation`
Worked-example board: a "given" card, derivation lines aligned on `=`, a boxed result, and optional analogy and common-trap cards, each revealed in spoken order.
- `givens`: up to 4 `{ k, v, note? }` (`k = v` is typeset as math; `note <= 20` chars). `givensLabel`: optional caption.
- `lines`: 1 to 6 `{ m, note?, tone? }` (`m <= 48` glyphs, `note <= 56` chars).
- `result`: optional `{ label?, m }` boxed answer.
- `analogy`, `trap`: optional `{ label, text, m? }` cards (`label <= 28`, `text <= 60` chars).
- `order`: optional reveal order using `givens` | `line` | `result` | `analogy` | `trap` (one `line` per `lines[]` entry). Default order: givens, lines, result, analogy, trap.
- Steps: `order.length` (or the count of present elements).

### Choosing a technical archetype

| Spoken content | Archetype |
|---|---|
| "this term means…" walk through one formula | `equation_dissection` |
| formula and its PyTorch/NumPy implementation | `math_code_split` |
| circuit or signal behaviour over time (step response, relaxation) | `circuit_signal_lab` |
| model architecture, branches, stop-gradient, rollout | `arch_dataflow` |
| plugging numbers in, unit conversions, a classic mistake | `worked_derivation` |

## Custom Scenes (`"type": "custom"`)

Use `"type": "custom"` for the ~20% hero beats that need bespoke metaphors, live Canvas 2D simulations, or optional 2.5D/3D WebGL/Three.js diagrams while keeping the rest of the episode declarative:

```json
{
  "s": 5, "e": 10, "theme": "clean-whiteboard",
  "type": "custom", "module": "scenes/vector_field.js",
  "title": "Gradient Descent บนสนามเวกเตอร์",
  "sub": "ไหลตามความชันลบสู่จุดต่ำสุด",
  "steps": [5.8, 7.8]
}
```

- `module` (string, required): path relative to the episode directory (e.g. `"scenes/vector_field.js"`).
- See [custom-scenes.md](./custom-scenes.md) for the ES module contract, `<15 ms/frame` performance budget, engine imports, WebGL blit recipe, and `probeObstacle` / `drawFitText` usage.
- See [examples/custom-demo/storyboard.json](../examples/custom-demo/storyboard.json) for a working 15 s hybrid example.
