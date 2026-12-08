import { describe, expect, test, vi } from 'vitest';
import {
  inboxBookTitle,
  inboxBooksToImport,
  listInboxBooks,
} from '@/readalong/audiobookQueue/driveInbox';
import type { DriveAuth, FetchFn } from '@/services/sync/providers/gdrive/GoogleDriveProvider';

const FOLDER = 'application/vnd.google-apps.folder';

/** A fake Drive answering files.list by the q parameter. */
const fakeDrive = (answer: (q: string) => object[]) =>
  vi.fn(async (url: string) => {
    const q = new URL(url).searchParams.get('q') ?? '';
    return new Response(JSON.stringify({ files: answer(q) }), { status: 200 });
  }) as unknown as FetchFn;

const auth: DriveAuth = { getAccessToken: async () => 'tok' };

describe('listInboxBooks', () => {
  test('finds the EPUBs in "Audiobook Inbox/Finished" and nothing else', async () => {
    const fetchFn = fakeDrive((q) => {
      if (q.startsWith("name = 'Audiobook Inbox'"))
        return [{ id: 'inbox', name: 'Audiobook Inbox' }];
      if (q.startsWith("name = 'Finished'") && q.includes("'inbox' in parents"))
        return [{ id: 'fin', name: 'Finished' }];
      if (q.startsWith("'fin' in parents"))
        return [
          {
            id: 'a',
            name: 'Book A (narrated).epub',
            mimeType: 'application/epub+zip',
            modifiedTime: 't1',
          },
          { id: 'n', name: 'notes.txt', mimeType: 'text/plain', modifiedTime: 't1' },
          { id: 'd', name: 'old.epub', mimeType: FOLDER, modifiedTime: 't1' },
        ];
      return [];
    });
    expect(await listInboxBooks(auth, fetchFn)).toEqual([
      { id: 'a', name: 'Book A (narrated).epub', modifiedTime: 't1' },
    ]);
  });

  test('no inbox in Drive: no books', async () => {
    expect(
      await listInboxBooks(
        auth,
        fakeDrive(() => []),
      ),
    ).toEqual([]);
  });

  test('a Drive error is thrown, so the check is tried again later', async () => {
    const fetchFn = vi.fn(async () => new Response('', { status: 403 })) as unknown as FetchFn;
    await expect(listInboxBooks(auth, fetchFn)).rejects.toThrow(/403/);
  });
});

describe('inboxBooksToImport', () => {
  const books = [
    { id: 'a', name: 'A.epub', modifiedTime: 't2' },
    { id: 'b', name: 'B.epub', modifiedTime: 't1' },
    { id: 'c', name: 'C.epub', modifiedTime: 't1' },
  ];
  test('new books and changed (re-voiced) books, not ones already imported', () => {
    expect(inboxBooksToImport(books, { a: 't1', b: 't1' }).map((b) => b.id)).toEqual(['a', 'c']);
    expect(inboxBooksToImport(books, undefined)).toHaveLength(3);
  });
});

describe('inboxBookTitle', () => {
  test('drops the "(narrated)" suffix and extension', () => {
    expect(inboxBookTitle('He Who Fights (narrated).epub')).toBe('He Who Fights');
    expect(inboxBookTitle('Plain.EPUB')).toBe('Plain');
  });

  test('drops the "(synced)" suffix of a synced audiobook', () => {
    expect(inboxBookTitle('He Who Fights (synced).epub')).toBe('He Who Fights');
  });
});
