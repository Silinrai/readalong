import { expect, it, vi } from 'vitest';
import type { Book } from '@/types/book';
import type { FileSystem } from '@/types/system';

const METADATA = { title: 'T', author: 'A', language: 'en', identifier: 'id' };
const moveBookStats = vi.hoisted(() => vi.fn());
vi.mock('@/readalong/stats/rekeyStats', () => ({ moveBookStats }));
vi.mock('@/utils/md5', async (original) => ({
  ...(await original<typeof import('@/utils/md5')>()),
  partialMD5: async () => 'first',
}));
vi.mock('@/libs/document', async (original) => ({
  ...(await original<typeof import('@/libs/document')>()),
  DocumentLoader: class {
    async open() {
      return { format: 'EPUB', book: { metadata: METADATA, getCover: async () => null } };
    }
  },
}));

import { importBook } from '@/services/bookService';
import { getMetadataHash } from '@/utils/book';

it('moves the statistics of the version an import retires onto the one it keeps', async () => {
  const row = (hash: string, deletedAt: number | null) =>
    ({ hash, deletedAt, format: 'EPUB', title: 'T', metaHash: getMetadataHash(METADATA) }) as Book;
  const fs = {
    exists: async () => false,
    createDir: async () => {},
    writeFile: async () => {},
  } as unknown as FileSystem;
  // The older file is imported again while its replacement is on the shelf.
  await importBook(fs, new File(['x'], 't.epub'), [row('first', 5), row('second', null)], {
    saveBookConfig: async () => {},
    generateCoverImageUrl: async () => '',
  });
  expect(moveBookStats).toHaveBeenCalledWith(
    'second',
    expect.objectContaining({ bookMd5: 'first' }),
  );
});
