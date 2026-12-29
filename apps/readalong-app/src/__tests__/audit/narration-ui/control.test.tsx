// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// --- Dependency mocks (must be set up before importing the hook) ---

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    appService: { isIOSApp: false, isMobile: false },
    envConfig: {},
  }),
}));

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({ isDarkMode: false }),
}));

const mockView = {
  isConnected: true,
  book: { primaryLanguage: 'en', sections: [{ id: 0 }] },
  renderer: {
    getContents: () => [{ index: 0, doc: document as unknown as Document }],
    scrollToAnchor: vi.fn(),
    setAttribute: vi.fn(),
    removeAttribute: vi.fn(),
    primaryIndex: 0,
    scrolled: false,
    nextSection: vi.fn(),
    start: 0,
    end: 0,
    sideProp: 'height',
    next: vi.fn(),
    goTo: vi.fn(),
  },
  resolveCFI: vi.fn().mockReturnValue({ index: 0, anchor: () => new Range() }),
  getCFI: vi.fn().mockReturnValue('cfi'),
  deselect: vi.fn(),
  resolveNavigation: vi.fn(),
  goTo: vi.fn(),
  history: { back: vi.fn(), forward: vi.fn() },
  tts: {
    from: vi.fn().mockReturnValue('<speak>hello</speak>'),
    start: vi.fn().mockReturnValue('<speak>hello</speak>'),
    getLastRange: vi.fn().mockReturnValue(null),
    highlight: vi.fn(),
  },
};

let mockProgress = {
  location: { start: { cfi: '' }, end: { cfi: '' } },
  index: 0,
  range: null as Range | null,
  sectionLabel: '',
};

const mockViewSettings = {
  ttsLocation: null as string | null,
  ttsRate: 1,
  ttsHighlightOptions: { style: 'highlight', color: '#ffff00' },
  ttsSkipInlineAnnotations: false,
  ttsMediaMetadata: 'sentence',
  translationEnabled: false,
  ttsReadAloudText: 'source',
};

const mockBookData = {
  isFixedLayout: false,
  book: { primaryLanguage: 'en', title: 'T', author: 'A', coverImageUrl: '' },
};

vi.mock('@/store/readerStore', () => {
  const store = {
    hoveredBookKey: null,
    bookKeys: ['book-1'],
    getView: () => mockView,
    getProgress: () => mockProgress,
    getViewSettings: () => mockViewSettings,
    setViewSettings: vi.fn(),
    setTTSEnabled: vi.fn(),
    setPreviewMode: vi.fn(),
  };
  // Production code uses per-field selectors; mock must apply them.
  const useReaderStore = <R,>(selector?: (s: typeof store) => R) =>
    selector ? selector(store) : store;
  useReaderStore.getState = () => store;
  return { useReaderStore };
});

const mockSettings = {
  globalViewSettings: { ttsRate: 1, ttsVoice: '' },
};
const mockSaveSettings = vi.fn();
vi.mock('@/store/settingsStore', () => {
  // Lazy accessors only: the factory is hoisted above the consts it reads.
  const state = {
    get settings() {
      return mockSettings;
    },
    setSettings: vi.fn(),
    saveSettings: (...args: unknown[]) => mockSaveSettings(...args),
  };
  return {
    useSettingsStore: Object.assign(() => state, { getState: () => state }),
  };
});

vi.mock('@/store/bookDataStore', () => {
  const state = { getBookData: () => mockBookData };
  return {
    useBookDataStore: <R,>(selector?: (s: typeof state) => R) =>
      selector ? selector(state) : state,
  };
});

// useTTSControl now reads progress reactively from readerProgressStore.
vi.mock('@/store/readerProgressStore', () => ({
  useBookProgress: () => mockProgress,
  getBookProgress: () => mockProgress,
}));

vi.mock('@/store/proofreadStore', () => ({
  useProofreadStore: () => ({
    getMergedRules: () => [],
  }),
}));

vi.mock('@/services/transformers/proofread', () => ({
  proofreadTransformer: {
    transform: vi.fn(async (ctx: { content: string }) => ctx.content),
  },
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));

// Track TTSController instantiations — this is the assertion target.
const ttsControllerInstances: unknown[] = [];
// Gate init() calls so that handleTTSSpeak stays suspended inside an `await`.
// This is the exact point where a second concurrent invocation would otherwise
// race ahead and construct a second TTSController. The test releases all
// pending resolvers once both dispatches have had a chance to interleave.
const pendingInitResolvers: Array<() => void> = [];

vi.mock('@/services/tts', () => ({
  TTSController: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    Object.assign(this, {
      init: vi.fn().mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            pendingInitResolvers.push(() => resolve());
          }),
      ),
      initViewTTS: vi.fn().mockResolvedValue(undefined),
      updateHighlightOptions: vi.fn(),
      setHighlightGranularity: vi.fn(),
      setSkipInlineAnnotations: vi.fn(),
      setCustomTTSServices: vi.fn(),
      setLang: vi.fn(),
      setRate: vi.fn(),
      // Readalong: the book's pitch and narration volume (playback profile).
      setPitch: vi.fn().mockResolvedValue(undefined),
      setBaseVolume: vi.fn().mockResolvedValue(undefined),
      setSentenceGap: vi.fn(),
      setParagraphGap: vi.fn(),
      supportsGapControl: vi.fn().mockReturnValue(false),
      setVoice: vi.fn(),
      setTargetLang: vi.fn(),
      speak: vi.fn(),
      pause: vi.fn().mockResolvedValue(undefined),
      resume: vi.fn().mockResolvedValue(undefined),
      start: vi.fn().mockResolvedValue(undefined),
      startFromRange: vi.fn().mockReturnValue('<speak>hello</speak>'),
      // Readalong additions.
      hasNarrationAt: vi.fn().mockReturnValue(true),
      nextNarratedSection: vi.fn().mockReturnValue(41),
      pageStartRange: vi.fn((range: Range) => range),
      playFromRange: vi.fn().mockResolvedValue(true),
      stop: vi.fn().mockResolvedValue(undefined),
      shutdown: vi.fn().mockResolvedValue(undefined),
      unblockSilentAudio: vi.fn(),
      forward: vi.fn().mockResolvedValue(undefined),
      backward: vi.fn().mockResolvedValue(undefined),
      getVoices: vi.fn().mockResolvedValue([]),
      getVoiceId: vi.fn().mockReturnValue(''),
      redispatchPosition: vi.fn(),
      ensureTimeline: vi.fn().mockResolvedValue(null),
      getPlaybackInfo: vi.fn().mockReturnValue(null),
      seekToTime: vi.fn().mockResolvedValue(undefined),
      detachView: vi.fn(),
      attachView: vi.fn().mockResolvedValue(undefined),
      getSpeakingLang: vi.fn().mockReturnValue('en'),
      getSentenceProgress: vi.fn().mockReturnValue(null),
      isSoundingSentenceOnScreen: vi.fn().mockReturnValue(false),
      getCurrentHighlightCfi: vi.fn().mockReturnValue(null),
      getCurrentPlaybackCfi: vi.fn().mockReturnValue(null),
      getSectionIndex: vi.fn().mockReturnValue(0),
      usesAudioTransport: vi.fn().mockReturnValue(false),
      supportsLyrics: vi.fn().mockReturnValue(false),
      reapplyCurrentHighlight: vi.fn(),
      drawLoopRange: vi.fn(),
      kind: 'tts',
      terminated: false,
      isViewAttached: true,
      narrationActive: narrationState.active,
      state: 'idle',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });
    ttsControllerInstances.push(this);
  }),
  ensureSharedAudioContext: vi.fn().mockResolvedValue(undefined),
}));

// jsdom reports every rect as zero, so the layout probe cannot answer here.
// What this suite covers is the follow loop; where the page break falls is
// covered by src/__tests__/utils/ttsPageFollow.test.ts.
vi.mock('@/utils/ttsPageFollow', () => ({
  pageBreakFraction: vi.fn(() => null),
}));

vi.mock('@/services/tts/wordHighlight', () => ({
  rangeTextExcludingInert: vi.fn(() => 'a sentence long enough to straddle a page break'),
  getTextSubRange: vi.fn(() => null),
}));

vi.mock('@/libs/mediaSession', () => ({
  TauriMediaSession: class {},
  getMediaSession: vi.fn(() => null),
}));

const { narrationState } = vi.hoisted(() => ({ narrationState: { active: false } }));

const { mockSessionManager } = vi.hoisted(() => ({
  mockSessionManager: {
    claim: vi.fn(),
    detach: vi.fn(),
    release: vi.fn(),
    adopt: vi.fn(),
    getSessionByHash: vi.fn((_hash: string) => null as unknown),
    getActiveSession: vi.fn(() => null as unknown),
    stopActive: vi.fn().mockResolvedValue(undefined),
    stopBook: vi.fn().mockResolvedValue(undefined),
    stopController: vi.fn(
      async (_bookHash: string, controller: { shutdown: () => Promise<void> }) =>
        controller.shutdown().catch(() => {}),
    ),
    setSleepTimer: vi.fn(),
    getSleepTimer: vi.fn(() => null),
    setStopAtChapterEnd: vi.fn(),
    getStopAtChapterEnd: vi.fn(() => false),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  },
}));

vi.mock('@/services/tts/TTSSessionManager', () => ({
  getBookHashFromKey: (key: string) => key.split('-')[0]!,
  // Mirrors the real kind gate: only a TTS source is adoptable by the reader.
  asTTSController: (source: { kind?: string } | null | undefined) =>
    source && source.kind === 'tts' ? source : null,
  ttsSessionManager: mockSessionManager,
  TTS_STOP_AT_CHAPTER_END: -1,
}));

const mockDownloadManager = vi.hoisted(() => ({ restartBook: vi.fn() }));
vi.mock('@/services/tts/ttsDownloadManager', () => ({ ttsDownloadManager: mockDownloadManager }));

vi.mock('@/utils/ssml', () => ({
  genSSMLRaw: vi.fn((s: string) => `<speak>${s}</speak>`),
  parseSSMLLang: vi.fn(() => 'en'),
}));

vi.mock('@/utils/throttle', () => ({
  throttle: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
}));

vi.mock('@/utils/cfi', () => ({
  isCfiInLocation: () => false,
}));

vi.mock('@/utils/misc', () => ({
  getLocale: () => 'en',
  getOSPlatform: () => 'macos',
  stubTranslation: (key: string) => key,
}));

vi.mock('@/utils/ttsMetadata', () => ({
  buildTTSMediaMetadata: () => ({
    shouldUpdate: false,
    title: '',
    artist: '',
    album: '',
  }),
}));

vi.mock('@/utils/bridge', () => ({
  invokeUseBackgroundAudio: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/utils/ttsTime', () => ({
  estimateTTSTime: () => ({
    chapterRemainingSec: 0,
    bookRemainingSec: 0,
    finishAtTimestamp: 0,
  }),
}));

// Imports must come AFTER vi.mock calls so they pick up the mocked modules.
import { useTTSControl } from '@/app/reader/hooks/useTTSControl';
import { eventDispatcher } from '@/utils/event';
import { markUserPageTurn } from '@/readalong/narration/turnIntent';
import { pageBreakFraction } from '@/utils/ttsPageFollow';

let api: ReturnType<typeof useTTSControl>;
const Harness = () => {
  api = useTTSControl({ bookKey: 'book-1' });
  return null;
};

type Fake = Record<string, ReturnType<typeof vi.fn>> & {
  state: string;
  ttsClient?: { name: string; getCapabilities: () => object };
};
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const start = async (prepare?: (c: Fake) => void) => {
  render(<Harness />);
  await act(async () => {
    const p = eventDispatcher.dispatch('tts-speak', { bookKey: 'book-1' });
    await flush();
    prepare?.(ttsControllerInstances[0] as Fake);
    while (pendingInitResolvers.length > 0) pendingInitResolvers.shift()!();
    await p;
    await flush();
  });
  return ttsControllerInstances[0] as Fake;
};
const settings = mockViewSettings as Record<string, unknown>;

describe('useTTSControl reading sessions', () => {
  beforeEach(() => {
    ttsControllerInstances.length = 0;
    pendingInitResolvers.length = 0;
    mockProgress = { ...mockProgress, range: null };
    settings['ttsRate'] = 1;
    delete settings['ttsVoice'];
    delete settings['ttsNarrationRate'];
    mockSessionManager.stopController.mockClear();
    Range.prototype.getClientRects = () =>
      [{ x: 40, y: 120, width: 300, height: 24 }] as unknown as DOMRectList;
  });
  afterEach(() => {
    cleanup();
    delete (Range.prototype as Partial<Range>).getClientRects;
  });

  it('reads on from a page with no text (a cover)', async () => {
    mockProgress = { ...mockProgress, range: new Range() };
    const c = await start((ctrl) => {
      ctrl['startFromRange']!.mockReturnValue(undefined);
      ctrl.state = 'stopped';
    });
    // The empty utterance makes the engine move on to the next section.
    expect(c['speak']).toHaveBeenCalledWith('', false, expect.any(Function));
    expect(api.isPlaying).toBe(true);
  });

  it('a start that fails does not leave a session behind', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const c = await start((ctrl) => {
      ctrl['initViewTTS']!.mockRejectedValueOnce(new Error('no text'));
    });
    expect(api.showIndicator).toBe(false);
    // Else: swipes stay locked, and closing the book says it keeps reading.
    expect(api.isTTSActive).toBe(false);
    expect(mockSessionManager.stopController).toHaveBeenCalledWith('book', c, 'user');
  });

  it("starts with pauses for this book's own speed, not another book's", async () => {
    // Another book was set to 2x, which rewrote the default pauses.
    settings['ttsSentenceGap'] = 0.1;
    settings['ttsParagraphGap'] = 0.2;
    const c = await start();
    expect(c['setSentenceGap']).toHaveBeenLastCalledWith(0.15);
    expect(c['setParagraphGap']).toHaveBeenLastCalledWith(0.3);
  });

  const guy = { id: 'guy', name: 'Guy', lang: 'en-US' };
  const withVoices = (ctrl: Fake) =>
    ctrl['getVoices']!.mockResolvedValue([{ id: 'edge', name: 'Edge', voices: [guy] }]);

  it("reads with the book's own voice, without changing the shared one", async () => {
    settings['ttsVoice'] = 'guy';
    const c = await start(withVoices);
    expect(c['setVoice']).toHaveBeenCalledWith('guy', 'en-US', { remember: false });
    expect(c['setVoice']!.mock.invocationCallOrder[0]!).toBeLessThan(
      c['speak']!.mock.invocationCallOrder[0]!,
    );
  });

  it('keeps the default voice when the book has none, or one this device lacks', async () => {
    const c = await start(withVoices);
    expect(c['setVoice']).not.toHaveBeenCalled();
    cleanup();
    ttsControllerInstances.length = 0;
    settings['ttsVoice'] = 'gone';
    const other = await start(withVoices);
    expect(other['setVoice']).not.toHaveBeenCalled();
    expect(other['speak']).toHaveBeenCalled();
  });

  it('the play/pause key pauses while a chapter changes', async () => {
    const c = await start();
    c.state = 'stopped'; // in transit between chapters
    await act(async () => {
      await eventDispatcher.dispatch('tts-toggle-play', { bookKey: 'book-1' });
    });
    expect(c['pause']).toHaveBeenCalled();
    expect(c['start']).not.toHaveBeenCalled();
  });

  it("the RSVP speed picker sets the narrator's speed while the narrator reads", async () => {
    await start((ctrl) => {
      ctrl.ttsClient = { name: 'media-overlay', getCapabilities: () => ({}) };
    });
    await act(async () => {
      await eventDispatcher.dispatch('tts-set-rate', { bookKey: 'book-1', rate: 1.5 });
      await flush();
    });
    expect(settings['ttsNarrationRate']).toBe(1.5);
    expect(settings['ttsRate']).toBe(1);
  });

  it('does not turn the page forward again under a page turn made by hand', async () => {
    vi.useFakeTimers();
    try {
      const c = await start((ctrl) => {
        ctrl.state = 'playing';
      });
      const mark = (c['addEventListener']!.mock.calls as [string, (e: Event) => void][]).find(
        ([name]) => name === 'tts-highlight-mark',
      )![1];
      vi.mocked(pageBreakFraction).mockReturnValue(0.75);
      mockView.resolveCFI.mockReturnValue({ index: 0, anchor: () => new Range() });
      c['getSentenceProgress']!.mockReturnValue(0.3);
      await act(async () => {
        mark(new CustomEvent('tts-highlight-mark', { detail: { cfi: 'epubcfi(/6/4!/4/2)' } }));
        await vi.advanceTimersByTimeAsync(250);
      });
      mockView.renderer.next.mockClear();
      // Turned back by hand: the whole sentence is past the page now showing.
      markUserPageTurn(mockView);
      vi.mocked(pageBreakFraction).mockReturnValue(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(mockView.renderer.next).not.toHaveBeenCalled();
    } finally {
      vi.mocked(pageBreakFraction).mockReturnValue(null);
      vi.useRealTimers();
    }
  });
});
