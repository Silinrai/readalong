// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  setSystemUIVisibility: vi.fn(async (_state: { visible: boolean; darkMode: boolean }) => ({})),
  appService: { isMobile: true, isMobileApp: true, isAndroidApp: false },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: h.appService }) }));
vi.mock('@/hooks/useLibrary', () => ({ useLibrary: () => ({ libraryLoaded: false }) }));
vi.mock('@/hooks/useSafeAreaInsets', () => ({
  useSafeAreaInsets: () => ({ onUpdateInsets: vi.fn() }),
}));
vi.mock('@/hooks/useScreenWakeLock', () => ({ useScreenWakeLock: () => {} }));
vi.mock('@/hooks/useTransferQueue', () => ({ useTransferQueue: () => {} }));
vi.mock('@/app/reader/hooks/useScreenBrightness', () => ({ useScreenBrightness: () => {} }));
vi.mock('@/app/reader/components/ReaderContent', () => ({ default: () => null }));
vi.mock('@/styles/fonts', () => ({ mountAdditionalFonts: () => {} }));
vi.mock('@/utils/bridge', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  setSystemUIVisibility: h.setSystemUIVisibility,
}));

import Reader from '@/app/reader/components/Reader';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useThemeStore } from '@/store/themeStore';
import type { SystemSettings } from '@/types/settings';

const lastVisible = () => h.setSystemUIVisibility.mock.calls.at(-1)?.[0].visible;

beforeEach(() => {
  h.setSystemUIVisibility.mockClear();
  useSettingsStore.setState({
    settings: { alwaysShowStatusBar: false, hideStatusBarWhileReading: false } as SystemSettings,
  });
  useThemeStore.setState({ isDarkMode: false, systemUIAlwaysHidden: false });
  useReaderStore.setState({ hoveredBookKey: null });
});
afterEach(cleanup);

test('the status bar stays with the bars when the theme changes or the app returns', () => {
  render(<Reader />);
  expect(lastVisible()).toBe(false);
  act(() => useReaderStore.getState().setHoveredBookKey('book-1'));
  expect(lastVisible()).toBe(true);
  act(() => useThemeStore.setState({ isDarkMode: true }));
  expect(lastVisible()).toBe(true);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  expect(lastVisible()).toBe(true);
  act(() => useReaderStore.getState().setHoveredBookKey(null));
  expect(lastVisible()).toBe(false);
});
