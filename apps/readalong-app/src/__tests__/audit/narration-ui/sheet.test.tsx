import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor as waitForWithOptions,
} from '@testing-library/react';

// One key with a real translation, so a name that must stay literal can be told
// from one that is translated.
const TRANSLATIONS: Record<string, string> = { Cherry: 'Cerise' };
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, opts?: Record<string, unknown>) =>
    opts
      ? Object.entries(opts).reduce((s, [k, v]) => s.replace(`{{${k}}}`, String(v)), key)
      : (TRANSLATIONS[key] ?? key),
}));

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (size: number) => size,
  useDefaultIconSize: () => 24,
}));

vi.mock('@/components/Dialog', () => ({
  default: ({
    isOpen,
    header,
    children,
    boxClassName,
  }: {
    isOpen: boolean;
    header?: React.ReactNode;
    children: React.ReactNode;
    boxClassName?: string;
  }) =>
    isOpen ? (
      <div role='dialog' className='modal-box' data-box-class={boxClassName}>
        {header}
        {children}
      </div>
    ) : null,
}));

const envConfig = {};
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig, appService: { hasHaptics: false } }),
}));

const viewSettings: Record<string, unknown> = {};
const setViewSettings = vi.fn();
vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    getViewSettings: () => viewSettings,
    setViewSettings,
  }),
}));

const settings = { globalViewSettings: { ttsRate: 1.0, ttsVoice: '' } };
const saveSettings = vi.fn();
const settingsState = { settings, setSettings: vi.fn(), saveSettings };
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(() => settingsState, { getState: () => settingsState }),
}));

const getBookData = vi.fn();
vi.mock('@/store/bookDataStore', () => ({
  ...bookDataStoreHooks(() => ({ getBookData })),
}));

const saveViewSettings = vi.fn();
vi.mock('@/helpers/settings', () => ({
  saveViewSettings: (...args: unknown[]) => saveViewSettings(...args),
}));

vi.mock('@/store/readerProgressStore', () => ({
  useBookProgress: () => ({ sectionLabel: 'Chapter 5' }),
  getBookProgress: () => null,
}));

// Previews resolve when the test says the audio ended.
const preview = vi.hoisted(() => ({
  play: vi.fn(),
  suspend: vi.fn(),
  end: () => {},
}));
vi.mock('@/services/tts/voicePreview', () => ({
  canPreviewEngine: (engine?: string) => !!engine && engine !== 'media-overlay',
  primeVoicePreview: vi.fn(),
  suspendReadingForPreview: preview.suspend,
  playVoicePreview: preview.play,
  READALONG_TTS_ENGINE: 'readalong-tts',
  XUNFEI_TTS_ENGINE: 'xunfei-tts',
}));

// Premium gating for the offline-audio row. Defaults to a signed-in premium
// user so the existing tests (which don't render the row) are unaffected;
// the gating tests below flip these.
const { routerPush, mockAuth, mockQuota } = vi.hoisted(() => ({
  routerPush: vi.fn(),
  mockAuth: { user: { id: 'u' } as { id: string } | null },
  mockQuota: {
    userProfilePlan: 'pro' as 'free' | 'plus' | 'pro' | 'purchase' | undefined,
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: routerPush }) }));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: mockAuth.user, token: 'tok' }),
}));
vi.mock('@/hooks/useQuotaStats', () => ({
  useQuotaStats: () => ({ userProfilePlan: mockQuota.userProfilePlan }),
}));
vi.mock('@/app/reader/components/tts/TTSChaptersView', () => ({
  default: () => <div>chapters-view</div>,
}));

import TTSPlayerSheet from '@/app/reader/components/tts/TTSPlayerSheet';
import { TTSUtils } from '@/services/tts/TTSUtils';

const waitFor = <T,>(callback: () => T | Promise<T>) =>
  waitForWithOptions(callback, { interval: 1 });

const voiceGroups = [
  {
    id: 'edge',
    name: 'Edge TTS',
    engine: 'edge-tts',
    voices: [
      { id: 'ava', name: 'Ava', lang: 'en-US', disabled: false, gender: 'female' as const },
      { id: 'guy', name: 'Guy', lang: 'en-US', disabled: false, gender: 'male' as const },
    ],
  },
];

const makeProps = (overrides: Record<string, unknown> = {}) => ({
  bookKey: 'b1',
  isOpen: true,
  ttsLang: 'en',
  isPlaying: true,
  hasTimeline: true,
  audioTransport: false,
  timeoutOption: 0,
  timeoutTimestamp: 0,
  chapterRemainingSec: null as number | null,
  onClose: vi.fn(),
  onTogglePlay: vi.fn(),
  onBackward: vi.fn(),
  onForward: vi.fn(),
  loopState: 'off' as 'off' | 'a' | 'ab',
  onToggleLoop: vi.fn(),
  onGetLyricLoopRange: vi.fn().mockReturnValue(null),
  onSetRate: vi.fn(),
  clientsReady: true,
  onGetVoices: vi.fn().mockResolvedValue(voiceGroups),
  onSetVoice: vi.fn(),
  onGetVoiceId: vi.fn().mockReturnValue('ava'),
  voiceId: 'ava',
  onSelectTimeout: vi.fn(),
  onSeek: vi.fn().mockResolvedValue(undefined),
  onSeekPreview: vi.fn(),
  onGetPlaybackInfo: vi
    .fn()
    .mockReturnValue({ position: 10, duration: 100, measuredFraction: 0.4 }),
  // Lyric view off by default here: these tests cover the cover player, and
  // the lyric layout has its own suite.
  supportsLyrics: false,
  buffering: false,
  onGetLyrics: vi.fn().mockResolvedValue(null),
  onGetActiveIndex: vi.fn().mockReturnValue(-1),
  onGetLyricPage: vi.fn().mockResolvedValue(null),
  onPlayFromLyric: vi.fn().mockResolvedValue(undefined),
  downloads: {
    supported: false,
    chapters: [],
    statuses: new Map(),
    cacheBytes: 0,
    clearing: false,
    items: [],
    itemFor: () => undefined,
    downloadChapter: vi.fn(),
    downloadAll: vi.fn(),
    cancelChapter: vi.fn(),
    cancelAll: vi.fn(),
    clearDownloads: vi.fn().mockResolvedValue(undefined),
    statusOf: vi.fn().mockReturnValue('none'),
    refresh: vi.fn().mockResolvedValue(undefined),
  },
  activeSectionIndex: null as number | null,
  ...overrides,
});

const narrationGroups = [
  {
    id: 'media-overlay',
    name: 'Narration',
    voices: [{ id: 'media-overlay', name: 'Jane Reader', lang: 'en' }],
  },
  ...voiceGroups,
];
const speedShown = () => screen.getByLabelText('Speed').textContent;

describe('TTSPlayerSheet listening profile', () => {
  beforeEach(() => {
    viewSettings['ttsRate'] = 1.3;
    viewSettings['ttsNarrationRate'] = 1.0;
  });
  afterEach(() => {
    cleanup();
    for (const key of Object.keys(viewSettings)) delete viewSettings[key];
  });

  test('follows a switch from the narrator to a synthetic voice', async () => {
    const props = makeProps({
      onGetVoices: vi.fn().mockResolvedValue(narrationGroups),
      onGetVoiceId: vi.fn().mockReturnValue('media-overlay'),
      voiceId: 'media-overlay',
    });
    render(<TTSPlayerSheet {...props} />);
    expect(speedShown()).toContain('1×');
    fireEvent.click(screen.getByLabelText('Voice'));
    fireEvent.click(await waitFor(() => screen.getByText('Guy')));
    expect(speedShown()).toContain('1.3×');
  });

  test('is the narration speed when the sheet opened before the engine was ready', () => {
    const props = makeProps({
      onGetVoiceId: vi.fn().mockReturnValue(''),
      voiceId: '',
      clientsReady: false,
    });
    const { rerender } = render(<TTSPlayerSheet {...props} />);
    rerender(<TTSPlayerSheet {...props} clientsReady voiceId='media-overlay' />);
    expect(speedShown()).not.toContain('1.3×');
  });

  const openSpeed = () => fireEvent.click(screen.getByLabelText('Speed'));

  test('"Use the Defaults" switches back to the narrator at once', async () => {
    saveViewSettings.mockImplementation((_env, _key, key: string, value: unknown) => {
      viewSettings[key] = value;
    });
    viewSettings['ttsVoice'] = 'guy';
    viewSettings['ttsUseNarration'] = false;
    const props = makeProps({
      onGetVoices: vi.fn().mockResolvedValue(narrationGroups),
      onGetVoiceId: vi.fn().mockReturnValue('guy'),
      voiceId: 'guy',
    });
    render(<TTSPlayerSheet {...props} />);
    await waitFor(() => screen.getByText('Guy'));
    openSpeed();
    fireEvent.click(screen.getByText('Use the Defaults'));
    await waitFor(() =>
      expect(props.onSetVoice).toHaveBeenCalledWith('media-overlay', 'en', false),
    );
    saveViewSettings.mockReset();
  });

  test('"Make These the Default" saves the voice for its language, not the narrator choice', async () => {
    localStorage.clear();
    viewSettings['ttsVoice'] = 'guy';
    viewSettings['ttsUseNarration'] = false;
    settingsState.setSettings.mockClear();
    const props = makeProps({ onGetVoiceId: vi.fn().mockReturnValue('guy'), voiceId: 'guy' });
    render(<TTSPlayerSheet {...props} />);
    await waitFor(() => screen.getByText('Guy'));
    openSpeed();
    fireEvent.click(screen.getByText('Make These the Default'));
    expect(TTSUtils.getDefaultVoice('en')).toEqual({ engine: 'edge-tts', voiceId: 'guy' });
    const saved = settingsState.setSettings.mock.calls[0]![0].globalViewSettings;
    expect(saved.ttsRate).toBe(1.3);
    expect(saved).not.toHaveProperty('ttsUseNarration');
    expect(saved.ttsVoice).toBe('');
  });

  test("says when a voice can't change its pitch (the reader's own service)", async () => {
    const custom = [
      {
        id: 'mine',
        name: 'Mine',
        engine: 'custom-tts',
        voices: [{ id: 'v1', name: 'V1', lang: 'en' }],
      },
    ];
    const props = makeProps({
      onGetVoices: vi.fn().mockResolvedValue(custom),
      onGetVoiceId: vi.fn().mockReturnValue('v1'),
      voiceId: 'v1',
    });
    render(<TTSPlayerSheet {...props} />);
    await waitFor(() => screen.getByText('V1'));
    openSpeed();
    expect(screen.getByText("This voice doesn't support changing the pitch.")).toBeTruthy();
  });
});
