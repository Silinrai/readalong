"""Sync a store-bought audiobook to its EPUB: the narrator's own recording,
highlighted sentence by sentence in Readalong (EPUB 3 Media Overlay).

    <SYNC>/EPUBs/        put the book here
    <SYNC>/Audiobooks/   ...and its audiobook here: .m4b/.m4a/.mp3, or a folder of parts
    <SYNC>/Synced/       "<title> (synced).epub" appears here
    <SYNC>/Used/         the originals, once synced
    <SYNC>/Problems/     a .txt for anything that couldn't be synced
    <SYNC>/STATUS.txt    what the last run did

Nothing watches the folder: the "Sync audiobooks" shortcut runs one pass
(`python -m audiosync`) and exits. Files are paired by title words and book
number, so "Book 6" never pairs with "Book 7". The slow part (Whisper
transcription, ~1 h for a 16 h book on the RTX 3070) is saved piece by piece
in queue_data/sync/, so closing the window and clicking again resumes.
"""
from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
import sys
import threading
import time
import tomllib
import traceback
from dataclasses import dataclass
from pathlib import Path

TOOL = Path(__file__).resolve().parent.parent          # poc/
sys.path.insert(0, str(TOOL))

from lxml import etree  # noqa: E402

from epub_extract import DC_NS, Epub  # noqa: E402
from media_overlay import NarratedDoc, Narration, write_narrated_epub  # noqa: E402
from sentence_wrap import wrap_chapter  # noqa: E402

from .align import fill_gaps, norm_words, sentence_times  # noqa: E402

TAIL_S = 1.0          # s of audio kept after a sentence's last word
EXTRA_MIN_S = 8.0     # untexted audio at a chapter's edge longer than this gets its own clip
                      # (shorter is the pause between chapters: it stays with the last sentence)
EXTRA_MID_S = 6.0     # ...and inside a chapter, between two sentences
AUDIO_EXT = {".m4b", ".m4a", ".mp3", ".aac", ".ogg", ".opus", ".flac", ".wav"}
STOP = {"a", "an", "the", "of", "and", "with", "book", "litrpg", "adventure", "audiobook",
        "unabridged", "novel", "series", "vol", "volume", "part", "epub", "m4b", "mp3"}
NUMWORDS = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten eleven "
                                         "twelve thirteen fourteen fifteen sixteen seventeen eighteen "
                                         "nineteen twenty".split())}


# --- config ----------------------------------------------------------------

def settings() -> dict:
    cfg = tomllib.loads((TOOL / "config.toml").read_text(encoding="utf-8")).get("sync", {})
    vs_root = TOOL.parent / "AppEnvironmentVoiceStudio" / "VoiceStudio"
    model = next((vs_root / "models" / "models--Systran--faster-whisper-large-v3" / "snapshots").glob("*"), None)
    return {
        "folder": Path(cfg.get("folder") or TOOL.parent / "Audiobook Sync"),
        "ffmpeg": cfg.get("ffmpeg") or shutil.which("ffmpeg") or "ffmpeg",
        "whisper_python": cfg.get("whisper_python") or str(vs_root / "project" / ".venv" / "Scripts" / "python.exe"),
        "model": cfg.get("model") or str(model),
        "mp3_kbps": int(cfg.get("mp3_kbps", 64)),
        # Folders each finished book is copied to (a string or a list).
        "deliver": [Path(d) for d in ([cfg["deliver"]] if isinstance(cfg.get("deliver"), str)
                                      else cfg.get("deliver", []))],
    }


def ffprobe(ffmpeg: str) -> str:
    p = Path(ffmpeg)
    return str(p.with_name("ffprobe" + p.suffix)) if p.parent != Path(".") else "ffprobe"


# --- pairing ---------------------------------------------------------------

def _title_words(name: str) -> tuple[set[str], set[int]]:
    name = re.sub(r"\[[^\]]*\]", " ", name)                    # [B09WB2V33H]
    words = norm_words(name.replace("_", " "))
    nums = {int(w) for w in words if w.isdigit() and len(w) < 4}
    nums |= {NUMWORDS[w] for w in words if w in NUMWORDS}
    return {w for w in words if w not in STOP and not w.isdigit() and w not in NUMWORDS}, nums


def pair_score(epub_names: list[str], audio_names: list[str]) -> float:
    best = 0.0
    for e in epub_names:
        ew, en = _title_words(e)
        for a in audio_names:
            aw, an = _title_words(a)
            if (en or an) and en != an and not (en and en <= an and len(an) <= len(en) + 1 and en & an):
                continue
            if not ew or not aw:
                continue
            best = max(best, len(ew & aw) / min(len(ew), len(aw)))
    return best


def audio_title(path: Path, ffmpeg: str) -> str:
    f = path if path.is_file() else next(iter(audio_files(path)), None)
    if f is None:
        return ""
    try:
        out = subprocess.run([ffprobe(ffmpeg), "-v", "error", "-show_entries", "format_tags=title,album",
                              "-of", "json", str(f)], capture_output=True, text=True, timeout=60).stdout
        tags = json.loads(out).get("format", {}).get("tags", {})
        return tags.get("album") or tags.get("title") or ""
    except Exception:
        return ""


def audio_files(path: Path) -> list[Path]:
    if path.is_file():
        return [path]
    files = [f for f in path.rglob("*") if f.suffix.lower() in AUDIO_EXT]
    key = lambda f: [int(x) if x.isdigit() else x.lower() for x in re.split(r"(\d+)", str(f.relative_to(path)))]
    return sorted(files, key=key)


@dataclass
class Pair:
    epub: Path
    audio: Path
    score: float


def find_pairs(root: Path, ffmpeg: str, log) -> tuple[list[Pair], list[Path], list[Path]]:
    epubs = sorted((root / "EPUBs").glob("*.epub"))
    audios = sorted(p for p in (root / "Audiobooks").iterdir()
                    if (p.is_file() and p.suffix.lower() in AUDIO_EXT) or (p.is_dir() and audio_files(p)))
    enames = {}
    for e in epubs:
        try:
            enames[e] = [e.stem, Epub(str(e)).title]
        except Exception:
            enames[e] = [e.stem]
    anames = {a: [a.stem if a.is_file() else a.name, audio_title(a, ffmpeg)] for a in audios}
    scored = sorted(((pair_score(enames[e], [n for n in anames[a] if n]), e, a) for e in epubs for a in audios),
                    key=lambda x: -x[0])
    pairs, used_e, used_a = [], set(), set()
    for s, e, a in scored:
        if s < 0.6 or e in used_e or a in used_a:
            continue
        pairs.append(Pair(e, a, s))
        used_e.add(e)
        used_a.add(a)
    return pairs, [e for e in epubs if e not in used_e], [a for a in audios if a not in used_a]


# --- audio timeline ----------------------------------------------------------

def probe(ffmpeg: str, f: Path) -> dict:
    out = subprocess.run([ffprobe(ffmpeg), "-v", "error", "-show_entries", "format=duration:chapter=start_time,end_time",
                          "-of", "json", str(f)], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def timeline(ffmpeg: str, audio: Path) -> tuple[list[dict], float]:
    """Pieces to transcribe (natural boundaries where there are any) and total length.
    Each piece: file, start/end in that file, offset on the book timeline."""
    pieces, offset = [], 0.0
    for f in audio_files(audio):
        info = probe(ffmpeg, f)
        dur = float(info["format"]["duration"])
        cuts = [float(c["start_time"]) for c in info.get("chapters", [])][1:]
        if not cuts:
            cuts = [x * 1800.0 for x in range(1, int(dur // 1800) + 1) if x * 1800.0 < dur - 60]
        edges = [0.0] + cuts + [dur]
        for a, b in zip(edges, edges[1:]):
            if b - a > 0.5:
                pieces.append({"file": str(f), "start": a, "end": b, "offset": offset + a})
        offset += dur
    return pieces, offset


def cut_mp3(ffmpeg: str, pieces: list[dict], start: float, end: float, kbps: int, out: Path, work: Path):
    """Book-timeline [start, end) as a mono MP3, across files if need be."""
    files = []
    spans = {}
    for p in pieces:                       # per file: its range on the timeline
        f = p["file"]
        lo, hi = p["offset"] - p["start"], p["offset"] - p["start"] + p["end"]
        s = spans.setdefault(f, [lo, hi])
        s[1] = max(s[1], hi)
    for f, (lo, hi) in spans.items():
        a, b = max(start, lo), min(end, hi)
        if b > a:
            files.append((f, a - lo, b - lo))
    lst = work / "cut.txt"
    lst.write_text("".join(f"file '{f.replace(chr(39), chr(39) + chr(92) + chr(39) + chr(39))}'\n"
                           f"inpoint {a:.3f}\noutpoint {b:.3f}\n" for f, a, b in files), encoding="utf-8")
    subprocess.run([ffmpeg, "-nostdin", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst),
                    "-vn", "-ac", "1", "-ar", "44100", "-b:a", f"{kbps}k", str(out)], check=True)


# --- one book ------------------------------------------------------------------

def add_markers(xhtml: bytes, inserts: list[tuple[str, str]]) -> bytes:
    """Empty, invisible elements for audio that has no text: the app plays
    their clips without highlighting anything (data-readalong-extra).
    where: "start"/"end" of the body, or the id of the sentence to follow."""
    if not inserts:
        return xhtml
    root = etree.fromstring(xhtml)
    body = next(e for e in root.iter() if isinstance(e.tag, str) and etree.QName(e).localname == "body")
    ns = etree.QName(body).namespace
    for where, mid in inserts:
        m = etree.Element(f"{{{ns}}}span" if ns else "span", id=mid)
        m.set("data-readalong-extra", "1")
        # A child keeps it from serializing as <span/>, which an HTML parser
        # would read as an open tag swallowing the rest of the chapter.
        m.append(etree.Comment(" audiobook narration not in the text "))
        if where == "start":
            body.insert(0, m)
        elif where == "end":
            body.append(m)
        else:
            root.xpath("//*[@id=$i]", i=where)[0].addnext(m)
    return etree.tostring(root.getroottree(), xml_declaration=True, encoding="utf-8")

class SyncStopped(Exception):
    """should_stop() said so: the transcription process was ended."""


def transcribe(st: dict, pieces: list[dict], work: Path, log, on_piece=None, should_stop=None):
    """on_piece(seconds of audio transcribed so far) after each piece;
    should_stop() is checked every second and ends the run (SyncStopped)."""
    job = work / "job.json"
    out = work / "transcript"
    job.write_text(json.dumps({"ffmpeg": st["ffmpeg"], "model": st["model"], "out_dir": str(out),
                               "pieces": pieces}), encoding="utf-8")

    def done_seconds():
        return sum(p["end"] - p["start"] for i, p in enumerate(pieces) if (out / f"piece_{i:03d}.json").exists())

    if on_piece:
        on_piece(done_seconds())
    if all((out / f"piece_{i:03d}.json").exists() for i in range(len(pieces))):
        proc = None
    else:
        proc = subprocess.Popen([st["whisper_python"], "-u", str(Path(__file__).with_name("transcribe_worker.py")),
                                 str(job)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                encoding="utf-8", errors="replace",
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    stopped = threading.Event()
    if proc and should_stop:
        def watch():
            while proc.poll() is None:
                if should_stop():
                    stopped.set()
                    proc.kill()
                    return
                time.sleep(1)
        threading.Thread(target=watch, daemon=True).start()
    tail = []
    for line in (proc.stdout if proc else []):
        line = line.rstrip()
        tail = (tail + [line])[-30:]
        if line and not line.startswith(("Warning", "warnings.warn", "  warnings")):
            log("   " + line)
        if on_piece and "piece " in line:
            on_piece(done_seconds())
    if proc and proc.wait() != 0:
        if stopped.is_set():
            raise SyncStopped()
        raise RuntimeError("transcription failed:\n" + "\n".join(tail))
    words = []
    for i in range(len(pieces)):
        words += json.loads((work / "transcript" / f"piece_{i:03d}.json").read_text(encoding="utf-8"))["words"]
    return words


def sync_book(st: dict, pair: Pair, log) -> tuple[Path, list[str]]:
    """The folder flow: one pair from Audiobook Sync, result into Synced/."""
    size = pair.audio.stat().st_size if pair.audio.is_file() else sum(f.stat().st_size for f in audio_files(pair.audio))
    key = hashlib.sha1(f"{pair.epub.name}|{pair.audio.name}|{size}".encode()).hexdigest()[:10]
    return sync_files(st, pair.epub, pair.audio, TOOL / "queue_data" / "sync" / key, st["folder"] / "Synced", log)


# Share of the work bar the transcription takes (the rest: matching, cutting
# the chapters' audio, writing the book). Measured on HWFWM 6: 28 of 35 min.
TRANSCRIBE_SHARE = 0.8


def sync_files(st: dict, epub: Path, audio: Path, work: Path, dest_dir: Path, log,
               progress=None, should_stop=None) -> tuple[Path, list[str]]:
    """Sync ``audio`` (a file or a folder of parts) to ``epub``. ``work`` keeps
    the transcript, so running again resumes. Writes "<title> (synced).epub"
    into ``dest_dir``; returns it and a per-chapter report.

    progress(fraction 0-1, note) as it goes; should_stop() ends it (SyncStopped)."""
    progress = progress or (lambda f, note: None)

    def checkpoint():
        if should_stop and should_stop():
            raise SyncStopped()

    book = Epub(str(epub))
    work.mkdir(parents=True, exist_ok=True)
    pieces, total = timeline(st["ffmpeg"], audio)
    if not pieces:
        raise RuntimeError("there is no audio to match: the audiobook never arrived")
    log(f"Audio: {total / 3600:.1f} h in {len(pieces)} pieces. Transcribing (resumes if stopped)...")
    progress(0.0, "Listening to the narration")
    raw = transcribe(st, pieces, work, log,
                     on_piece=lambda s: progress(TRANSCRIBE_SHARE * s / max(total, 1), "Listening to the narration"),
                     should_stop=should_stop)
    heard = [(w, s, e) for word, s, e in raw for w in norm_words(word)]
    log(f"Heard {len(heard)} words. Matching them to the text...")
    progress(TRANSCRIBE_SHARE, "Matching it to the text")

    # Every chapter's sentences, wrapped exactly as the reader will show them.
    chapters = []
    for ch in book.chapters():
        docs, last_id, blocks = [], 0, 0
        for item in ch.items:
            w = wrap_chapter(book.read(item.path), start=last_id, block_offset=blocks)
            last_id, blocks = w.last_id, blocks + w.blocks
            docs.append((item, w.xhtml, w.sentences))
        chapters.append((ch, docs))
    flat = [(ci, item, s) for ci, (_, docs) in enumerate(chapters) for item, _, sents in docs for s in sents]
    words = [norm_words(s.text) for _, _, s in flat]
    starts, ends, fracs = sentence_times(words, heard)

    narrations, report = [], []
    out_dir = work / "audio"
    out_dir.mkdir(exist_ok=True)
    chapter_rows = []
    for ci, (ch, docs) in enumerate(chapters):
        idx = [k for k, f in enumerate(flat) if f[0] == ci]
        if not idx:
            continue
        nw = sum(len(words[k]) for k in idx)
        hit = sum(fracs[k] * len(words[k]) for k in idx) / max(nw, 1)
        if hit < 0.4:
            report.append(f"  - {ch.title}: not in the audio ({hit:.0%} of words heard), left without sound")
            continue
        chapter_rows.append((ci, ch, docs, idx, hit))
    # Where each chapter's text is spoken: [first sentence start, last word end].
    spans = []
    for _, _, _, idx, _ in chapter_rows:
        spans.append([max(0.0, min(starts[k] for k in idx if starts[k] is not None) - 0.3),
                      max(ends[k] for k in idx if ends[k] is not None) + TAIL_S])
    # Chapters share out the WHOLE recording, so no audio is ever dropped:
    # chapter n plays [its text start, the next chapter's text start), the
    # first from 0 and the last to the end. Audio before a chapter's text
    # (opening credits) or after it (an author's note, end credits) is kept
    # as an "extra" clip that highlights nothing.
    bounds = [0.0] + [s[0] for s in spans[1:]] + [total]
    for n, (ci, ch, docs, idx, hit) in enumerate(chapter_rows):
        checkpoint()
        c0, c1 = bounds[n], bounds[n + 1]
        t0 = max(c0, spans[n][0])
        t1 = min(max(spans[n][1], t0), c1)
        lead = t0 - c0 > EXTRA_MIN_S
        trail = c1 - t1 > EXTRA_MIN_S
        text_lo = t0 if lead else c0
        text_hi = t1 if trail else c1
        s_local = fill_gaps([starts[k] for k in idx], [len(words[k]) for k in idx], text_lo, text_hi)
        s_local[0] = text_lo
        for j in range(1, len(s_local)):              # never go backwards
            s_local[j] = min(max(s_local[j], s_local[j - 1]), text_hi)
        stem = ch.stem
        mp3, span_file = out_dir / f"{stem}.mp3", out_dir / f"{stem}.span.json"
        span = [round(c0, 3), round(c1, 3), st["mp3_kbps"]]
        if not (mp3.exists() and span_file.exists() and json.loads(span_file.read_text()) == span):
            cut_mp3(st["ffmpeg"], pieces, c0, c1, st["mp3_kbps"], mp3, work)
            span_file.write_text(json.dumps(span))

        # Clips in time order: (doc path, element id, begin, end, text, heard, kind)
        first_doc, last_doc = docs[0][0].path, docs[-1][0].path
        markers: dict[str, list[tuple[str, str]]] = {}   # doc -> [(where, marker id)]
        rows = []
        extra_s = 0.0

        def extra(doc, where, b, e):
            nonlocal extra_s
            mid = f"ra-extra-{stem}-{len([r for r in rows if r[6] == 'extra']) + 1}"
            markers.setdefault(doc, []).append((where, mid))
            rows.append((doc, mid, b - c0, e - c0, "", 0.0, "extra"))
            extra_s += e - b

        if lead:
            extra(first_doc, "start", c0, text_lo)
        for j, k in enumerate(idx):
            doc, sent = flat[k][1].path, flat[k][2]
            b = s_local[j]
            e = s_local[j + 1] if j + 1 < len(idx) else text_hi
            # A long stretch of narration that isn't in the text, between two
            # sentences that were both clearly heard.
            if (j + 1 < len(idx) and ends[k] is not None and fracs[k] >= 0.8
                    and starts[idx[j + 1]] is not None and e - (ends[k] + TAIL_S) > EXTRA_MID_S):
                cut = ends[k] + TAIL_S
                rows.append((doc, sent.id, b - c0, cut - c0, sent.text, fracs[k], "text"))
                extra(doc, sent.id, cut, e)
                continue
            rows.append((doc, sent.id, b - c0, e - c0, sent.text, fracs[k], "text"))
        if trail:
            extra(last_doc, "end", text_hi, c1)

        doc_parts = [NarratedDoc(item, add_markers(xhtml, markers.get(item.path, [])),
                                 [(sid, b, e) for d, sid, b, e, _, _, _ in rows if d == item.path])
                     for item, xhtml, _ in docs]
        narrations.append(Narration(stem, mp3.read_bytes(), c1 - c0, doc_parts))
        (out_dir / f"{stem}.timings.json").write_text(json.dumps({
            "chapter": ch.key, "title": ch.title, "audio_start_s": c0, "audio_end_s": c1, "heard": round(hit, 3),
            "sentences": [{"id": sid, "doc": d, "kind": kind, "start_ms": round(b * 1000), "end_ms": round(e * 1000),
                           "heard": round(fr, 2), "text": t} for d, sid, b, e, t, fr, kind in rows]},
            indent=1, ensure_ascii=False), encoding="utf-8")
        note = f", plus {extra_s / 60:.1f} min not in the text (plays, no highlight)" if extra_s >= 30 else ""
        report.append(f"  {ch.title}: {(c1 - c0) / 60:.0f} min, {hit:.0%} of words heard{note}")
        log(report[-1])
        progress(TRANSCRIBE_SHARE + (1 - TRANSCRIBE_SHARE) * 0.9 * (n + 1) / len(chapter_rows),
                 "Building the chapters")

    if not narrations:
        raise RuntimeError("no chapter of the book matched the audio - is it the right audiobook?")
    checkpoint()
    name = re.sub(r"\s+", " ", re.sub(r'[\\/:*?"<>|]+', " ", book.title)).strip() or epub.stem
    dest_dir.mkdir(parents=True, exist_ok=True)
    final = dest_dir / f"{name} (synced).epub"
    tmp = work / "synced.epub"
    # Tell it apart from a voiced copy of the same book in the library.
    title_el = book.opf.find(f".//{{{DC_NS}}}title")
    if title_el is not None and title_el.text and "(Audiobook)" not in title_el.text:
        title_el.text = f"{title_el.text.strip()} (Audiobook)"
    write_narrated_epub(book, narrations, str(tmp))
    final.unlink(missing_ok=True)
    shutil.move(str(tmp), str(final))
    (work / "report.txt").write_text("\n".join(report), encoding="utf-8")
    progress(1.0, "Done")
    return final, report


# --- one click -----------------------------------------------------------------

def run():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    st = settings()
    root = st["folder"]
    for sub in ("EPUBs", "Audiobooks", "Synced", "Used", "Problems"):
        (root / sub).mkdir(parents=True, exist_ok=True)
    status = []

    def log(msg=""):
        print(msg, flush=True)
        status.append(msg)
        (root / "STATUS.txt").write_text(time.strftime("%Y-%m-%d %H:%M  ") + "\n".join(status) + "\n",
                                         encoding="utf-8")

    pairs, lone_e, lone_a = find_pairs(root, st["ffmpeg"], log)
    if not pairs:
        log("Nothing to sync: put a book in EPUBs and its audiobook in Audiobooks, then click again.")
    for p in pairs:
        log(f"Pairing {p.epub.name}\n   with {p.audio.name}")
    for e in lone_e:
        log(f"Waiting (no matching audiobook): {e.name}")
    for a in lone_a:
        log(f"Waiting (no matching EPUB): {a.name}")
    for p in pairs:
        log(f"\n== {p.epub.stem} ==")
        t0 = time.time()
        try:
            final, _ = sync_book(st, p, log)
        except Exception as e:
            log(f"!! Could not sync: {e}")
            (root / "Problems" / f"{p.epub.stem}.txt").write_text(
                f"{p.epub.name}\n{p.audio.name}\n\n{traceback.format_exc()}", encoding="utf-8")
            continue
        for f in (p.epub, p.audio):
            dest = root / "Used" / f.name
            if dest.exists():
                dest = dest.with_name(f"{f.stem} ({time.strftime('%Y%m%d-%H%M')}){f.suffix}")
            shutil.move(str(f), str(dest))
        log(f"Done in {(time.time() - t0) / 60:.0f} min -> Synced\\{final.name}")
        deliver(st, final, log)


def _identity(epub: Path):
    book = Epub(str(epub))
    try:
        ids = sorted((e.text or "").strip() for e in book.opf.iter(f"{{{DC_NS}}}identifier"))
        return ids, [book.manifest[i].path for i in book.spine if i in book.manifest]
    finally:
        book.zip.close()


def _other_book(there: Path, final: Path) -> bool:
    """True if ``there`` is another book that happens to have the same title."""
    try:
        return there.exists() and _identity(there) != _identity(final)
    except Exception:  # unreadable: replace it, as with a new copy of the same book
        return False


def deliver(st: dict, final: Path, log) -> list[str]:
    """Copy a finished book to each [sync] deliver folder (Drive, the app's
    inbox). Returns the folders it couldn't be copied to."""
    missed = []
    for dest in st["deliver"]:
        try:
            dest.mkdir(parents=True, exist_ok=True)
            target, n = dest / final.name, 2
            while _other_book(target, final):
                target, n = dest / f"{final.stem.removesuffix(' (synced)')} ({n}) (synced).epub", n + 1
            tmp = target.with_name(target.name + ".part")
            shutil.copy2(final, tmp)
            tmp.replace(target)
            log(f"Copied to {dest}")
        except OSError as e:
            log(f"!! Could not copy to {dest}: {e} (the book is still at {final.parent})")
            missed.append(str(dest))
    return missed
