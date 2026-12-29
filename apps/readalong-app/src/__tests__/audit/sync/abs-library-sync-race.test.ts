// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';

const during = vi.hoisted(() => ({ run: () => {} }));
vi.mock('@/libs/download', () => ({
  downloadFile: async () => {
    during.run();
    throw new Error('no cover');
  },
}));
vi.mock('@/services/audiobookshelf/createClient', () => ({
  createAbsClient: () => ({
    allowSelfSignedCert: false,
    buildCoverUrl: () => 'http://abs.local/cover',
    getLibraries: async () => [{ id: 'l1', mediaType: 'book' }],
    getLibraryItems: async () => [
      {
        id: 'i1',
        mediaType: 'book',
        media: { metadata: { title: 'New one', authorName: 'A' }, duration: 10, numAudioFiles: 1 },
      },
    ],
    getMe: async () => ({ mediaProgress: [] }),
  }),
}));

const { syncAbsServer } = await import('@/services/audiobookshelf/librarySync');
const { useLibraryStore } = await import('@/store/libraryStore');

test('reading, importing and deleting during an Audiobookshelf sync is not undone by it', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const row = (hash: string, over: Partial<Book> = {}) =>
    ({
      hash,
      format: 'EPUB',
      title: hash,
      author: 'A',
      createdAt: 1,
      updatedAt: 1,
      ...over,
    }) as Book;
  useLibraryStore.getState().setLibrary([row('read'), row('gone')]);
  during.run = () =>
    useLibraryStore
      .getState()
      .setLibrary([
        row('read', { progress: [50, 100], updatedAt: 9 }),
        row('gone', { deletedAt: 9, updatedAt: 9 }),
        row('imported'),
      ]);
  const appService = {
    resolveFilePath: async (p: string) => p,
    exists: async () => false,
    deleteFile: async () => {},
    saveLibraryBooks: async () => {},
    saveSettings: async () => {},
  } as unknown as AppService;
  await syncAbsServer(appService, { id: 's', name: 'S', url: 'http://abs.local' });
  const { library } = useLibraryStore.getState();
  expect(library.find((b) => b.hash === 'read')?.progress).toEqual([50, 100]);
  expect(library.find((b) => b.hash === 'gone')?.deletedAt).toBe(9);
  expect(library.some((b) => b.hash === 'imported')).toBe(true);
  expect(library.some((b) => b.title === 'New one')).toBe(true);
});
