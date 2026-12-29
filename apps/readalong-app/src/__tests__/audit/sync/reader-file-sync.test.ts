// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor as waitForWithOptions } from '@testing-library/react';
import type { Book, BookConfig, BookNote } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { FileSyncBackendKind } from '@/services/sync/file/providerRegistry';
import { eventDispatcher } from '@/utils/event';

const waitFor = <T>(callback: () => T | Promise<T>) =>
  waitForWithOptions(callback, { interval: 1 });

/** Reader-side Drive sync around slow or failing requests: nothing may be lost. */

const pushBookConfig = vi.fn(
  async (_book: Book, _config: BookConfig, _deviceId: string) => undefined,
);
const pullBookConfig = vi.fn(
  async (_book: Book, _config: BookConfig) => ({ applied: false }) as never,
);
const pushBookFile = vi.fn(async (_book: Book) => ({ uploaded: true }));
const pushBookCover = vi.fn(async (_book: Book) => ({ uploaded: true }));

vi.mock('@/services/sync/file/engine', () => ({
  FileSyncEngine: vi.fn(function (this: Record<string, unknown>) {
    this['pushBookConfig'] = pushBookConfig;
    this['pullBookConfig'] = pullBookConfig;
    this['pushBookFile'] = pushBookFile;
    this['pushBookCover'] = pushBookCover;
  }),
}));

vi.mock('@/services/sync/file/providerRegistry', () => ({
  createFileSyncProvider: vi.fn(async () => ({}) as never),
}));

vi.mock('@/services/sync/file/appLocalStore', () => ({
  createAppLocalStore: vi.fn(() => ({}) as never),
}));

vi.mock('@/services/sync/file/runLibrarySync', () => ({
  canBackendRun: vi.fn(() => true),
}));

// Per-test-settable routing input: which backends are enabled right now.
const routing = vi.hoisted(() => ({
  backends: [] as FileSyncBackendKind[],
}));

vi.mock('@/services/sync/cloudSyncProvider', () => ({
  getActiveFileSyncBackends: () => routing.backends,
  settingsKeyForBackend: (kind: FileSyncBackendKind) => (kind === 'gdrive' ? 'googleDrive' : kind),
}));

vi.mock('@/hooks/useQuotaStats', () => ({
  useQuotaStats: () => ({ userProfilePlan: 'pro' }),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));

// Stable references across renders: a fresh object per call would make the
// engine-building effect (keyed in part on `appService`/`envConfig`) refire
// every render and loop forever.
const envMocks = vi.hoisted(() => ({ envConfig: {}, appService: {} }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => envMocks,
}));

vi.mock('@/app/reader/hooks/useWindowActiveChanged', () => ({
  useWindowActiveChanged: () => {},
}));

const settingsState = vi.hoisted(() => ({
  settings: {
    webdav: { enabled: true, serverUrl: 'https://dav.example', username: 'u', password: 'p' },
    googleDrive: { enabled: true },
  } as unknown as SystemSettings,
}));
const setSettingsMock = vi.fn((next: SystemSettings) => {
  settingsState.settings = next;
});
const saveSettingsMock = vi.fn(async () => {});

vi.mock('@/store/settingsStore', () => {
  const useSettingsStore = () => ({
    settings: settingsState.settings,
    setSettings: setSettingsMock,
    saveSettings: saveSettingsMock,
  });
  useSettingsStore.getState = () => ({
    settings: settingsState.settings,
    setSettings: setSettingsMock,
    saveSettings: saveSettingsMock,
  });
  return { useSettingsStore };
});

const makeBook = (): Book => ({
  hash: 'h1',
  format: 'EPUB',
  title: 'Book 1',
  sourceTitle: 'Book 1',
  author: 'A',
  createdAt: 1,
  updatedAt: 1,
});

const bookDataState = vi.hoisted(() => ({
  config: { updatedAt: 1, location: 'local-loc', booknotes: [] } as BookConfig,
}));
const getConfigMock = vi.fn((_key: string) => bookDataState.config);
const setConfigMock = vi.fn((_key: string, partial: Partial<BookConfig>) => {
  bookDataState.config = { ...bookDataState.config, ...partial };
});
const saveConfigMock = vi.fn(async () => {});
const getBookDataMock = vi.fn(() => ({ book: makeBook() }));

vi.mock('@/store/bookDataStore', () => {
  const state = {
    getConfig: getConfigMock,
    setConfig: setConfigMock,
    saveConfig: saveConfigMock,
    getBookData: getBookDataMock,
  };
  const useBookDataStore = <R>(selector?: (s: typeof state) => R) =>
    selector ? selector(state) : (state as unknown as R);
  useBookDataStore.getState = () => state;
  return { useBookDataStore };
});

vi.mock('@/store/readerStore', () => {
  const state = {
    getView: () => null,
    getViewsById: () => [],
    getViewState: () => ({ previewMode: false }),
  };
  const useReaderStore = <R>(selector?: (s: typeof state) => R) =>
    selector ? selector(state) : (state as unknown as R);
  useReaderStore.getState = () => state;
  return { useReaderStore };
});

// Mutable so lock tests can drive the real user path: dispatch the manual
// pull event, then change the location (a page turn) to make the open-book
// effect re-fire, instead of calling the uploaders directly.
const progressState = vi.hoisted(() => ({ location: 'local-loc' }));
vi.mock('@/store/readerProgressStore', () => ({
  useBookProgress: () => ({ location: progressState.location }),
}));

const { useFileSync } = await import('@/app/reader/hooks/useFileSync');

const noteA: BookNote = {
  id: 'a',
  type: 'annotation',
  cfi: 'epubcfi(/6/4!/4/2/2:0)',
  note: '',
  createdAt: 1,
  updatedAt: 1,
};
const noteB: BookNote = {
  id: 'b',
  type: 'annotation',
  cfi: 'epubcfi(/6/8!/4/2/2:0)',
  note: '',
  createdAt: 2,
  updatedAt: 2,
};

beforeEach(() => {
  vi.clearAllMocks();
  routing.backends = ['gdrive'];
  settingsState.settings = {
    webdav: { enabled: true, serverUrl: 'https://dav.example', username: 'u', password: 'p' },
    googleDrive: { enabled: true },
  } as unknown as SystemSettings;
  bookDataState.config = { updatedAt: 1, location: 'local-loc', booknotes: [] };
  progressState.location = 'local-loc';
  pushBookConfig.mockResolvedValue(undefined);
  pullBookConfig.mockResolvedValue({ applied: false } as never);
  pushBookFile.mockResolvedValue({ uploaded: true });
  pushBookCover.mockResolvedValue({ uploaded: true });
});

afterEach(() => {
  cleanup();
});

/** Let the engine build and the open-book pull run (fake timers). */
const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
};

describe('reader file sync', () => {
  test('a push carries the notes another device left on Drive', async () => {
    const { result } = renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pushBookConfig).toHaveBeenCalled());
    bookDataState.config = { updatedAt: 50, location: 'page-2', booknotes: [noteA] };
    pullBookConfig.mockResolvedValue({
      applied: true,
      mergedConfig: { updatedAt: 50, location: 'page-2', booknotes: [noteA, noteB] },
    } as never);
    await act(() => result.current.pushNow());
    expect(pushBookConfig.mock.calls.at(-1)?.[1].booknotes?.map((n) => n.id)).toEqual(['a', 'b']);
    expect(bookDataState.config.booknotes).toHaveLength(2);
  });

  test('a push is skipped when the remote copy cannot be read, and sent later', async () => {
    const { result } = renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pushBookConfig).toHaveBeenCalled());
    pushBookConfig.mockClear();
    pullBookConfig.mockRejectedValueOnce(new Error('network blip'));
    await act(() => result.current.pushNow());
    expect(pushBookConfig).not.toHaveBeenCalled();
    await act(() => eventDispatcher.dispatch('push-file-sync', { bookKey: 'h1-view1' }));
    await waitFor(() => expect(pushBookConfig).toHaveBeenCalledTimes(1));
  });

  test('"Send only" pushes without reading the remote copy', async () => {
    settingsState.settings = {
      googleDrive: { enabled: true, strategy: 'send' },
    } as unknown as SystemSettings;
    renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pushBookConfig).toHaveBeenCalled());
    expect(pullBookConfig).not.toHaveBeenCalled();
  });

  test('a highlight made while a pull is in flight survives it', async () => {
    let finish!: (v: never) => void;
    pullBookConfig.mockImplementationOnce(() => new Promise<never>((r) => (finish = r)));
    renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pullBookConfig).toHaveBeenCalledTimes(1));

    // The user highlights and turns a page before Drive answers.
    bookDataState.config = {
      ...bookDataState.config,
      updatedAt: 50,
      location: 'page-2',
      booknotes: [noteA],
    };
    finish({
      applied: true,
      mergedConfig: { updatedAt: 1, location: 'local-loc', booknotes: [noteB] },
      mergedNotes: [noteB],
    } as never);
    await waitFor(() => expect(saveConfigMock).toHaveBeenCalled());

    expect(bookDataState.config.booknotes?.map((n) => n.id).sort()).toEqual(['a', 'b']);
    expect(bookDataState.config.location).toBe('page-2');
  });

  test('a failed pull on open does not blind-push over the remote copy', async () => {
    pullBookConfig.mockRejectedValue(new Error('network blip'));
    renderHook(() => useFileSync('h1-view1'));
    await waitFor(() => expect(pushBookCover).toHaveBeenCalled());
    expect(pushBookConfig).not.toHaveBeenCalled();
  });

  test('tapping Sync after a failed push pushes again', async () => {
    pushBookConfig.mockRejectedValue(new Error('offline'));
    vi.useFakeTimers();
    try {
      renderHook(() => useFileSync('h1-view1'));
      await settle();
      await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
      expect(pushBookConfig).toHaveBeenCalled();
      pushBookConfig.mockReset();
      await act(async () => {
        await eventDispatcher.dispatch('push-file-sync', { bookKey: 'h1-view1' });
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(pushBookConfig).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test('a page turned while a push is in flight is pushed too', async () => {
    vi.useFakeTimers();
    try {
      pullBookConfig.mockResolvedValue({
        applied: true,
        mergedConfig: bookDataState.config,
      } as never);
      const { rerender, unmount } = renderHook(() => useFileSync('h1-view1'));
      let finish!: () => void;
      pushBookConfig.mockImplementationOnce(
        () => new Promise<undefined>((r) => (finish = () => r(undefined))),
      );
      await settle();
      await act(async () => void (await vi.advanceTimersByTimeAsync(5_100)));
      expect(pushBookConfig).toHaveBeenCalledTimes(1);

      bookDataState.config = { ...bookDataState.config, location: 'page-2', updatedAt: 50 };
      progressState.location = 'page-2';
      rerender();
      await act(async () => {
        finish();
        await vi.advanceTimersByTimeAsync(10_000);
      });
      unmount();
      expect(pushBookConfig.mock.calls.at(-1)?.[1].location).toBe('page-2');
    } finally {
      vi.useRealTimers();
    }
  });
});
