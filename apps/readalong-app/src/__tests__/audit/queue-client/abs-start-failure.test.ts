import { expect, test, vi } from 'vitest';
import {
  AudiobookController,
  type AudiobookSource,
} from '@/services/audiobook/AudiobookController';
import type { AudiobookClock } from '@/services/audiobook/AudiobookClock';

test('an audiobook that fails to load is not recorded as listened to the end', async () => {
  const clock = {
    currentTime: 0,
    playbackRate: 1,
    load: () => Promise.reject(new Error('file missing')),
    play: async () => {},
    pause: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    destroy: () => {},
  } as unknown as AudiobookClock;
  const source = {
    itemId: 'i',
    title: 't',
    author: '',
    tracks: [{ index: 1, startOffset: 0, duration: 3600, contentUrl: '/a' }],
    chapters: [],
    resolveUrl: (p: string) => p,
    startAt: 120,
  } as unknown as AudiobookSource;
  const onEnd = vi.fn();
  await new AudiobookController(source, clock, { onEnd }).start();
  expect(onEnd).not.toHaveBeenCalledWith(3600);
});
