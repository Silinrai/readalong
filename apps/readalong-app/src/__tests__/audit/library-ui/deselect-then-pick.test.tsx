// @vitest-environment happy-dom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Book, BooksGroup } from '@/types/book';
import type { ShelfSection } from '@/app/library/components/BookshelfStream';
import type { BookshelfDefinition } from '@/types/bookshelf';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { DEFAULT_SYSTEM_SETTINGS as partialSettings } from '@/services/constants';
import type { SystemSettings } from '@/types/settings';
const DEFAULT_SYSTEM_SETTINGS = partialSettings as SystemSettings;
import Bookshelf from '@/app/library/components/Bookshelf';
import type { BookshelfDrop } from '@/app/library/components/BookshelfDragDrop';
const mocks = vi.hoisted(() => ({
  params: new URLSearchParams(),
  env: {},
  saveLibrary: vi.fn(async (_books: Book[]) => {}),
  durations: {},
  servers: [],
  translate: (s: string) => s,
  open: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn() },
  initialize: () => {},
  instance: () => undefined,
  appService: null as object | null,
  drop: null as ((drop: BookshelfDrop) => void | Promise<void>) | null,
}));
vi.mock('@/app/library/components/BookshelfDragDrop', () => ({
  BookshelfDragDrop: ({
    onDrop,
    children,
  }: {
    onDrop: (drop: BookshelfDrop) => void | Promise<void>;
    children: React.ReactNode;
  }) => {
    mocks.drop = onDrop;
    return children;
  },
  BookshelfDragItem: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => mocks.params,
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: mocks.env, appService: mocks.appService }),
}));
vi.mock('@/app/library/components/LibrarySearchResults', () => ({
  default: ({ books }: { books: Book[] }) => (
    <div data-testid='content-search-results' data-books={books.map((b) => b.hash).join(',')} />
  ),
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => mocks.translate }));
vi.mock('@/hooks/useMedianPageDurationSecs', () => ({
  useMedianPageDurationsSecs: () => mocks.durations,
}));
vi.mock('@/hooks/useResponsiveSize', () => ({ useResponsiveSize: (n: number) => n }));
vi.mock('@/app/library/hooks/useSpatialNavigation', () => ({ useSpatialNavigation: () => {} }));
vi.mock('@/app/library/hooks/useOpenBook', () => ({
  useOpenBook: () => ({ openBook: mocks.open }),
}));
vi.mock('@/store/absServerStore', () => ({
  useABSServerStore: () => mocks.servers,
  isAbsBookOrphaned: () => false,
}));
vi.mock('overlayscrollbars-react', () => ({
  useOverlayScrollbars: () => [mocks.initialize, mocks.instance],
}));
vi.mock('@/app/library/components/ShareBookDialog', () => ({ default: () => null }));
vi.mock('@/app/library/components/BookshelfItem', () => ({
  default: ({
    item,
    toggleSelection,
    itemSelected,
    coverFit,
    skeuomorphicCovers,
    showPageCount,
    isSelectMode,
    handleLibraryNavigation,
    showSeriesIndex,
    showTimeRemaining,
    dragEnabled,
    coverOnly,
  }: {
    item: Book | BooksGroup;
    dragEnabled?: boolean;
    coverOnly?: boolean;
    toggleSelection: (id: string) => void;
    itemSelected: boolean;
    coverFit: string;
    skeuomorphicCovers: boolean;
    showPageCount?: boolean;
    isSelectMode: boolean;
    handleLibraryNavigation: (group: string) => void;
    showSeriesIndex?: boolean;
    showTimeRemaining: boolean;
  }) => {
    // Keep the mode-entry callback here to verify selection reads the live
    // store even when a child retains an older callback. The real card also
    // refreshes its handler when group membership or callbacks change.
    const onClick = React.useCallback(
      () =>
        isSelectMode
          ? toggleSelection('hash' in item ? item.hash : item.id)
          : 'books' in item && handleLibraryNavigation(item.id),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [isSelectMode],
    );
    return (
      <button
        data-cover-fit={coverFit}
        data-skeuomorphic-covers={skeuomorphicCovers}
        data-show-page-count={showPageCount}
        data-show-series-index={showSeriesIndex}
        data-show-time-remaining={showTimeRemaining}
        data-drag-enabled={dragEnabled}
        data-cover-only={coverOnly}
        aria-pressed={itemSelected}
        onClick={onClick}
      >
        {'hash' in item ? item.title : item.name}
      </button>
    );
  },
}));
vi.mock('@/app/library/components/SelectModeActions', () => ({ default: () => null }));
vi.mock('@/app/library/components/BookshelfStream', () => ({
  default: ({
    sections,
    renderItem,
    importAction,
  }: {
    sections: ShelfSection[];
    renderItem: (
      item: Book | BooksGroup,
      layout: 'list' | 'grid',
      shelf: BookshelfDefinition,
    ) => React.ReactNode;
    importAction: React.ReactNode;
  }) => (
    <>
      {sections.map((s) => (
        <section
          key={s.definition.id}
          data-testid={s.definition.id}
          data-layout={s.definition.layout}
        >
          {s.items.map((item) => (
            <div key={'hash' in item ? item.hash : item.id}>
              {renderItem(item, s.definition.layout === 'list' ? 'list' : 'grid', s.definition)}
            </div>
          ))}
        </section>
      ))}
      {importAction}
    </>
  ),
}));
const books: Book[] = Array.from({ length: 20 }, (_, index) => ({
  hash: `${index}`,
  title: `Book ${index}`,
  author: 'Writer',
  format: 'EPUB',
  createdAt: index,
  updatedAt: index,
  progress: [1, 100],
}));
const noop = () => {};
const props = {
  libraryBooks: books,
  isSelectMode: true,
  isSelectAll: false,
  isSelectNone: false,
  onScrollerRef: noop,
  handleImportBooks: noop,
  handleBookDownload: async () => true,
  handleBookUpload: async () => true,
  handleBookDelete: async () => true,
  handleBookPurge: async () => true,
  handleBookDeleteLocalCopy: async () => true,
  handleSetSelectMode: noop,
  handleShowDetailsBook: noop,
  handleLibraryNavigation: noop,
  handlePushLibrary: async () => {},
  booksTransferProgress: {},
  contentSearch: null,
  onSearchContents: noop,
};

beforeEach(() => {
  window.history.replaceState(null, '', '/library');
  useSettingsStore.setState({
    settings: { ...DEFAULT_SYSTEM_SETTINGS, libraryGroupBy: 'none' },
  });
  useLibraryStore.setState({ library: books, selectedBooks: new Set() });
});
afterEach(cleanup);

it('keeps books picked after Deselect when the library changes underneath', () => {
  const { rerender } = render(<Bookshelf {...props} isSelectAll />);
  rerender(<Bookshelf {...props} isSelectAll={false} isSelectNone />);
  expect(useLibraryStore.getState().selectedBooks.size).toBe(0);
  act(() => {
    fireEvent.click(within(screen.getByTestId('default')).getByText('Book 3'));
  });
  expect([...useLibraryStore.getState().selectedBooks]).toEqual(['3']);
  // An import, a sync or a narration progress save replaces the library array.
  rerender(<Bookshelf {...props} isSelectAll={false} isSelectNone libraryBooks={[...books]} />);
  expect([...useLibraryStore.getState().selectedBooks]).toEqual(['3']);
});
