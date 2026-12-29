// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import type { FileSystem } from '@/types/system';
import type { EnvConfigType } from '@/services/environment';

vi.mock('@/readalong/stats/rekeyStats', () => ({ moveBookStats: vi.fn() }));
vi.mock('@/utils/md5', async (original) => ({
  ...(await original<typeof import('@/utils/md5')>()),
  partialMD5: async (file: File) => `new-${file.name[0]}`,
}));
vi.mock('@/libs/document', async (original) => ({
  ...(await original<typeof import('@/libs/document')>()),
  DocumentLoader: class {
    constructor(private file: File) {}
    async open() {
      const title = `Book ${this.file.name[0]}`;
      return {
        format: 'EPUB',
        book: {
          metadata: { title, author: 'A', language: 'en', identifier: title },
          getCover: async () => null,
        },
      };
    }
  },
}));

import { buildBookLookupIndex, importBook } from '@/services/bookService';
import { loadLibraryBooks, saveLibraryBooks } from '@/services/libraryService';
import { createImportedRowsCollector } from '@/app/library/utils/importedRows';
import { useLibraryStore } from '@/store/libraryStore';
import { getMetadataHash } from '@/utils/book';

// The library page's importBooksRun: one library snapshot and index for the
// whole batch, each returned book streamed into the store, one save at the end.
it('replacing two books with new versions in one import leaves no old copies behind', async () => {
  const files = new Map<string, string>();
  const fs = {
    exists: async (p: string) => p === '' || files.has(p),
    createDir: async () => {},
    removeDir: async () => {},
    removeFile: async () => {},
    copyFile: async () => {},
    getPrefix: async () => 'Books',
    readFile: async (p: string) => {
      if (!files.has(p)) throw new Error('ENOENT');
      return files.get(p)!;
    },
    writeFile: async (p: string, _b: unknown, c: string | File) => {
      files.set(p, typeof c === 'string' ? c : 'x');
    },
  } as unknown as FileSystem;
  const old = (id: string): Book =>
    ({
      hash: `old-${id}`,
      format: 'EPUB',
      title: `Book ${id}`,
      author: 'A',
      metaHash: getMetadataHash({
        title: `Book ${id}`,
        author: 'A',
        language: 'en',
        identifier: `Book ${id}`,
      }),
      createdAt: 1,
      updatedAt: 1,
    }) as Book;
  await saveLibraryBooks(fs, [old('1'), old('2')]);
  const url = async () => '';
  useLibraryStore.getState().setLibrary(await loadLibraryBooks(fs, url));

  const { library, updateBooks } = useLibraryStore.getState();
  const lookupIndex = buildBookLookupIndex(library);
  const collectImportedRows = createImportedRowsCollector(library);
  for (const name of ['1.epub', '2.epub']) {
    const imported = await importBook(fs, new File(['x'], name), library, {
      lookupIndex,
      saveBookConfig: async () => {},
      generateCoverImageUrl: url,
    });
    await updateBooks({} as EnvConfigType, collectImportedRows(imported!), { skipSave: true });
  }
  await saveLibraryBooks(fs, useLibraryStore.getState().library);

  const afterRestart = await loadLibraryBooks(fs, url);
  expect(
    afterRestart
      .filter((b) => !b.deletedAt)
      .map((b) => b.hash)
      .sort(),
  ).toEqual(['new-1', 'new-2']);
});
