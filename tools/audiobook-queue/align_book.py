"""Your own audiobook + the EPUB -> a narrated EPUB that highlights along.

Instead of voicing the book with VoiceStudio, use a recording you already have
(DRM-free MP3/M4A/...: one audio file per chapter). An external aligner finds
when each sentence is spoken; this script packs the result the same way the
VoiceStudio route does, so Readalong plays it like any other narrated book.

    python align_book.py book.epub --list
    python align_book.py book.epub --audio-dir my-audiobook/
    python align_book.py book.epub --audio-dir my-audiobook/ --chapter 1 2 3
    python align_book.py book.epub --pair 1=intro.mp3 2=part2.mp3

Audio files are matched to chapters in order (file names sorted the way a person
would: 2 before 10). Use --skip-files for opening credits and --chapter to pick
which chapters the files belong to. Outputs go in out/<book>/ like render_chapter.py:
    chNN.mp3 / chNN.timings.json / chNN.check.html / <book>.aligned.epub
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import time
import tomllib
from pathlib import Path

from aligners import AlignerError, language_code, run_aligner
from epub_extract import Chapter, Epub, safe_name
from media_overlay import NarratedDoc, Narration, write_narrated_epub
from render_chapter import write_check_page
from sentence_wrap import wrap_chapter

HERE = Path(__file__).resolve().parent
AUDIO_EXTENSIONS = {".mp3", ".m4a", ".m4b", ".aac", ".ogg", ".opus", ".flac", ".wav", ".wma"}
MIN_STEP_S = 0.02           # a sentence's clip is never shorter than this
LONG_EDGE_S = 60.0          # more audio than this before/after the text looks like a mismatch
SUSPICIOUS_WPS = (0.8, 8.0)  # words per second outside this range is unlikely for narration


def natural_key(path: Path):
    return [int(p) if p.isdigit() else p.lower() for p in re.split(r"(\d+)", path.name)]


def load_config(path: Path) -> dict:
    cfg = tomllib.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    cfg.setdefault("align", {})
    cfg.setdefault("audio", {}).setdefault("mp3_kbps", 96)
    return cfg


# --- audio -----------------------------------------------------------------

def audio_duration(path: Path) -> float:
    try:
        import soundfile as sf
        return float(sf.info(str(path)).duration)
    except Exception:
        pass
    try:
        out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                              "-of", "default=nw=1:nk=1", str(path)],
                             capture_output=True, text=True, check=True).stdout
        return float(out.strip())
    except (OSError, subprocess.CalledProcessError, ValueError) as e:
        raise AlignerError(f"can't read the length of {path.name}: {e}") from e


def prepare_audio(src: Path, work: Path, kbps: int) -> tuple[Path, float]:
    """An MP3 to embed (an MP3 is used as it is; anything else goes through ffmpeg)
    and its length. The aligner is given this same file, so the times match it."""
    if src.suffix.lower() == ".mp3":
        return src, audio_duration(src)
    if shutil.which("ffmpeg") is None:
        raise AlignerError(f"{src.name} isn't an MP3 and ffmpeg isn't installed to convert it "
                           f"(install ffmpeg, or convert the files to MP3 first).")
    work.mkdir(parents=True, exist_ok=True)
    dst = work / (safe_name(src.stem) + ".mp3")
    done = subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(src), "-vn", "-ac", "1",
                           "-b:a", f"{kbps}k", str(dst)], capture_output=True, text=True)
    if done.returncode != 0:
        raise AlignerError(f"ffmpeg couldn't convert {src.name}: {done.stderr.strip()[-300:]}")
    return dst, audio_duration(dst)


# --- timings ---------------------------------------------------------------

def to_rows(sentences, spans, duration: float) -> list[dict]:
    """Aligner spans (seconds) -> the same row shape render_chapter writes.

    A sentence's clip runs until the next one starts, so the highlight stays put
    through pauses. Times are made to rise strictly and stay inside the audio."""
    rows, prev = [], 0.0
    for i, (s, (b, e)) in enumerate(zip(sentences, spans)):
        b = min(max(b, prev + (MIN_STEP_S if i else 0.0)), duration)
        e = min(max(e, b), duration)
        rows.append({"s": s, "start": b, "speech_end": e})
        prev = b
    for j, r in enumerate(rows):
        r["end"] = rows[j + 1]["start"] if j + 1 < len(rows) else duration
        r["speech_end"] = min(r["speech_end"], r["end"])
    return rows


def assess(rows: list[dict], duration: float) -> dict:
    """Signs that the audio and the book don't line up (abridged, wrong file, extra text)."""
    warnings, odd = [], []
    if not rows:
        return {"lead_s": 0.0, "tail_s": 0.0, "suspicious": [], "warnings": ["no sentences"]}
    lead, tail = rows[0]["start"], duration - rows[-1]["speech_end"]
    if lead > LONG_EDGE_S:
        warnings.append(f"{lead:.0f} s of audio come before the first sentence (wrong file, or text missing from the book?)")
    if tail > LONG_EDGE_S:
        warnings.append(f"{tail:.0f} s of audio come after the last sentence (abridged text, or the file has more than this chapter?)")
    lo, hi = SUSPICIOUS_WPS
    for r in rows:
        words, span = len(r["s"].tts_text.split()), r["speech_end"] - r["start"]
        if words >= 3 and (span <= 0 or not lo <= words / span <= hi):
            odd.append(r["s"].id)
    if len(odd) > max(3, 0.1 * len(rows)):
        warnings.append(f"{len(odd)} of {len(rows)} sentences got an unlikely duration; the audio probably "
                        f"differs from the text here (first: {', '.join(odd[:5])})")
    return {"lead_s": round(lead, 2), "tail_s": round(tail, 2), "suspicious": odd, "warnings": warnings}


# --- one chapter -----------------------------------------------------------

def align_chapter(book: Epub, chapter: Chapter, audio_src: Path, cfg: dict, out_dir: Path,
                  cache_dir: Path, log=print) -> tuple[Narration, dict]:
    acfg = cfg["align"]
    docs, last_id, blocks = [], 0, 0
    for item in chapter.items:
        w = wrap_chapter(book.read(item.path), lang=book.language, start=last_id, block_offset=blocks)
        last_id, blocks = w.last_id, blocks + w.blocks
        docs.append((item, w.xhtml, w.sentences))
    sentences = [s for _, _, sents in docs for s in sents]
    if not sentences:
        raise AlignerError("this chapter has no text to align")
    stem = f"ch{chapter.key:02d}"
    mp3_path, duration = prepare_audio(audio_src, out_dir / ".converted", cfg["audio"]["mp3_kbps"])
    mp3 = mp3_path.read_bytes()
    lang = language_code(book.language, acfg.get("language", ""))
    # The narrator says "Chapter thirty-eight", not "38": align against the spoken form.
    lines = [" ".join(s.tts_text.split()) or s.text for s in sentences]
    log(f"Chapter {chapter.key} ({chapter.title}): {len(sentences)} sentences, "
        f"{duration / 60:.1f} min of audio ({audio_src.name})")

    key = hashlib.sha256(mp3 + "\n".join(lines).encode() + f"{acfg.get('tool')}|{acfg.get('model')}|{lang}".encode()).hexdigest()
    cached = cache_dir / f"{key}.json"
    t0 = time.time()
    if cached.exists():
        spans = [tuple(x) for x in json.loads(cached.read_text(encoding="utf-8"))]
        log("  alignment found in the cache")
    else:
        work = out_dir / f".align-{stem}"
        try:
            spans = run_aligner(acfg, mp3_path, lines, lang, work)
        finally:
            shutil.rmtree(work, ignore_errors=True)
        cache_dir.mkdir(parents=True, exist_ok=True)
        cached.write_text(json.dumps(spans), encoding="utf-8")
        log(f"  aligned in {(time.time() - t0) / 60:.1f} min ({duration / max(time.time() - t0, 1e-6):.1f}x real time)")

    rows = to_rows(sentences, spans, duration)
    report = assess(rows, duration)
    for w in report["warnings"]:
        log(f"  ! {w}")
    ms = lambda sec: round(sec * 1000)
    doc_of = {s.id: item.path for item, _, sents in docs for s in sents}
    timings = {
        "version": 2, "book": book.title, "chapter": chapter.key, "title": chapter.title,
        "docs": [item.path for item, _, _ in docs], "audio": f"{stem}.mp3", "duration_ms": ms(duration),
        "tts": {"backend": "aligned", "aligner": acfg.get("tool", "stable-ts"), "model": acfg.get("model", ""),
                "audio_file": audio_src.name},
        "alignment": report,
        "sentences": [{
            "id": r["s"].id, "doc": doc_of[r["s"].id], "para": r["s"].block, "kind": r["s"].kind,
            "text": r["s"].text, "tts_text": r["s"].tts_text, "start_ms": ms(r["start"]),
            "end_ms": ms(r["end"]), "speech_end_ms": ms(r["speech_end"]),
        } for r in rows],
    }
    (out_dir / f"{stem}.mp3").write_bytes(mp3)
    (out_dir / f"{stem}.timings.json").write_text(json.dumps(timings, indent=1, ensure_ascii=False), encoding="utf-8")
    write_check_page(out_dir / f"{stem}.check.html", [x for _, x, _ in docs], timings)
    parts = [NarratedDoc(item, xhtml, [(t["id"], t["start_ms"] / 1000, t["end_ms"] / 1000)
                                       for t in timings["sentences"] if t["doc"] == item.path])
             for item, xhtml, _ in docs]
    return Narration(stem, mp3, duration, parts), timings


# --- command line ----------------------------------------------------------

def pick_pairs(args, chapters: list[Chapter], book: Epub) -> list[tuple[Chapter, Path]]:
    if args.pair:
        pairs = []
        for spec in args.pair:
            num, sep, file = spec.partition("=")
            if not sep or not num.strip().isdigit():
                sys.exit(f"--pair wants CHAPTER=FILE (like 3=part3.mp3), not {spec!r}")
            chapter = book.find(int(num))
            if chapter is None:
                sys.exit(f"No chapter {num}; see --list.")
            if not Path(file).is_file():
                sys.exit(f"No such audio file: {file}")
            pairs.append((chapter, Path(file)))
        return pairs
    if not args.audio_dir:
        sys.exit("Give --audio-dir (a folder with one audio file per chapter) or --pair CHAPTER=FILE.")
    folder = Path(args.audio_dir)
    files = sorted((f for f in folder.iterdir() if f.suffix.lower() in AUDIO_EXTENSIONS), key=natural_key)
    files = files[args.skip_files:]
    if args.chapter:
        chosen = []
        for n in args.chapter:
            chapter = book.find(n)
            if chapter is None:
                sys.exit(f"No chapter {n}; see --list.")
            chosen.append(chapter)
    else:
        chosen = chapters
    if len(files) != len(chosen):
        sys.exit(f"{len(files)} audio file(s) in {folder} (after skipping {args.skip_files}) but "
                 f"{len(chosen)} chapter(s). They're matched in order, so the counts must agree: use "
                 f"--skip-files for opening credits, --chapter to name the chapters the files cover, "
                 f"or --pair for exact control. --list shows the chapters.")
    return list(zip(chosen, files))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("epub")
    ap.add_argument("--audio-dir", help="folder with one audio file per chapter, in chapter order")
    ap.add_argument("--pair", nargs="+", metavar="CHAPTER=FILE", help="match files to chapters explicitly")
    ap.add_argument("--chapter", type=int, nargs="+", help="chapter number(s) the audio files cover (default: all)")
    ap.add_argument("--skip-files", type=int, default=0, help="ignore this many leading audio files (opening credits)")
    ap.add_argument("--list", action="store_true", help="list detected chapters and exit")
    ap.add_argument("--config", default=str(HERE / "config.toml"))
    ap.add_argument("--aligner", choices=["stable-ts", "aeneas", "custom"], help="override [align] tool")
    ap.add_argument("--model", help="Whisper model for stable-ts: tiny, base, small, medium, large-v3")
    ap.add_argument("--out")
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    book = Epub(args.epub)
    chapters = book.chapters()
    if args.list:
        for c in chapters:
            print(f"{c.key:4d}  {c.title}  ({', '.join(i.path for i in c.items)})")
        return
    cfg = load_config(Path(args.config))
    if args.aligner:
        cfg["align"]["tool"] = args.aligner
    if args.model:
        cfg["align"]["model"] = args.model
    cfg["align"].setdefault("tool", "stable-ts")
    cfg["align"].setdefault("model", "small")
    pairs = pick_pairs(args, chapters, book)

    stem = safe_name(Path(args.epub).stem)
    out_dir = Path(args.out) if args.out else HERE / "out" / stem
    out_dir.mkdir(parents=True, exist_ok=True)
    epub_out = out_dir / f"{stem}.aligned.epub"
    narrations, failed = [], []
    for chapter, audio in pairs:
        try:
            narration, _ = align_chapter(book, chapter, audio, cfg, out_dir, HERE / "cache" / "align")
        except AlignerError as e:
            print(f"  ! chapter {chapter.key} failed, skipping: {e}")
            failed.append(chapter.key)
            continue
        narrations.append(narration)
        tmp = epub_out.with_suffix(".tmp")  # rewritten after every chapter so finished ones are usable now
        write_narrated_epub(book, narrations, str(tmp))
        tmp.replace(epub_out)
        print(f"  aligned EPUB updated ({len(narrations)} chapter(s))", flush=True)
    shutil.rmtree(out_dir / ".converted", ignore_errors=True)
    if failed:
        print(f"Failed chapters (rerun them; finished ones are cached): {failed}")
    if narrations:
        print(f"Aligned EPUB: {epub_out}")
    else:
        sys.exit("Nothing was aligned.")


if __name__ == "__main__":
    main()
