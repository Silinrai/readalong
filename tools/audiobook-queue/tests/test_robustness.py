"""Crashes, odd EPUBs and clashing names the PC tools must survive: nothing lost,
nothing half-written used, no book overwriting another."""
import json
import sys
import time
import zipfile
from pathlib import Path

import numpy as np
import pytest

from test_genqueue import FakeBackend, fake_sync, make_epub  # noqa: F401 (fixture)

from genqueue import intake, worker as wk
from genqueue.inbox import Inbox
from genqueue.progress import job_progress
from genqueue import server
from genqueue.server import Api, job_view
from genqueue.store import JobStore
from epub_extract import Epub
from media_overlay import NarratedDoc, Narration, write_narrated_epub
from sentence_wrap import split_sentences, wrap_chapter
from tts import CachedTTS

X = '<html xmlns="http://www.w3.org/1999/xhtml">%s<head><title>t</title></head><body>%s</body></html>'
LONG = "<p>" + "The road went on and on. " * 80 + "</p>"


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(wk, "POC", tmp_path)      # nothing may land in the real out/
    s = JobStore(tmp_path / "data" / "q.db")
    yield s, tmp_path
    s.close()


def epub(path, docs, toc=None, doctype="", opf_title="Book", extra_manifest=""):
    """docs: [(file, body html)], toc: [(title, file)]"""
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="O/c.opf"/></rootfiles></container>')
        man = "".join(f'<item id="d{i}" href="{f}" media-type="application/xhtml+xml"/>' for i, (f, _) in enumerate(docs))
        z.writestr("O/c.opf", f'<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>{opf_title}</dc:title></metadata><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>{man}{extra_manifest}</manifest><spine>' + "".join(f'<itemref idref="d{i}"/>' for i in range(len(docs))) + "</spine></package>")
        lis = "".join(f'<li><a href="{f}">{t}</a></li>' for t, f in (toc or []))
        z.writestr("O/nav.xhtml", X.replace("<html ", '<html xmlns:epub="http://www.idpf.org/2007/ops" ') % ("", f'<nav epub:type="toc"><ol>{lis}</ol></nav>'))
        for f, b in docs:
            z.writestr("O/" + f, b if b.startswith("<!RAW>") else doctype + X % ("", b))
    return path


def narrate(b, chapters):
    out = []
    for c in chapters:
        docs = []
        for it in c.items:
            w = wrap_chapter(b.read(it.path))
            docs.append(NarratedDoc(it, w.xhtml, [(s.id, 0.0, 1.0) for s in w.sentences]))
        out.append(Narration(c.stem, b"mp3", 1.0, docs))
    return out


def test_a_prologue_and_chapter_one_get_their_own_files(tmp_path):
    b = Epub(str(epub(tmp_path/"a.epub", [("p.xhtml", LONG), ("c1.xhtml", LONG), ("c2.xhtml", LONG)],
                      [("Prologue", "p.xhtml"), ("Chapter 1", "c1.xhtml"), ("Chapter 2", "c2.xhtml")])))
    ch = b.chapters()
    assert [c.stem for c in ch] == ["ch01-2", "ch01", "ch02"]
    write_narrated_epub(b, narrate(b, ch), str(tmp_path/"o.epub"))


def test_same_file_name_in_two_folders(tmp_path):
    b = Epub(str(epub(tmp_path/"a.epub", [("p1/c.xhtml", LONG), ("p2/c.xhtml", LONG)],
                      [("Chapter 1", "p1/c.xhtml"), ("Chapter 2", "p2/c.xhtml")])))
    write_narrated_epub(b, narrate(b, b.chapters()), str(tmp_path/"o.epub"))


def test_an_already_narrated_book_gets_the_new_narration_only(tmp_path):
    b = Epub(str(epub(tmp_path/"a.epub", [("a.xhtml", LONG), ("b.xhtml", LONG)], [("Chapter 1", "a.xhtml"), ("Chapter 2", "b.xhtml")])))
    write_narrated_epub(b, narrate(b, b.chapters()), str(tmp_path/"o.epub"))
    b2 = Epub(str(tmp_path/"o.epub"))
    again = narrate(b2, b2.chapters())
    for n in again:
        n.audio = b"new"
    write_narrated_epub(b2, again, str(tmp_path/"o2.epub"))
    b3 = Epub(str(tmp_path/"o2.epub"))
    names = b3.zip.namelist()
    assert len(names) == len(set(names)) and b3.read("O/audio/ch01.mp3") == b"new"
    assert len({i.path for i in b3.manifest.values()}) == len(b3.manifest)
    assert sum(m.get("property") == "media:active-class" for m in b3.opf.iter()) == 1


def test_a_download_longer_than_wait_does_not_fail_book(env, monkeypatch):
    s, tmp = env
    real = wk.publish
    monkeypatch.setattr(wk, "publish", lambda a, b, wait_s, check=None: real(a, b, 0.3, check))
    be = FakeBackend({1: ["a one."], 2: ["b two."], 3: ["c three."]})
    w = wk.Worker(s, be, tmp, poll=0.01)
    j = s.create(checksum="k", title="B", filename="B.epub", state="waiting")
    orig, held = be.write_epub, []
    def we(book, n, p):
        if len(n) == 2:
            held.append(open(s.get(j.id).output_epub, "rb"))
        if len(n) == 3 and held:
            held.pop().close()
        orig(book, n, p)
    be.write_epub = we
    try:
        w.step()
    finally:
        for h in held:
            h.close()
    assert s.get(j.id).state == "completed", s.get(j.id).error


def test_default_voice_and_another_voice_get_two_folders(env):
    s, tmp = env
    w = wk.Worker(s, FakeBackend({1: ["x."]}), tmp)
    a = s.create(checksum="k", title="B", filename="B.epub", profile="", state="waiting")
    b = s.create(checksum="k", title="B", filename="B.epub", profile="Bob", state="waiting")
    assert w._default_out(a) != w._default_out(b)


def test_folders_of_voices_with_long_similar_names(env):
    s, tmp = env
    w = wk.Worker(s, FakeBackend({1: ["x."]}), tmp)
    mk = lambda p: s.create(checksum="k", title="B", filename="B.epub", profile=p, state="waiting")
    w._default_out(mk("Sunless"))
    assert w._default_out(mk("JbEbookReader Nov 24")) != w._default_out(mk("JbEbookReader Nov 30"))


@pytest.mark.parametrize("ent,want", [("don&rsquo;t", "don’t"), ("one&nbsp;two", "one\xa0two"), ("caf&eacute;", "café")])
def test_named_entities_kept(ent, want):
    dt = '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">'
    r = wrap_chapter((dt + X % ("", f"<p>He said {ent} go.</p>")).encode())
    assert want in r.sentences[0].text, (r.sentences[0].text, r.xhtml)


def test_empty_anchor_kept():
    r = wrap_chapter((X % ("", '<p><a id="page_9"/>Hello there. <span id="n2"></span>More.</p>')).encode())
    assert b"page_9" in r.xhtml and b"n2" in r.xhtml, r.xhtml


def test_text_beside_nested_block_is_read():
    r = wrap_chapter((X % ("", "<div>Loose words here.<p>Para.</p>More loose.</div>")).encode())
    assert "Loose" in " ".join(s.text for s in r.sentences)


def test_comment_before_head(tmp_path):
    b = Epub(str(epub(tmp_path/"a.epub", [("a.xhtml", LONG), ("b.xhtml", LONG)], [("Chapter 1", "a.xhtml"), ("Chapter 2", "b.xhtml")])))
    n = narrate(b, b.chapters())
    n[0].docs[0].xhtml = (X % ("<!-- made by X -->", LONG)).encode()
    write_narrated_epub(b, n, str(tmp_path/"o.epub"))


def test_a_badly_formed_book_accepted_at_intake_can_be_read(tmp_path):
    p = epub(tmp_path/"a.epub", [("a.xhtml", LONG + "<p>a<br>b & c</p>"), ("b.xhtml", LONG)], [("Chapter 1", "a.xhtml"), ("Chapter 2", "b.xhtml")])
    intake.read_metadata(p)          # accepted at intake
    assert len(Epub(str(p)).chapters()) == 2


def test_a_short_numbered_chapter(tmp_path):
    b = Epub(str(epub(tmp_path/"a.epub", [("a.xhtml", LONG), ("b.xhtml", "<p>My mother is a fish.</p>"), ("c.xhtml", LONG)],
        [("Chapter 1", "a.xhtml"), ("Chapter 2", "b.xhtml"), ("Chapter 3", "c.xhtml")])))
    assert [c.key for c in b.chapters()] == [1, 2, 3]


class T(CachedTTS):
    n = 0
    def identity(self):
        return {}
    def _synthesize(self, t, c):
        self.n += 1
        return np.full(24000, .3, "float32"), 24000


def test_truncated_cache_wav_is_not_used(tmp_path):
    t = T(tmp_path); a, _ = t.synthesize("hi")
    f = next(tmp_path.glob("*.wav")); d = f.read_bytes(); f.write_bytes(d[:len(d)//4])
    b, _ = t.synthesize("hi")
    assert len(b) == len(a)


def test_empty_cache_wav(tmp_path):
    t = T(tmp_path); t.synthesize("hi")
    f = next(tmp_path.glob("*.wav")); f.write_bytes(b"")
    t.synthesize("hi")


def test_partial_stored_book_is_replaced(env):
    s, tmp = env
    e = make_epub(tmp/"b.epub", "B"); sha = intake.sha256_file(e)
    d = tmp/"data"/"books"; d.mkdir(parents=True); (d/f"{sha}.epub").write_bytes(e.read_bytes()[:50])
    j, _ = intake.submit(s, tmp/"data", e)
    assert intake.sha256_file(Path(j.epub_path)) == sha


def _sync_job(s, tmp, w):
    api = Api(s, w, tmp)
    data = make_epub(tmp/"c.epub", "Cut").read_bytes(); it = iter([data])
    return api, api.sync_create("c.epub", lambda n: next(it, b""), len(data))


def test_half_uploaded_sync_cant_be_retried(env):
    s, tmp = env
    w = wk.Worker(s, FakeBackend({}), tmp)
    api, j = _sync_job(s, tmp, w)
    one = iter([b"x"*10]); api.sync_audio(j.id, "1.mp3", 0, lambda n: next(one, b""), 10)
    with pytest.raises(ValueError): api.sync_audio(j.id, "2.mp3", 1, lambda n: b"", 10)
    assert job_view(s.get(j.id), None, None)["audio_complete"] is False
    with pytest.raises(intake.IntakeError): intake.retry(s, j.id)


def test_a_sync_can_be_cancelled_after_transcription(env, fake_sync):
    s, tmp = env
    w = wk.Worker(s, FakeBackend({}), tmp, poll=.01)
    api, j = _sync_job(s, tmp, w)
    a = iter([b"x"*10]); api.sync_audio(j.id, "1.mp3", 0, lambda n: next(a, b""), 10); api.sync_start(j.id)
    # the real sync_files never asks should_stop once the transcript is done
    real = fake_sync.sync_files
    def sf(*a, **k):
        r = real(*a, **k); api.cancel(j.id); return r
    fake_sync.sync_files = sf
    w.step()
    assert s.get(j.id).state == "cancelled" and not fake_sync.delivered


def test_voicestudio_dying_while_opening_book(env):
    s, tmp = env
    be = FakeBackend({1: ["x."]}); w = wk.Worker(s, be, tmp)
    def gone(job): be.up = False; raise ConnectionError("refused")
    be.open = gone
    j = s.create(checksum="k", title="B", state="waiting"); w.step()
    assert s.get(j.id).state == "waiting", s.get(j.id).error


def test_sync_eta_not_from_voicing_speed(env):
    s, _ = env
    j = s.create(checksum="k", title="B", kind="sync", state="processing", chars_total=1000)
    assert job_progress(j, 20.0)["estimated"]["seconds_left"] is None


def test_bad_title_doesnt_block_other_deliveries(env):
    s, tmp = env
    ib = Inbox(s, tmp/"data", tmp/"inbox")
    for t in ("Line one\n  Line two", "Good"):
        f = tmp/f"{t[:4].strip()}.epub"; f.write_bytes(b"x")
        s.create(checksum=t, title=t, state="completed", output_epub=str(f), finished_at=1.0)
    ib.deliver()
    assert (tmp/"inbox"/"Finished"/"Good (narrated).epub").exists()


def test_move_to_top_over_priority(env):
    s, tmp = env
    api = Api(s, wk.Worker(s, FakeBackend({}), tmp), tmp)
    s.create(checksum="a", title="A", state="waiting", priority=10)
    b = s.create(checksum="b", title="B", state="waiting")
    api.move(b.id, "top")
    assert s.next_waiting().id == b.id


def test_resume_keeps_published_chapters(env):
    s, tmp = env
    be = FakeBackend({i: [f"s{i}."] for i in range(1, 6)}); w = wk.Worker(s, be, tmp)
    j = s.create(checksum="k", title="B", filename="B.epub", state="waiting"); w.step()
    out = Path(s.get(j.id).output_epub); assert out.read_bytes() == b"epub:5"
    s.update(j.id, state="waiting"); seen = []
    o = be.write_epub
    def we(b, n, p): seen.append(out.read_bytes()); o(b, n, p)
    be.write_epub = we; w.step()
    assert min(seen) >= b"epub:5", seen


def test_two_services_cannot_share_the_port(env):
    from genqueue.server import serve
    s, tmp = env
    api = Api(s, wk.Worker(s, FakeBackend({}), tmp), tmp)
    a = serve(api, "127.0.0.1", 0)
    try:
        with pytest.raises(OSError):
            serve(api, "127.0.0.1", a.server_port).server_close()
    finally:
        a.server_close()


def test_sync_job_reports_when_its_audiobook_is_complete(env):
    s, tmp = env
    api, j = _sync_job(s, tmp, wk.Worker(s, FakeBackend({}), tmp))
    a = iter([b"x" * 10])
    api.sync_audio(j.id, "1.mp3", 0, lambda n: next(a, b""), 10)
    assert api.status()["jobs"][0]["audio_complete"] is False
    api.sync_start(j.id)
    assert api.status()["jobs"][0]["audio_complete"] is True
    s.update(j.id, state="cancelled")
    assert intake.retry(s, j.id).state == "waiting"


def test_sync_jobs_from_before_the_flag_are_judged_by_what_is_there(env):
    s, tmp = env
    audio = tmp / "audio"
    audio.mkdir()
    old = s.create(checksum="sync:1", title="Old", kind="sync", state="failed", audio_path=str(audio), attempts=1)
    row = json.loads(s._db.execute("SELECT data FROM jobs").fetchone()[0])
    for field in ("audio_complete", "chapters_published"):
        del row[field]
    s._db.execute("UPDATE jobs SET data = ?", (json.dumps(row),))
    assert not intake.audio_complete(s.get(old.id))       # ran, but with no audio
    (audio / "0000 a.mp3").write_bytes(b"x")
    assert intake.audio_complete(s.get(old.id))
    s.update(old.id, attempts=0)
    assert not intake.audio_complete(s.get(old.id))       # never started: may be cut off
    assert intake.audio_complete(s.create(checksum="v", title="Voiced"))


def test_cancel_waiting_leaves_uploads_alone(env):
    s, tmp = env
    api = Api(s, wk.Worker(s, FakeBackend({}), tmp), tmp)
    up = s.create(checksum="u", title="U", state="uploading")
    wait = s.create(checksum="w", title="W", state="waiting")
    assert api.cancel_pending() == 1
    assert s.get(up.id).state == "uploading" and s.get(wait.id).state == "cancelled"


def test_an_abandoned_sync_upload_fails_after_a_while(env, monkeypatch):
    s, tmp = env
    api, j = _sync_job(s, tmp, wk.Worker(s, FakeBackend({}), tmp))
    assert api.status()["jobs"][0]["state"] == "uploading"
    now = time.time()
    monkeypatch.setattr(server.time, "time", lambda: now + server.ABANDONED_SECONDS + 60)
    assert api.status()["jobs"][0]["state"] == "failed"


def test_a_folder_made_before_voice_markers_is_not_reused(env):
    s, tmp = env
    w = wk.Worker(s, FakeBackend({1: ["x."]}), tmp)
    old = tmp / "out" / "b"
    old.mkdir(parents=True)
    (old / "b.narrated.epub").write_bytes(b"finished")
    j = s.create(checksum="k", title="B", filename="B.epub", state="waiting")
    assert w._default_out(j) != old


def test_synced_books_with_one_title_are_both_delivered(tmp_path):
    from audiosync.sync import deliver
    out = tmp_path / "out"
    st = {"deliver": [out, tmp_path / "file" / "sub"]}
    (tmp_path / "file").write_text("not a folder")
    for k in ("a", "b", "a"):                  # the third is the first one synced again
        (tmp_path / k).mkdir(exist_ok=True)
        f = epub(tmp_path / k / "Saga (synced).epub", [(f"{k}.xhtml", LONG)])
        assert deliver(st, f, lambda m: None) == [str(tmp_path / "file" / "sub")]
    assert sorted(p.name for p in out.iterdir()) == ["Saga (2) (synced).epub", "Saga (synced).epub"]


def test_sync_with_a_prologue_and_cancel_between_chapters(tmp_path, monkeypatch):
    from audiosync import sync
    p = epub(tmp_path/"a.epub", [("p.xhtml", LONG.replace("road", "river")), ("c.xhtml", LONG)],
             [("Prologue", "p.xhtml"), ("Chapter 1", "c.xhtml")])
    words = [w for _ in range(80) for w in "The river went on and on".split()]
    words += [w for _ in range(80) for w in "The road went on and on".split()]
    # every word heard, one a second; repeated text has no unique 4-word runs
    monkeypatch.setattr(sync, "timeline", lambda *a: ([{"file": "x"}], float(len(words))))
    monkeypatch.setattr(sync, "transcribe", lambda *a, **k: [[w, i, i + 0.9] for i, w in enumerate(words)])
    monkeypatch.setattr(sync, "cut_mp3", lambda ff, pc, a, b, kbps, out, work: out.write_bytes(b"mp3"))
    st = {"ffmpeg": "", "mp3_kbps": 64}
    final, _ = sync.sync_files(st, p, tmp_path/"audio", tmp_path/"w", tmp_path/"o", lambda m: None)
    names = Epub(str(final)).zip.namelist()
    assert {"O/audio/ch01.mp3", "O/audio/ch01-2.mp3"} <= set(names)
    with pytest.raises(sync.SyncStopped):
        sync.sync_files(st, p, tmp_path/"audio", tmp_path/"w", tmp_path/"o2", lambda m: None, should_stop=lambda: True)
    assert not (tmp_path/"o2").exists()
