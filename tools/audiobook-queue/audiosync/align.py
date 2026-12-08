"""Match a book's sentences to a word-timestamped transcript of its audiobook.

Two passes, so it scales to a whole book (~200k words) and shrugs off parts of
the audio that aren't in the text (credits, author's notes) or text that isn't
narrated (front matter, afterwords):
1. anchors: 4-word runs that occur exactly once in the book and once in the
   transcript, kept only where they agree in order (longest increasing run);
2. between neighbouring anchors, a word-level diff matches the rest.
Each sentence then starts where its first heard word starts; sentences with no
heard word are spread between their neighbours by length.
"""
from __future__ import annotations

import bisect
import difflib
import re
from collections import Counter

N = 4
LEAD = 0.12          # s of audio kept before a sentence's first word
WORD_S = 0.3         # rough duration of a spoken word, for estimates


def norm_words(text: str) -> list[str]:
    t = text.lower().replace("’", "'").replace("‘", "'")
    return re.findall(r"[a-z0-9]+(?:'[a-z0-9]+)*", t)


def _ngrams(words: list[str]) -> dict[tuple, int]:
    """n-gram -> position, only for n-grams that occur once."""
    grams = [tuple(words[i:i + N]) for i in range(len(words) - N + 1)]
    counts = Counter(grams)
    return {g: i for i, g in enumerate(grams) if counts[g] == 1}


def _lis(pairs: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Longest run of pairs increasing in both coordinates (pairs sorted by first)."""
    tails, tails_idx, prev = [], [], [-1] * len(pairs)
    for k, (_, t) in enumerate(pairs):
        j = bisect.bisect_left(tails, t)
        if j == len(tails):
            tails.append(t)
            tails_idx.append(k)
        else:
            tails[j] = t
            tails_idx[j] = k
        prev[k] = tails_idx[j - 1] if j else -1
    out, k = [], tails_idx[-1] if tails_idx else -1
    while k >= 0:
        out.append(pairs[k])
        k = prev[k]
    return out[::-1]


def match_words(book: list[str], heard: list[str]) -> list[int | None]:
    """For each book word, the index of the transcript word it matches (or None)."""
    m: list[int | None] = [None] * len(book)
    hb = _ngrams(heard)
    pairs = sorted((b, hb[g]) for g, b in _ngrams(book).items() if g in hb)
    anchors = _lis(pairs)
    for b, t in anchors:
        for k in range(N):
            m[b + k] = t + k
    # Fill the gaps between anchors (and before the first / after the last).
    bounds = [(-N, -N)] + anchors + [(len(book), len(heard))]
    for (b0, t0), (b1, t1) in zip(bounds, bounds[1:]):
        bs, be, ts, te = b0 + N, b1, t0 + N, t1
        if be <= bs or te <= ts:
            continue
        small = (be - bs) < 25 and (te - ts) < 25
        if (be - bs) > 4000 or (te - ts) > 4000:
            # A long stretch with no anchor is text with no audio (or the
            # reverse); a diff there would only find coincidences.
            continue
        sm = difflib.SequenceMatcher(None, book[bs:be], heard[ts:te], autojunk=False)
        for blk in sm.get_matching_blocks():
            if blk.size >= 2 or (blk.size == 1 and small):
                for k in range(blk.size):
                    m[bs + blk.a + k] = ts + blk.b + k
    return m


def sentence_times(sentences: list[list[str]], heard: list[tuple[str, float, float]]):
    """sentences: each sentence's normalized words. heard: (word, start, end).

    Returns per sentence (start, last_word_end, matched_fraction); start/end are
    None for sentences nothing could be placed for at all.
    """
    flat, owner = [], []
    for si, ws in enumerate(sentences):
        flat += ws
        owner += [si] * len(ws)
    m = match_words(flat, [w for w, _, _ in heard])
    first: list[tuple[int, int] | None] = [None] * len(sentences)   # (word pos in sentence, transcript idx)
    last: list[int | None] = [None] * len(sentences)
    hits = [0] * len(sentences)
    pos_in = 0
    for k, (si, t) in enumerate(zip(owner, m)):
        if k and owner[k - 1] != si:
            pos_in = 0
        if t is not None:
            hits[si] += 1
            if first[si] is None:
                first[si] = (pos_in, t)
            last[si] = t
        pos_in += 1

    starts: list[float | None] = []
    for si in range(len(sentences)):
        if first[si] is None:
            starts.append(None)
        else:
            k, t = first[si]
            starts.append(max(0.0, heard[t][1] - k * WORD_S - LEAD))
    ends = [heard[t][2] if t is not None else None for t in last]
    fracs = [hits[i] / len(ws) if ws else 1.0 for i, ws in enumerate(sentences)]
    # Keep starts in order: a stray early/late match is worse than an estimate.
    for i in range(1, len(starts)):
        if starts[i] is not None:
            prev = next((starts[j] for j in range(i - 1, -1, -1) if starts[j] is not None), None)
            if prev is not None and starts[i] < prev:
                starts[i] = None
    return starts, ends, fracs


def fill_gaps(starts: list[float | None], weights: list[int], lo: float, hi: float) -> list[float]:
    """Spread unknown starts between known neighbours, in proportion to length."""
    out = list(starts)
    known = [i for i, s in enumerate(out) if s is not None]
    edges = [(-1, lo)] + [(i, out[i]) for i in known] + [(len(out), hi)]
    for (i0, s0), (i1, s1) in zip(edges, edges[1:]):
        if i1 - i0 <= 1:
            continue
        span = range(max(i0, 0), i1)
        w = [max(1, weights[j]) for j in span]
        tot = sum(w)
        acc = 0
        for j, wj in zip(span, w):
            if j > i0:
                out[j] = s0 + (s1 - s0) * acc / tot
            acc += wj
    return out
