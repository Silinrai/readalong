// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The hook reads only hoveredBookKey off the reader store; mock the store so
// the test can drive toolbar visibility without mounting the reader.
let hoveredBookKey: string | null = null;
vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({ hoveredBookKey }),
}));

const { useMiniPlayerAutoHide } = await import('@/app/reader/components/tts/useMiniPlayerAutoHide');

const BOOK = 'book-1';

const setHovered = (key: string | null) => {
  hoveredBookKey = key;
};

describe('useMiniPlayerAutoHide', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setHovered(null);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // Readalong: the card lingers 2s, not 5s (it sits where the menu tap goes).
  it('shows the full player when the session starts, then hides it after 2s', () => {
    const { result } = renderHook(() => useMiniPlayerAutoHide(BOOK, 'full', true));
    expect(result.current).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(result.current).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(false);
  });

  it('keeps the full player up while buffering, then hides 2s after audio starts', () => {
    // A cold GPU worker can take far longer than 5s for the first sentence: the
    // spinning play button must stay in sight until something is heard.
    let buffering = true;
    const { result, rerender } = renderHook(() =>
      useMiniPlayerAutoHide(BOOK, 'full', true, buffering),
    );
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(result.current).toBe(true);

    buffering = false;
    rerender();
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(result.current).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(false);
  });

  it('leaves a hidden full player hidden through a brief stall between paragraphs', () => {
    let buffering = false;
    const { result, rerender } = renderHook(() =>
      useMiniPlayerAutoHide(BOOK, 'full', true, buffering),
    );
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(false);

    buffering = true;
    rerender();
    act(() => {
      vi.advanceTimersByTime(499);
    });
    buffering = false;
    rerender();
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current).toBe(false);
  });

  // Readalong: a stall no longer brings a hidden card back over the page,
  // where it took the next tap meant for the menu.
  it('leaves a hidden full player hidden through a long stall', () => {
    let buffering = false;
    const { result, rerender } = renderHook(() =>
      useMiniPlayerAutoHide(BOOK, 'full', true, buffering),
    );
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current).toBe(false);
    buffering = true;
    rerender();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(result.current).toBe(false);
  });

  it('keeps the full player up for as long as the toolbar is shown', () => {
    setHovered(BOOK);
    const { result } = renderHook(() => useMiniPlayerAutoHide(BOOK, 'full', true));

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current).toBe(true);
  });

  it('re-shows the full player when the toolbar comes back, and hides 2s after it clears', () => {
    const { result, rerender } = renderHook(() => useMiniPlayerAutoHide(BOOK, 'full', true));

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(false);

    setHovered(BOOK);
    rerender();
    expect(result.current).toBe(true);

    setHovered('');
    rerender();
    expect(result.current).toBe(true);

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(false);
  });

  it('restarts the countdown when the toolbar reappears mid-countdown', () => {
    const { result, rerender } = renderHook(() => useMiniPlayerAutoHide(BOOK, 'full', true));

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    setHovered(BOOK);
    rerender();
    setHovered('');
    rerender();

    // The stale remainder of the first countdown must not fire.
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(result.current).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(false);
  });

  it('ignores another book taking the toolbar', () => {
    setHovered('book-2');
    const { result } = renderHook(() => useMiniPlayerAutoHide(BOOK, 'full', true));

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(false);
  });

  it('keeps the minimal player visible for the whole session', () => {
    const { result } = renderHook(() => useMiniPlayerAutoHide(BOOK, 'minimal', true));

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current).toBe(true);
  });

  it('re-shows a hidden full player when the style switches to minimal', () => {
    let style: 'full' | 'minimal' = 'full';
    const { result, rerender } = renderHook(() => useMiniPlayerAutoHide(BOOK, style, true));

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(false);

    style = 'minimal';
    rerender();
    expect(result.current).toBe(true);
  });

  // The caller outlives every session, so the countdown has to be armed by the
  // card appearing, not by the hook mounting.
  it('does not burn the countdown before the card is on screen', () => {
    let mounted = false;
    const { result, rerender } = renderHook(() => useMiniPlayerAutoHide(BOOK, 'full', mounted));

    // Book open, no session: an hour later the next session must still start
    // from a visible card, even with the toolbar down the whole time.
    act(() => {
      vi.advanceTimersByTime(3_600_000);
    });
    expect(result.current).toBe(true);

    mounted = true;
    rerender();
    expect(result.current).toBe(true);

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(false);
  });

  it('hands back a visible card when the full player sheet closes', () => {
    let mounted = true;
    const { result, rerender } = renderHook(() => useMiniPlayerAutoHide(BOOK, 'full', mounted));

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(false);

    // Sheet opens over the card, then closes.
    mounted = false;
    rerender();
    mounted = true;
    rerender();
    expect(result.current).toBe(true);
  });

  it('stays up while it is being used: a press restarts the 2s, an open menu stops it', () => {
    const { result, rerender } = renderHook(
      ({ held, presses }) => useMiniPlayerAutoHide(BOOK, 'full', true, false, held, presses),
      { initialProps: { held: false, presses: 0 } },
    );
    act(() => vi.advanceTimersByTime(1500));
    rerender({ held: false, presses: 1 });
    act(() => vi.advanceTimersByTime(1500));
    expect(result.current).toBe(true);

    rerender({ held: true, presses: 2 });
    act(() => vi.advanceTimersByTime(30_000));
    expect(result.current).toBe(true);

    rerender({ held: false, presses: 2 });
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current).toBe(false);
  });
});
