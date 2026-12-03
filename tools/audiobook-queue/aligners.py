"""Run an external forced aligner: audio + one sentence per line -> a time span per sentence.

Readalong's own code doesn't match speech to text. A separate tool does that, and
this module only starts it and reads what it wrote. The contract is deliberately
small so any aligner can be plugged in:

    input   an audio file and a UTF-8 text file with one sentence per line
    output  a JSON sync map: {"fragments": [{"begin": "1.250", "end": "4.800"}, ...]}
            one fragment per input line, in order, times in seconds
            (this is aeneas' own JSON output, so aeneas needs no adapter)

Tools (config.toml, [align] tool = ...):

    "stable-ts"  align_stable_ts.py, which uses stable-ts (Whisper). Default.
    "aeneas"     python -m aeneas.tools.execute_task
    "custom"     your own command, with {python} {audio} {text} {out} {lang} {lang3}
                 filled in
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

# aeneas wants ISO 639-3 codes; Whisper-style tools take the two-letter ones.
LANG3 = {
    "en": "eng", "de": "deu", "fr": "fra", "es": "spa", "it": "ita", "pt": "por", "nl": "nld",
    "ru": "rus", "pl": "pol", "sv": "swe", "da": "dan", "no": "nor", "fi": "fin", "cs": "ces",
    "tr": "tur", "ja": "jpn", "zh": "zho", "ko": "kor", "ar": "ara", "el": "ell", "hu": "hun",
}


class AlignerError(RuntimeError):
    pass


def language_code(epub_language: str, override: str = "") -> str:
    """'en-GB' -> 'en'. The config's `language` wins over the EPUB's."""
    return (override or epub_language or "en").split("-")[0].split("_")[0].lower()


def build_command(cfg: dict, audio: Path, text: Path, out: Path, lang: str) -> list[str]:
    tool = cfg.get("tool", "stable-ts")
    python = cfg.get("python") or sys.executable
    lang3 = cfg.get("language3") or LANG3.get(lang, "")
    values = {"python": python, "audio": str(audio), "text": str(text), "out": str(out),
              "lang": lang, "lang3": lang3, "model": str(cfg.get("model", "small"))}
    if tool == "stable-ts":
        return [python, str(HERE / "align_stable_ts.py"), "--audio", str(audio), "--text", str(text),
                "--out", str(out), "--lang", lang, "--model", values["model"]]
    if tool == "aeneas":
        if not lang3:
            raise AlignerError(f"aeneas needs a three-letter language code for {lang!r}: "
                               f"set `language3` under [align] in config.toml (for example \"eng\").")
        task = f"task_language={lang3}|is_text_type=plain|os_task_file_format=json"
        return [python, "-m", "aeneas.tools.execute_task", str(audio), str(text), task, str(out)]
    if tool == "custom":
        template = cfg.get("command") or []
        if not template:
            raise AlignerError("tool = \"custom\" needs `command` under [align] in config.toml.")
        try:
            return [str(part).format(**values) for part in template]
        except (KeyError, IndexError) as e:
            raise AlignerError(f"unknown placeholder {e} in [align] command; "
                               f"use {{python}} {{audio}} {{text}} {{out}} {{lang}} {{lang3}} {{model}}") from e
    raise AlignerError(f"unknown aligner {tool!r}: use \"stable-ts\", \"aeneas\" or \"custom\".")


def read_sync_map(path: Path, count: int) -> list[tuple[float, float]]:
    """The (begin, end) seconds of each fragment, checked against the expected number."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise AlignerError(f"the aligner wrote no readable sync map ({path.name}): {e}") from e
    fragments = data.get("fragments") if isinstance(data, dict) else None
    if not isinstance(fragments, list):
        raise AlignerError(f"{path.name} isn't a sync map: expected {{\"fragments\": [...]}}")
    if len(fragments) != count:
        raise AlignerError(f"the aligner returned {len(fragments)} fragments for {count} sentences")
    spans = []
    for i, f in enumerate(fragments):
        try:
            spans.append((float(f["begin"]), float(f["end"])))
        except (KeyError, TypeError, ValueError) as e:
            raise AlignerError(f"fragment {i + 1} in {path.name} has no usable begin/end: {f!r}") from e
    return spans


def run_aligner(cfg: dict, audio: Path, lines: list[str], lang: str, workdir: Path) -> list[tuple[float, float]]:
    """Align `lines` (one per sentence, none empty) against `audio`."""
    workdir.mkdir(parents=True, exist_ok=True)
    text, out = workdir / "sentences.txt", workdir / "syncmap.json"
    if any(not ln.strip() or "\n" in ln for ln in lines):
        raise AlignerError("every line sent to the aligner must be one non-empty line")
    text.write_text("\n".join(lines) + "\n", encoding="utf-8")
    out.unlink(missing_ok=True)
    cmd = build_command(cfg, audio, text, out, lang)
    try:
        done = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace",
                              timeout=cfg.get("timeout_s", 3600))
    except FileNotFoundError as e:
        raise AlignerError(f"couldn't start the aligner ({cmd[0]}): {e}. See README, \"Use your own audiobook\".") from e
    except subprocess.TimeoutExpired as e:
        raise AlignerError(f"the aligner took longer than {cfg.get('timeout_s', 3600)} s and was stopped") from e
    if done.returncode != 0:
        tail = "\n".join((done.stderr or done.stdout or "").strip().splitlines()[-8:])
        raise AlignerError(f"the aligner failed (exit {done.returncode}):\n{tail}")
    return read_sync_map(out, len(lines))
