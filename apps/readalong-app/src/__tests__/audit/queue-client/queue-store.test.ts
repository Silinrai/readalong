import { beforeEach, describe, expect, test, vi } from 'vitest';

const posts = vi.hoisted(() => [] as { active: boolean }[]);
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));
vi.mock('@tauri-apps/api/core', async (orig) => ({
  ...(await orig<typeof import('@tauri-apps/api/core')>()),
  invoke: async (_cmd: string, args: { payload: { active: boolean } }) => {
    posts.push(args.payload);
  },
}));
vi.mock('@/services/sync/providers/gdrive/buildGoogleDriveProvider', () => ({
  isAndroidApp: () => true,
}));

import { QueueError, type QueueClient, type SendFile } from '@/readalong/audiobookQueue/client';
import {
  canRetryJob,
  jobsToImport,
  useAudiobookQueueStore,
} from '@/readalong/audiobookQueue/queueStore';
import type { PickedFile } from '@/readalong/audiobookQueue/sendFile';
import type { QueueJob, QueueStatus } from '@/readalong/audiobookQueue/types';

const status = { jobs: [], summary: {} } as unknown as QueueStatus;
const store = () => useAudiobookQueueStore.getState();

const job = (over: Partial<QueueJob>, done = 0, total = 40): QueueJob =>
  ({
    id: 'a',
    checksum: 'book',
    state: 'processing',
    has_output: true,
    progress: { actual: { chapters_done: done, chapters_total: total } },
    ...over,
  }) as unknown as QueueJob;

describe('audiobook queue store', () => {
  beforeEach(() => {
    store().reset();
    posts.length = 0;
  });

  test('why an action failed stays on screen after the next automatic refresh', async () => {
    const client = { status: async () => status } as unknown as QueueClient;
    await store().act(client, async () => {
      throw new QueueError('Bad processing hours', 400);
    });
    expect(store().actionError).toBe('Bad processing hours');
    await store().refresh(client); // the 5 s poll
    expect(store().actionError).toBe('Bad processing hours');
  });

  test('voicing again does not replace the complete audiobook with its first chapters', () => {
    const imported = { a: 'book#3' };
    const again = job({ id: 'b' }, 10);
    expect(jobsToImport([job({ state: 'completed' }, 40), again], imported)).toEqual([]);
    expect(jobsToImport([job({ id: 'b', state: 'completed' }, 40)], imported)).toHaveLength(1);
  });

  test('Retry is offered only when the PC has the whole audiobook', () => {
    const failed = (over: object) =>
      canRetryJob(job({ state: 'failed', kind: 'sync', checksum: 'sync:1', ...over }));
    expect(failed({ audio_complete: false, attempts: 0 })).toBe(false);
    expect(failed({ audio_complete: true, attempts: 0 })).toBe(true);
    // An older PC doesn't say: only a job that ran before had it all.
    expect(failed({ attempts: 0 })).toBe(false);
    expect(failed({ attempts: 1 })).toBe(true);
    expect(failed({ kind: 'voice', checksum: 'c', attempts: 0 })).toBe(true);
    expect(failed({ kind: 'voice', checksum: 'upload:1' })).toBe(false);
  });

  test('one finished upload keeps the foreground service for another still sending', async () => {
    let finishSlow = () => {};
    const slow = new Promise<string>((resolve) => {
      finishSlow = () => resolve('{}');
    });
    const client = {
      createSync: async (name: string, send: (u: string, h: object) => Promise<string>) => {
        await send('', {});
        return { id: name, title: name };
      },
      sendSyncAudio: async () => {},
      startSync: async () => status,
      status: async () => status,
    } as unknown as QueueClient;
    const files = (name: string, sent: Promise<string>) => ({
      epub: { name, send: () => sent },
      audio: [{ name: 'a.mp3', send: async () => '{}' }],
    });
    const first = store().combine(client, files('slow.epub', slow));
    await store().combine(client, files('quick.epub', Promise.resolve('{}')));
    const stopped = posts.some((p) => !p.active);
    finishSlow();
    await first;
    expect(stopped).toBe(false);
  });

  const picked = (name: string, send: PickedFile['send'] = async () => '{}') => ({ name, send });
  const sender = (sent: string[]) =>
    ({
      createSync: async (name: string, send: SendFile) => {
        sent.push(name);
        await send('', {});
        return { id: 'j', title: name };
      },
      sendSyncAudio: async (_id: string, _part: number, name: string, send: SendFile) => {
        sent.push(name);
        await send('', {});
      },
      startSync: async () => status,
      cancel: async () => void sent.push('cancel'),
      status: async () => status,
    }) as unknown as QueueClient;

  test('cancelling an upload stops the file being sent, the rest, and the job on the PC', async () => {
    const sent: string[] = [];
    const stuck: PickedFile['send'] = (_u, _h, _p, _s, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('upload cancelled')));
        setTimeout(() => store().cancelUpload(store().uploads[0]!.key));
      });
    const result = await store().combine(sender(sent), {
      epub: picked('b.epub'),
      audio: [picked('1.mp3', stuck), picked('2.mp3')],
    });
    expect(result).toBe('cancelled');
    expect(sent).toEqual(['b.epub', '1.mp3', 'cancel']);
    expect(store().uploads).toEqual([]);
  });

  test('nothing is copied or sent when the PC does not answer', async () => {
    const sent: string[] = [];
    const client = {
      ...sender(sent),
      status: () => Promise.reject(new QueueError("Can't reach the PC")),
    } as unknown as QueueClient;
    const files = { epub: picked('b.epub'), audio: [picked('1.mp3')] };
    expect(await store().combine(client, files)).toBe(false);
    expect(sent).toEqual([]);
    expect(store().uploads[0]).toMatchObject({ state: 'failed', error: "Can't reach the PC" });
  });
});
