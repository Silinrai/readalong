import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import { render, act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import type { BookNote } from '@/types/book';

// ---------- Shared mutable test state (captured by the mock factories) ----------
let scrollToIndexSpy: Mock<(arg: unknown) => void>;
// Only the FIRST (mount-time) `initialized` callback is captured, mirroring how
// OverlayScrollbars binds its event handlers when it initializes the viewport.
// A fix that relied on a fresher render closure would pass against the latest
// callback but still break in the real app — so the test forces a ref-based fix.
let capturedInitialized:
  | ((instance: { elements: () => { viewport: HTMLElement } }) => void)
  | undefined;
// Latest props Virtuoso was rendered with, so tests can assert the mount-time
// position (initialTopMostItemIndex) the panel hands it.
let capturedVirtuosoProps: Record<string, unknown> | undefined;
let mockProgress: { location: string } | null;
let mockBooknotes: BookNote[];
// The scroller element the Virtuoso stub hands BooknoteView, so tests can place
// rendered rows (data-index) inside it and control what is visible.
let mockScroller: HTMLElement;

// ---------- Mocks ----------
// Production code uses per-field selectors; mock must apply them.
// Readalong: the list's order/print-copy controls read the app environment.
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: null }),
}));

vi.mock('@/store/bookDataStore', () => {
  const state = { getConfig: () => ({ booknotes: mockBooknotes }) };
  return {
    ...bookDataStoreHooks(<R,>(selector?: (s: typeof state) => R) =>
      selector ? selector(state) : state,
    ),
  };
});

vi.mock('@/store/readerProgressStore', () => ({
  useBookProgress: () => mockProgress,
}));

vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: () => ({
    setActiveBooknoteType: vi.fn(),
    setBooknoteResults: vi.fn(),
    isSearchBarVisible: false,
    setSearchBarVisible: vi.fn(),
  }),
}));

// Derive a per-chapter TOC group from the spine step of each note's CFI so the
// flattened list is [header, note, header, note, ...] sorted by chapter.
vi.mock('@/services/nav', () => ({
  findTocItemBS: (_toc: unknown, cfi: string) => {
    const match = cfi.match(/\/6\/(\d+)!/);
    const n = match ? Number(match[1]) : 0;
    return { id: n, href: `ch${n}.html`, label: `Chapter ${n}`, index: n };
  },
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));

vi.mock('@/utils/event', () => ({
  eventDispatcher: { dispatch: vi.fn(), on: vi.fn(), off: vi.fn() },
}));

vi.mock('@/app/reader/components/sidebar/BooknoteItem', () => ({
  default: () => null,
}));

vi.mock('@/app/reader/components/EmptyState', () => ({
  default: (props: { action?: React.ReactNode }) => <div>{props.action}</div>,
}));

// Virtuoso is replaced with a stub that exposes a spy-able `scrollToIndex`
// through the imperative handle and hands BooknoteView a scroller element.
vi.mock('react-virtuoso', async () => {
  const ReactMod = await import('react');
  return {
    Virtuoso: ReactMod.forwardRef(
      (
        props: { scrollerRef?: (el: HTMLElement | Window | null) => void },
        ref: React.Ref<unknown>,
      ) => {
        capturedVirtuosoProps = props as Record<string, unknown>;
        ReactMod.useImperativeHandle(ref, () => ({
          scrollToIndex: (arg: unknown) => scrollToIndexSpy(arg),
        }));
        ReactMod.useEffect(() => {
          props.scrollerRef?.(mockScroller);
        }, []);
        return null;
      },
    ),
  };
});

// Capture the OverlayScrollbars `initialized` callback so the test can fire it
// on demand (the real hook fires it after a deferred, timing-dependent init).
vi.mock('overlayscrollbars-react', () => ({
  useOverlayScrollbars: (opts: {
    events?: { initialized?: (i: { elements: () => { viewport: HTMLElement } }) => void };
  }) => {
    if (!capturedInitialized) capturedInitialized = opts.events?.initialized;
    return [vi.fn(), () => undefined];
  },
}));

// eslint-disable-next-line import/first
import BooknoteView from '@/app/reader/components/sidebar/BooknoteView';

const makeNote = (cfi: string): BookNote =>
  ({
    id: cfi,
    type: 'annotation',
    cfi,
    text: cfi,
    note: '',
    createdAt: 0,
    updatedAt: 0,
  }) as BookNote;

beforeEach(() => {
  scrollToIndexSpy = vi.fn<(arg: unknown) => void>();
  capturedInitialized = undefined;
  capturedVirtuosoProps = undefined;
  mockProgress = null;
  mockScroller = document.createElement('div');
  mockBooknotes = [
    makeNote('epubcfi(/6/4!/4/2:0)'),
    makeNote('epubcfi(/6/6!/4/4:0)'),
    makeNote('epubcfi(/6/8!/4/2:0)'),
    makeNote('epubcfi(/6/10!/4/6:0)'),
    makeNote('epubcfi(/6/26!/4/2:0)'),
  ];
  // Run rAF synchronously so the callback's scroll happens inside act().
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Readalong list controls', () => {
  it('sorted by date, the list still finds the note nearest the reading position', () => {
    mockBooknotes = mockBooknotes.map((n, i) => ({ ...n, createdAt: i + 1 }));
    mockProgress = { location: 'epubcfi(/6/8!/4/10:0)' };
    render(<BooknoteView type='annotation' bookKey='book1' toc={[]} />);
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Newest' }));
    });
    // Newest first: [header, ch26, ch10, ch8, ch6, ch4]; chapter 8's note is row 3.
    const content = capturedVirtuosoProps!['itemContent'] as (i: number) => React.ReactElement<{
      children: React.ReactElement<{ isNearest: boolean }>;
    }>;
    const nearest = [1, 2, 3, 4, 5].filter((i) => content(i).props.children.props.isNearest);
    expect(nearest).toEqual([3]);
  });

  it('an empty bookmark filter does not offer the button that would remove the page bookmark', () => {
    mockBooknotes = [{ ...makeNote('epubcfi(/6/8!/4/2:0)'), type: 'bookmark' }];
    render(<BooknoteView type='bookmark' bookKey='book1' toc={[]} />);
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Sentences' }));
    });
    expect(screen.queryByText('Bookmark This Page')).toBeNull();
  });
});
