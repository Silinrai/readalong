"""Regression tests for the QA remediation: streamed downloads, EPUB archives
always closed, and duplicate-safe submissions (docs/QA-REMEDIATION-REPORT.md)."""
from __future__ import annotations

import hashlib
import http.client
import socket
import threading
import time
import tracemalloc
import urllib.parse
import zipfile
from pathlib import Path

import pytest

from test_genqueue import FakeBackend, book, make_epub, queued  # noqa: F401 (fixtures below)

from genqueue import intake
from genqueue.server import Api, content_disposition, get_token, serve
from genqueue.store import JobStore
from genqueue.worker import Worker


@pytest.fixture
def env(tmp_path):
    store = JobStore(tmp_path / "q.db")
    yield store, tmp_path
    store.close()


@pytest.fixture
def server(env):
    store, tmp = env
    w = Worker(store, FakeBackend(book(1, 2)), tmp, poll=0.01)
    api = Api(store, w, tmp)
    httpd = serve(api, "127.0.0.1", 0)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield store, tmp, httpd.server_address[1], get_token(store)
    httpd.shutdown()


def _get(port: int, token: str, path: str):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    conn.request("GET", path, headers={"Authorization": f"Bearer {token}"})
    return conn, conn.getresponse()


def _finished_job(store, tmp, data: bytes, name="Book.narrated.epub", title="Book"):
    job, _ = queued(store, tmp, title)
    out = tmp / name
    out.write_bytes(data)
    store.update(job.id, state="importing")
    store.update(job.id, state="processing")
    return store.update(job.id, state="completed", output_epub=str(out))


def _read_all(resp, chunk=1 << 16) -> tuple[int, str]:
    h, n = hashlib.sha256(), 0
    while True:
        block = resp.read(chunk)
        if not block:
            return n, h.hexdigest()
        h.update(block)
        n += len(block)


# --- Issue 1: streamed downloads --------------------------------------------------

def test_small_cover_downloads_with_its_type(server):
    store, tmp, port, token = server
    job, _ = queued(store, tmp, "Covered")
    conn, resp = _get(port, token, f"/api/jobs/{job.id}/cover")
    body = resp.read()
    assert resp.status == 200
    assert resp.getheader("Content-Type") == "image/jpeg"
    assert body == Path(job.cover_path).read_bytes()
    assert int(resp.getheader("Content-Length")) == len(body)
    conn.close()


def test_large_audiobook_streams_byte_identical_with_headers(server):
    store, tmp, port, token = server
    data = bytes(range(256)) * (24 * 1024 * 4)  # 24 MB
    job = _finished_job(store, tmp, data, name="Dune — Part 1.narrated.epub")
    conn, resp = _get(port, token, f"/api/jobs/{job.id}/download")
    assert resp.status == 200
    assert resp.getheader("Content-Type") == "application/epub+zip"
    assert int(resp.getheader("Content-Length")) == len(data)
    disposition = resp.getheader("Content-Disposition")
    assert 'filename="Dune _ Part 1.narrated.epub"' in disposition
    assert "filename*=UTF-8''" + urllib.parse.quote("Dune — Part 1.narrated.epub", safe="") in disposition
    n, digest = _read_all(resp)
    assert n == len(data) and digest == hashlib.sha256(data).hexdigest()
    conn.close()


def test_download_never_reads_the_whole_file(server, monkeypatch):
    store, tmp, port, token = server
    job = _finished_job(store, tmp, b"x" * 300_000)

    def forbidden(self):
        raise AssertionError("read_bytes on a download")

    monkeypatch.setattr(Path, "read_bytes", forbidden)
    conn, resp = _get(port, token, f"/api/jobs/{job.id}/download")
    assert resp.status == 200 and len(resp.read()) == 300_000
    conn.close()


def test_download_memory_stays_bounded(server):
    store, tmp, port, token = server
    size = 40 * 1024 * 1024
    job = _finished_job(store, tmp, b"\0" * size)
    tracemalloc.start()
    try:
        conn, resp = _get(port, token, f"/api/jobs/{job.id}/download")
        n, _ = _read_all(resp)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    conn.close()
    assert n == size
    # Buffering the file would peak above its 40 MB size.
    assert peak < 8 * 1024 * 1024, peak


def test_a_phone_that_hangs_up_mid_download_doesnt_break_the_server(server):
    store, tmp, port, token = server
    job = _finished_job(store, tmp, b"y" * (16 * 1024 * 1024))
    s = socket.create_connection(("127.0.0.1", port))
    s.sendall(f"GET /api/jobs/{job.id}/download HTTP/1.1\r\nHost: x\r\n"
              f"Authorization: Bearer {token}\r\n\r\n".encode())
    s.recv(4096)
    s.close()  # gone after the first bytes
    time.sleep(0.3)
    conn, resp = _get(port, token, "/api/status")
    assert resp.status == 200
    conn.close()


def test_a_missing_file_is_a_404_not_a_crash(server):
    store, tmp, port, token = server
    job, _ = queued(store, tmp, "Gone")
    Path(job.cover_path).unlink()
    conn, resp = _get(port, token, f"/api/jobs/{job.id}/cover")
    assert resp.status == 404
    resp.read()
    conn.close()


def test_content_disposition_keeps_ascii_names_as_they_were():
    assert content_disposition("Book.narrated.epub").startswith('attachment; filename="Book.narrated.epub"')


# --- Issue 2: EPUB archives always closed -----------------------------------------

@pytest.fixture
def opened(monkeypatch):
    """Every ZipFile intake opens, to check each one was closed."""
    seen: list[zipfile.ZipFile] = []
    real = zipfile.ZipFile

    class Tracking(real):
        def __init__(self, *a, **kw):
            super().__init__(*a, **kw)
            seen.append(self)

    monkeypatch.setattr(intake.zipfile, "ZipFile", Tracking)
    return seen


def _zip(path: Path, members: dict[str, bytes | str]) -> Path:
    with zipfile.ZipFile(path, "w") as z:
        for name, data in members.items():
            z.writestr(name, data)
    return path


CONTAINER = ('<?xml version="1.0"?><container version="1.0" '
             'xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
             '<rootfile full-path="OEBPS/content.opf"/></rootfiles></container>')


def _opf(meta: str = "", manifest: str = "", spine: str = "") -> str:
    return ('<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0">'
            f'<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">{meta}</metadata>'
            f'<manifest>{manifest}</manifest><spine>{spine}</spine></package>')


def test_valid_epub_metadata_and_archive_closed(tmp_path, opened):
    epub = make_epub(tmp_path / "ok.epub", "Title", extra="x")
    meta = intake.read_metadata(epub)
    assert meta["title"] == "Title" and meta["author"] == "Someone"
    assert meta["cover"][1] == "image/jpeg"
    assert opened and all(z.fp is None for z in opened)


@pytest.mark.parametrize("members", [
    {"mimetype": "application/epub+zip"},                                   # no container.xml
    {"META-INF/container.xml": CONTAINER},                                  # no OPF
    {"META-INF/container.xml": "<not xml"},                                 # broken container
    {"META-INF/container.xml": CONTAINER, "OEBPS/content.opf": "<oops"},    # broken OPF
    {"META-INF/container.xml": "<container/>"},                             # no rootfile
])
def test_unreadable_epubs_raise_and_close_the_archive(tmp_path, opened, members):
    epub = _zip(tmp_path / "bad.epub", members)
    with pytest.raises(intake.IntakeError):
        intake.read_metadata(epub)
    assert opened and all(z.fp is None for z in opened)
    epub.unlink()  # Windows refuses this while a handle is open


def test_not_a_zip_raises_intake_error(tmp_path):
    bad = tmp_path / "bad.epub"
    bad.write_bytes(b"not a zip")
    with pytest.raises(intake.IntakeError):
        intake.read_metadata(bad)


def test_missing_or_hrefless_cover_and_missing_chapters_are_tolerated(tmp_path, opened):
    epub = _zip(tmp_path / "c.epub", {
        "META-INF/container.xml": CONTAINER,
        "OEBPS/content.opf": _opf(
            meta='<dc:title>T</dc:title><meta name="cover" content="c"/>',
            manifest=('<item id="c" media-type="image/jpeg"/>'  # no href
                      '<item id="ch" href="missing.xhtml" media-type="application/xhtml+xml"/>'),
            spine='<itemref idref="ch"/>'),
    })
    meta = intake.read_metadata(epub)
    assert meta["title"] == "T" and meta["cover"] is None and meta["chars"] == 0
    assert all(z.fp is None for z in opened)


def test_repeated_reads_leave_nothing_open(tmp_path, opened):
    epub = make_epub(tmp_path / "r.epub", "Again")
    opened.clear()  # building the test book opened one too
    for _ in range(50):
        intake.read_metadata(epub)
    assert len(opened) == 50 and all(z.fp is None for z in opened)


# --- Issue 4: duplicates and retries ------------------------------------------------

def test_the_same_file_twice_is_one_job(env):
    store, tmp = env
    a, created_a = intake.submit(store, tmp, make_epub(tmp / "a.epub", "Same", extra="s"))
    b, created_b = intake.submit(store, tmp, make_epub(tmp / "b.epub", "Same", extra="s"))
    assert created_a and not created_b and a.id == b.id


def test_a_rebuilt_file_is_a_new_book_by_design(env):
    # Identity is the file's bytes: the phone re-sends the exact file from its
    # library, so a rebuild (new timestamps) is genuinely a different file.
    store, tmp = env
    a, _ = intake.submit(store, tmp, make_epub(tmp / "a.epub", "Same", extra="s"))
    b, created = intake.submit(store, tmp, make_epub(tmp / "b.epub", "Same", extra="s",
                                                     stamp=(2026, 2, 2, 0, 0, 0)))
    assert created and b.id != a.id


def test_a_failed_job_is_retried_safely(env):
    store, tmp = env
    job, _ = queued(store, tmp, "F")
    store.update(job.id, state="importing")
    store.update(job.id, state="failed", error="boom", failed_chapters=[2])
    again = intake.retry(store, job.id)
    assert again.state == "waiting" and again.error == "" and again.failed_chapters == []


def test_an_invalid_book_leaves_no_waiting_job(env):
    store, tmp = env
    bad = tmp / "bad.epub"
    bad.write_bytes(b"nope")
    with pytest.raises(intake.IntakeError):
        intake.submit(store, tmp, bad)
    assert [j for j in store.all() if j.state == "waiting"] == []


def test_two_copies_sent_at_once_become_one_job(env, monkeypatch):
    store, tmp = env
    real = intake.read_metadata

    def slow(epub):
        time.sleep(0.3)  # both uploads are past their duplicate check by now
        return real(epub)

    monkeypatch.setattr(intake, "read_metadata", slow)
    uploads = [store.create(checksum=f"upload:{i}", title="Up", state="uploading") for i in range(2)]
    for u in uploads:
        store.update(u.id, state="uploaded")
    files = [make_epub(tmp / f"copy{i}.epub", "Twin", extra="t") for i in range(2)]
    results: list = [None, None]

    def send(i):
        results[i] = intake.submit(store, tmp, files[i], job=store.get(uploads[i].id))

    threads = [threading.Thread(target=send, args=(i,)) for i in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(created for _, created in results) == [False, True]
    live = [j for j in store.all(include_hidden=False) if j.state == "waiting"]
    assert len(live) == 1


# --- Voice Again: a finished book in another voice --------------------------------

def test_revoice_makes_a_new_job_from_the_stored_book(env):
    store, tmp = env
    first, _ = intake.submit(store, tmp, make_epub(tmp / "a.epub", "Revoiced", extra="r"),
                             profile="Alice")
    again, created = intake.revoice(store, tmp, first.id, "Bob", priority=5)
    assert created and again.id != first.id
    assert again.profile == "Bob" and again.priority == 5 and again.state == "waiting"
    assert again.checksum == first.checksum and again.title == first.title
    # The same voice again is the job already there, not a duplicate.
    same, created_same = intake.revoice(store, tmp, first.id, "Bob")
    assert not created_same and same.id == again.id


def test_revoice_needs_the_stored_book(env):
    store, tmp = env
    first, _ = intake.submit(store, tmp, make_epub(tmp / "a.epub", "Gone", extra="g"))
    Path(first.epub_path).unlink()
    with pytest.raises(intake.IntakeError, match="send it again"):
        intake.revoice(store, tmp, first.id, "Bob")


def test_revoice_over_http(server):
    store, tmp, port, token = server
    job, _ = queued(store, tmp, "Http")
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    conn.request("POST", f"/api/jobs/{job.id}/revoice", body=b'{"profile": "Bob"}',
                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    resp = conn.getresponse()
    import json
    body = json.loads(resp.read())
    assert resp.status == 201 and body["created"] and body["job"]["profile"] == "Bob"
    assert {j["id"] for j in body["jobs"]} >= {job.id, body["job"]["id"]}
    conn.close()


# --- Early import: the audiobook so far can be downloaded while voicing -----------

def test_saving_the_next_chapter_waits_for_a_download_in_progress(tmp_path, monkeypatch):
    from genqueue import worker as gw
    dest = tmp_path / "book.narrated.epub"
    dest.write_bytes(b"old")
    tmp = tmp_path / "book.narrated.tmp"
    tmp.write_bytes(b"new")
    real = Path.replace
    calls = {"n": 0}

    def busy_twice(self, target):
        calls["n"] += 1
        if calls["n"] <= 2:
            raise PermissionError("in use by a download")
        return real(self, target)

    monkeypatch.setattr(Path, "replace", busy_twice)
    monkeypatch.setattr(gw.time, "sleep", lambda s: None)
    gw.publish(tmp, dest)
    assert dest.read_bytes() == b"new" and calls["n"] == 3


def test_saving_gives_up_after_the_wait(tmp_path, monkeypatch):
    from genqueue import worker as gw
    tmp = tmp_path / "a.tmp"
    tmp.write_bytes(b"x")
    monkeypatch.setattr(Path, "replace", lambda self, t: (_ for _ in ()).throw(PermissionError("busy")))
    with pytest.raises(PermissionError):
        gw.publish(tmp, tmp_path / "a.epub", wait_s=0.01)


def test_a_book_being_voiced_can_be_downloaded_so_far(server):
    store, tmp, port, token = server
    job, _ = queued(store, tmp, "Partial")
    out = tmp / "Partial.narrated.epub"
    out.write_bytes(b"first chapters")
    store.update(job.id, state="importing")
    store.update(job.id, state="processing", chapters_total=40, chapters_done=10, output_epub=str(out))
    conn, resp = _get(port, token, f"/api/jobs/{job.id}/download")
    assert resp.status == 200 and resp.read() == b"first chapters"
    conn.close()
