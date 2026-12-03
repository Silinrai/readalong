import json
import posixpath
import shutil
import sys
import zipfile
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from lxml import etree

POC = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(POC))

import align_book  # noqa: E402
import aligners  # noqa: E402
from epub_extract import Epub  # noqa: E402

lameenc = pytest.importorskip("lameenc")
pytest.importorskip("soundfile")

SMIL = "{http://www.w3.org/ns/SMIL}"

FAKE_ALIGNER = '''
import json, sys
import soundfile as sf
audio, text, out = sys.argv[1:4]
if len(sys.argv) > 4:
    open(sys.argv[4], "a").write("call\\n")
lines = [l for l in open(text, encoding="utf-8").read().splitlines() if l]
dur = sf.info(audio).duration
total = sum(len(l) for l in lines)
t, usable, frags = 0.5, dur - 1.0, []
for l in lines:
    d = usable * len(l) / total
    frags.append({"begin": "%.3f" % t, "end": "%.3f" % (t + d * 0.9)})
    t += d
json.dump({"fragments": frags}, open(out, "w"))
'''


def make_mp3(path: Path, seconds: float, kbps=64, sr=24000):
    pcm = (np.random.default_rng(1).uniform(-0.3, 0.3, int(sr * seconds)) * 32767).astype("<i2")
    enc = lameenc.Encoder()
    enc.set_bit_rate(kbps)
    enc.set_in_sample_rate(sr)
    enc.set_channels(1)
    enc.set_quality(7)
    path.write_bytes(bytes(enc.encode(pcm.tobytes()) + enc.flush()))


def chapter_xhtml(n: int) -> str:
    paras = []
    for p in range(4):
        sentences = " ".join(f"The quick brown fox number {n}{p}{k} jumps over the lazy dog today." for k in range(8))
        paras.append(f"<p>{sentences}</p>")
    return ('<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" '
            f'xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Chapter {n}</title></head>'
            f'<body><h2>{n}. Part {n}</h2>{"".join(paras)}</body></html>')


@pytest.fixture(scope="module")
def epub_path(tmp_path_factory):
    path = tmp_path_factory.mktemp("book") / "tiny.epub"
    nav = ('<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" '
           'xmlns:epub="http://www.idpf.org/2007/ops"><head><title>nav</title></head><body>'
           '<nav epub:type="toc"><ol><li><a href="ch1.xhtml">1. Part 1</a></li>'
           '<li><a href="ch2.xhtml">2. Part 2</a></li></ol></nav></body></html>')
    opf = ('<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" '
           'unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
           '<dc:identifier id="id">tiny</dc:identifier><dc:title>Tiny Book</dc:title><dc:language>en-GB</dc:language>'
           '<meta property="dcterms:modified">2020-01-01T00:00:00Z</meta></metadata><manifest>'
           '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
           '<item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>'
           '<item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest>'
           '<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>')
    container = ('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                 '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>'
                 '</rootfiles></container>')
    with zipfile.ZipFile(path, "w") as z:
        z.writestr(zipfile.ZipInfo("mimetype"), b"application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", container)
        z.writestr("OEBPS/content.opf", opf)
        z.writestr("OEBPS/nav.xhtml", nav)
        z.writestr("OEBPS/ch1.xhtml", chapter_xhtml(1))
        z.writestr("OEBPS/ch2.xhtml", chapter_xhtml(2))
    return path


@pytest.fixture
def setup(tmp_path):
    """Audio files, a fake aligner, and a config that uses it."""
    audio = tmp_path / "audio"
    audio.mkdir()
    make_mp3(audio / "01 - one.mp3", 60)
    make_mp3(audio / "02 - two.mp3", 45)
    script = tmp_path / "fake_aligner.py"
    script.write_text(FAKE_ALIGNER, encoding="utf-8")
    calls = tmp_path / "calls.log"
    cfg = {"align": {"tool": "custom", "model": "fake",
                     "command": ["{python}", str(script), "{audio}", "{text}", "{out}", str(calls)]},
           "audio": {"mp3_kbps": 64}}
    return SimpleNamespace(tmp=tmp_path, audio=audio, cfg=cfg, calls=calls)


def n_calls(setup) -> int:
    return len(setup.calls.read_text().splitlines()) if setup.calls.exists() else 0


# --- pure pieces -----------------------------------------------------------

def S(i, text="one two three four five six"):
    return SimpleNamespace(id=f"s{i:04d}", text=text, tts_text=text, block=0, kind="text")


def test_rows_rise_and_stay_inside_the_audio():
    sents = [S(i) for i in range(4)]
    # out of order, zero length, and one past the end of the audio
    rows = align_book.to_rows(sents, [(1.0, 2.0), (0.5, 0.6), (3.0, 3.0), (11.0, 12.0)], duration=10.0)
    starts = [r["start"] for r in rows]
    assert starts == sorted(starts) and len(set(starts)) == 4 and max(starts) <= 10.0
    for a, b in zip(rows, rows[1:]):
        assert a["end"] == b["start"] and a["start"] <= a["speech_end"] <= a["end"]
    assert rows[-1]["end"] == 10.0


def test_assess_flags_long_edges_and_odd_durations():
    sents = [S(i) for i in range(20)]
    good = align_book.to_rows(sents, [(i * 2.0 + 100, i * 2.0 + 101.8) for i in range(20)], duration=145.0)
    report = align_book.assess(good, 145.0)
    assert not report["suspicious"] and len(report["warnings"]) == 1 and "before the first" in report["warnings"][0]
    # six words in 0.1 s each: nobody speaks that fast
    bad = align_book.to_rows(sents, [(i * 1.0, i * 1.0 + 0.1) for i in range(20)], duration=21.0)
    assert any("unlikely duration" in w for w in align_book.assess(bad, 21.0)["warnings"])


def test_sync_map_is_checked(tmp_path):
    p = tmp_path / "m.json"
    p.write_text(json.dumps({"fragments": [{"begin": "0.5", "end": "1.5"}, {"begin": 2, "end": 3.25}]}))
    assert aligners.read_sync_map(p, 2) == [(0.5, 1.5), (2.0, 3.25)]
    with pytest.raises(aligners.AlignerError, match="2 fragments for 3"):
        aligners.read_sync_map(p, 3)
    p.write_text("not json")
    with pytest.raises(aligners.AlignerError, match="no readable sync map"):
        aligners.read_sync_map(p, 1)
    p.write_text(json.dumps({"fragments": [{"begin": "x"}]}))
    with pytest.raises(aligners.AlignerError, match="begin/end"):
        aligners.read_sync_map(p, 1)


def test_commands():
    a, t, o = Path("a.mp3"), Path("t.txt"), Path("o.json")
    cmd = aligners.build_command({"tool": "stable-ts", "python": "py", "model": "base"}, a, t, o, "en")
    assert cmd[0] == "py" and cmd[1].endswith("align_stable_ts.py") and cmd[cmd.index("--model") + 1] == "base"
    assert cmd[cmd.index("--lang") + 1] == "en"
    cmd = aligners.build_command({"tool": "aeneas", "python": "py"}, a, t, o, "de")
    assert cmd[1:3] == ["-m", "aeneas.tools.execute_task"] and "task_language=deu" in cmd[5] and cmd[-1] == "o.json"
    with pytest.raises(aligners.AlignerError, match="three-letter"):
        aligners.build_command({"tool": "aeneas"}, a, t, o, "xx")
    cmd = aligners.build_command({"tool": "custom", "command": ["tool", "-i", "{audio}", "--l", "{lang3}"]}, a, t, o, "fr")
    assert cmd == ["tool", "-i", "a.mp3", "--l", "fra"]
    with pytest.raises(aligners.AlignerError, match="placeholder"):
        aligners.build_command({"tool": "custom", "command": ["{nope}"]}, a, t, o, "en")
    with pytest.raises(aligners.AlignerError, match="unknown aligner"):
        aligners.build_command({"tool": "magic"}, a, t, o, "en")
    assert aligners.language_code("en-GB") == "en" and aligners.language_code("en-GB", "de") == "de"


def test_a_failing_aligner_reports_why(tmp_path):
    script = tmp_path / "boom.py"
    script.write_text("import sys; print('model not found', file=sys.stderr); sys.exit(7)")
    cfg = {"tool": "custom", "command": ["{python}", str(script)]}
    with pytest.raises(aligners.AlignerError, match=r"(?s)exit 7.*model not found"):
        aligners.run_aligner(cfg, tmp_path / "a.mp3", ["One sentence."], "en", tmp_path / "w")
    with pytest.raises(aligners.AlignerError, match="couldn't start"):
        aligners.run_aligner({"tool": "custom", "command": ["definitely-not-a-program-xyz"]},
                             tmp_path / "a.mp3", ["One sentence."], "en", tmp_path / "w")


# --- a whole chapter, and the command line ---------------------------------

def test_chapter_becomes_a_narrated_epub(epub_path, setup):
    book = Epub(str(epub_path))
    chapter = book.chapters()[0]
    out = setup.tmp / "out"
    out.mkdir()
    logs = []
    narration, t = align_book.align_chapter(book, chapter, setup.audio / "01 - one.mp3", setup.cfg, out,
                                            setup.tmp / "cache", log=logs.append)
    assert n_calls(setup) == 1
    s = t["sentences"]
    assert len(s) == 34 and [x["tts_text"] for x in s[:2]] == ["Chapter one.", "Part 1."]
    assert s[0]["kind"] == "heading"
    assert 0 < s[0]["start_ms"] < s[1]["start_ms"] and s[-1]["end_ms"] == t["duration_ms"]
    for a, b in zip(s, s[1:]):
        assert a["start_ms"] < a["speech_end_ms"] <= a["end_ms"] == b["start_ms"]
    assert t["tts"]["backend"] == "aligned" and t["alignment"]["warnings"] == []
    assert (out / "ch01.mp3").read_bytes() == (setup.audio / "01 - one.mp3").read_bytes()  # embedded as it is
    assert (out / "ch01.check.html").exists()

    epub = out / "book.aligned.epub"
    from media_overlay import write_narrated_epub
    write_narrated_epub(book, [narration], str(epub))
    z = zipfile.ZipFile(epub)
    nb = Epub(str(epub))
    item = nb.manifest[chapter.item.id]
    smil_id = nb.opf.find(f".//{{http://www.idpf.org/2007/opf}}item[@id='{chapter.item.id}']").get("media-overlay")
    smil = nb.manifest[smil_id]
    pars = etree.fromstring(z.read(smil.path)).findall(f".//{SMIL}par")
    ids = {e.get("id") for e in etree.fromstring(z.read(item.path)).iter() if isinstance(e.tag, str)}
    assert len(pars) == len(s)
    for par, row in zip(pars, s):
        href, frag = par.find(f"{SMIL}text").get("src").split("#")
        assert frag == row["id"] and frag in ids
        assert posixpath.normpath(posixpath.join(posixpath.dirname(smil.path),
                                                 par.find(f"{SMIL}audio").get("src"))) in z.namelist()

    # Same audio, text and settings again: answered from the cache, the aligner isn't run.
    align_book.align_chapter(book, chapter, setup.audio / "01 - one.mp3", setup.cfg, out,
                             setup.tmp / "cache", log=logs.append)
    assert n_calls(setup) == 1 and any("cache" in m for m in logs)


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed")
def test_other_audio_formats_are_converted(epub_path, setup):
    import soundfile as sf
    wav = setup.audio / "03.wav"
    sf.write(str(wav), np.random.default_rng(2).uniform(-0.3, 0.3, 22050 * 20).astype("float32"), 22050)
    book = Epub(str(epub_path))
    out = setup.tmp / "out"
    out.mkdir()
    narration, t = align_book.align_chapter(book, book.chapters()[1], wav, setup.cfg, out, setup.tmp / "cache",
                                            log=lambda *_: None)
    assert narration.audio[:3] in (b"ID3", b"\xff\xfb", b"\xff\xf3", b"\xff\xf2")
    assert abs(t["duration_ms"] - 20000) < 200


def write_config(setup) -> Path:
    c = setup.cfg["align"]
    path = setup.tmp / "config.toml"
    cmd = ", ".join(json.dumps(x) for x in c["command"])
    path.write_text(f'[align]\ntool = "custom"\nmodel = "fake"\ncommand = [{cmd}]\n[audio]\nmp3_kbps = 64\n')
    return path


def test_command_line_audio_dir(epub_path, setup, capsys):
    out = setup.tmp / "cli-out"
    align_book.main([str(epub_path), "--audio-dir", str(setup.audio), "--config", str(write_config(setup)),
                     "--out", str(out)])
    epub = out / "tiny.aligned.epub"
    names = zipfile.ZipFile(epub).namelist()
    assert "OEBPS/audio/ch01.mp3" in names and "OEBPS/audio/ch02.mp3" in names
    assert sum(n.endswith(".smil") for n in names) == 2
    assert not (out / ".converted").exists()
    assert "Aligned EPUB" in capsys.readouterr().out


def test_files_and_chapters_must_agree(epub_path, setup):
    book = Epub(str(epub_path))
    base = dict(pair=None, chapter=None, skip_files=0, audio_dir=str(setup.audio))
    pairs = align_book.pick_pairs(SimpleNamespace(**base), book.chapters(), book)
    assert [(c.key, f.name) for c, f in pairs] == [(1, "01 - one.mp3"), (2, "02 - two.mp3")]
    with pytest.raises(SystemExit, match=r"2 audio file\(s\).*but 1 chapter"):
        align_book.pick_pairs(SimpleNamespace(**{**base, "chapter": [2]}), book.chapters(), book)
    pairs = align_book.pick_pairs(SimpleNamespace(**{**base, "chapter": [2], "skip_files": 1}), book.chapters(), book)
    assert [(c.key, f.name) for c, f in pairs] == [(2, "02 - two.mp3")]
    explicit = SimpleNamespace(**{**base, "pair": [f"2={setup.audio / '01 - one.mp3'}"]})
    assert align_book.pick_pairs(explicit, book.chapters(), book)[0][0].key == 2
    with pytest.raises(SystemExit, match="CHAPTER=FILE"):
        align_book.pick_pairs(SimpleNamespace(**{**base, "pair": ["nonsense"]}), book.chapters(), book)


def test_natural_order_of_file_names():
    names = [Path(n) for n in ["10.mp3", "2.mp3", "1.mp3", "Chapter 3.mp3", "Chapter 11.mp3"]]
    assert [p.name for p in sorted(names, key=align_book.natural_key)] == \
           ["1.mp3", "2.mp3", "10.mp3", "Chapter 3.mp3", "Chapter 11.mp3"]
