import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  downloads: [] as { url: string; finish: () => void }[],
  jobs: [] as object[],
  drive: [] as object[],
  cache: new Set<string>(),
  autoFinish: false,
}));
vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: async () => new Response(JSON.stringify({ jobs: h.jobs, summary: {} })),
}));
vi.mock('@/utils/transfer', async (orig) => ({
  ...(await orig<typeof import('@/utils/transfer')>()),
  tauriDownload: (url: string, dst: string) =>
    new Promise((resolve) => {
      const finish = () => {
        h.cache.add(dst.replace('/cache/', ''));
        resolve({ 'content-type': 'application/epub+zip' });
      };
      h.downloads.push({ url, finish });
      if (h.autoFinish) finish();
    }),
}));
vi.mock('@/services/environment', async (orig) => ({
  ...(await orig<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => true,
  isWebAppPlatform: () => false,
}));
vi.mock('@/services/sync/providers/gdrive/buildGoogleDriveProvider', () => ({
  isAndroidApp: () => true,
}));
vi.mock('@/services/sync/providers/gdrive/AndroidDriveAuth', () => ({
  AndroidDriveAuth: class {
    getAccessToken = async () => 't';
  },
}));
vi.mock('@/readalong/audiobookQueue/driveInbox', async (orig) => ({
  ...(await orig<typeof import('@/readalong/audiobookQueue/driveInbox')>()),
  listInboxBooks: async () => h.drive,
}));
vi.mock('@/context/EnvContext', () => {
  const env = {
    envConfig: {},
    appService: {
      createDir: async () => {},
      resolveFilePath: async (p: string) => `/cache/${p}`,
      exists: async (p: string) => h.cache.has(p),
      readDirectory: async (dir: string) =>
        [...h.cache].filter((p) => p.startsWith(dir)).map((p) => ({ path: p.split('/')[1]! })),
      deleteFile: async (p: string) => void h.cache.delete(p),
    },
  };
  return { useEnv: () => env };
});
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/helpers/settings', () => ({
  saveSysSettings: async (_e: unknown, key: string, value: unknown) => {
    const { settings } = useSettingsStore.getState();
    useSettingsStore.setState({ settings: { ...settings, [key]: value } });
  },
}));

import {
  useAudiobookAutoImport,
  useDriveInboxImport,
} from '@/readalong/audiobookQueue/useQueueConnection';
import { useAudiobookQueueStore } from '@/readalong/audiobookQueue/queueStore';
import { retryRejectedBooks } from '@/readalong/audiobookQueue/importRunner';
import { ttsSessionManager } from '@/services/tts/TTSSessionManager';
import { eventDispatcher } from '@/utils/event';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';

const finished = {
  id: 'j1',
  title: 'Dune',
  checksum: 'c',
  state: 'completed',
  has_output: true,
  finished_at: Date.parse('2026-12-01T10:00:00Z') / 1000,
  progress: { actual: {} },
};
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

describe('bringing finished audiobooks into the library', () => {
  beforeEach(() => {
    h.downloads.length = 0;
    h.jobs = [];
    h.drive = [];
    h.cache.clear();
    retryRejectedBooks();
    h.autoFinish = false;
    useSettingsStore.setState({
      settings: {
        audiobookQueueUrl: 'http://pc:3910',
        audiobookQueueToken: 't',
        googleDrive: { enabled: true },
      } as unknown as SystemSettings,
    });
  });
  afterEach(cleanup);

  test('PC queue: leaving the library mid-download does not replace a book behind the reader', async () => {
    h.jobs = [finished];
    const importBooks = vi.fn(async () => ({ importedCount: 1, failedPaths: [] }));
    const { unmount } = renderHook(() => useAudiobookAutoImport(true, importBooks));
    await flush();
    expect(h.downloads).toHaveLength(1);
    unmount(); // a book was opened
    h.downloads[0]!.finish();
    await flush();
    expect(importBooks).not.toHaveBeenCalled();
  });

  test('Drive inbox: leaving the library mid-download imports nothing either', async () => {
    h.drive = [
      { id: 'd1', name: 'Dune (narrated).epub', modifiedTime: '2026-12-01T10:00:12.000Z' },
    ];
    const importBooks = vi.fn(async () => ({ importedCount: 1, failedPaths: [] }));
    const { unmount } = renderHook(() => useDriveInboxImport(true, importBooks));
    await flush();
    expect(h.downloads).toHaveLength(1);
    unmount();
    h.downloads[0]!.finish();
    await flush();
    expect(importBooks).not.toHaveBeenCalled();
  });

  test('a book does not replace the one being narrated; it comes in afterwards', async () => {
    h.jobs = [finished];
    const importBooks = vi.fn(async () => ({ importedCount: 1, failedPaths: [] }));
    const state = vi.spyOn(ttsSessionManager, 'getPlaybackState').mockReturnValue(null);
    renderHook(() => useAudiobookAutoImport(true, importBooks));
    await flush();
    state.mockReturnValue('playing'); // started while it was downloading
    h.downloads[0]!.finish();
    await flush();
    expect(importBooks).not.toHaveBeenCalled();
    await act(() => eventDispatcher.dispatch('readalong-queue-import-now', {}));
    expect(importBooks).not.toHaveBeenCalled();
    state.mockReturnValue(null);
    await act(() => eventDispatcher.dispatch('readalong-queue-import-now', {}));
    expect(importBooks).toHaveBeenCalledTimes(1);
    expect(h.downloads).toHaveLength(1);
    state.mockRestore();
  });

  test.each([
    ['Dune', 1],
    ['Emma', 0],
  ])('with "%s" paused, its player is closed first: %i', async (title, stops) => {
    h.autoFinish = true;
    h.jobs = [finished];
    const order: string[] = [];
    vi.spyOn(ttsSessionManager, 'getPlaybackState').mockReturnValue('paused');
    vi.spyOn(ttsSessionManager, 'getActiveTitle').mockReturnValue(title);
    vi.spyOn(ttsSessionManager, 'stopActive').mockImplementation(async () => {
      order.push('stop');
    });
    renderHook(() =>
      useAudiobookAutoImport(true, async () => {
        order.push('import');
        return { importedCount: 1, failedPaths: [] };
      }),
    );
    await flush();
    vi.restoreAllMocks();
    expect(order).toEqual([...Array(stops).fill('stop'), 'import']);
  });

  test('the finished download is kept and imported when the library opens again', async () => {
    h.jobs = [finished];
    h.cache.add('readalong-queue/old-1.epub'); // left by an app that was closed
    const importBooks = vi.fn(async () => ({ importedCount: 1, failedPaths: [] }));
    const { unmount } = renderHook(() => useAudiobookAutoImport(true, importBooks));
    await flush();
    unmount();
    h.downloads[0]!.finish();
    await flush();
    expect([...h.cache]).toEqual(['readalong-queue/j1-3.epub']);
    renderHook(() => useAudiobookAutoImport(true, importBooks));
    await flush();
    expect(h.downloads).toHaveLength(1);
    expect(importBooks).toHaveBeenCalledTimes(1);
    expect(h.cache.size).toBe(0);
  });

  test('a file the library refuses is not downloaded again until the user asks', async () => {
    h.autoFinish = true;
    h.jobs = [finished];
    h.drive = [{ id: 'd1', name: 'Other (narrated).epub', modifiedTime: '2026-12-01T10:00:12Z' }];
    const toasts = vi.fn();
    eventDispatcher.on('toast', toasts);
    const refuse = async () => ({ importedCount: 0, failedPaths: ['x'] });
    const open = () => {
      const pc = renderHook(() => useAudiobookAutoImport(true, refuse));
      const drive = renderHook(() => useDriveInboxImport(true, refuse));
      return () => {
        pc.unmount();
        drive.unmount();
      };
    };
    const close = open();
    await flush();
    expect(h.downloads).toHaveLength(2);
    expect(useAudiobookQueueStore.getState().importErrors['j1']).toBeTruthy();
    expect(toasts).toHaveBeenCalledTimes(1); // Drive has no row to show it on
    close();
    open();
    await flush();
    expect(h.downloads).toHaveLength(2);
    await act(() => eventDispatcher.dispatch('readalong-queue-import-now', {}));
    expect(h.downloads).toHaveLength(4);
    eventDispatcher.off('toast', toasts);
  });

  test('a book brought in from the PC is not downloaded again from Drive', async () => {
    h.autoFinish = true;
    h.jobs = [finished];
    h.drive = [
      { id: 'd1', name: 'Dune (narrated).epub', modifiedTime: '2026-12-01T10:00:12.000Z' },
    ];
    const importBooks = vi.fn(async () => ({ importedCount: 1, failedPaths: [] }));
    renderHook(() => useAudiobookAutoImport(true, importBooks));
    await flush();
    renderHook(() => useDriveInboxImport(true, importBooks));
    await flush();
    expect(h.downloads.map((d) => d.url)).toHaveLength(1);
  });

  test('nor the other way round, while a new version still comes in', async () => {
    h.autoFinish = true;
    h.drive = [
      { id: 'd1', name: 'Dune (narrated).epub', modifiedTime: '2026-12-01T10:00:12.000Z' },
    ];
    const importBooks = vi.fn(async () => ({ importedCount: 1, failedPaths: [] }));
    renderHook(() => useDriveInboxImport(true, importBooks));
    await flush();
    h.jobs = [finished];
    renderHook(() => useAudiobookAutoImport(true, importBooks));
    await flush();
    expect(h.downloads).toHaveLength(1);
    expect(useSettingsStore.getState().settings.audiobookQueueImported).toEqual({ j1: 'c#3' });
    h.drive = [
      { id: 'd1', name: 'Dune (narrated).epub', modifiedTime: '2026-12-03T10:00:00.000Z' },
    ];
    await act(() => eventDispatcher.dispatch('readalong-queue-import-now', {}));
    expect(h.downloads).toHaveLength(2);
  });
});
