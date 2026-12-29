// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { FoliateView } from '@/types/view';
import type { ViewSettings } from '@/types/book';

// Bars up, swipe the page with the default curl: the real native
// turn controller hides the bars for its snapshot, the turn commits, and the
// bars must open again on the next tap in the middle of the page.
const bridge = vi.hoisted(() => ({ paperCurl: vi.fn(async (_command: { op: string }) => ({})) }));
vi.mock('@/utils/bridge', () => ({
  captureWebviewRegion: vi.fn(),
  coverWebviewRegion: vi.fn(async () => ({ token: 1 })),
  uncoverWebviewRegion: vi.fn(async () => {}),
  paperCurl: bridge.paperCurl,
}));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isTauriAppPlatform: () => true,
  getInitializedAppService: () => ({ isMobileApp: true, isAndroidApp: true }),
}));

import { useCapturedTurn } from '@/app/reader/hooks/useCapturedTurn';
import {
  dispatchTouchInterceptors,
  type TouchDetail,
} from '@/app/reader/hooks/useTouchInterceptor';
import { useReaderStore } from '@/store/readerStore';
import { resetBarToggle, toggleBarsFromTap } from '@/readalong/bottombar/toggleBars';

const KEY = 'book-1';
const rect = { x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 800, width: 400, height: 800 };

const makeView = () => {
  let page = 3;
  const renderer = Object.assign(document.createElement('foliate-paginator'), {
    getContents: () => [],
    getPageTurnKey: (delta = 0) => `p${page + delta}`,
    previewPage: async (_forward: boolean, run: () => Promise<unknown>) => run(),
    columnCount: 1,
    atStart: false,
    atEnd: false,
    getBoundingClientRect: () => rect,
  });
  const view = Object.assign(new EventTarget(), {
    renderer,
    lastLocation: { cfi: 'a' },
    next: async () => void page++,
    prev: async () => void page--,
  });
  return { view: view as unknown as FoliateView, page: () => page };
};

const touch = (phase: TouchDetail['phase'], deltaX: number, deltaT: number): TouchDetail => ({
  phase,
  touch: { screenX: 300 + deltaX, screenY: 400 },
  touchStart: { screenX: 300, screenY: 400 },
  deltaX,
  deltaY: 0,
  deltaT,
});

beforeEach(() => {
  resetBarToggle();
  const cell = document.createElement('div');
  cell.id = `gridcell-${KEY}`;
  cell.getBoundingClientRect = () => rect as DOMRect;
  document.body.appendChild(cell);
  useReaderStore.setState({
    hoveredBookKey: KEY,
    bottomBarTab: 'font',
    viewStates: {
      [KEY]: {
        inited: true,
        viewSettings: { animated: true, pageTurnStyle: 'curl', rtl: false } as ViewSettings,
      },
    } as never,
  });
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

test('a tap opens the bars again after a swipe turned the page with the bars up', async () => {
  const { view, page } = makeView();
  renderHook(() => useCapturedTurn(KEY, { current: view }));
  await act(async () => {
    dispatchTouchInterceptors(KEY, touch('start', 0, 0));
    dispatchTouchInterceptors(KEY, touch('move', -120, 80));
    dispatchTouchInterceptors(KEY, touch('end', -260, 160));
  });
  await vi.waitFor(() =>
    expect(bridge.paperCurl.mock.calls.some(([command]) => command.op === 'finish')).toBe(true),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(page()).toBe(4);
  expect(useReaderStore.getState().hoveredBookKey).toBeNull();
  expect(useReaderStore.getState().bottomBarTab).toBe('');

  act(() => void toggleBarsFromTap(KEY));
  expect(useReaderStore.getState().hoveredBookKey).toBe(KEY);
});
