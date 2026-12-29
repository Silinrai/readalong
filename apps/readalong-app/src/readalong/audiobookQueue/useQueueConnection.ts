// Readalong: the saved PC address and pairing code as a ready client, and
// the background job that brings finished audiobooks into the library.
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { saveSysSettings } from '@/helpers/settings';
import { isWebAppPlatform } from '@/services/environment';
import { tauriDownload } from '@/utils/transfer';
import { eventDispatcher } from '@/utils/event';
import { fetchQueueBook, finishedFileName, QUEUE_CACHE, queueTempPath } from './fetchBook';
import { type ImportBooks, importReadyBooks, retryRejectedBooks } from './importRunner';
import { QueueClient, normalizeQueueUrl } from './client';
import { useAudiobookQueueStore } from './queueStore';
import {
  COMPLETE,
  importRecord,
  isSameFinishedFile,
  jobsToImport,
  reachedStep,
} from './importMilestones';
import type { ImportStep } from './importMilestones';
import type { QueueJob } from './types';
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

/** Adds to what has been imported from Drive (see isSameFinishedFile). */
const useRecordDriveImport = () => {
  const { envConfig } = useEnv();
  return useCallback(
    (changes: Record<string, string>) =>
      saveSysSettings(envConfig, 'driveInboxImported', {
        ...(useSettingsStore.getState().settings.driveInboxImported ?? {}),
        ...changes,
      }),
    [envConfig],
  );
};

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
  const importLatest = useCallback<ImportBooks>((...args) => importRef.current(...args), []);

  const recordDrive = useRecordDriveImport();

  useEffect(() => {
    if (!client || !libraryLoaded) return;
    let stopped = false;
    // Leaving the library cancels a download in progress (web build; the
    // app's native download finishes into the cache and is kept there).
    const cancel = new AbortController();
    const tick = async () => {
      if (autoImportRunning || stopped) return;
      autoImportRunning = true;
      const store = useAudiobookQueueStore.getState();
      try {
        await store.refresh(client);
        const { status, error } = useAudiobookQueueStore.getState();
        if (!status || error) return; // the PC is off or away: next time
        const imported = useSettingsStore.getState().settings.audiobookQueueImported ?? {};
        const record = async (job: QueueJob, step: ImportStep) => {
          // Re-read just before saving, so another change isn't lost.
          const latest = {
            ...(useSettingsStore.getState().settings.audiobookQueueImported ?? {}),
            [job.id]: importRecord(job, step),
          };
          await saveSysSettings(envConfig, 'audiobookQueueImported', latest);
        };
        const native = isWebAppPlatform() ? null : appService;
        const jobs: QueueJob[] = [];
        for (const job of jobsToImport(status.jobs, imported)) {
          const drive = useSettingsStore.getState().settings.driveInboxImported;
          const cameFromDrive =
            job.state === 'completed' &&
            isSameFinishedFile(drive, finishedFileName(job), job.finished_at * 1000);
          if (cameFromDrive) {
            await record(job, COMPLETE);
            store.setImportError(job.id);
          } else jobs.push(job);
        }
        const books = jobs.map((job) => {
          // The step this import brings in (the job may move on meanwhile;
          // the next check picks that up).
          const step = reachedStep(job);
          const tempPath = native ? queueTempPath(job, step) : '';
          return {
            name: finishedFileName(job),
            tempPath,
            fetch: () =>
              fetchQueueBook(client, job, tempPath, native, tauriDownload, cancel.signal),
            imported: async () => {
              await record(job, step);
              if (step === COMPLETE) {
                await recordDrive({
                  [finishedFileName(job)]: new Date(job.finished_at * 1000).toISOString(),
                });
              }
              store.setImportError(job.id);
              eventDispatcher.dispatch('toast', {
                type: 'info',
                timeout: 6000,
                message: readyMessage(translateRef.current, job.title, step),
              });
            },
            failed: (message: string) => store.setImportError(job.id, message),
          };
        });
        await importReadyBooks(books, QUEUE_CACHE, native, importLatest, () => stopped);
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
    const now = () => {
      retryRejectedBooks();
      return tick();
    };
    eventDispatcher.on('readalong-queue-import-now', now);
    return () => {
      stopped = true;
      cancel.abort();
      clearInterval(timer);
      eventDispatcher.off('readalong-queue-import-now', now);
    };
  }, [client, libraryLoaded, envConfig, appService, importLatest, recordDrive]);
};

const DRIVE_CACHE = 'readalong-drive-inbox';
const DRIVE_INBOX_EVERY_MS = 10 * 60 * 1000;
let driveInboxRunning = false;

/** While the library is open on Android with Google Drive connected: import
 *  the finished audiobooks the PC put in Drive's "Audiobook Inbox/Finished".
 *  Checked on opening, every ten minutes and on pull-to-refresh. */
export const useDriveInboxImport = (libraryLoaded: boolean, importBooks: ImportBooks) => {
  const { appService } = useEnv();
  const driveOn = useSettingsStore((s) => !!s.settings.googleDrive?.enabled);
  const _ = useTranslation();
  const translateRef = useRef(_);
  translateRef.current = _;
  const importRef = useRef(importBooks);
  importRef.current = importBooks;
  const importLatest = useCallback<ImportBooks>((...args) => importRef.current(...args), []);

  const recordDrive = useRecordDriveImport();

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
        const fresh = [];
        for (const book of inboxBooksToImport(books, imported)) {
          const cameFromPc = isSameFinishedFile(
            useSettingsStore.getState().settings.driveInboxImported,
            book.name,
            Date.parse(book.modifiedTime),
          );
          if (cameFromPc) await recordDrive({ [book.id]: book.modifiedTime });
          else fresh.push(book);
        }
        const ready = fresh.map((book) => {
          const title = inboxBookTitle(book.name);
          const version = book.modifiedTime.replace(/\W+/g, '');
          const tempPath = `${DRIVE_CACHE}/${book.id}-${version}.epub`;
          return {
            name: book.name,
            tempPath,
            fetch: async () => {
              await appService.createDir(DRIVE_CACHE, 'Cache', true);
              const dst = await appService.resolveFilePath(tempPath, 'Cache');
              await tauriDownload(mediaDownloadUrl(book.id), dst, undefined, {
                Authorization: `Bearer ${await auth.getAccessToken()}`,
              });
              return { path: dst, name: book.name };
            },
            imported: async () => {
              await recordDrive({
                [book.id]: book.modifiedTime,
                [book.name]: book.modifiedTime,
              });
              eventDispatcher.dispatch('toast', {
                type: 'info',
                timeout: 6000,
                message: translateRef.current('"{{title}}" is ready to listen to', { title }),
              });
            },
            failed: (message: string, rejected: boolean) => {
              console.warn('[readalong-drive-inbox] import failed', book.name, message);
              // A dropped download is simply tried again; a refused file isn't.
              if (!rejected) return;
              eventDispatcher.dispatch('toast', {
                type: 'warning',
                timeout: 6000,
                message: translateRef.current(
                  '"{{title}}" from Google Drive could not be added to the library. Pull down to try again.',
                  { title },
                ),
              });
            },
          };
        });
        await importReadyBooks(ready, DRIVE_CACHE, appService, importLatest, () => stopped);
      } catch (e) {
        // Offline, or signed out of Drive: try again next time.
        console.warn('[readalong-drive-inbox]', e);
      } finally {
        driveInboxRunning = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), DRIVE_INBOX_EVERY_MS);
    const now = () => {
      retryRejectedBooks();
      return tick();
    };
    eventDispatcher.on('readalong-queue-import-now', now);
    return () => {
      stopped = true;
      clearInterval(timer);
      eventDispatcher.off('readalong-queue-import-now', now);
    };
  }, [libraryLoaded, driveOn, appService, importLatest, recordDrive]);
};
