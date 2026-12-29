// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadBookConfig, saveBookConfig } from '@/services/bookService';
import { saveLibraryBooks } from '@/services/libraryService';
import { loadSettings } from '@/services/settingsService';
import { READALONG_SETTINGS_VERSION } from '@/readalong/migrations';
import { DEFAULT_SYSTEM_SETTINGS, SETTINGS_FILENAME } from '@/services/constants';
import type { Book, BookConfig } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { FileSystem } from '@/types/system';

const makeFs = () => {
  const files = new Map<string, string>();
  const hooks = {
    beforeRead: async (_path: string) => {},
    // Return false to stop the write from landing whole.
    onWrite: (_path: string, _content: string): boolean => true,
  };
  const fs = {
    exists: async (path: string) => path === '' || files.has(path),
    createDir: async () => {},
    readFile: async (path: string) => {
      await hooks.beforeRead(path);
      const value = files.get(path);
      if (value === undefined) throw new Error(`ENOENT: ${path}`);
      return value;
    },
    writeFile: async (path: string, _base: unknown, content: string) => {
      if (hooks.onWrite(path, content)) files.set(path, content);
    },
    copyFile: async (src: string, _b: unknown, dst: string) => {
      files.set(dst, files.get(src)!);
    },
    removeFile: async (path: string) => {
      files.delete(path);
    },
    getPrefix: async () => 'Books',
  } as unknown as FileSystem;
  return { fs, files, hooks };
};

const book = (hash: string, extra: Partial<Book> = {}): Book =>
  ({ hash, format: 'EPUB', title: hash, author: '', createdAt: 1, updatedAt: 1, ...extra }) as Book;

beforeEach(() => localStorage.clear());

describe('per-book config survives the app being killed during a save', () => {
  it('keeps the notes when any one write of a save is cut short', async () => {
    const config = {
      updatedAt: 1,
      location: 'epubcfi(/6/2)',
      progress: [5, 10],
      booknotes: [{ id: 'n1', type: 'annotation', cfi: 'epubcfi(/6/2)', note: 'mine' }],
    } as unknown as BookConfig;
    const settings = { globalViewSettings: {} } as SystemSettings;
    for (let killAt = 0; killAt < 4; killAt++) {
      const { fs, files, hooks } = makeFs();
      await saveBookConfig(fs, book('h'), config, settings);
      let n = 0;
      hooks.onWrite = (path, content) => {
        const i = n++;
        if (i === killAt) files.set(path, content.slice(0, 10));
        return i < killAt;
      };
      await saveBookConfig(fs, book('h'), { ...config, progress: [6, 10] }, settings);
      hooks.onWrite = () => true;
      const loaded = await loadBookConfig(fs, book('h'), settings);
      expect(
        loaded.booknotes?.map((b) => b.id),
        `killed at write ${killAt}`,
      ).toEqual(['n1']);
    }
  });
});

describe('a book config with no spare copy yet', () => {
  it('loads as before', async () => {
    const { fs, files } = makeFs();
    const settings = { globalViewSettings: {} } as SystemSettings;
    files.set('h/config.json', JSON.stringify({ updatedAt: 1, location: 'a' }));
    expect((await loadBookConfig(fs, book('h'), settings)).location).toBe('a');
    expect((await loadBookConfig(fs, book('other'), settings)).location).toBeUndefined();
  });
});

describe('library.json saves', () => {
  it('a slower earlier save does not overwrite a later one', async () => {
    const { fs, files, hooks } = makeFs();
    files.set('library.json', JSON.stringify([book('a'), book('b')]));
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    let first = true;
    hooks.beforeRead = async () => {
      if (!first) return;
      first = false;
      await slow;
    };
    const deletedA = book('a', { deletedAt: 5 });
    // Deleting two books at once: each delete saves the library as it is then.
    const s1 = saveLibraryBooks(fs, [deletedA, book('b')]);
    const s2 = saveLibraryBooks(fs, [deletedA, book('b', { deletedAt: 6 })]);
    await Promise.race([s2, new Promise((r) => setTimeout(r, 20))]);
    release();
    await Promise.all([s1, s2]);
    const saved = JSON.parse(files.get('library.json')!) as Book[];
    expect(saved.filter((b) => !b.deletedAt).map((b) => b.hash)).toEqual([]);
  });
});

describe('Readalong settings migration', () => {
  it('reaches every caller of loadSettings, so a stale copy cannot undo it', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const { fs, files } = makeFs();
    files.set(
      SETTINGS_FILENAME,
      JSON.stringify({ ...DEFAULT_SYSTEM_SETTINGS, version: 1, replicaDeviceId: 'd' }),
    );
    const settings = await loadSettings({ fs, isMobile: true, isAppDataSandbox: true });
    expect(settings.readalongSettingsVersion).toBe(READALONG_SETTINGS_VERSION);
  });
});
