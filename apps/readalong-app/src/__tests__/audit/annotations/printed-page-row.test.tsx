import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BooknoteItem from '@/app/reader/components/sidebar/BooknoteItem';
import { BooknoteTimeProvider } from '@/app/reader/components/sidebar/BooknoteTime';
import { BookNote } from '@/types/book';
import { eventDispatcher } from '@/utils/event';

// vi.mock factories are hoisted above const initializers, so shared spies MUST
// come from vi.hoisted() — plain top-level consts throw "cannot access before
// initialization" when a factory references them.
const mocks = vi.hoisted(() => {
  const state = { booknotes: [] as { note: string; deletedAt?: number | null }[] };
  return {
    state,
    appService: { isMobile: false, isIOSApp: false },
    toast: vi.fn(),
    addAnnotation: vi.fn(),
    saveConfig: vi.fn(),
    // Mirrors the real store: `updateBooknotes` writes back whatever array
    // it's called with (production code now returns a new array from
    // `updateBooknoteNoteText` instead of mutating the existing one).
    updateBooknotes: vi.fn((_key: string, booknotes: typeof state.booknotes) => {
      state.booknotes = booknotes;
      return { booknotes: state.booknotes };
    }),
  };
});

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: mocks.appService }),
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(
    () => ({ settings: { globalReadSettings: { customHighlightColors: {} } } }),
    { getState: () => ({ settings: {} }) },
  ),
}));

vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    getProgress: () => undefined,
    getView: () => null,
    getViewsById: () => [{ addAnnotation: mocks.addAnnotation }],
    getViewSettings: () => undefined,
  }),
}));

vi.mock('@/store/bookDataStore', () => ({
  ...bookDataStoreHooks(() => ({
    getConfig: () => ({ booknotes: mocks.state.booknotes }),
    saveConfig: mocks.saveConfig,
    updateBooknotes: mocks.updateBooknotes,
  })),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (size: number) => size,
}));

dayjs.extend(relativeTime);

const makeItem = (overrides: Partial<BookNote> = {}): BookNote => ({
  id: 'note-1',
  type: 'annotation',
  cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:5)',
  text: 'highlighted words',
  style: 'highlight',
  color: 'yellow',
  note: '',
  createdAt: 1000,
  updatedAt: 1000,
  ...overrides,
});

const renderItem = (item: BookNote, inlineNoteEditing?: boolean) =>
  render(
    <BooknoteTimeProvider>
      <ul>
        <BooknoteItem bookKey='hash1-primary' item={item} inlineNoteEditing={inlineNoteEditing} />
      </ul>
    </BooknoteTimeProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.booknotes = [];
  mocks.appService.isIOSApp = false;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Printed page on a bookmark row', () => {
  const openEditor = (overrides: Partial<BookNote>) => {
    const item = makeItem({ type: 'bookmark', style: undefined, color: undefined, ...overrides });
    mocks.state.booknotes = [item];
    renderItem(item);
    fireEvent.click(screen.getByRole('button', { name: 'Printed Page' }));
    return { item, input: screen.getByRole('textbox', { name: 'Printed Page' }) };
  };

  it('Enter saves the page and does not also open the bookmark', () => {
    const dispatch = vi.spyOn(eventDispatcher, 'dispatch');
    const { item, input } = openEditor({});
    fireEvent.change(input, { target: { value: '212' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(item.printedPage).toBe(212);
    expect(dispatch).not.toHaveBeenCalledWith('navigate', expect.anything());
  });

  it('Enter on an estimated page confirms it as exact', () => {
    const { item, input } = openEditor({ printedPage: 212, printedPageEstimated: true });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(item).toMatchObject({ printedPage: 212, printedPageEstimated: false });
  });

  it('looking at an estimated page without changing it keeps it an estimate', () => {
    const { item, input } = openEditor({ printedPage: 212, printedPageEstimated: true });
    fireEvent.blur(input);
    expect(item.printedPageEstimated).toBe(true);
  });
});
