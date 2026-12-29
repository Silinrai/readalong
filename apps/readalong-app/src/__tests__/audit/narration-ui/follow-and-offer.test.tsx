// @vitest-environment happy-dom
// The follow hook's held pause and the start offer.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  view: {
    resolveCFI: vi.fn(() => ({ index: 0, anchor: () => null })),
    resolveNavigation: vi.fn(() => ({ index: 0 })),
    renderer: { getContents: () => [], goTo: vi.fn() },
  },
  viewSettings: { ttsLocation: 'cfi', ttsUseNarration: true } as Record<string, unknown>,
}));

vi.mock('@/hooks/useTranslation', () => {
  const _ = (s: string) => s;
  return { useTranslation: () => _ };
});
vi.mock('@/store/readerStore', () => {
  const state = {
    getView: () => h.view,
    getViewSettings: () => h.viewSettings,
    getProgress: () => ({ index: 3, range: {} }),
  };
  return {
    useReaderStore: Object.assign(
      (sel?: (s: typeof state) => unknown) => (sel ? sel(state) : state),
      {
        getState: () => state,
      },
    ),
  };
});
vi.mock('@/store/readerProgressStore', () => {
  const state = { progresses: { 'b-1': { index: 0 } } };
  return {
    useReaderProgressStore: Object.assign((sel: (s: typeof state) => unknown) => sel(state), {
      getState: () => state,
      subscribe: () => () => {},
    }),
  };
});
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: {
    getState: () => ({
      getBookData: () => ({
        bookDoc: {
          toc: [],
          sections: [{ id: 'cover' }, { id: 'c1', mediaOverlay: { href: 'c1.smil' } }],
          splitTOCHref: (x: string) => [x],
        },
      }),
    }),
  },
}));
vi.mock('@/services/tts/TTSSessionManager', () => ({
  ttsSessionManager: { getActiveSession: () => null },
}));

import type { TTSController } from '@/services/tts';
import { useNarrationFollow } from '@/readalong/narration/useNarrationFollow';
import { useNarrationStartOffer } from '@/readalong/narration/useNarrationStartOffer';
import { eventDispatcher } from '@/utils/event';

afterEach(() => {
  cleanup();
  h.viewSettings['ttsUseNarration'] = true;
});

describe('narration follow', () => {
  it('a page found empty after stopping does not swallow the next real pause', async () => {
    const controller = {
      state: 'stop-paused',
      playFromRange: vi.fn().mockResolvedValue('unnarrated'),
      pageStartRange: (r: Range) => r,
      nextNarratedSection: () => -1,
      isSoundingSentenceOnScreen: () => false,
      getCurrentPlaybackCfi: () => 'cfi',
      pause: vi.fn(),
    } as unknown as TTSController;
    const { result } = renderHook(() =>
      useNarrationFollow({
        bookKey: 'b-1',
        controller,
        controllerRef: { current: controller },
        followingRef: { current: true },
        ui: { setPlaying: vi.fn(), setShowBack: vi.fn(), toast: vi.fn(), translate: (s) => s },
      }),
    );
    await act(() => result.current.narrateFromPageTop());
    // Later: narration was started again and the reader pauses it.
    result.current.handleStateChange('paused');
    expect(h.view.renderer.goTo).toHaveBeenCalled();
  });
});

describe('narration start offer', () => {
  const offers = () => {
    const toast = vi.fn();
    eventDispatcher.on('toast', toast);
    renderHook(() => useNarrationStartOffer('b-1'));
    eventDispatcher.off('toast', toast);
    return toast.mock.calls.length;
  };
  it('is made for a book read by its narrator', () => expect(offers()).toBe(1));
  it('is not made when the reader chose a synthetic voice for this book', () => {
    h.viewSettings['ttsUseNarration'] = false;
    expect(offers()).toBe(0);
  });
});
