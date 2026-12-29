"""The queue's HTTP API for the phone (home Wi-Fi or Tailscale).

Every call but /api/health needs the pairing token, as
``Authorization: Bearer <token>`` (or ``?token=`` on GET, for images and
downloads). The PC is the authority: the phone only asks and displays.
"""
from __future__ import annotations

import json
import logging
import mimetypes
import os
import secrets
import sys
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

from . import intake
from .progress import RATE_KEY, job_progress, queue_summary
from .store import FINISHED, PENDING_LIKE, Job, JobStore, StateError
from .worker import VOICES_KEY, Settings, Worker

log = logging.getLogger(__name__)

# Files go out in pieces this size, so a download never holds a whole
# narrated EPUB (often hundreds of MB) in memory.
FILE_CHUNK = 1 << 20


def content_disposition(name: str) -> str:
    """An attachment header for any file name. HTTP headers are Latin-1, so a
    title with other characters (an em dash, CJK...) made send_header fail
    half way through the response; the RFC 6266 filename* form carries it."""
    plain = name.encode("ascii", "replace").decode("ascii").replace("?", "_").replace('"', "'")
    return f"attachment; filename=\"{plain}\"; filename*=UTF-8''{quote(name, safe='')}"

VERSION = "1"
MAX_UPLOAD = 300 * 1024 * 1024
# One audio file of a bought audiobook (a whole-book .m4b runs to ~1-2 GB).
MAX_AUDIO_UPLOAD = 8 * 1024 * 1024 * 1024
AUDIO_EXTS = {".m4b", ".m4a", ".mp3", ".aac", ".ogg", ".opus", ".flac", ".wav"}
PRIVATE = {"epub_path", "cover_path", "out_dir", "output_epub", "fresh_chars", "fresh_seconds", "audio_path",
           "chapters_published"}


STALL_SECONDS = 120
# A sync upload with nothing arriving for this long, between files too (the
# phone may be copying a big one out of its storage), was abandoned.
ABANDONED_SECONDS = 30 * 60
STALLED = "The upload stopped: the phone sent nothing for 2 minutes. Keep Readalong open, or try again."


def _read(read_body, n: int) -> bytes:
    try:
        chunk = read_body(n)
    except (TimeoutError, OSError) as e:
        raise ValueError(STALLED) from e
    if not chunk:
        raise ValueError("Upload cut off")
    return chunk


def _receive(path: Path, read_body, length: int, on_progress=None, every: float = 2.0) -> None:
    """Stream a request body to disk in 1 MB pieces (never all in memory).
    on_progress(received, length) is called every few seconds and at the end."""
    tmp = path.with_name(path.name + ".part")
    remaining = length
    last = time.monotonic()
    try:
        with open(tmp, "wb") as f:
            while remaining:
                chunk = _read(read_body, min(remaining, 1 << 20))
                f.write(chunk)
                remaining -= len(chunk)
                if on_progress and (not remaining or time.monotonic() - last >= every):
                    last = time.monotonic()
                    on_progress(length - remaining, length)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def get_token(store: JobStore) -> str:
    token = store.get_value("token")
    if not token:
        token = secrets.token_urlsafe(18)
        store.set_value("token", token)
    return token


def job_view(job: Job, rate: float | None, position: int | None) -> dict:
    d = {k: v for k, v in job.to_dict().items() if k not in PRIVATE}
    d["has_cover"] = bool(job.cover_path)
    d["has_output"] = bool(job.output_epub) and Path(job.output_epub).exists()
    d["audio_complete"] = intake.audio_complete(job)  # False: Retry can't work
    d["queue_position"] = position
    d["progress"] = job_progress(job, rate)
    return d


class Api:
    """Everything the handler does, apart from HTTP, so tests can call it."""

    def __init__(self, store: JobStore, worker: Worker, data_dir: Path, backend=None):
        self.store, self.worker, self.data_dir, self.backend = store, worker, Path(data_dir), backend

    def _fail_abandoned(self) -> None:
        for job in self.store.all():
            if (job.kind == "sync" and job.state == "uploading"
                    and time.time() - job.updated_at > ABANDONED_SECONDS):
                try:
                    self.store.update(job.id, state="failed", stage_note="",
                                      error="The upload stopped before the whole audiobook arrived. Try again.")
                except StateError:
                    pass  # started or cancelled this very moment

    def status(self) -> dict:
        self._fail_abandoned()
        jobs = self.store.all(include_hidden=False)
        rate = self.store.get_value(RATE_KEY)
        waiting = [j for j in jobs if j.state in PENDING_LIKE]
        pos = {j.id: i + 1 for i, j in enumerate(waiting)}
        return {
            "version": VERSION,
            "time": time.time(),
            "paused": self.worker.paused,
            "gate": self.worker.gate_reason,
            "current": self.worker.current,
            "summary": queue_summary(jobs, rate),
            "jobs": [job_view(j, rate, pos.get(j.id)) for j in jobs],
            "settings": Settings.load(self.store).__dict__,
        }

    def profiles(self) -> list[dict]:
        """VoiceStudio's voices, or the last list seen while it's closed (it
        only runs while a book is being voiced)."""
        if not self.backend:
            return []
        try:
            voices = self.backend.profiles()
        except OSError:  # requests' ConnectionError/Timeout are OSErrors
            voices = self.store.get_value(VOICES_KEY)
            if voices is None:
                raise
            return voices
        self.store.set_value(VOICES_KEY, voices)
        return voices

    def job(self, job_id: str) -> Job:
        job = self.store.get(job_id)
        if job is None:
            raise KeyError(job_id)
        return job

    def cancel(self, job_id: str) -> Job:
        job = self.job(job_id)
        if job.state in FINISHED:
            return job
        if job.id == self.worker.current:
            self.worker.cancel(job.id)
            return job
        return self.store.update(job.id, state="cancelled", stage_note="")

    def cancel_pending(self) -> int:
        n = 0
        for job in self.store.all(include_hidden=False):
            # Not the ones still arriving from the phone.
            if job.state in {"waiting", "paused"} and job.id != self.worker.current:
                self.store.update(job.id, state="cancelled", stage_note="")
                n += 1
        return n

    def clear_finished(self) -> int:
        """Hide finished jobs from the list; their audiobooks stay on disk."""
        n = 0
        for job in self.store.all(include_hidden=False):
            if job.state in FINISHED:
                self.store.update(job.id, hidden=True)
                n += 1
        return n

    def reorder(self, ids: list[str]) -> None:
        """Pending jobs in this order (ids not listed keep their place after)."""
        known = {j.id: j for j in self.store.all()}
        for i, job_id in enumerate(ids):
            if job_id in known and known[job_id].state in PENDING_LIKE:
                self.store.update(job_id, position=float(i + 1))
        rest = [j for j in self.store.all() if j.id not in ids]
        for i, j in enumerate(rest):
            self.store.update(j.id, position=float(len(ids) + i + 1))

    def move(self, job_id: str, to: str) -> None:
        pending = [j for j in self.store.all(include_hidden=False) if j.state in PENDING_LIKE]
        ids = [j.id for j in pending if j.id != job_id]
        if job_id not in {j.id for j in pending}:
            raise StateError("Only queued books can be moved")
        idx = {"top": 0, "bottom": len(ids)}.get(to)
        if idx is None:
            cur = [j.id for j in pending].index(job_id)
            idx = max(0, cur - 1) if to == "up" else min(len(ids), cur + 1)
        ids.insert(idx, job_id)
        # Priority sorts before position, so the book takes on its new
        # neighbours' where its own would pull it away again.
        prio = {j.id: j.priority for j in pending}
        mine = prio[job_id]
        if idx + 1 < len(ids):
            mine = max(mine, prio[ids[idx + 1]])
        if idx > 0:
            mine = min(mine, prio[ids[idx - 1]])
        if mine != prio[job_id]:
            self.store.update(job_id, priority=mine)
        self.reorder(ids)

    def upload(self, filename: str, profile: str, priority: int, first_chapter: int,
               read_body, length: int) -> tuple[Job, bool]:
        if length <= 0 or length > MAX_UPLOAD:
            raise ValueError("Book missing or larger than 300 MB")
        job = self.store.create(checksum=f"upload:{secrets.token_hex(6)}", title=Path(filename).stem,
                                filename=filename, profile=profile, priority=priority, state="uploading")
        incoming = self.data_dir / "incoming"
        incoming.mkdir(parents=True, exist_ok=True)
        tmp = incoming / f"{job.id}.epub"
        try:
            _receive(tmp, read_body, length)
            self.store.update(job.id, state="uploaded")
            result = intake.submit(self.store, self.data_dir, tmp, filename=filename, profile=profile,
                                   priority=priority, first_chapter=first_chapter, job=self.job(job.id))
        except Exception as e:
            cur = self.store.get(job.id)
            if cur and cur.state not in FINISHED:
                self.store.update(job.id, state="failed", error=str(e)[:300])
            raise
        finally:
            if tmp.exists():
                tmp.unlink()
        self.worker.nudge()
        return result

    # --- sync a bought audiobook to its book --------------------------------
    # Three calls, so a big audiobook travels as a plain streamed body and
    # one in several parts (mp3 per chapter) needs no multipart encoding:
    #   POST /api/sync                 the EPUB    -> job (uploading)
    #   POST /api/jobs/<id>/audio      each audio file, X-Part = 0, 1, ...
    #   POST /api/jobs/<id>/start      -> waiting; the worker syncs it
    def sync_create(self, filename: str, read_body, length: int) -> Job:
        if length <= 0 or length > MAX_UPLOAD:
            raise ValueError("Book missing or larger than 300 MB")
        job = self.store.create(checksum=f"upload:{secrets.token_hex(6)}", title=Path(filename).stem,
                                filename=filename, kind="sync", state="uploading", audio_complete=False,
                                stage_note="Receiving the book")
        home = self.data_dir / "sync" / job.id
        try:
            home.mkdir(parents=True, exist_ok=True)
            epub = home / "book.epub"
            _receive(epub, read_body, length)
            meta = intake.read_metadata(epub)
            return self.store.update(
                job.id, checksum=f"sync:{intake.sha256_file(epub)}", epub_path=str(epub),
                audio_path=str(home / "audio"), cover_path=intake.save_cover(meta["cover"], home, "cover"),
                author=meta["author"],
                title=meta["title"] or Path(filename).stem, stage_note="Receiving the audiobook")
        except Exception as e:
            self.store.update(job.id, state="failed", stage_note="", error=str(e)[:300])
            raise

    def sync_audio(self, job_id: str, filename: str, part: int, read_body, length: int) -> Job:
        job = self.job(job_id)
        if job.kind != "sync" or job.state != "uploading":
            raise StateError("This job isn't waiting for its audiobook")
        ext = Path(filename).suffix.lower()
        if ext not in AUDIO_EXTS:
            raise ValueError(f"Not an audiobook file: {filename} (m4b, m4a, mp3, ...)")
        if length <= 0 or length > MAX_AUDIO_UPLOAD:
            raise ValueError("Audio file missing or larger than 8 GB")
        folder = Path(job.audio_path)
        folder.mkdir(parents=True, exist_ok=True)
        safe = "".join(c if c.isalnum() or c in " ._-()" else "_" for c in Path(filename).stem)[:80]
        try:
            # The part number leads, so the parts sort in the order sent.
            # The note shows on the phone even if the app was closed meanwhile.
            which = f"part {part + 1}" if part else "the audiobook"

            def note(got: int, total: int) -> None:
                self.store.update(job.id, stage_note=(
                    f"PC is receiving {which}: {got / 1e6:,.0f} of {total / 1e6:,.0f} MB" if got < total
                    else f"PC received {which} ({total / 1e6:,.0f} MB)"))

            note(0, length)
            _receive(folder / f"{part:04d} {safe}{ext}", read_body, length, note)
        except Exception as e:
            self.store.update(job.id, state="failed", stage_note="", error=str(e)[:300])
            raise
        return self.job(job.id)

    def sync_start(self, job_id: str) -> Job:
        job = self.job(job_id)
        if job.kind != "sync":
            raise StateError("Not a sync job")
        folder = Path(job.audio_path)
        if not folder.is_dir() or not any(f.suffix.lower() in AUDIO_EXTS for f in folder.iterdir()):
            raise StateError("The audiobook hasn't arrived yet")
        self.store.update(job.id, state="uploaded", stage_note="", audio_complete=True)
        job = self.store.update(job.id, state="waiting")
        self.worker.nudge()
        return job

    def update_settings(self, changes: dict) -> dict:
        s = Settings.load(self.store)
        for k, v in changes.items():
            if k not in Settings.__dataclass_fields__:
                raise KeyError(k)
            if k == "max_concurrent":
                v = max(1, int(v))
            if k == "priority" and v not in {"low", "below_normal", "normal"}:
                raise ValueError("priority: low, below_normal or normal")
            if k == "windows":
                from .system import parse_window
                for w in v or []:
                    parse_window(w)
            setattr(s, k, v)
        s.save(self.store)
        self.worker.nudge()
        return s.__dict__


def make_handler(api: Api, token: str):
    class Handler(BaseHTTPRequestHandler):
        server_version = "ReadalongQueue/" + VERSION
        # A phone that stops sending mid-upload (the app put away, the
        # network gone) fails the upload after this long instead of holding
        # the job and the connection forever.
        timeout = STALL_SECONDS

        def log_message(self, fmt, *args):  # quiet; errors still go to stderr
            pass

        # --- plumbing ------------------------------------------------------
        def _cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers",
                             "Authorization, Content-Type, X-Filename, X-Profile, X-Priority, X-First-Chapter, X-Part")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")

        def _send(self, status: int, body: dict | list | None = None):
            data = json.dumps(body if body is not None else {}).encode()
            self.send_response(status)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _file(self, path: Path, ctype: str | None = None, name: str | None = None):
            """Send a file in bounded chunks: a narrated EPUB can be hundreds of
            MB, and several phones may download at once. Errors before the
            headers go out are ordinary JSON errors; after that, the only
            safe move is to drop the connection (never a second response)."""
            try:
                f = path.open("rb")
                size = os.fstat(f.fileno()).st_size
            except OSError:
                return self._send(404, {"error": "File not found"})
            with f:
                self.send_response(200)
                self._cors()
                self.send_header("Content-Type",
                                 ctype or mimetypes.guess_type(path.name)[0] or "application/octet-stream")
                self.send_header("Content-Length", str(size))
                if name:
                    self.send_header("Content-Disposition", content_disposition(name))
                self.end_headers()
                remaining = size
                try:
                    while remaining > 0:
                        chunk = f.read(min(FILE_CHUNK, remaining))
                        if not chunk:
                            break  # the file shrank: the short body tells the client
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    remaining = remaining or 1  # the phone went away
                except OSError as e:
                    log.warning("reading %s failed mid-download: %s", path.name, e)
                    remaining = remaining or 1
                if remaining:
                    self.close_connection = True

        def _authorized(self, query: dict) -> bool:
            auth = self.headers.get("Authorization", "")
            given = auth[7:] if auth.startswith("Bearer ") else ""
            if not given and self.command == "GET":
                given = (query.get("token") or [""])[0]
            return secrets.compare_digest(given, token)

        def _json(self) -> dict:
            n = int(self.headers.get("Content-Length") or 0)
            return json.loads(self.rfile.read(n) or b"{}") if n else {}

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.end_headers()

        def do_GET(self):
            self._route("GET")

        def do_POST(self):
            self._route("POST")

        def do_PUT(self):
            self._route("PUT")

        def _route(self, method: str):
            url = urlparse(self.path)
            query = parse_qs(url.query)
            parts = [p for p in url.path.split("/") if p]
            try:
                if parts == ["api", "health"]:
                    return self._send(200, {"ok": True, "app": "readalong-queue", "version": VERSION,
                                            "voicestudio": api.worker.backend.ping()})
                if not self._authorized(query):
                    return self._send(401, {"error": "Pairing code missing or wrong"})
                return self._dispatch(method, parts, query)
            except KeyError as e:
                return self._send(404, {"error": f"Not found: {e}"})
            except (StateError, intake.IntakeError, ValueError) as e:
                return self._send(409 if isinstance(e, StateError) else 400, {"error": str(e)})
            except Exception as e:  # report, don't hang the phone
                return self._send(500, {"error": str(e)})

        def _dispatch(self, method, parts, query):
            if method == "GET" and parts == ["api", "status"]:
                return self._send(200, api.status())
            if method == "GET" and parts == ["api", "profiles"]:
                try:
                    return self._send(200, {"profiles": api.profiles()})
                except OSError as e:  # requests' ConnectionError/Timeout are OSErrors
                    return self._send(503, {"error": "VoiceStudio isn't running on the PC. Books can "
                                                     "still be queued with the default voice.",
                                            "detail": str(e)[:200]})
            if method == "GET" and parts[:2] == ["api", "profiles"] and len(parts) == 4 and parts[3] == "audio":
                data, ctype = api.backend.profile_audio(parts[2])
                self.send_response(200)
                self._cors()
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                return self.wfile.write(data)
            if method == "GET" and parts == ["api", "lookup"]:
                sha = (query.get("sha256") or [""])[0]
                profile = (query.get("profile") or [""])[0]
                job = api.store.find_by_checksum(sha, profile) if sha else None
                # A job removed from the list comes back when the book is sent
                # again, so the phone can import its audiobook.
                if job and job.hidden:
                    job = api.store.update(job.id, hidden=False)
                return self._send(200, {"job": job_view(job, None, None) if job else None})
            if method == "POST" and parts == ["api", "jobs"]:
                h = self.headers
                job, created = api.upload(
                    filename=unquote(h.get("X-Filename") or "book.epub"),
                    profile=unquote(h.get("X-Profile") or ""),
                    priority=int(h.get("X-Priority") or 0), first_chapter=int(h.get("X-First-Chapter") or 1),
                    read_body=self.rfile.read, length=int(h.get("Content-Length") or 0))
                return self._send(201 if created else 200, {"job": job_view(job, None, None), "created": created})
            if method == "POST" and parts == ["api", "sync"]:
                job = api.sync_create(unquote(self.headers.get("X-Filename") or "book.epub"),
                                      read_body=self.rfile.read,
                                      length=int(self.headers.get("Content-Length") or 0))
                return self._send(201, {"job": job_view(job, None, None)})
            if method == "POST" and parts[:2] == ["api", "jobs"] and len(parts) == 4 and parts[3] == "audio":
                job = api.sync_audio(parts[2], unquote(self.headers.get("X-Filename") or "audio.m4b"),
                                     int(self.headers.get("X-Part") or 0), read_body=self.rfile.read,
                                     length=int(self.headers.get("Content-Length") or 0))
                return self._send(200, {"job": job_view(job, None, None)})
            if method == "POST" and parts[:2] == ["api", "jobs"] and len(parts) == 4 and parts[3] == "start":
                job = api.sync_start(parts[2])
                return self._send(200, {**api.status(), "job": job_view(job, None, None)})
            if method == "POST" and parts == ["api", "jobs", "reorder"]:
                api.reorder(list(self._json().get("ids", [])))
                return self._send(200, api.status())
            if parts[:2] == ["api", "jobs"] and len(parts) >= 3:
                job = api.job(parts[2])
                action = parts[3] if len(parts) > 3 else ""
                if method == "GET" and action == "":
                    return self._send(200, {"job": job_view(job, api.store.get_value(RATE_KEY), None)})
                if method == "GET" and action == "cover" and job.cover_path:
                    return self._file(Path(job.cover_path))
                if method == "GET" and action == "download":
                    if not job.output_epub or not Path(job.output_epub).exists():
                        raise KeyError("no audiobook yet")
                    return self._file(Path(job.output_epub), "application/epub+zip",
                                      Path(job.output_epub).name)
                if method == "POST":
                    body = self._json()
                    if action == "cancel":
                        job = api.cancel(job.id)
                    elif action == "retry":
                        job = intake.retry(api.store, job.id, force=bool(body.get("force")))
                        api.worker.nudge()
                    elif action == "priority":
                        job = api.store.update(job.id, priority=int(body.get("priority", 0)))
                    elif action == "move":
                        api.move(job.id, str(body.get("to", "top")))
                    elif action == "revoice":
                        new, created = intake.revoice(api.store, api.data_dir, job.id,
                                                      str(body.get("profile") or ""),
                                                      int(body.get("priority") or 0))
                        api.worker.nudge()
                        return self._send(201 if created else 200, {
                            **api.status(), "job": job_view(new, None, None), "created": created})
                    elif action == "hide":
                        if job.state not in FINISHED:
                            raise StateError("Only finished books can be removed from the list")
                        job = api.store.update(job.id, hidden=True)
                    else:
                        raise KeyError(action)
                    return self._send(200, api.status())
            if method == "POST" and parts[:2] == ["api", "queue"] and len(parts) == 3:
                {"pause": api.worker.pause, "resume": api.worker.resume,
                 "cancel-pending": api.cancel_pending, "clear-finished": api.clear_finished}[parts[2]]()
                return self._send(200, api.status())
            if parts == ["api", "settings"]:
                if method == "PUT":
                    return self._send(200, {"settings": api.update_settings(self._json())})
                return self._send(200, {"settings": Settings.load(api.store).__dict__})
            raise KeyError("/".join(parts))

    return Handler


class QueueServer(ThreadingHTTPServer):
    # On Windows this option lets a second service share the port with the first.
    allow_reuse_address = sys.platform != "win32"


def serve(api: Api, host: str, port: int) -> ThreadingHTTPServer:
    httpd = QueueServer((host, port), make_handler(api, get_token(api.store)))
    httpd.daemon_threads = True
    return httpd
