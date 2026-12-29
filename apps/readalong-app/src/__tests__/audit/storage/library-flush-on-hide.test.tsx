// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Book, BookConfig } from '@/types/book';

const mocks = vi.hoisted(() => ({
  saveBookConfig: vi.fn(async () => {}),
  saveLibraryBooks: vi.fn(async (_books: unknown[]) => {}),
}));
vi.mock('@/context/EnvContext', () => {
  const envConfig = { getAppService: async () => mocks };
  return { useEnv: () => ({ envConfig }) };
});

import { useProgressAutoSave } from '@/app/reader/hooks/useProgressAutoSave';
import { useBookDataStore } from '@/store/bookDataStore';
import { useLibraryStore } from '@/store/libraryStore';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('writes the shelf (progress, finished, last read) when the app goes to the background', async () => {
  const book = { hash: 'h', format: 'EPUB', title: 'T', author: '', updatedAt: 1 } as Book;
  useLibraryStore.getState().setLibrary([book]);
  useBookDataStore.setState({
    booksData: {
      h: {
        id: 'h',
        book,
        file: null,
        bookDoc: null,
        isFixedLayout: false,
        config: { updatedAt: 1, location: 'a', progress: [1, 10] } as BookConfig,
      },
    },
  });
  renderHook(() => useProgressAutoSave('h-1'));
  useBookDataStore.getState().setConfig('h-1', { location: 'b', progress: [10, 10] });

  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(mocks.saveBookConfig).toHaveBeenCalled();
  expect(mocks.saveLibraryBooks).toHaveBeenCalled();
});
