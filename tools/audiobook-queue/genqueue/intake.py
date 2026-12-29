"""Getting books into the queue, whatever brings them: the phone over HTTP
today, a shared folder later. Both call ``submit``; nothing here knows about
HTTP.

The same file (SHA-256) with the same voice profile is the same job: sending
it twice returns the job already there instead of voicing the book again.
"""
from __future__ import annotations

import hashlib
import os
import posixpath
import shutil
import threading
import zipfile
from pathlib import Path

from lxml import etree

from .store import FINISHED, Job, JobStore

OPF_NS = "http://www.idpf.org/2007/opf"
DC_NS = "http://purl.org/dc/elements/1.1/"


class IntakeError(ValueError):
    pass


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


# A chapter or cover bigger than this is skipped when reading metadata: the
# sizes come from the archive itself, so a crafted EPUB can't make intake
# inflate gigabytes into memory.
MAX_MEMBER_BYTES = 64 * 1024 * 1024


def _read_member(z: zipfile.ZipFile, name: str) -> bytes | None:
    """A member's bytes, or None if it is missing, damaged or too big."""
    try:
        info = z.getinfo(name)
        if info.file_size > MAX_MEMBER_BYTES:
            return None
        return z.read(info)
    except (KeyError, zipfile.BadZipFile, OSError, RuntimeError, NotImplementedError):
        return None


def read_metadata(epub: Path) -> dict:
    """Title, author and the cover image's bytes; raises IntakeError if this
    isn't a readable EPUB. The archive is closed on every path."""
    try:
        z = zipfile.ZipFile(epub)
    except Exception as e:  # zipfile.BadZipFile, OSError...
        raise IntakeError(f"Not a readable EPUB: {e}") from e
    with z:
        try:
            container = etree.fromstring(z.read("META-INF/container.xml"))
            rootfile = container.find(".//{urn:oasis:names:tc:opendocument:xmlns:container}rootfile")
            opf_path = rootfile.get("full-path")
            opf = etree.fromstring(z.read(opf_path))
        except Exception as e:  # KeyError, XMLSyntaxError, a missing rootfile...
            raise IntakeError(f"Not a readable EPUB: {e}") from e
        text = lambda tag: next((t.text.strip() for t in opf.iter(f"{{{DC_NS}}}{tag}") if t.text), "")
        base = posixpath.dirname(opf_path)
        member = lambda href: posixpath.normpath(posixpath.join(base, href))
        cover = None
        items = {it.get("id"): it for it in opf.iter(f"{{{OPF_NS}}}item")}
        cover_item = next((it for it in items.values() if "cover-image" in (it.get("properties") or "")), None)
        if cover_item is None:
            meta = next((m for m in opf.iter(f"{{{OPF_NS}}}meta") if m.get("name") == "cover"), None)
            cover_item = items.get(meta.get("content")) if meta is not None else None
        if (cover_item is not None and cover_item.get("href")
                and (cover_item.get("media-type") or "").startswith("image/")):
            data = _read_member(z, member(cover_item.get("href")))
            cover = (data, cover_item.get("media-type")) if data is not None else None
        # Text characters across the spine: a rough size for the time estimate.
        chars = 0
        for idref in (it.get("idref") for it in opf.iter(f"{{{OPF_NS}}}itemref")):
            item = items.get(idref)
            if item is None or not item.get("href"):
                continue
            data = _read_member(z, member(item.get("href")))
            if data is None:
                continue
            try:
                doc = etree.fromstring(data, etree.XMLParser(recover=True))
            except Exception:
                continue
            if doc is not None:
                chars += sum(len(t.strip()) for t in doc.itertext())
    return {"title": text("title"), "author": text("creator"), "cover": cover, "chars": chars}


def save_cover(cover: tuple[bytes, str] | None, folder: Path, name: str) -> str:
    """Store read_metadata's cover; returns its path ('' without one)."""
    if not cover:
        return ""
    data, media = cover
    ext = {"image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}.get(media, ".jpg")
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{name}{ext}"
    path.write_bytes(data)
    return str(path)


# Uploads run on parallel server threads (and the drop folder on its own).
# The duplicate check and the claim of a checksum must be one step, or two
# copies of a book sent at once both pass the check and become two jobs.
_submit_lock = threading.Lock()


def submit(store: JobStore, data_dir: Path, epub: Path, *, filename: str = "", profile: str = "",
           priority: int = 0, first_chapter: int = 1, out_dir: Path | None = None,
           job: Job | None = None) -> tuple[Job, bool]:
    """See _submit. One submission at a time (see _submit_lock)."""
    with _submit_lock:
        return _submit(store, data_dir, epub, filename=filename, profile=profile, priority=priority,
                       first_chapter=first_chapter, out_dir=out_dir, job=job)


def _submit(store: JobStore, data_dir: Path, epub: Path, *, filename: str = "", profile: str = "",
            priority: int = 0, first_chapter: int = 1, out_dir: Path | None = None,
            job: Job | None = None) -> tuple[Job, bool]:
    """Queue a book. Returns (job, created). ``epub`` is moved into the
    queue's own folder when new; a duplicate leaves it where it is.

    ``job`` is a job created earlier in the 'uploading' state (the phone's
    upload): it's filled in here instead of creating a new one.
    """
    checksum = sha256_file(epub)
    existing = store.find_by_checksum(checksum, profile)
    if existing and existing.id != (job.id if job else None):
        if job:
            store.update(job.id, state="cancelled", error="Duplicate of a book already queued",
                         hidden=True)
        if existing.hidden:
            existing = store.update(existing.id, hidden=False)
        if existing.state in {"failed", "cancelled"}:
            existing = retry(store, existing.id)
        return existing, False
    meta = read_metadata(epub)
    books = data_dir / "books"
    books.mkdir(parents=True, exist_ok=True)
    stored = books / f"{checksum}.epub"
    # A copy cut off earlier (crash, full disk) is replaced, not trusted.
    if not stored.exists() or sha256_file(stored) != checksum:
        if epub.parent == data_dir / "incoming":
            os.replace(epub, stored)
        else:
            part = stored.with_suffix(".part")
            shutil.copy(epub, part)
            os.replace(part, stored)
    cover_path = save_cover(meta["cover"], data_dir / "covers", checksum)
    fields = dict(checksum=checksum, title=meta["title"] or Path(filename or epub.name).stem,
                  author=meta["author"], filename=filename or epub.name, epub_path=str(stored),
                  cover_path=cover_path, profile=profile, priority=priority, chars_estimate=meta["chars"],
                  first_chapter=first_chapter, out_dir=str(out_dir) if out_dir else "")
    if job:
        job = store.update(job.id, **fields)
        job = store.update(job.id, state="uploaded") if job.state != "uploaded" else job
    else:
        job = store.create(state="uploaded", **fields)
    return store.update(job.id, state="waiting"), True


def revoice(store: JobStore, data_dir: Path, job_id: str, profile: str,
            priority: int = 0) -> tuple[Job, bool]:
    """Voice a book the PC already has in another voice: a new job from the
    stored copy of the original EPUB, nothing uploaded again. The same voice
    again returns the existing job (created False), as sending it would."""
    job = store.get(job_id)
    if job is None:
        raise KeyError(job_id)
    if not job.epub_path or not Path(job.epub_path).exists():
        raise IntakeError("The PC no longer has this book; send it again from the library")
    return submit(store, data_dir, Path(job.epub_path), filename=job.filename, profile=profile,
                  priority=priority, first_chapter=job.first_chapter)


def audio_complete(job: Job) -> bool:
    """Whether a sync job has all of its audiobook (always True for voicing)."""
    if job.kind != "sync":
        return True
    # A job from before the flag: one that ran had been started, which needs
    # every part. One that never ran may have been cut off while uploading.
    known = job.audio_complete if job.audio_complete is not None else job.attempts > 0
    folder = Path(job.audio_path) if job.audio_path else None
    return bool(known and folder and folder.is_dir() and any(folder.iterdir()))


def retry(store: JobStore, job_id: str, force: bool = False) -> Job:
    """Put a failed or cancelled job back in the queue. Sentences already
    voiced come from the cache, so nothing finished is voiced twice. A
    completed job only goes back with ``force``."""
    job = store.get(job_id)
    if job is None:
        raise KeyError(job_id)
    if job.state == "completed" and not force:
        raise IntakeError("Already completed; nothing to retry")
    if job.state not in FINISHED:
        raise IntakeError(f"Can't retry a job that is {job.state}")
    if not job.epub_path or not Path(job.epub_path).exists():
        raise IntakeError("This book never finished uploading; send it again from the library")
    if not audio_complete(job):
        raise IntakeError("The audiobook never finished uploading; combine it again")
    return store.update(job_id, state="waiting", error="", failed_chapters=[], hidden=False,
                        stage_note="Queued again")
