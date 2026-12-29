// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

const bridgeBind = vi.fn().mockResolvedValue(undefined);
const bridgeUnbind = vi.fn();
const releaseKeepAlive = vi.fn();

vi.mock('@/services/tts/ttsMediaBridge', () => ({
  ttsMediaBridge: {
    bind: (...args: unknown[]) => bridgeBind(...args),
    unbind: () => bridgeUnbind(),
  },
  releaseUnblockAudio: () => releaseKeepAlive(),
  unblockAudio: vi.fn(),
}));

const setConfig = vi.fn();
const saveConfig = vi.fn().mockResolvedValue(undefined);
const getConfig = vi.fn().mockReturnValue({ viewSettings: { ttsLocation: '' } });
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: {
    getState: () => ({ setConfig, saveConfig, getConfig }),
  },
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ settings: { fake: true } }) },
}));
// getAPIBaseUrl is reached through TtsStatsRecorder -> @/libs/sync.
vi.mock('@/services/environment', () => ({
  default: { env: 'test' },
  getAPIBaseUrl: () => 'https://example.invalid',
}));
vi.mock('@/utils/bridge', () => ({
  invokeUseBackgroundAudio: vi.fn().mockResolvedValue(undefined),
}));

const statsMocks = vi.hoisted(() => ({
  instances: [] as Array<{
    session: { bookKey: string };
    onPlaybackState: ReturnType<typeof vi.fn>;
    onMark: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }>,
}));
vi.mock('@/services/statistics/ttsStatsRecorder', () => ({
  TtsStatsRecorder: class {
    session: { bookKey: string };
    onPlaybackState = vi.fn();
    onMark = vi.fn();
    stop = vi.fn(async () => {});
    constructor(session: { bookKey: string }) {
      this.session = session;
      statsMocks.instances.push(this);
    }
  },
}));

import { TTSSessionManager } from '@/services/tts/TTSSessionManager';
import type { TTSController } from '@/services/tts/TTSController';

class FakeController extends EventTarget {
  // Stands in for a TTSController: the manager gates the stats recorder on
  // this PlaybackSource tag.
  readonly kind = 'tts' as const;
  state = 'playing';
  terminated = false;
  isViewAttached = true;
  stopAtChapterEnd = false;
  shutdown = vi.fn().mockResolvedValue(undefined);
  // Readalong: the sleep timer fades the narration out.
  setVolume = vi.fn().mockResolvedValue(undefined);
  detachView = vi.fn().mockImplementation(() => {
    this.isViewAttached = false;
  });

  emitState(state: string) {
    this.state = state;
    this.dispatchEvent(new CustomEvent('tts-state-change', { detail: { state } }));
  }
  emitEnded(reason: string) {
    this.terminated = true;
    this.dispatchEvent(new CustomEvent('tts-session-ended', { detail: { reason } }));
  }
  emitMark(cfi: string) {
    this.dispatchEvent(new CustomEvent('tts-highlight-mark', { detail: { cfi } }));
  }
}

const meta = (bookKey: string) => ({
  bookKey,
  title: 'Alice',
  author: 'Carroll',
  coverImageUrl: null,
  metadataMode: 'sentence' as const,
});

// The same book open in both panes of the split view.
describe('one book in two panes', () => {
  test('starting in the second pane tells the first its session is over', () => {
    const manager = new TTSSessionManager();
    const first = new FakeController();
    const second = new FakeController();
    const stopped: unknown[] = [];
    manager.addEventListener('session-changed', (e) => {
      const { reason, session } = (e as CustomEvent).detail;
      if (reason === 'stopped') stopped.push(session?.controller);
    });
    manager.claim('book-left', first as unknown as TTSController, meta('book-left'));
    manager.claim('book-right', second as unknown as TTSController, meta('book-right'));
    expect(first.shutdown).toBeDefined();
    expect(stopped).toContain(first);
    expect(manager.getActiveSession()?.controller).toBe(second);
  });
});
