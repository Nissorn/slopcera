#!/usr/bin/env python3
"""Sentence-level Apple Silicon Whisper transcriber for tight audio-video sync.

Uses direct 30-second-windowed WhisperModel.transcribe on mps/float16 (beam_size=1,
temperature=0.0, condition_on_previous_text=False, vad_filter=False) to emit crisp
2-5s sentence timestamps without BatchedInferencePipeline's 25-30s block merging.
Falls back automatically to 4-way parallel CPU int8 30s-windowed chunks if MPS throws.
"""
from __future__ import annotations

import concurrent.futures
import json
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
from faster_whisper import WhisperModel

MODEL_ID = "deepdml/faster-whisper-large-v3-turbo-ct2"
SAMPLE_RATE = 16000
WINDOW_SEC = 30.0
REP_RE = re.compile(r"(.{2,8}?)\1{7,}")


def fmt_mmss(sec: float) -> str:
    s = max(0, int(sec))
    return f"{s // 60:02d}:{s % 60:02d}"


def decode_pcm_16k(audio_path: Path) -> np.ndarray:
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            str(audio_path),
            "-f",
            "f32le",
            "-ac",
            "1",
            "-ar",
            str(SAMPLE_RATE),
            "-",
        ]
    )
    return np.frombuffer(raw, dtype=np.float32)


def clean_text(text: str) -> str:
    t = text.strip()
    if not t:
        return ""
    if REP_RE.search(t):
        t = REP_RE.sub(r"\1", t).strip()
    return t


def transcribe_windowed(model: WhisperModel, audio: np.ndarray, offset_sec: float, total_dur: float, tag: str) -> list[dict]:
    win_samples = int(WINDOW_SEC * SAMPLE_RATE)
    n = len(audio)
    out: list[dict] = []
    win_idx = 0

    for start_samp in range(0, n, win_samples):
        end_samp = min(n, start_samp + win_samples)
        chunk = audio[start_samp:end_samp]
        if len(chunk) < SAMPLE_RATE // 4:
            continue
        win_start = offset_sec + start_samp / SAMPLE_RATE
        win_end = offset_sec + end_samp / SAMPLE_RATE

        segs, _ = model.transcribe(
            chunk,
            language="th",
            beam_size=1,
            temperature=0.0,
            condition_on_previous_text=False,
            word_timestamps=True,
            vad_filter=False,
            no_speech_threshold=0.6,
        )
        for s in segs:
            txt = clean_text(s.text)
            if not txt:
                continue
            st = round(min(win_end, max(win_start, win_start + s.start)), 2)
            en = round(min(win_end, max(st + 0.1, win_start + s.end)), 2)
            words = []
            if getattr(s, "words", None):
                for w in s.words:
                    wt = (w.word or "").strip()
                    if not wt:
                        continue
                    ws = round(min(win_end, max(win_start, win_start + w.start)), 2)
                    we = round(min(win_end, max(ws, win_start + w.end)), 2)
                    words.append({"start": ws, "end": we, "word": wt})
            rec = {"start": st, "end": en, "text": txt}
            if words:
                rec["words"] = words
            out.append(rec)

        win_idx += 1
        if win_idx % 5 == 0 or end_samp >= n:
            print(f"[{tag} {fmt_mmss(win_end)}/{fmt_mmss(total_dur)}] {len(out)} segs", flush=True)
    return out


def cpu_worker(args: tuple[str, float, float]) -> list[dict]:
    chunk_path, offset_sec, total_dur = args
    audio = np.fromfile(chunk_path, dtype=np.float32)
    model = WhisperModel(
        MODEL_ID,
        device="cpu",
        compute_type="int8",
        cpu_threads=2,
        local_files_only=True,
    )
    return transcribe_windowed(model, audio, offset_sec, total_dur, f"cpu@{fmt_mmss(offset_sec)}")


def run_parallel_cpu(audio: np.ndarray, duration: float, workers: int = 4) -> list[dict]:
    print(f"Transcribing via {workers}-way parallel CPU int8 30s-windowed chunks...", flush=True)
    win_samples = int(WINDOW_SEC * SAMPLE_RATE)
    total_wins = int(np.ceil(len(audio) / win_samples))
    wins_per_worker = max(1, int(np.ceil(total_wins / workers)))

    with tempfile.TemporaryDirectory(prefix="vl_asr_") as td:
        tasks = []
        for idx in range(workers):
            w_start = idx * wins_per_worker
            if w_start >= total_wins:
                break
            w_end = min(total_wins, (idx + 1) * wins_per_worker)
            s_samp = w_start * win_samples
            e_samp = min(len(audio), w_end * win_samples)
            p = Path(td) / f"c{idx}.f32"
            audio[s_samp:e_samp].tofile(p)
            tasks.append((str(p), s_samp / SAMPLE_RATE, duration))

        with concurrent.futures.ProcessPoolExecutor(max_workers=len(tasks)) as pool:
            parts = list(pool.map(cpu_worker, tasks))
    merged = [s for part in parts for s in part]
    merged.sort(key=lambda r: (r["start"], r["end"]))
    return merged


def main() -> None:
    if len(sys.argv) < 3:
        print("Usage: transcribe.py <input_audio> <output_dir> [--cpu]", file=sys.stderr)
        sys.exit(2)

    input_audio = Path(sys.argv[1]).expanduser().resolve()
    output_dir = Path(sys.argv[2]).expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    force_cpu = "--cpu" in sys.argv[3:]

    t0 = time.time()
    print(f"Decoding {input_audio.name} to 16kHz PCM...", flush=True)
    audio = decode_pcm_16k(input_audio)
    duration = round(len(audio) / SAMPLE_RATE, 3)
    print(f"Audio duration: {duration:.2f}s ({fmt_mmss(duration)})", flush=True)

    backend = "cpu/int8x4-win30"
    segments: list[dict]
    if not force_cpu:
        try:
            model = WhisperModel(MODEL_ID, device="mps", compute_type="float16", local_files_only=True)
            print("Transcribing on mps/float16 (30s windows, beam_size=1, temp=0.0)...", flush=True)
            segments = transcribe_windowed(model, audio, 0.0, duration, "mps")
            backend = "mps/float16-win30"
        except Exception as exc:
            print(f"MPS windowed failed ({exc}); switching to 4-way CPU int8", file=sys.stderr, flush=True)
            segments = run_parallel_cpu(audio, duration, workers=4)
    else:
        segments = run_parallel_cpu(audio, duration, workers=4)

    elapsed = time.time() - t0
    seg_path = output_dir / "segments.json"
    seg_path.write_text(
        json.dumps({"duration": duration, "backend": backend, "segments": segments}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    sent_lines = [f"[{s['start']:6.1f}] {s['text']}" for s in segments]
    sent_path = output_dir / "transcript_sentences.txt"
    sent_path.write_text("\n".join(sent_lines) + "\n", encoding="utf-8")

    word_lines = []
    for s in segments:
        word_lines.append(f"[{s['start']:6.2f}-{s['end']:6.2f}] {s['text']}")
        if s.get("words"):
            wstr = " ".join(f"{w['word']}@{w['start']:.2f}" for w in s["words"])
            word_lines.append(f"    words: {wstr}")
    (output_dir / "transcript_words.txt").write_text("\n".join(word_lines) + "\n", encoding="utf-8")

    # Also emit legacy transcript_compact.txt (~15s digest) for quick skimming
    avg_dur = (sum(s["end"] - s["start"] for s in segments) / len(segments)) if segments else 0.0
    print(
        f"DONE backend={backend} elapsed={elapsed:.1f}s ({duration/max(elapsed,0.1):.2f}x RT) "
        f"segments={len(segments)} avg_seg={avg_dur:.2f}s "
        f"json_bytes={seg_path.stat().st_size} sent_bytes={sent_path.stat().st_size}",
        flush=True,
    )


if __name__ == "__main__":
    main()
