// Readalong: brings finished audiobooks into the library, one after another,
// for both places they come from (the PC queue and Google Drive).
import type { SelectedFile } from '@/hooks/useFileSelector';
import { ttsSessionManager } from '@/services/tts/TTSSessionManager';
import type { AppService } from '@/types/system';
import { inboxBookTitle } from './driveInbox';

export type ImportBooks = (
  files: SelectedFile[],
  groupId?: string,
  options?: { silent?: boolean },
) => Promise<{ importedCount: number; failedPaths: string[] }>;

export interface ReadyBook {
  name: string;
  /** Its download in the cache; '' in the web build. Different for each
   *  version of the book, so one kept from last time is never out of date. */
  tempPath: string;
  fetch: () => Promise<SelectedFile>;
  /** It is in the library: record that, and tell the user. */
  imported: () => Promise<void>;
  failed: (message: string, rejected: boolean) => void;
}

// Files the library refused. They would be refused again, so they aren't
// downloaded again (hundreds of MB, every few minutes) until the user asks.
const rejected = new Set<string>();

export const retryRejectedBooks = () => rejected.clear();

// Narration carries on in the library after the reader closes, and an import
// may replace the very file it is reading from. Everything waits for it: titles
// can be edited, so they can't rule out that this is the same book.
const isNarrating = () => ttsSessionManager.getPlaybackState() === 'playing';

const plainTitle = (title: string) => title.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Paused in this book: save its place and close the player, so Play opens the
 *  new version instead of a file that is gone. */
const closePausedNarration = async (fileName: string) => {
  const title = ttsSessionManager.getActiveTitle();
  if (title && plainTitle(title) === plainTitle(inboxBookTitle(fileName))) {
    await ttsSessionManager.stopActive('user');
  }
};

/** Files left in the cache by an app that was closed mid-way, or for versions
 *  that have been replaced since. */
const removeLeftovers = async (appService: AppService, folder: string, books: ReadyBook[]) => {
  const files = await appService.readDirectory(folder, 'Cache').catch(() => []);
  for (const { path } of files) {
    const tempPath = `${folder}/${path}`;
    if (!books.some((book) => book.tempPath === tempPath)) {
      await appService.deleteFile(tempPath, 'Cache').catch(() => {});
    }
  }
};

/** `appService` is null in the web build, which has no cache folder.
 *  `isStopped`: the library was left, so a book may be open in the reader.
 *  Importing replaces the book's file and folder, and would lose the reading
 *  position; the finished download is kept for the next time instead. */
export const importReadyBooks = async (
  books: ReadyBook[],
  folder: string,
  appService: AppService | null,
  importBooks: ImportBooks,
  isStopped: () => boolean,
) => {
  if (appService) await removeLeftovers(appService, folder, books);
  for (const book of books) {
    if (isStopped() || isNarrating()) return;
    const key = book.tempPath || book.name;
    if (rejected.has(key)) continue;
    let keep = false;
    // Each book on its own: one that fails to download or import doesn't hold
    // back the ones after it.
    try {
      const kept =
        appService && (await appService.exists(book.tempPath, 'Cache'))
          ? { path: await appService.resolveFilePath(book.tempPath, 'Cache'), name: book.name }
          : null;
      const selected = kept ?? (await book.fetch());
      if (isStopped() || isNarrating()) {
        keep = true;
        return;
      }
      await closePausedNarration(book.name);
      const result = await importBooks([selected], undefined, { silent: true });
      if (result.importedCount > 0 || result.failedPaths.length === 0) {
        await book.imported();
      } else {
        rejected.add(key);
        book.failed("the library didn't accept the file", true);
      }
    } catch (e) {
      if (!isStopped()) book.failed((e as Error).message || String(e), false);
    } finally {
      if (appService && !keep) await appService.deleteFile(book.tempPath, 'Cache').catch(() => {});
    }
  }
};
