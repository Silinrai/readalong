// Readalong: finished audiobooks from the PC queue, read from Google Drive.
//
// The queue copies every finished audiobook into "<Audiobook Inbox>/Finished"
// (genqueue/inbox.py). When that folder is synced to Google Drive (Drive for
// desktop), the app finds it by name and imports each EPUB it hasn't seen, or
// has seen in an older version (re-voiced: the file's modified time changes).
import type { DriveAuth, FetchFn } from '@/services/sync/providers/gdrive/GoogleDriveProvider';
import {
  FOLDER_MIME,
  childrenQuery,
  escapeDriveLiteral,
  listUrl,
} from '@/services/sync/providers/gdrive/driveRest';

export const INBOX_FOLDER = 'Audiobook Inbox';
export const FINISHED_FOLDER = 'Finished';

export interface DriveInboxBook {
  id: string;
  name: string;
  modifiedTime: string;
}

interface DriveFile {
  id: string;
  name: string;
  mimeType?: string;
  modifiedTime?: string;
}

const listAll = async (auth: DriveAuth, fetchFn: FetchFn, query: string) => {
  const files: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const token = await auth.getAccessToken();
    const res = await fetchFn(listUrl(query, pageToken), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401 && auth.invalidate) await auth.invalidate(token);
    if (!res.ok) throw new Error(`Google Drive answered ${res.status}`);
    const body = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string };
    files.push(...(body.files ?? []));
    pageToken = body.nextPageToken;
  } while (pageToken);
  return files;
};

const folderNamed = (name: string) =>
  `name = '${escapeDriveLiteral(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false`;

/** Every EPUB in "Audiobook Inbox/Finished", wherever the inbox sits in Drive
 *  (My Drive, or a computer backed up by Drive for desktop). */
export const listInboxBooks = async (
  auth: DriveAuth,
  fetchFn: FetchFn,
): Promise<DriveInboxBook[]> => {
  const books: DriveInboxBook[] = [];
  for (const inbox of await listAll(auth, fetchFn, folderNamed(INBOX_FOLDER))) {
    const finished = await listAll(
      auth,
      fetchFn,
      `${folderNamed(FINISHED_FOLDER)} and '${inbox.id}' in parents`,
    );
    for (const folder of finished) {
      for (const f of await listAll(auth, fetchFn, childrenQuery(folder.id))) {
        if (f.mimeType !== FOLDER_MIME && f.name.toLowerCase().endsWith('.epub')) {
          books.push({ id: f.id, name: f.name, modifiedTime: f.modifiedTime ?? '' });
        }
      }
    }
  }
  return books;
};

/** The books not imported yet, or changed since they were. */
export const inboxBooksToImport = (
  books: DriveInboxBook[],
  imported: Record<string, string> | undefined,
): DriveInboxBook[] => books.filter((b) => imported?.[b.id] !== b.modifiedTime);

/** "Title (narrated).epub" -> "Title". */
export const inboxBookTitle = (name: string): string =>
  name
    .replace(/\.epub$/i, '')
    .replace(/\s*\((narrated|synced)\)$/i, '')
    .trim() || name;
