# Audiobook queue (PC side)

Turns EPUBs into narrated EPUBs with VoiceStudio, one
book after another, while the Readalong app on your phone sends books,
watches the progress and imports the finished audiobooks.

How it works: each sentence of the book is voiced by VoiceStudio, trimmed and
joined into one MP3 per chapter, and the start and end of every sentence is
recorded. The result is your EPUB with an EPUB 3 Media Overlay (SMIL files
plus the audio), so Readalong highlights each sentence as it's spoken. It
works offline once it's on the phone.

## 1. What you need

- Windows PC with an NVIDIA GPU (8 GB is enough for OmniVoice).
- **VoiceStudio** running locally on port 3900, with a TTS engine installed
  (OmniVoice is the default here) and a voice profile: record or import a
  10–30 s clip of the voice in VoiceStudio and save it as a profile.
- **Python 3.12.**
- **Tailscale** on the PC and on the phone, signed in to the same tailnet,
  to reach the PC from the phone (at home or away).

## 2. Install

```powershell
cd tools\audiobook-queue
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
copy config.example.toml config.toml
```

In `config.toml`, set `profile_name` to your VoiceStudio profile's name.
`engine`, pauses between sentences and MP3 quality are in the same file.

Check it with one chapter of any EPUB:

```powershell
.venv\Scripts\python.exe render_chapter.py my-book.epub --list
.venv\Scripts\python.exe render_chapter.py my-book.epub --chapter 1
```

Open `out\my-book\ch01.check.html` in a browser (serve `out\` over HTTP) to
hear it and watch the highlighting.

## 3. Run the queue

```powershell
.venv\Scripts\python.exe -m genqueue serve --host 127.0.0.1
.venv\Scripts\python.exe -m genqueue code      # the pairing code for the phone
.venv\Scripts\python.exe -m genqueue status    # what's running, % done, time left
```

Books can also be added from the PC:
`python -m genqueue submit book.epub --profile "My voice"`. Audiobooks are
written to `out\<book>\<book>.narrated.epub` as each chapter finishes. The
queue, the submitted books and covers live in `queue_data\`, and finished
sentences are cached in `cache\`, so a restart or a retry never voices the
same sentence twice.

### Keep it running on its own

The watchdog keeps voicing going with nobody at the PC. It's a Windows task
that runs at log on and every 10 minutes. It starts VoiceStudio if it's
closed, starts the queue if it doesn't answer, and puts back the Tailscale
forwarding below. It only ever starts things, never stops them. Install it
once:

```powershell
powershell -ExecutionPolicy Bypass -File genqueue\install-watchdog.ps1 -VoiceStudio "C:\path\to\VoiceStudio.exe"
```

Its log is `queue_data\watchdog.log`. The PC has to be on and signed in, so
turn off sleep while it's plugged in.

### Drop folder

Put an EPUB in `Audiobook Inbox\`, which is next to this file unless you set a
different `inbox` under `[queue]` in `config.toml`. Within about 30 s it's
queued with the default voice (`profile_name`), and the original moves to
`Added\`. A file that isn't a readable EPUB goes to `Problems\` with a note
saying why. Each finished audiobook is copied to `Finished\` as "<title>
(narrated).epub", and copied again if the book is re-voiced.

## Use your own audiobook (instead of a PC voice)

If you have a DRM-free recording of a book you also have as an EPUB (MP3, M4A,
FLAC and so on, one file per chapter), Readalong can use the recording as the
narration: an external tool listens to it and finds when each sentence is
spoken, and the result is packed like any narrated book, so the highlight
follows the human narrator. VoiceStudio isn't used.

Audible `.aax`/`.aaxc` files and other copy-protected audio can't be used: the
tool reads ordinary audio files only.

```powershell
.venv\Scripts\python.exe -m pip install -r requirements-align.txt   # stable-ts (Whisper); needs PyTorch
.venv\Scripts\python.exe align_book.py book.epub --list
.venv\Scripts\python.exe align_book.py book.epub --audio-dir "D:\Audiobooks\My Book"
```

- **One audio file per chapter**, matched to the EPUB's chapters in order (`--list`
  shows them). A single big file (an M4B of the whole book) has to be split by
  chapter first, for example with `m4b-tool split` or ffmpeg.
- Opening credits are an extra file: `--skip-files 1`. To cover only some
  chapters: `--chapter 3 4 5`. For exact control: `--pair 3=part3.mp3 4=part4.mp3`.
- Non-MP3 files are converted with **ffmpeg** (on your PATH). MP3 files are used as
  they are.
- The finished book is `out\<book>\<book>.aligned.epub`; open it in Readalong and
  press play. Each chapter also gets a `chNN.check.html` to hear the sync in a
  browser, and `chNN.timings.json` with an `alignment` section.
- **It warns when the audio and the text don't match** (abridged recording, a
  long intro or outro, a wrong file): look for lines starting with `!`.
  Finished chapters are cached, so a re-run only repeats what failed.
- Speed: the first run downloads the Whisper model. With an NVIDIA GPU a chapter
  takes a small fraction of its length; on a CPU expect closer to real time with
  the `small` model. Try `--model base` for speed or `--model medium` for accuracy.
- **Other aligners:** `[align] tool = "aeneas"` uses aeneas, and `"custom"` runs any
  command that writes an aeneas-style JSON sync map (see `aligners.py` for the
  few lines of contract). The aligner can live in its own Python: set
  `[align] python` to its `python.exe`.

## 4. Reach it from the phone (Tailscale)

The queue listens on this PC only. Tailscale forwards your tailnet to it, so
no firewall rule is needed and nothing is open on your network or the
internet:

```powershell
tailscale serve --bg --http 3910 http://127.0.0.1:3910
```

In Readalong: library menu > **Audiobook Queue**. The address is the PC's
name in the Tailscale app (its MagicDNS name, e.g. `my-pc`; port 3910 is
added for you; the raw 100.x address won't work, Tailscale serve routes by
name). Then enter the pairing code. Turn it off with
`tailscale serve --http=3910 off`.

## 5. Use it

- Select books in the library > **Audiobook**, choose the PC voice (preview
  it), pick Normal or First in Line, send.
- **Audiobook Queue** shows every book: position, chapter, % voiced (counted
  from the sentences actually voiced), time left (an estimate from the
  measured speed), and the overall progress weighted by book size.
- Pause or resume the queue, reorder, cancel one or all waiting books, retry
  failed ones, remove finished ones from the list (the audiobook stays).
- On the PC: processing hours (e.g. `22:00-07:00`), pause while the PC is in
  use, and lower priority for VoiceStudio.
- Finished audiobooks are imported into the library automatically while the
  app is open.

## Notes

- One book at a time: VoiceStudio runs one model on the GPU.
- If VoiceStudio stops answering, the book waits and resumes by itself; it
  isn't marked failed. A failed chapter is recorded and the book carries on;
  Retry voices only what's missing.
- **The voice clip:** use 8 to 20 s of clean speech made of whole sentences,
  with a short silence at the start and the end. The model carries on from
  where the clip ends, so a clip cut mid-word puts that word before every
  sentence. Profiles with a longer clip are cut down for you, always between
  sentences. The queue saves that passage as its own VoiceStudio profile
  ("<name> (v2 passage, Readalong)") with a transcript, so VoiceStudio doesn't
  transcribe the clip on every sentence. Transcribing costs about 50 s per
  sentence when the GPU is full.
- If voicing gets slow, check VoiceStudio's log for "whisperx transcribing"
  lines and for other programs transcribing through it.
- Tests: `.venv\Scripts\python.exe -m pytest tests` (the alignment tests use a fake aligner, so they need no GPU or model).
