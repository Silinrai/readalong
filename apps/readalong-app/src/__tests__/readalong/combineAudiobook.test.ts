import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }));

import { sortParts } from '@/readalong/audiobookQueue/CombineAudiobookDialog';
import type { QueueClient } from '@/readalong/audiobookQueue/client';
import { useAudiobookQueueStore } from '@/readalong/audiobookQueue/queueStore';
import { uploadErrorMessage, type PickedFile } from '@/readalong/audiobookQueue/sendFile';
import { createUploadNotifier } from '@/readalong/audiobookQueue/uploadNotification';
import { jobStateLabel, syncStageLine } from '@/readalong/audiobookQueue/format';

const file = (name: string, size = 100): PickedFile => ({
  name,
  size,
  send: vi.fn(async (_url, _headers, onProgress) => {
    onProgress?.(size, size);
    return '{}';
  }),
});

const status = { jobs: [], summary: {} } as never;

const fakeClient = (overrides: Partial<Record<string, unknown>> = {}) => {
  const calls: string[] = [];
  const client = {
    createSync: vi.fn(async (name: string, send: (u: string, h: object) => Promise<string>) => {
      calls.push(`book ${name}`);
      await send('http://pc/api/sync', {});
      return { id: 'j1', title: 'The Book' };
    }),
    sendSyncAudio: vi.fn(
      async (
        id: string,
        part: number,
        name: string,
        send: (u: string, h: object) => Promise<string>,
      ) => {
        calls.push(`audio ${part} ${name}`);
        await send(`http://pc/api/jobs/${id}/audio`, {});
        return { id };
      },
    ),
    startSync: vi.fn(async () => {
      calls.push('start');
      return status;
    }),
    cancel: vi.fn(async () => {
      calls.push('cancel');
      return status;
    }),
    status: vi.fn(async () => status),
    ...overrides,
  };
  return { client: client as unknown as QueueClient, calls };
};

describe('Combine Audiobook', () => {
  beforeEach(() => useAudiobookQueueStore.getState().reset());

  test('audiobook parts are sent in listening order', () => {
    expect(
      sortParts([{ name: 'Part 10.mp3' }, { name: 'Part 2.mp3' }, { name: 'part 1.mp3' }]),
    ).toEqual([{ name: 'part 1.mp3' }, { name: 'Part 2.mp3' }, { name: 'Part 10.mp3' }]);
  });

  test("the PC's error text is shown, not the transport's wrapping", () => {
    expect(
      uploadErrorMessage(new Error('HttpErrorCode(400, {"error": "Not an audiobook file"})')),
    ).toBe('Not an audiobook file');
    expect(uploadErrorMessage('connection refused')).toBe('connection refused');
  });

  test('sends the book, then each part, then starts the job; the upload row goes away', async () => {
    const { client, calls } = fakeClient();
    const ok = await useAudiobookQueueStore.getState().combine(client, {
      epub: file('Book.epub'),
      audio: [file('a.mp3'), file('b.mp3')],
    });
    expect(ok).toBe(true);
    expect(calls).toEqual(['book Book.epub', 'audio 0 a.mp3', 'audio 1 b.mp3', 'start']);
    expect(useAudiobookQueueStore.getState().uploads).toEqual([]);
  });

  test('a failed audio upload is shown and the half-sent job is cancelled on the PC', async () => {
    const { client, calls } = fakeClient({
      sendSyncAudio: vi.fn(async () => {
        throw new Error('The connection dropped');
      }),
    });
    const ok = await useAudiobookQueueStore
      .getState()
      .combine(client, { epub: file('Book.epub'), audio: [file('a.m4b')] });
    expect(ok).toBe(false);
    expect(calls).toContain('cancel');
    const [upload] = useAudiobookQueueStore.getState().uploads;
    expect(upload).toMatchObject({
      state: 'failed',
      error: 'The connection dropped',
      jobId: 'j1',
    });
  });
});

describe('upload notification', () => {
  test('shows at once, then at most once a second, and only real changes', async () => {
    vi.useFakeTimers();
    try {
      const posts: unknown[] = [];
      let t = 0;
      const n = createUploadNotifier(
        async (p) => {
          posts.push(p);
        },
        () => t,
      );
      n.update({ title: 'B', text: 'Sending · 0%', percent: 0 });
      n.update({ title: 'B', text: 'Sending · 0%', percent: 0 });
      n.update({ title: 'B', text: 'Sending · 1%', percent: 1 });
      n.update({ title: 'B', text: 'Sending · 2%', percent: 2 });
      expect(posts).toHaveLength(1);
      t = 1000;
      vi.advanceTimersByTime(1000);
      expect(posts).toEqual([
        { active: true, title: 'B', text: 'Sending · 0%', percent: 0 },
        { active: true, title: 'B', text: 'Sending · 2%', percent: 2 },
      ]);
      n.update({ title: 'B', text: 'Sending · 3%', percent: 3 });
      await n.hide();
      vi.advanceTimersByTime(5000);
      expect(posts.at(-1)).toEqual({ active: false });
      expect(posts).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('sync job wording', () => {
  const _ = (s: string) => s;
  test('says whether the phone is sending or the PC is working', () => {
    expect(jobStateLabel(_, { kind: 'sync', state: 'uploading' })).toBe('Sending to PC');
    expect(jobStateLabel(_, { kind: 'sync', state: 'processing' })).toBe('Syncing on PC');
    expect(jobStateLabel(_, { kind: 'voice', state: 'processing' })).toBe('Processing');
    expect(syncStageLine(_, { kind: 'sync', state: 'processing' })).toMatch(/PC has the files/);
    expect(syncStageLine(_, { kind: 'voice', state: 'processing' })).toBe('');
  });
});
