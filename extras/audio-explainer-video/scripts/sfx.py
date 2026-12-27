#!/usr/bin/env python3
"""Generate a calm, subtle procedural Foley SFX stereo bed (48 kHz, 16-bit PCM WAV).

Usage:
  sfx.py <storyboard.json> <output.wav>
"""

import json
import math
import os
import sys
import wave

import numpy as np

SR = 48000


def _moving_avg(x: np.ndarray, width: int) -> np.ndarray:
    if width <= 1:
        return x
    kernel = np.ones(width, dtype=np.float32) / float(width)
    return np.convolve(x, kernel, mode="same").astype(np.float32)


def _normalize(x: np.ndarray) -> np.ndarray:
    peak = float(np.max(np.abs(x))) if x.size else 0.0
    if peak > 1e-6:
        return (x / peak).astype(np.float32)
    return x.astype(np.float32)


def _fade_edges(x: np.ndarray, attack_ms: float = 4.0, release_ms: float = 12.0) -> np.ndarray:
    out = x.astype(np.float32, copy=True)
    n = out.shape[0]
    na = min(n // 2, max(1, int(SR * attack_ms / 1000.0)))
    nr = min(n // 2, max(1, int(SR * release_ms / 1000.0)))
    if na > 0:
        out[:na] *= 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, na, dtype=np.float32)))
    if nr > 0:
        out[-nr:] *= 0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, nr, dtype=np.float32)))
    return out


def pop(rng: np.random.Generator) -> np.ndarray:
    """Soft damped sine pitch drop (~420 -> 180 Hz, 90 ms)."""
    dur = 0.090
    n = int(SR * dur)
    t = np.arange(n, dtype=np.float32) / float(SR)
    f_start = 420.0 + float(rng.uniform(-12.0, 12.0))
    f_end = 180.0 + float(rng.uniform(-6.0, 6.0))
    freqs = f_end + (f_start - f_end) * np.exp(-t * 32.0)
    phase = 2.0 * math.pi * np.cumsum(freqs) / float(SR)
    env = (1.0 - np.exp(-t * 280.0)) * np.exp(-t * 36.0)
    return _fade_edges(_normalize(np.sin(phase) * env), attack_ms=3.0, release_ms=14.0)


def marker(rng: np.random.Generator) -> np.ndarray:
    """Filtered soft noise brush swoosh (140 ms)."""
    dur = 0.140
    n = int(SR * dur)
    t = np.arange(n, dtype=np.float32) / float(SR)
    white = rng.standard_normal(n).astype(np.float32)
    # Gentle band-pass smoothing via difference of moving averages
    band = _moving_avg(white, 9) - _moving_avg(white, 48)
    smooth = _moving_avg(band, 5)
    norm_t = np.clip(t / dur, 0.0, 1.0)
    env = (np.sin(math.pi * norm_t) ** 1.35) * (0.75 + 0.25 * np.exp(-norm_t * 3.0))
    return _fade_edges(_normalize(smooth * env), attack_ms=8.0, release_ms=20.0)


def chime(rng: np.random.Generator) -> np.ndarray:
    """Gentle soft harmonic bell (C5 + G5, 420 ms)."""
    dur = 0.420
    n = int(SR * dur)
    t = np.arange(n, dtype=np.float32) / float(SR)
    detune = float(rng.uniform(-0.6, 0.6))
    c5 = 523.25 + detune
    g5 = 783.99 + detune * 1.5
    attack = 1.0 - np.exp(-t * 105.0)
    body = (
        0.64 * np.sin(2.0 * math.pi * c5 * t) * np.exp(-t * 6.8)
        + 0.30 * np.sin(2.0 * math.pi * g5 * t) * np.exp(-t * 8.2)
        + 0.06 * np.sin(2.0 * math.pi * (c5 * 2.0) * t) * np.exp(-t * 13.0)
    )
    return _fade_edges(_normalize(attack * body), attack_ms=6.0, release_ms=28.0)


def paper_flip(rng: np.random.Generator) -> np.ndarray:
    """Crisp soft filtered noise envelope (110 ms)."""
    dur = 0.110
    n = int(SR * dur)
    t = np.arange(n, dtype=np.float32) / float(SR)
    white = rng.standard_normal(n).astype(np.float32)
    filtered = _moving_avg(white, 5) - _moving_avg(white, 30)
    norm_t = np.clip(t / dur, 0.0, 1.0)
    env = (norm_t ** 0.55) * np.exp(-norm_t * 4.2) * (1.0 - norm_t ** 4)
    return _fade_edges(_normalize(filtered * env), attack_ms=4.0, release_ms=16.0)


def click(rng: np.random.Generator) -> np.ndarray:
    """Tiny woodblock/UI tick (25 ms)."""
    dur = 0.025
    n = int(SR * dur)
    t = np.arange(n, dtype=np.float32) / float(SR)
    f0 = 880.0 + float(rng.uniform(-25.0, 25.0))
    tone = (
        0.75 * np.sin(2.0 * math.pi * f0 * t) * np.exp(-t * 210.0)
        + 0.25 * np.sin(2.0 * math.pi * (f0 * 1.48) * t) * np.exp(-t * 280.0)
    )
    noise = _moving_avg(rng.standard_normal(n).astype(np.float32), 3) * np.exp(-t * 420.0) * 0.25
    return _fade_edges(_normalize(tone + noise), attack_ms=1.0, release_ms=5.0)


def build_sfx(sb: dict) -> np.ndarray:
    duration = float(sb.get("duration", 0.0))
    n_samples = max(1, round(duration * SR))
    mix = np.zeros((2, n_samples), dtype=np.float32)
    rng = np.random.default_rng(42)

    def put(sound: np.ndarray, t0: float, gain: float = 1.0, pan: float = 0.5) -> None:
        arr = np.asarray(sound, dtype=np.float32)
        start = int(round(t0 * SR))
        end = start + arr.shape[0]
        dst_s = max(0, start)
        dst_e = min(n_samples, end)
        if dst_e <= dst_s:
            return
        src_s = dst_s - start
        src_e = src_s + (dst_e - dst_s)
        seg = arr[src_s:src_e] * float(gain)
        angle = float(max(0.0, min(1.0, pan))) * (math.pi * 0.5)
        mix[0, dst_s:dst_e] += seg * math.cos(angle)
        mix[1, dst_s:dst_e] += seg * math.sin(angle)

    for scene in sb.get("scenes") or []:
        if scene.get("sfx") is False:
            continue
        s = float(scene.get("s", 0.0))
        stype = scene.get("type", "")
        if stype == "hook_hero":
            put(chime(rng), s, gain=0.12, pan=0.5)
        elif s > 0.0:
            put(paper_flip(rng), s, gain=0.10, pan=0.5)

        for st in scene.get("steps") or []:
            if not isinstance(st, (int, float)) or not math.isfinite(st):
                continue
            pan = float(rng.uniform(0.45, 0.55))
            if stype in ("equation_dissection", "worked_derivation"):
                put(marker(rng), float(st), gain=0.11, pan=pan)
            elif stype in ("math_code_split", "timeline_jump"):
                put(click(rng), float(st), gain=0.10, pan=pan)
            else:
                put(pop(rng), float(st), gain=0.11, pan=pan)

    assert mix.shape == (2, n_samples), f"Unexpected mix shape: {mix.shape}"
    assert bool(np.isfinite(mix).all()), "Non-finite samples detected in SFX mix"
    return np.clip(mix, -0.95, 0.95)


def write_wav(path: str, mix: np.ndarray) -> None:
    parent = os.path.dirname(os.path.abspath(path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    pcm = np.round(mix.T * 32767.0).astype("<i2")
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())


def main() -> None:
    if len(sys.argv) < 3:
        print("Usage: sfx.py <storyboard.json> <output.wav>", file=sys.stderr)
        sys.exit(2)
    sb_path, out_wav = sys.argv[1], sys.argv[2]
    with open(sb_path, "r", encoding="utf-8") as f:
        sb = json.load(f)
    mix = build_sfx(sb)
    write_wav(out_wav, mix)


if __name__ == "__main__":
    main()
