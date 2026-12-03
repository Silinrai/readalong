"""Adapter: align one sentence per line against an audio file with stable-ts (Whisper).

Run by align_book.py in whichever Python has stable-ts installed (see README);
it doesn't import anything else from this folder.

    python align_stable_ts.py --audio ch01.mp3 --text sentences.txt --out syncmap.json --lang en

Writes {"fragments": [{"begin": "1.250", "end": "4.800"}, ...]}, one per line.
"""
from __future__ import annotations

import argparse
import json
import sys


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--audio", required=True)
    ap.add_argument("--text", required=True, help="one sentence per line")
    ap.add_argument("--out", required=True)
    ap.add_argument("--lang", default="en")
    ap.add_argument("--model", default="small", help="Whisper model: tiny, base, small, medium, large-v3")
    args = ap.parse_args(argv)

    try:
        import stable_whisper
    except ImportError:
        print("stable-ts isn't installed in this Python. Run: pip install -r requirements-align.txt",
              file=sys.stderr)
        return 3

    with open(args.text, encoding="utf-8") as f:
        lines = [ln.rstrip("\n") for ln in f if ln.strip()]
    model = stable_whisper.load_model(args.model)  # uses the GPU when PyTorch can see one
    result = model.align(args.audio, "\n".join(lines), language=args.lang, original_split=True)
    if result is None:
        print("stable-ts could not align this audio with the text", file=sys.stderr)
        return 2
    segments = list(result.segments)
    if len(segments) != len(lines):
        print(f"stable-ts returned {len(segments)} segments for {len(lines)} sentences", file=sys.stderr)
        return 2
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump({"fragments": [{"begin": f"{s.start:.3f}", "end": f"{s.end:.3f}"} for s in segments]}, f)
    return 0


if __name__ == "__main__":
    sys.exit(main())
