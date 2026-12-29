// @vitest-environment happy-dom
// "Reset <tab>" must reset, and keep, every control on the tab.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { act } from 'react';
import {
  DEFAULT_ANNOTATOR_CONFIG,
  DEFAULT_BOOK_FONT,
  DEFAULT_BOOK_LAYOUT,
  DEFAULT_BOOK_STYLE,
  DEFAULT_SCREEN_CONFIG,
  DEFAULT_SYSTEM_SETTINGS,
  DEFAULT_TTS_CONFIG,
  DEFAULT_VIEW_CONFIG,
  HIGHLIGHT_COLOR_HEX,
} from '@/services/constants';
import type { SettingsPanelPanelProp } from '@/components/settings/SettingsDialog';
import type { ViewSettings } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import { useSettingsStore } from '@/store/settingsStore';

const defaults = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const saveSettings = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/context/EnvContext', () => {
  const appService = { getDefaultViewSettings: () => defaults.value, saveSettings };
  const env = { envConfig: { getAppService: async () => appService }, appService };
  return { useEnv: () => env };
});
vi.mock('@/hooks/useBackgroundTexture', () => ({
  useBackgroundTexture: () => ({ applyBackgroundTexture: vi.fn() }),
}));
vi.mock('@/hooks/useFileSelector', () => ({ useFileSelector: () => ({ selectFiles: vi.fn() }) }));
vi.mock('@/services/tts/voiceLibrary', () => ({
  loadVoiceLibrary: async () => ({ getVoices: async () => [] }),
}));

import ThemePanel from '@/components/settings/ThemePanel';
import LayoutPanel from '@/components/settings/LayoutPanel';
import TTSPanel from '@/components/settings/TTSPanel';
import ControlPanel from '@/components/settings/ControlPanel';
import ReadalongMiscPanel from '@/readalong/settings/ReadalongMiscPanel';
import { useReaderStore } from '@/store/readerStore';

const all = {
  ...DEFAULT_BOOK_LAYOUT,
  ...DEFAULT_BOOK_STYLE,
  ...DEFAULT_BOOK_FONT,
  ...DEFAULT_VIEW_CONFIG,
  ...DEFAULT_TTS_CONFIG,
  ...DEFAULT_SCREEN_CONFIG,
  ...DEFAULT_ANNOTATOR_CONFIG,
} as ViewSettings;
const initialStore = useSettingsStore.getInitialState();

const start = (view: Partial<ViewSettings>, read: object = {}) => {
  defaults.value = { ...all } as unknown as Record<string, unknown>;
  useSettingsStore.setState({
    settings: {
      ...DEFAULT_SYSTEM_SETTINGS,
      globalViewSettings: { ...all, ...view },
      globalReadSettings: { customHighlightColors: HIGHLIGHT_COLOR_HEX, ...read },
    } as SystemSettings,
  });
};

const reset = async (Panel: React.FC<SettingsPanelPanelProp>, bookKey = '') => {
  let run = () => {};
  render(
    <Panel
      bookKey={bookKey}
      onRegisterReset={(fn) => {
        run = fn;
      }}
    />,
  );
  await act(async () => {
    run();
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
  return useSettingsStore.getState().settings;
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  useSettingsStore.setState(initialStore, true);
});

describe('Reset', () => {
  it('control: Theme resets Override Book Color', async () => {
    start({ overrideColor: true });
    expect((await reset(ThemePanel)).globalViewSettings.overrideColor).toBe(false);
  });

  it('Theme saves the default highlight colours it shows', async () => {
    start({}, { customHighlightColors: { ...HIGHLIGHT_COLOR_HEX, red: '#123456' } });
    const { globalReadSettings } = await reset(ThemePanel);
    expect(globalReadSettings.customHighlightColors['red']).toBe(HIGHLIGHT_COLOR_HEX['red']);
  });

  it('Theme resets the ruler colour', async () => {
    start({ readingRulerColor: 'rose' });
    expect((await reset(ThemePanel)).globalViewSettings.readingRulerColor).toBe('transparent');
  });

  it('Layout resets the progress style', async () => {
    start({ progressStyle: 'percentage' });
    expect((await reset(LayoutPanel)).globalViewSettings.progressStyle).toBe('fraction');
  });

  it('Layout resets the orientation lock', async () => {
    start({ screenOrientation: 'landscape' });
    expect((await reset(LayoutPanel)).globalViewSettings.screenOrientation).toBe('auto');
  });

  it('TTS resets the highlight style and colour', async () => {
    start({ ttsHighlightOptions: { style: 'underline', color: '#ff0000' } });
    expect((await reset(TTSPanel)).globalViewSettings.ttsHighlightOptions).toEqual(
      DEFAULT_TTS_CONFIG.ttsHighlightOptions,
    );
  });

  it('Behavior resets the settings of the app and the ones unset by default', async () => {
    start({ annotationQuickAction: 'copy', imageViewerGesture: 'longPress' });
    const { settings } = useSettingsStore.getState();
    useSettingsStore.setState({
      settings: {
        ...settings,
        reduceMotion: true,
        screenWakeLock: true,
        alwaysShowStatusBar: true,
      },
    });
    const after = await reset(ControlPanel);
    expect(after.globalViewSettings.annotationQuickAction).toBeNull();
    expect(after.globalViewSettings.imageViewerGesture).toBeUndefined();
    expect([after.reduceMotion, after.screenWakeLock, after.alwaysShowStatusBar]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('Miscellaneous resets the status bar switch and the margins', async () => {
    start({});
    const { settings } = useSettingsStore.getState();
    useSettingsStore.setState({ settings: { ...settings, hideStatusBarWhileReading: true } });
    const book = { ...all, isGlobal: true, compactMarginLeftPx: 90, columnGapPx: 60 };
    useReaderStore.setState({
      bookKeys: ['a'],
      getView: () => null,
      getViewState: () => null,
      getViewSettings: () => book,
      setViewSettings: () => {},
    });
    const after = await reset(ReadalongMiscPanel, 'a');
    expect(after.hideStatusBarWhileReading).toBe(false);
    expect([book.compactMarginLeftPx, book.columnGapPx]).toEqual([all.compactMarginLeftPx, 0]);
  });
});
