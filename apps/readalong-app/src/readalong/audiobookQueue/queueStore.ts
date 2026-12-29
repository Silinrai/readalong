// Readalong: the phone's view of the PC audiobook queue. The PC is the
// authority: this only mirrors its last answer, plus the uploads still on
// their way (which the PC can't know about yet).
import { create } from 'zustand';
import { QueueClient, QueueError } from './client';
import type { QueueJob, QueueStatus, VoiceProfile } from './types';
import { COMPLETE, importedStep } from './importMilestones';
import { asSendFile, type PickedFile } from './sendFile';
import { createUploadNotifier } from './uploadNotification';

export interface LocalUpload {
  key: string;
  title: string;
  state: 'uploading' | 'failed';
  error?: string;
  /** Combine: what's being sent now, and how far (0-1) all its files are. */
  note?: string;
  progress?: number;
  /** The PC's job, once it exists (its row is hidden while this one shows). */
  jobId?: string;
}

export interface CombineFiles {
  epub: PickedFile;
  /** One file, or the parts in listening order. */
  audio: PickedFile[];
}

export interface BookToSend {
  title: string;
  filename: string;
  /** Reads the file only when it's this book's turn to upload. */
  read: () => Promise<ArrayBuffer>;
}

interface QueueState {
  status: QueueStatus | null;
  profiles: VoiceProfile[];
  /** Why the PC's last answer didn't come; the next one that does clears it. */
  error: string;
  /** Why the last button press failed; stays until the next one or dismissed. */
  actionError: string;
  dismissActionError: () => void;
  profilesError: string;
  /** HTTP status of the last failed request (401: pairing code rejected). */
  errorStatus?: number;
  /** Finished audiobooks that couldn't be brought into the library, by job. */
  importErrors: Record<string, string>;
  setImportError: (jobId: string, message?: string) => void;
  dismissUpload: (key: string) => void;
  /** Stop sending a Combine upload; its row goes away. */
  cancelUpload: (key: string) => void;
  /** When the PC last answered (ms); the screen says how fresh the data is. */
  updatedAt: number;
  uploads: LocalUpload[];
  busy: boolean;
  refresh: (client: QueueClient) => Promise<void>;
  loadProfiles: (client: QueueClient) => Promise<void>;
  /** Run one queue action; the PC answers with the new status. */
  act: (client: QueueClient, action: () => Promise<QueueStatus | unknown>) => Promise<void>;
  submit: (
    client: QueueClient,
    books: BookToSend[],
    profile: string,
    priority: number,
  ) => Promise<{ created: number; existing: number; failed: number }>;
  /** Send a book and its audiobook to the PC to be synced together. */
  combine: (client: QueueClient, files: CombineFiles) => Promise<boolean | 'cancelled'>;
  reset: () => void;
}

/** Stops a Combine upload, by its row's key. */
const cancels = new Map<string, AbortController>();

const isStatus = (value: unknown): value is QueueStatus =>
  !!value && typeof value === 'object' && 'jobs' in value && 'summary' in value;

export const useAudiobookQueueStore = create<QueueState>((set, get) => ({
  status: null,
  profiles: [],
  error: '',
  actionError: '',
  profilesError: '',
  errorStatus: undefined,
  importErrors: {},
  updatedAt: 0,
  uploads: [],
  busy: false,

  setImportError: (jobId, message) =>
    set((s) => {
      const importErrors = { ...s.importErrors };
      if (message) importErrors[jobId] = message;
      else delete importErrors[jobId];
      return { importErrors };
    }),

  dismissUpload: (key) => set((s) => ({ uploads: s.uploads.filter((u) => u.key !== key) })),

  cancelUpload: (key) => cancels.get(key)?.abort(),

  dismissActionError: () => set({ actionError: '' }),

  refresh: async (client) => {
    try {
      const status = await client.status();
      set({ status, error: '', errorStatus: undefined, updatedAt: Date.now() });
    } catch (e) {
      set({ error: (e as Error).message, errorStatus: (e as QueueError).status });
    }
  },

  loadProfiles: async (client) => {
    set({ profilesError: '' });
    try {
      set({ profiles: await client.profiles() });
    } catch (e) {
      set({ profilesError: (e as Error).message });
    }
  },

  act: async (client, action) => {
    set({ busy: true, actionError: '' });
    try {
      const result = await action();
      if (isStatus(result)) {
        set({ status: result, error: '', errorStatus: undefined, updatedAt: Date.now() });
      } else await get().refresh(client);
    } catch (e) {
      set({ actionError: (e as Error)?.message || String(e) });
    } finally {
      set({ busy: false });
    }
  },

  // One book at a time: phones have little memory to spare and the PC only
  // voices one at a time anyway. Each book keeps its own state, so one
  // failed upload doesn't stop the rest.
  submit: async (client, books, profile, priority) => {
    const result = { created: 0, existing: 0, failed: 0 };
    const keys = books.map((b, i) => `${Date.now()}-${i}-${b.filename}`);
    set((s) => ({
      uploads: [
        ...s.uploads,
        ...books.map((b, i) => ({ key: keys[i]!, title: b.title, state: 'uploading' as const })),
      ],
    }));
    for (const [i, book] of books.entries()) {
      const key = keys[i]!;
      try {
        const { created } = await client.submit(
          await book.read(),
          book.filename,
          profile,
          priority,
        );
        result[created ? 'created' : 'existing'] += 1;
        set((s) => ({ uploads: s.uploads.filter((u) => u.key !== key) }));
      } catch (e) {
        result.failed += 1;
        set((s) => ({
          uploads: s.uploads.map((u) =>
            u.key === key ? { ...u, state: 'failed', error: (e as Error).message } : u,
          ),
        }));
      }
      await get().refresh(client);
    }
    return result;
  },

  combine: async (client, { epub, audio }) => {
    const key = `${Date.now()}-combine-${epub.name}`;
    const title = epub.name.replace(/\.epub$/i, '');
    const cancel = new AbortController();
    cancels.set(key, cancel);
    // Android: a notification with the same progress, which also keeps the
    // upload running when the app is put away.
    const notifier = createUploadNotifier();
    const patch = (changes: Partial<LocalUpload>) => {
      set((s) => ({
        uploads: s.uploads.map((u) => (u.key === key ? { ...u, ...changes } : u)),
      }));
      const u = get().uploads.find((x) => x.key === key);
      if (u?.state === 'uploading') {
        const percent = u.progress != null ? Math.floor(u.progress * 100) : -1;
        notifier.update({
          title: `Sending "${u.title}" to your PC`,
          text: percent >= 0 ? `${u.note || 'Sending'} · ${percent}%` : u.note || 'Sending',
          percent,
        });
      }
    };
    set((s) => ({
      uploads: [...s.uploads, { key, title, state: 'uploading', note: '', progress: 0 }],
    }));
    // Progress over all the files. Sizes are known up front in the web
    // build; in the app each file reports its own total as it goes, so each
    // counts as an equal share there.
    const files = [epub, ...audio];
    const sized = files.every((f) => f.size);
    const total = sized ? files.reduce((n, f) => n + f.size!, 0) : files.length;
    let before = 0;
    const tracker = (file: PickedFile, label: string) =>
      asSendFile(
        file,
        (sent, size) => {
          const share = sized ? sent : size ? sent / size : 0;
          patch({ progress: Math.min(1, (before + share) / total) });
        },
        (stage) => patch({ note: stage === 'copying' ? `${label} (preparing)` : label }),
        cancel.signal,
      );
    let jobId: string | undefined;
    try {
      patch({ note: 'Sending the book' });
      // Copying a big file and then waiting on a PC that is off takes minutes.
      await client.status();
      cancel.signal.throwIfAborted();
      const job = await client.createSync(epub.name, tracker(epub, 'Sending the book'));
      jobId = job.id;
      patch({ jobId, title: job.title || title });
      before += sized ? epub.size! : 1;
      for (const [i, file] of audio.entries()) {
        const label =
          audio.length > 1
            ? `Sending the audiobook (${i + 1} of ${audio.length})`
            : 'Sending the audiobook';
        patch({ note: label });
        cancel.signal.throwIfAborted();
        await client.sendSyncAudio(job.id, i, file.name, tracker(file, label));
        before += sized ? file.size! : 1;
      }
      cancel.signal.throwIfAborted();
      const status = await client.startSync(job.id);
      set((s) => ({
        uploads: s.uploads.filter((u) => u.key !== key),
        status,
        error: '',
        updatedAt: Date.now(),
      }));
      return true;
    } catch (e) {
      if (cancel.signal.aborted) get().dismissUpload(key);
      else patch({ state: 'failed', error: (e as Error).message || String(e) });
      // Don't leave a half-sent job waiting on the PC.
      if (jobId) await client.cancel(jobId).catch(() => {});
      await get().refresh(client);
      return cancel.signal.aborted ? 'cancelled' : false;
    } finally {
      cancels.delete(key);
      await notifier.hide();
    }
  },

  reset: () =>
    set({
      status: null,
      profiles: [],
      error: '',
      actionError: '',
      profilesError: '',
      errorStatus: undefined,
      importErrors: {},
      updatedAt: 0,
      uploads: [],
    }),
}));

export { jobsToImport } from './importMilestones';

/** A job whose book never finished uploading to the PC: there is no file
 *  there to voice again, so it can only be sent again from the library. */
export const isUploadCutOff = (job: QueueJob): boolean => job.checksum.startsWith('upload:');

/** A failed or cancelled job the PC has everything it needs to run again. A
 *  Combine job with part of its audiobook missing would "complete" with only
 *  that part. An older PC doesn't say whether all of it arrived; there, only a
 *  job that ran before surely had it. */
export const canRetryJob = (job: QueueJob): boolean =>
  (job.state === 'failed' || job.state === 'cancelled') &&
  !isUploadCutOff(job) &&
  (job.kind !== 'sync' || (job.audio_complete ?? job.attempts > 0));

/** Finished jobs that can leave the list without losing anything: all but a
 *  completed audiobook the phone hasn't brought into the library yet. */
export const canHideJob = (job: QueueJob, imported: Record<string, string> | undefined): boolean =>
  ['completed', 'failed', 'cancelled'].includes(job.state) &&
  !(job.state === 'completed' && job.has_output && importedStep(imported, job) < COMPLETE);
