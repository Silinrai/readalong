// Readalong: the saved PC address and pairing code as a ready client, and
// the background job that brings finished audiobooks into the library.
import { useEffect, useMemo, useRef } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { saveSysSettings } from '@/helpers/settings';
import { isWebAppPlatform } from '@/services/environment';
import { tauriDownload } from '@/utils/transfer';
import { eventDispatcher } from '@/utils/event';
import type { SelectedFile } from '@/hooks/useFileSelector';
import { fetchQueueBook } from './fetchBook';
import { QueueClient, normalizeQueueUrl } from './client';
import { useAudiobookQueueStore } from './queueStore';
import { importRecord, jobsToImport, reachedStep } from './importMilestones';
import { useTranslation } from '@/hooks/useTranslation';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { AndroidDriveAuth } from '@/services/sync/providers/gdrive/AndroidDriveAuth';
import { isAndroidApp } from '@/services/sync/providers/gdrive/buildGoogleDriveProvider';
import { mediaDownloadUrl } from '@/services/sync/providers/gdrive/driveRest';
import type { FetchFn } from '@/services/sync/providers/gdrive/GoogleDriveProvider';
import { inboxBookTitle, inboxBooksToImport, listInboxBooks } from './driveInbox';

export const useQueueClient = (): QueueClient | null => {
  const { settings } = useSettingsStore();
  const url = normalizeQueueUrl(settings.audiobookQueueUrl ?? '');
  const token = settings.audiobookQueueToken ?? '';
  return useMemo(() => (url && token ? new QueueClient(url, token) : null), [url, token]);
};

type ImportBooks = (
  files: SelectedFile[],
  groupId?: string,
  options?: { silent?: boolean },
) => Promise<{ importedCount: number; failedPaths: string[] }>;

const IMPORT_EVERY_MS = 2 * 60 * 1000;

type Translate = ReturnType<typeof useTranslation>;

const readyMessage = (_: Translate, title: string, step: number) =>
  step === 1
    ? _('"{{title}}": the first chapters are ready to listen to', { title })
    : step === 2
      ? _('"{{title}}": half the audiobook is ready', { title })
      : _('"{{title}}": the audiobook is complete', { title });

// One import run at a time across the whole app: the library page remounts
// (opening a book and coming back), and two runs would download the same
// book twice into the same temporary file.
let autoImportRunning = false;

/** While the library is open: every two minutes, ask the PC for finished
 *  audiobooks and import the new ones. Each is recorded by job id once
 *  imported, so a book is never brought in twice; removing the job from the
 *  queue list doesn't touch the book. */
export const useAudiobookAutoImport = (libraryLoaded: boolean, importBooks: ImportBooks) => {
  const client = useQueueClient();
  const { envConfig, appService } = useEnv();
  const _ = useTranslation();
  const translateRef = useRef(_);
  translateRef.current = _;
  const importRef = useRef(importBooks);
  importRef.current = importBooks;

  useEffect(() => {
    if (!client || !libraryLoaded) return;
    let stopped = false;
    // Leaving the library cancels a download in progress (web build; the
    // app's native download finishes into the cache and is cleaned up).
    const cancel = new AbortController();
    const tick = async () => {
      if (autoImportRunning || stopped) return;
      autoImportRunning = true;
      const store = useAudiobookQueueStore.getState();
      try {
        await store.refresh(client);
        const status = useAudiobookQueueStore.getState().status;
        if (!status) return;
        const imported = useSettingsStore.getState().settings.audiobookQueueImported ?? {};
        for (const job of jobsToImport(status.jobs, imported)) {
          if (stopped) break;
          // The step this import brings in (the job may move on meanwhile;
          // the next check picks that up).
          const step = reachedStep(job);
          // Each book on its own: one that fails to download or import
          // doesn't hold back the ones after it.
          try {
            const { selected, tempPath } = await fetchQueueBook(
              client,
              job,
              isWebAppPlatform() ? null : appService,
              tauriDownload,
              cancel.signal,
            );
            try {
              const result = await importRef.current([selected], undefined, { silent: true });
              if (result.importedCount > 0 || result.failedPaths.length === 0) {
                // Re-read just before saving, so another change isn't lost.
                const latest = {
                  ...(useSettingsStore.getState().settings.audiobookQueueImported ?? {}),
                  [job.id]: importRecord(job, step),
                };
                await saveSysSettings(envConfig, 'audiobookQueueImported', latest);
                store.setImportError(job.id);
                eventDispatcher.dispatch('toast', {
                  type: 'info',
                  timeout: 6000,
                  message: readyMessage(translateRef.current, job.title, step),
                });
              } else {
                store.setImportError(job.id, "the library didn't accept the file");
              }
            } finally {
              if (tempPath) await appService?.deleteFile(tempPath, 'Cache').catch(() => {});
            }
          } catch (e) {
            store.setImportError(job.id, (e as Error).message || String(e));
          }
        }
      } catch (e) {
        // The PC is off or away: try again next time.
        console.warn('[readalong-queue] auto-import', e);
      } finally {
        autoImportRunning = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), IMPORT_EVERY_MS);
    // Pull-to-refresh asks for a check and waits for it.
    const now = () => tick();
    eventDispatcher.on('readalong-queue-import-now', now);
    return () => {
      stopped = true;
      cancel.abort();
      clearInterval(timer);
      eventDispatcher.off('readalong-queue-import-now', now);
    };
  }, [client, libraryLoaded, envConfig, appService]);
};

const DRIVE_INBOX_EVERY_MS = 10 * 60 * 1000;
let driveInboxRunning = false;

/** While the library is open on Android with Google Drive connected: import
 *  the finished audiobooks the PC put in Drive's "Audiobook Inbox/Finished".
 *  Checked on opening, every ten minutes and on pull-to-refresh. */
export const useDriveInboxImport = (libraryLoaded: boolean, importBooks: ImportBooks) => {
  const { envConfig, appService } = useEnv();
  const driveOn = useSettingsStore((s) => !!s.settings.googleDrive?.enabled);
  const _ = useTranslation();
  const translateRef = useRef(_);
  translateRef.current = _;
  const importRef = useRef(importBooks);
  importRef.current = importBooks;

  useEffect(() => {
    if (!libraryLoaded || !driveOn || !appService || !isAndroidApp()) return;
    let stopped = false;
    const fetchFn = tauriFetch as unknown as FetchFn;
    const auth = new AndroidDriveAuth(fetchFn);
    const tick = async () => {
      if (driveInboxRunning || stopped) return;
      driveInboxRunning = true;
      try {
        const books = await listInboxBooks(auth, fetchFn);
        const imported = useSettingsStore.getState().settings.driveInboxImported;
        for (const book of inboxBooksToImport(books, imported)) {
          if (stopped) break;
          const tempPath = `readalong-drive-inbox/${book.id}.epub`;
          try {
            await appService.createDir('readalong-drive-inbox', 'Cache', true);
            const dst = await appService.resolveFilePath(tempPath, 'Cache');
            await tauriDownload(mediaDownloadUrl(book.id), dst, undefined, {
              Authorization: `Bearer ${await auth.getAccessToken()}`,
            });
            const result = await importRef.current([{ path: dst, name: book.name }], undefined, {
              silent: true,
            });
            if (result.importedCount > 0 || result.failedPaths.length === 0) {
              const latest = {
                ...(useSettingsStore.getState().settings.driveInboxImported ?? {}),
                [book.id]: book.modifiedTime,
              };
              await saveSysSettings(envConfig, 'driveInboxImported', latest);
              eventDispatcher.dispatch('toast', {
                type: 'info',
                timeout: 6000,
                message: translateRef.current('"{{title}}" is ready to listen to', {
                  title: inboxBookTitle(book.name),
                }),
              });
            }
          } catch (e) {
            console.warn('[readalong-drive-inbox] import failed', book.name, e);
          } finally {
            await appService.deleteFile(tempPath, 'Cache').catch(() => {});
          }
        }
      } catch (e) {
        // Offline, or signed out of Drive: try again next time.
        console.warn('[readalong-drive-inbox]', e);
      } finally {
        driveInboxRunning = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), DRIVE_INBOX_EVERY_MS);
    const now = () => tick();
    eventDispatcher.on('readalong-queue-import-now', now);
    return () => {
      stopped = true;
      clearInterval(timer);
      eventDispatcher.off('readalong-queue-import-now', now);
    };
  }, [libraryLoaded, driveOn, envConfig, appService]);
};
