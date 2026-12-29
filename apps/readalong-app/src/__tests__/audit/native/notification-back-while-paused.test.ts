// Notification "Back" while narration is paused must leave the notification
// (and the native keep-alive) paused, not showing "Pause" over silence.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('@/utils/image', () => ({ fetchImageAsBase64: vi.fn().mockResolvedValue('') }));
vi.mock('@/services/tts/carPlaySession', () => ({ notifyCarPlayState: vi.fn() }));
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({
  invoke,
  addPluginListener: vi.fn(async () => ({ unregister: async () => {} })),
}));

import { TTSMediaBridge } from '@/services/tts/ttsMediaBridge';
import { TauriMediaSession } from '@/libs/mediaSession';
import type { TTSController } from '@/services/tts/TTSController';

// Mirrors TTSController.backward() on a paused session: stop() -> 'stopped',
// then 'backward-paused', then the new sentence's mark.
class PausedController extends EventTarget {
  state = 'paused';
  terminated = false;
  #set(state: string) {
    this.state = state;
    this.dispatchEvent(new CustomEvent('tts-state-change', { detail: { state } }));
  }
  async backward() {
    this.#set('stopped');
    this.#set('backward-paused');
    this.dispatchEvent(
      new CustomEvent('tts-speak-mark', { detail: { text: 'Earlier.', name: '0' } }),
    );
  }
  async ensureTimeline() {}
  getPlaybackInfo() {
    return { position: 1, duration: 60, measuredFraction: 1 };
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) =>
    cmd.endsWith('checkPermissions') ? { postNotification: 'granted' } : undefined,
  );
});
afterEach(() => vi.useRealTimers());

test('Back on a paused session does not leave the notification playing', async () => {
  const session = new TauriMediaSession();
  const handlers = new Map<string, () => void>();
  const set = session.setActionHandler.bind(session);
  session.setActionHandler = (action, handler) => {
    if (handler) handlers.set(action, handler as () => void);
    set(action, handler);
  };
  const bridge = new TTSMediaBridge(() => session);
  await bridge.bind(new PausedController() as unknown as TTSController, {
    bookKey: 'hash-1',
    title: 'Alice',
    author: 'Carroll',
    coverImageUrl: null,
    metadataMode: 'sentence',
  });
  await vi.advanceTimersByTimeAsync(0);
  const states = () =>
    invoke.mock.calls
      .filter(([cmd]) => cmd === 'plugin:native-tts|update_media_session_state')
      .map(([, args]) => args.payload.playing);
  expect(states().at(-1)).toBe(false);

  handlers.get('previoustrack')!();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(states().at(-1)).toBe(false);
});
