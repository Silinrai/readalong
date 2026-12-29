import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import React from 'react';
import { act, cleanup, render, waitFor as waitForWithOptions } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ParagraphControl from '@/app/reader/components/paragraph/ParagraphControl';
import { useParagraphMode } from '@/app/reader/hooks/useParagraphMode';
import type { FoliateView } from '@/types/view';
import { eventDispatcher } from '@/utils/event';

const currentViewSettings = {
  paragraphMode: { enabled: true },
  writingMode: 'horizontal-tb',
  vertical: false,
  rtl: false,
};

const mockGetViewSettings = vi.fn(() => currentViewSettings);
const mockSetViewSettings = vi.fn();
const mockGetProgress = vi.fn((): { sectionHref?: string; location?: string } | null => null);
const mockGetView = vi.fn((): unknown => null);
const realSetTimeout = globalThis.setTimeout;
const waitFor = <T,>(callback: () => T | Promise<T>) =>
  waitForWithOptions(callback, { interval: 1 });

beforeEach(() => {
  // Preserve Testing Library's 1s failure timeout while collapsing app animation/debounce waits.
  vi.spyOn(globalThis, 'setTimeout').mockImplementation((handler, timeout) =>
    realSetTimeout(handler, typeof timeout === 'number' && timeout < 500 ? 0 : timeout),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

const mockIsFixedLayout = false;
const mockBooksData: Record<string, { config?: { booknotes?: unknown[] } }> = {};

vi.mock('@/store/bookDataStore', () => ({
  ...bookDataStoreHooks((selector?: (state: unknown) => unknown) => {
    const state = {
      getBookData: () => ({ isFixedLayout: mockIsFixedLayout }),
      booksData: mockBooksData,
    };
    return selector ? selector(state) : state;
  }),
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: { hasSafeAreaInset: false, isAndroidApp: true } }),
}));

// Highlight colours resolve through the read settings (custom colours first);
// the reader never mounts before they are loaded.
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({ settings: { globalReadSettings: {} } }),
}));

vi.mock('@/store/deviceStore', () => ({
  useDeviceControlStore: {
    getState: () => ({ acquireBackKeyInterception: vi.fn(), releaseBackKeyInterception: vi.fn() }),
  },
}));

vi.mock('@/helpers/settings', () => ({
  saveViewSettings: vi.fn(),
}));

vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    getViewSettings: mockGetViewSettings,
    setViewSettings: mockSetViewSettings,
    getProgress: mockGetProgress,
    getView: mockGetView,
  }),
}));

global.ResizeObserver = class ResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}

  observe(target: Element) {
    this.callback(
      [{ target, contentRect: target.getBoundingClientRect() } as ResizeObserverEntry],
      this,
    );
  }

  disconnect() {}

  unobserve() {}
} as typeof ResizeObserver;

const createDoc = (body: string): Document =>
  new DOMParser().parseFromString(`<html><body>${body}</body></html>`, 'text/html');

function createMockView(docs: Document[], initialPrimaryIndex: number) {
  const contents = docs.map((doc, index) => ({ doc, index }));

  const renderer = {
    primaryIndex: initialPrimaryIndex,
    atStart: false,
    atEnd: false,
    getContents: vi.fn(() => contents),
    nextSection: vi.fn(async () => {
      renderer.primaryIndex = Math.min(renderer.primaryIndex + 1, contents.length - 1);
    }),
    prevSection: vi.fn(async () => {
      renderer.primaryIndex = Math.max(renderer.primaryIndex - 1, 0);
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    goTo: vi.fn(),
    scrollToAnchor: vi.fn(),
  };

  const view = {
    renderer,
    resolveCFI: vi.fn(),
    getCFI: vi.fn(() => 'epubcfi(/6/4!/4/2/1:0)'),
  } as unknown as FoliateView;

  return { view, renderer };
}

let hookApi: ReturnType<typeof useParagraphMode> | null = null;

const HookHarness = ({ view }: { view: React.RefObject<FoliateView | null> }) => {
  hookApi = useParagraphMode({ bookKey: 'book-1', viewRef: view });
  return null;
};

describe('paragraph mode staying with the book', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hookApi = null;
    mockGetView.mockReturnValue(null);
  });
  afterEach(cleanup);

  const stubResolveCFI = (
    view: FoliateView,
    mapping: Record<string, { sectionIndex: number; paragraphIndex: number }>,
  ) => {
    (view.resolveCFI as ReturnType<typeof vi.fn>).mockImplementation((cfi: string) => {
      const target = mapping[cfi];
      if (!target) return null;
      return {
        index: target.sectionIndex,
        anchor: (doc: Document) => {
          const paragraph = doc.querySelectorAll('p')[target.paragraphIndex];
          if (!paragraph) return null;
          const range = doc.createRange();
          range.selectNodeContents(paragraph);
          return range;
        },
      };
    });
  };

  const dispatchPlaying = async (bookKey: string) => {
    await act(async () => {
      await eventDispatcher.dispatch('tts-playback-state', { bookKey, state: 'playing' });
    });
  };

  const dispatchPosition = async (detail: {
    bookKey: string;
    cfi: string;
    kind: 'word' | 'sentence';
    sectionIndex: number;
    sequence: number;
  }) => {
    await act(async () => {
      await eventDispatcher.dispatch('tts-position', detail);
    });
  };

  it('the overlay is told when narration starts the next chapter at its first paragraph', async () => {
    const { view, renderer } = createMockView(
      [createDoc('<p>S0 first</p>'), createDoc('<p>S1 first</p><p>S1 second</p>')],
      0,
    );
    stubResolveCFI(view, { s1p0: { sectionIndex: 1, paragraphIndex: 0 } });
    const viewRef = { current: view } as React.RefObject<FoliateView | null>;
    const focused: string[] = [];
    const onFocus = (e: CustomEvent) => {
      focused.push(e.detail.range.toString());
    };
    eventDispatcher.on('paragraph-focus', onFocus);
    try {
      render(<HookHarness view={viewRef} />);
      await waitFor(() => expect(focused).toContain('S0 first'));
      const relocate = (renderer.addEventListener as ReturnType<typeof vi.fn>).mock.calls.find(
        ([name]) => name === 'relocate',
      )?.[1] as () => void;
      await dispatchPlaying('book-1');
      await dispatchPosition({
        bookKey: 'book-1',
        cfi: 's1p0',
        kind: 'sentence',
        sectionIndex: 1,
        sequence: 20,
      });
      renderer.primaryIndex = 1;
      await act(async () => {
        relocate();
        await new Promise((r) => realSetTimeout(r, 300));
      });
      // The mode itself has moved on...
      expect(hookApi?.paragraphState.currentRange?.toString()).toContain('S1 first');
      // ...and what the overlay draws has to follow.
      expect(focused).toContain('S1 first');
    } finally {
      eventDispatcher.off('paragraph-focus', onFocus);
    }
  });

  it('a book reopened in paragraph mode shows a paragraph once its view is ready', async () => {
    const { view, renderer } = createMockView([createDoc('<p>S0 first</p>')], 0);
    // FoliateViewer mounts ParagraphControl before openBook has set viewRef.
    const viewRef = { current: null } as { current: FoliateView | null };
    const { rerender } = render(<HookHarness view={viewRef} />);
    await act(async () => {
      await new Promise((r) => realSetTimeout(r, 200));
    });
    viewRef.current = view;
    mockGetView.mockReturnValue(view); // setFoliateView
    rerender(<HookHarness view={viewRef} />);
    await act(async () => {
      (renderer.addEventListener as ReturnType<typeof vi.fn>).mock.calls.forEach(([, fn]) => fn());
      await new Promise((r) => realSetTimeout(r, 300));
    });
    expect(hookApi?.paragraphState.currentRange?.toString()).toContain('S0 first');
  });

  it('leaves paragraph mode on Android Back instead of letting the reader close', async () => {
    const { view } = createMockView([createDoc('<p>S0 first</p>')], 0);
    render(
      <ParagraphControl
        bookKey='book-1'
        viewRef={{ current: view }}
        gridInsets={{ top: 0, right: 0, bottom: 0, left: 0 }}
      />,
    );
    let consumed: unknown;
    await act(async () => {
      consumed = eventDispatcher.dispatchSync('native-key-down', { keyName: 'Back' });
      await new Promise((r) => realSetTimeout(r, 50));
    });
    expect(consumed).toBe(true);
    expect(mockSetViewSettings).toHaveBeenCalledWith(
      'book-1',
      expect.objectContaining({ paragraphMode: expect.objectContaining({ enabled: false }) }),
    );
  });
});
