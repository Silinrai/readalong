"""Word-timestamped transcript of an audiobook, piece by piece (resumable).

Runs in VoiceStudio's Python (it has faster-whisper + CUDA), so it imports
nothing from the tool folder:

    python transcribe_worker.py job.json

job.json: {"ffmpeg": ..., "model": <faster-whisper model dir>, "out_dir": ...,
           "pieces": [{"file": ..., "start": s, "end": s|null, "offset": s}, ...]}
Writes out_dir/piece_NNN.json = {"words": [[word, start, end], ...]} with times
on the whole book's timeline (offset + time in the piece). Pieces already
written are skipped, so a stopped run picks up where it left off.
"""
from __future__ import annotations

import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

SR = 16000


def decode(ffmpeg: str, file: str, start: float, end: float | None) -> np.ndarray:
    cmd = [ffmpeg, "-nostdin", "-v", "error", "-ss", f"{start:.3f}"]
    if end is not None:
        cmd += ["-to", f"{end:.3f}"]
    cmd += ["-i", file, "-vn", "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    return np.frombuffer(raw, "<i2").astype(np.float32) / 32768.0


def _cudnn8_on_path():
    """ctranslate2 4.4 wants cuDNN 8; VoiceStudio ships it in cudnn8_compat."""
    import os
    import site
    for sp in site.getsitepackages():
        d = Path(sp) / "cudnn8_compat" / "nvidia" / "cudnn" / "bin"
        if d.is_dir():
            os.add_dll_directory(str(d))
            os.environ["PATH"] = str(d) + os.pathsep + os.environ.get("PATH", "")


def load_model(model_dir: str):
    _cudnn8_on_path()
    from faster_whisper import BatchedInferencePipeline, WhisperModel
    last = None
    for compute, batch in (("float16", 8), ("int8_float16", 4), ("int8_float16", 1)):
        try:
            m = WhisperModel(model_dir, device="cuda", compute_type=compute)
            return BatchedInferencePipeline(m), batch, compute
        except Exception as e:  # GPU busy (VoiceStudio) -> smaller footprint
            last = e
            print(f"  model load with {compute} failed: {e}", flush=True)
    raise last


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    job = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    out = Path(job["out_dir"])
    out.mkdir(parents=True, exist_ok=True)
    todo = [(i, p) for i, p in enumerate(job["pieces"]) if not (out / f"piece_{i:03d}.json").exists()]
    print(f"{len(job['pieces']) - len(todo)}/{len(job['pieces'])} pieces already transcribed", flush=True)
    if not todo:
        return
    pipe, batch, compute = load_model(job["model"])
    print(f"whisper loaded ({compute}, batch {batch})", flush=True)
    t0 = time.time()
    done_audio = 0.0
    for i, p in todo:
        audio = decode(job["ffmpeg"], p["file"], p["start"], p.get("end"))
        while True:
            try:
                segs, _ = pipe.transcribe(audio, language="en", batch_size=batch, word_timestamps=True,
                                          beam_size=5, condition_on_previous_text=False)
                words = [[w.word.strip(), round(p["offset"] + w.start, 3), round(p["offset"] + w.end, 3)]
                         for s in segs for w in (s.words or []) if w.word.strip()]
                break
            except RuntimeError as e:
                if "out of memory" not in str(e).lower() or batch == 1:
                    raise
                batch = max(1, batch // 2)
                print(f"  GPU out of memory, retrying with batch {batch}", flush=True)
        tmp = out / f"piece_{i:03d}.tmp"
        tmp.write_text(json.dumps({"words": words}, ensure_ascii=False), encoding="utf-8")
        tmp.replace(out / f"piece_{i:03d}.json")
        done_audio += len(audio) / SR
        el = time.time() - t0
        print(f"  piece {i + 1}/{len(job['pieces'])}: {len(words)} words, "
              f"{done_audio / 60:.0f} min audio in {el / 60:.1f} min ({done_audio / max(el, 1e-6):.0f}x)", flush=True)


if __name__ == "__main__":
    main()
