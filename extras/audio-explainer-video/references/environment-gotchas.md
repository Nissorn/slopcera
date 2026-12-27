# Environment Gotchas (Apple M4 / macOS)

Read this before modifying `scripts/transcribe.py`, `scripts/render.mjs`, or `scripts/engine/`.

## Whisper ASR (`scripts/transcribe.py`)

- Use cached `deepdml/faster-whisper-large-v3-turbo-ct2` with `local_files_only=True`.
- Decode audio via `ffmpeg -f f32le -ac 1 -ar 16000 -` into `numpy.frombuffer(..., dtype=np.float32)`. Passing file paths triggers a `faster-whisper` + PyAV `metadata_errors` crash.
- Run direct 30 s windows on `mps/float16` (`beam_size=1`, `temperature=0.0`, `condition_on_previous_text=False`, `vad_filter=False`). This delivers 2 to 5 s sentence timestamps at ~7x real-time (`278.9 s` for `32m 37s`). `BatchedInferencePipeline` merges speech into 23 to 30 s blocks and causes severe A/V sync lag; multi-temperature fallbacks stall long Thai audio.
- Keep the regex repetition trimmer for greedy decode loops and the 4-way CPU `int8` fallback if MPS throws.

## FFmpeg (Homebrew 9.0.2)

- Compiled without `drawtext`, `subtitles`, and `ass` filters. Render all Thai text, formulas, diagrams, and badges on HTML5 Canvas inside Chromium.
- Finalize raw Annex-B `.h264` in two passes. Pass 1 wraps video with `-fflags +genpts -r 30 -f h264` and BT.709 `h264_metadata`. Pass 2 muxes audio with `-c:v copy -c:a copy`. Muxing audio directly onto raw `.h264` breaks PTS and truncates duration.

## WebCodecs Hardware H.264 (`scripts/render.mjs`)

- Runtime: `playwright-core` 1.64.1 from this folder's `package.json`, with its headless shell. Set `CHROME_PATH` to use another browser.
- Serve `stage.html` over `http://127.0.0.1` so `isSecureContext` is `true` (required for `VideoEncoder`; `page.setContent` leaves it undefined).
- Configure codec `avc1.640028` (High L4.0), `hardwareAcceleration: 'prefer-hardware'`, `avc: { format: 'annexb' }`, keyframe every 60 frames. `avc1.42001f` fails 1080p.
- Drain when `encodeQueueSize > 3`, close every `VideoFrame` immediately after `encode()`, and call `flush()` once at chunk end (mid-stream `flush()` hangs headless macOS hardware `VideoEncoder`).
- Keep `ctx.shadowBlur` off and `willReadFrequently` unset; use hard offset fills to sustain 150 to 220 fps combined across 3 workers.

## Thai Typography (macOS)

- Installed Thai fonts include `"Sarabun"` (full weight family), `"Thonburi"`, `"Sukhumvit Set"`, and `"Chakra Petch"`. `"IBM Plex Sans Thai"` is absent locally.
- Wrap Thai strings with `Intl.Segmenter('th', { granularity: 'word' })` (already wired in `scripts/engine/primitives.js`).
