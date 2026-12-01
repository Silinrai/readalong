// @vitest-environment happy-dom
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { useTransferStore } from '@/store/transferStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';
import type { Book } from '@/types/book';
import { runFileBookDownload } from '@/services/sync/file/runLibrarySync';

vi.mock('@/services/sync/file/runLibrarySync', () => ({
  runFileBookDownload: vi.fn(async () => true),
}));
vi.mock('@/utils/event', () => ({ eventDispatcher: { dispatch: vi.fn() } }));

import { transferManager } from '@/services/transferManager';

const makeBook = (overrides: Partial<Book> = {}): Book => ({
  hash: 'hash1',
  format: 'EPUB',
  title: 'Test Book',
  author: 'Author',
  createdAt: 1000,
  updatedAt: 2000,
  uploadedAt: 1500,
  ...overrides,
});

const resetTransferManager = () => {
  const mgr = transferManager as unknown as Record<string, unknown>;
  mgr['isInitialized'] = false;
  mgr['isInitializing'] = false;
  mgr['isProcessing'] = false;
  mgr['appService'] = null;
  mgr['getLibrary'] = null;
  mgr['updateBook'] = null;
  mgr['_'] = null;
  (mgr['abortControllers'] as Map<string, AbortController>).clear();
  let resolveReady: () => void = () => {};
  mgr['readyPromise'] = new Promise<void>((res) => {
    resolveReady = res;
  });
  mgr['readyResolve'] = resolveReady;
};

const t = (key: string, params?: Record<string, string | number>) =>
  params
    ? Object.entries(params).reduce((acc, [k, v]) => acc.replace(`{{${k}}}`, String(v)), key)
    : key;

const setDrive = (enabled: boolean) =>
  useSettingsStore.setState({
    settings: { version: 1, googleDrive: { enabled } } as SystemSettings,
  });

const init = async (library: Book[], updateBook = vi.fn(async () => {})) => {
  await transferManager.initialize({} as AppService, () => library, updateBook, t);
  return updateBook;
};

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await vi.runOnlyPendingTimersAsync();
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  useTransferStore.setState({
    transfers: {},
    isQueuePaused: false,
    isTransferQueueOpen: false,
    maxConcurrent: 2,
    activeCount: 0,
  });
  resetTransferManager();
  vi.clearAllMocks();
  vi.mocked(runFileBookDownload).mockResolvedValue(true);
  localStorage.clear();
  setDrive(true);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('TransferManager', () => {
  test('refuses to queue before it is initialized', () => {
    expect(transferManager.queueDownload(makeBook())).toBeNull();
  });

  test('queues a book download once, however often it is asked', async () => {
    useTransferStore.setState({ isQueuePaused: true });
    await init([makeBook()]);
    const first = transferManager.queueDownload(makeBook());
    const second = transferManager.queueDownload(makeBook());
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    expect(Object.keys(useTransferStore.getState().transfers)).toHaveLength(1);
  });

  test('does not queue a streamed audiobook as a file download', async () => {
    await init([]);
    expect(transferManager.queueDownload(makeBook({ format: 'ABS' }))).toBeNull();
  });

  test('downloads the book from Google Drive and marks it downloaded', async () => {
    const book = makeBook();
    const updateBook = await init([book]);
    const id = transferManager.queueDownload(book)!;
    await settle();
    expect(runFileBookDownload).toHaveBeenCalledWith(
      expect.anything(),
      book,
      expect.any(Function),
      id,
    );
    expect(book.downloadedAt).toBeTypeOf('number');
    expect(updateBook).toHaveBeenCalledWith(book);
    expect(useTransferStore.getState().transfers[id]?.status).toBe('completed');
  });

  test('fails the transfer when Google Drive does not have the file', async () => {
    vi.mocked(runFileBookDownload).mockResolvedValue(false);
    const book = makeBook();
    await init([book]);
    const id = transferManager.queueDownload(book)!;
    useTransferStore.setState((s) => ({
      transfers: { ...s.transfers, [id]: { ...s.transfers[id]!, maxRetries: 0 } },
    }));
    await settle();
    expect(book.downloadedAt).toBeUndefined();
    expect(useTransferStore.getState().transfers[id]?.status).toBe('failed');
  });
});
