# Token Optimization Architecture

Generating a 32.6-minute animated video as per-scene HTML/React/Canvas code easily exceeds 150,000 LLM tokens. This skill keeps episode runs compact through four structural levers, measured on a `1957.21 s` episode that is not in this repository.

## 1. Local Sentence-Level ASR (`0` LLM tokens to transcribe)

- `scripts/transcribe.py` runs cached `deepdml/faster-whisper-large-v3-turbo-ct2` locally on Apple M4 MPS (`30 s` windows, `beam_size=1`, `temperature=0.0`). Runtime: `278.9 s` (`7.02x` RT).
- `segments.json` (`116 KB`, `594` segments, `avg 3.20 s`) stays on disk for programmatic `--audit-sync`.
- The LLM reads `transcript_sentences.txt` (`78 KB`, one `[SSS.S] text` line per sentence) to author exact scene starts and `steps` cues without word-level JSON bloat.

## 2. Declarative JSON Over Code Generation (`51.2 KB` for 32.6 min)

- The Calm Flat-Vector renderer (`scripts/engine/primitives.js` and `scripts/engine/archetypes.js`) is built once and reused across every episode.
- Each episode generates only `storyboard.json` (`88` scenes, `51.2 KB`) referencing the 10 reusable archetypes in [storyboard-schema.md](./storyboard-schema.md). Zero CSS, SVG coordinates, or frame loops are generated per episode.

## 3. Programmatic QC + Tiled Visual Verification (`0` LLM tokens for checks)

- `scripts/validate.mjs` enforces contiguous timestamps, scene durations, explicit `steps` coverage and monotonicity, per-archetype text budgets, and a 12-point `--audit-sync` report before rendering.
- `scripts/render.mjs` outputs 6 tiled `4x3` act contact sheets (`72` frames across the full video) plus `sync-check-grid.png` (`3x2` direct MP4 cue grabs), replacing dozens of full-resolution screenshots.

## 4. Hashed Chunk Caching (`50 s` single-scene rebuild)

- `scripts/render.mjs` splits long videos into ~180 s chunks aligned to scene boundaries and caches each under `build/cache/chunk_XX_<hash>.mp4` (hash covers that chunk's scenes plus engine files).
- Measured on a single-label edit crossing a chunk boundary: `8/10` chunks reused from cache, `2` chunks rebuilt and remuxed in `50.0 s` (vs `260.8 s` full cold render across `11` chunks).
