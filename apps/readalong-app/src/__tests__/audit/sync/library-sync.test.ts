// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { Book, BookConfig } from '@/types/book';
import type { AppService } from '@/types/system';
import type { FileSyncProvider } from '@/services/sync/file/provider';
import { FileSyncError } from '@/services/sync/file/provider';

/** Library-wide Drive sync against a flaky network and a library that moves under it. */

const remote = vi.hoisted(() => ({ provider: null as unknown }));
vi.mock('@/services/sync/file/providerRegistry', () => ({
  createFileSyncProvider: async () => remote.provider,
}));
vi.mock('@/services/sync/file/fonts', () => ({ syncFonts: async () => {}, downloadFont: vi.fn() }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));

const disk = new Map<string, BookConfig>();
const appService = {
  loadBookConfig: async (b: Book) => disk.get(b.hash) ?? { updatedAt: 0, booknotes: [] },
  saveBookConfig: async (b: Book, c: BookConfig) => void disk.set(b.hash, c),
  saveLibraryBooks: async () => {},
  saveSettings: async () => {},
  generateCoverImageUrl: async () => '',
  writeFile: async () => {},
  exists: async () => false,
} as unknown as AppService;
const envConfig = { getAppService: async () => appService };
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig }) }));

const { FileSyncEngine } = await import('@/services/sync/file/engine');
const { createAppLocalStore } = await import('@/services/sync/file/appLocalStore');
const { useLibraryFileSync } = await import('@/app/library/hooks/useLibraryFileSync');
const { useLibraryStore } = await import('@/store/libraryStore');
const { useSettingsStore } = await import('@/store/settingsStore');

const book = (hash: string, over: Partial<Book> = {}): Book => ({
  hash,
  format: 'EPUB',
  title: hash,
  sourceTitle: hash,
  author: 'A',
  createdAt: 1,
  updatedAt: 1,
  ...over,
});
const note = (id: string) => ({
  id,
  type: 'annotation' as const,
  cfi: 'epubcfi(/6/4!/4/2/2:0)',
  note: '',
  createdAt: 1,
  updatedAt: 1,
});
const index = (books: Book[]) => JSON.stringify({ schemaVersion: 1, books, updatedAt: 1 });
const remoteConfig = (hash: string) =>
  JSON.stringify({
    schemaVersion: 1,
    bookHash: hash,
    config: { location: 'peer', updatedAt: 100 },
    booknotes: [note('peer-note')],
    writerDeviceId: 'peer',
    writerVersion: 'readalong-webdav-1',
    updatedAt: 100,
  });

let files: Map<string, string>;
const makeProvider = (over: Partial<FileSyncProvider> = {}): FileSyncProvider => ({
  rootPath: '/',
  readText: async (p) => files.get(p) ?? null,
  readBinary: async () => null,
  head: async () => null,
  list: async () => [],
  writeText: async (p, body) => void files.set(p, body),
  writeBinary: async () => {},
  ensureDir: async () => {},
  deleteDir: async () => {},
  ...over,
});
const settings = { version: 1, googleDrive: { enabled: true, deviceId: 'me' } } as never;
const engineFor = (provider: FileSyncProvider) =>
  new FileSyncEngine(provider, createAppLocalStore({ appService, settings, envConfig }));
const CONFIG = '/Readalong/books/h1/config.json';
const INDEX = '/Readalong/library.json';
const opts = { syncBooks: false, deviceId: 'me' };
const live = (hash: string) => useLibraryStore.getState().library.find((b) => b.hash === hash);

beforeEach(() => {
  files = new Map();
  disk.clear();
  useSettingsStore.setState({ settings });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('library file sync', () => {
  test('a config that failed to download is fetched again by the next run', async () => {
    files.set(INDEX, index([book('h1', { updatedAt: 100 })]));
    files.set(CONFIG, remoteConfig('h1'));
    useLibraryStore.getState().setLibrary([book('h1')]);
    let blip = true;
    const provider = makeProvider({
      readText: async (p) => {
        if (p === CONFIG && blip) throw new FileSyncError('blip', 'NETWORK');
        return files.get(p) ?? null;
      },
    });
    await engineFor(provider).syncLibrary(useLibraryStore.getState().library, opts);
    blip = false;
    await engineFor(provider).syncLibrary(useLibraryStore.getState().library, opts);
    expect(disk.get('h1')?.booknotes?.map((n) => n.id)).toEqual(['peer-note']);
  });

  // The other book makes the run republish library.json, whose row for h1 is
  // what tells the next run that h1's config is still to be fetched.
  test.each([
    false,
    true,
  ])('a failed config download survives an index publish (full sync: %s)', async (fullSync) => {
    files.set(INDEX, index([book('h1', { updatedAt: 100 })]));
    files.set(CONFIG, remoteConfig('h1'));
    useLibraryStore.getState().setLibrary([book('h1'), book('h2')]);
    let blip = true;
    const provider = makeProvider({
      readText: async (p) => {
        if (p === CONFIG && blip) throw new FileSyncError('blip', 'NETWORK');
        return files.get(p) ?? null;
      },
    });
    await engineFor(provider).syncLibrary(useLibraryStore.getState().library, {
      ...opts,
      fullSync,
    });
    const published = JSON.parse(files.get(INDEX)!).books as Book[];
    expect(published.map((b) => b.hash).sort()).toEqual(['h1', 'h2']);
    expect(published.find((b) => b.hash === 'h1')?.updatedAt).toBe(100);
    blip = false;
    await engineFor(provider).syncLibrary(useLibraryStore.getState().library, opts);
    expect(disk.get('h1')?.booknotes?.map((n) => n.id)).toEqual(['peer-note']);
  });

  test('a push whose merge read failed does not overwrite the remote notes', async () => {
    files.set(INDEX, index([book('h1', { updatedAt: 100 })]));
    files.set(CONFIG, remoteConfig('h1'));
    disk.set('h1', { updatedAt: 200, location: 'mine', booknotes: [note('my-note')] });
    useLibraryStore.getState().setLibrary([book('h1', { updatedAt: 200 })]);
    const provider = makeProvider({
      readText: async (p) => {
        if (p === CONFIG) throw new FileSyncError('blip', 'NETWORK');
        return files.get(p) ?? null;
      },
    });
    await engineFor(provider).syncLibrary(useLibraryStore.getState().library, opts);
    expect(files.get(CONFIG)).toContain('peer-note');
  });

  test('a book deleted while a sync is reading it stays deleted', async () => {
    files.set(INDEX, index([book('h1', { updatedAt: 100 })]));
    files.set(CONFIG, remoteConfig('h1'));
    useLibraryStore.getState().setLibrary([book('h1')]);
    const provider = makeProvider({
      readText: async (p) => {
        if (p === CONFIG) {
          useLibraryStore.getState().setLibrary([book('h1', { deletedAt: 500, updatedAt: 500 })]);
        }
        return files.get(p) ?? null;
      },
    });
    await engineFor(provider).syncLibrary(useLibraryStore.getState().library, opts);
    expect(live('h1')?.deletedAt).toBe(500);
  });

  test('a highlight saved while the config downloads is merged, not overwritten', async () => {
    files.set(INDEX, index([book('h1', { updatedAt: 100 })]));
    files.set(CONFIG, remoteConfig('h1'));
    useLibraryStore.getState().setLibrary([book('h1')]);
    const provider = makeProvider({
      readText: async (p) => {
        if (p === CONFIG) disk.set('h1', { updatedAt: 200, booknotes: [note('my-note')] });
        return files.get(p) ?? null;
      },
    });
    await engineFor(provider).syncLibrary(useLibraryStore.getState().library, opts);
    expect(
      disk
        .get('h1')
        ?.booknotes?.map((n) => n.id)
        .sort(),
    ).toEqual(['my-note', 'peer-note']);
  });

  test('a change made while a pass is running is synced after it', async () => {
    vi.useFakeTimers();
    let release: () => void = () => {};
    let held = false;
    remote.provider = makeProvider({
      readText: async (p) => {
        if (p === INDEX && !held) {
          held = true;
          await new Promise<void>((r) => (release = r));
        }
        return files.get(p) ?? null;
      },
    });
    useLibraryStore.getState().setLibrary([book('h1')]);
    renderHook(() => useLibraryFileSync());
    const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await tick(6_000);
    expect(held).toBe(true);
    // Imported while the first pass is still talking to Drive.
    act(() => useLibraryStore.getState().setLibrary([book('h1'), book('h2')]));
    await tick(6_000);
    release();
    await tick(60_000);
    const hashes = JSON.parse(files.get(INDEX)!).books.map((b: Book) => b.hash);
    expect(hashes).toEqual(expect.arrayContaining(['h1', 'h2']));
  });
});
