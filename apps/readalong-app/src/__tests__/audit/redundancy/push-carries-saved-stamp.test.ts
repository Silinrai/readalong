// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { Book, BookConfig } from '@/types/book';
import type { SystemSettings } from '@/types/settings';

// 'flush-progress-save' exists so that a push saves the position first and so
// carries its new updatedAt (#7041). Nothing dispatches it any more: leaving
// the app right after a page turn sends the new page under the old time, which
// another device that saved since then discards.
const h = vi.hoisted(() => {
  const progress = { current: { location: 'page-1' } };
  return {
    progress,
    pushed: [] as { location?: string; updatedAt?: number }[],
    appService: {
      saveBookConfig: async () => {},
      saveLibraryBooks: async () => {},
      saveSettings: async () => {},
    },
    env: {} as Record<string, unknown>,
  };
});
h.env = { envConfig: { getAppService: async () => h.appService }, appService: h.appService };

vi.mock('@/context/EnvContext', () => ({ useEnv: () => h.env }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/services/sync/file/engine', () => ({
  FileSyncEngine: vi.fn(function (this: Record<string, unknown>) {
    this['pushBookConfig'] = async (_book: Book, config: BookConfig) => {
      h.pushed.push({ location: config.location, updatedAt: config.updatedAt });
    };
    this['pullBookConfig'] = async () => ({ applied: false });
    this['pushBookFile'] = async () => ({ uploaded: false });
    this['pushBookCover'] = async () => ({ uploaded: false });
  }),
}));
vi.mock('@/services/sync/file/providerRegistry', () => ({
  createFileSyncProvider: async () => ({}),
}));
vi.mock('@/services/sync/file/appLocalStore', () => ({ createAppLocalStore: () => ({}) }));
vi.mock('@/services/sync/file/runLibrarySync', () => ({ canBackendRun: () => true }));
vi.mock('@/services/sync/cloudSyncProvider', () => {
  const kinds = ['gdrive'];
  return { getActiveFileSyncBackends: () => kinds, settingsKeyForBackend: () => 'googleDrive' };
});
vi.mock('@/store/readerStore', () => {
  const state = {
    getView: () => null,
    getViewsById: () => [],
    getViewState: () => ({ previewMode: false }),
  };
  const useReaderStore = <R>(sel?: (s: typeof state) => R) => (sel ? sel(state) : state);
  useReaderStore.getState = () => state;
  return { useReaderStore };
});
vi.mock('@/store/readerProgressStore', () => ({ useBookProgress: () => h.progress.current }));

import { useFileSync } from '@/app/reader/hooks/useFileSync';
import { useProgressAutoSave } from '@/app/reader/hooks/useProgressAutoSave';
import { useBookDataStore } from '@/store/bookDataStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';

const KEY = 'h1-view';

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  h.pushed = [];
  h.progress.current = { location: 'page-1' };
  const book = { hash: 'h1', format: 'EPUB', title: 'T', author: 'A', updatedAt: 5 } as Book;
  useLibraryStore.getState().setLibrary([book]);
  useSettingsStore.setState({
    settings: { googleDrive: { enabled: true, deviceId: 'd' } } as unknown as SystemSettings,
  });
  useBookDataStore.setState({
    booksData: {
      h1: {
        id: 'h1',
        book,
        file: null,
        bookDoc: null,
        isFixedLayout: false,
        config: { location: 'page-1', updatedAt: 5, booknotes: [] } as unknown as BookConfig,
      },
    },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('leaving the app right after a page turn sends the position with its own time', async () => {
  const { rerender } = renderHook(() => {
    useProgressAutoSave(KEY);
    useFileSync(KEY);
  });
  await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
  h.pushed = [];

  const turnedAt = Date.now();
  useBookDataStore.getState().setConfig(KEY, { location: 'page-2' });
  h.progress.current = { location: 'page-2' };
  rerender();
  await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(50);
  });

  const last = h.pushed.at(-1);
  expect(last?.location).toBe('page-2');
  expect(last?.updatedAt).toBeGreaterThanOrEqual(turnedAt);
});
