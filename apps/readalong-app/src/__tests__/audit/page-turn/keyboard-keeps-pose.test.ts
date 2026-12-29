// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { DEFAULT_BOOK_LAYOUT } from '@/services/constants';
import { useThemeStore } from '@/store/themeStore';
import type { ViewSettings } from '@/types/book';
import { getCurrentRendererLayout, useDuoPose } from '@/hooks/useDuoPose';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

// The soft keyboard on the unfolded Fold: the pose is held, but the
// layout FoliateViewer's resize handler resolves is not.
test('the page layout holds while the keyboard is up, like the pose', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 16)');
  useThemeStore.setState({ isIPhoneDuo: false, duoFold: null, safeAreaInsets: null });
  vi.stubGlobal('innerWidth', 840);
  vi.stubGlobal('innerHeight', 760);
  const settings = { ...DEFAULT_BOOK_LAYOUT, duoBookMode: false } as ViewSettings;
  const { result } = renderHook(() => useDuoPose());
  expect(getCurrentRendererLayout(settings).maxColumnCount).toBe(1);

  const input = document.body.appendChild(document.createElement('input'));
  input.focus();
  vi.stubGlobal('innerHeight', 430);
  act(() => void window.dispatchEvent(new Event('resize')));

  expect(result.current).toBe('inner-landscape');
  expect(getCurrentRendererLayout(settings).maxColumnCount).toBe(1);
});
