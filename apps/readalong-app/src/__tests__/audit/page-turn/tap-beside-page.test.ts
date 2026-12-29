// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { FoliateView } from '@/types/view';
import type { TapZoneAction } from '@/types/readalong';

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: { isMobile: true, isMobileApp: false } }),
}));

import { usePagination } from '@/app/reader/hooks/usePagination';
import { eventDispatcher } from '@/utils/event';
import { resetBarToggle } from '@/readalong/bottombar/toggleBars';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';

// The blank space around a PDF page (or a book's margins) reaches
// the reader as a plain click on the container; it must follow the same rules
// as a tap on the page.
const KEY = 'hash-1';
const grid: TapZoneAction[] = Array(9).fill('none');
grid[1] = 'menu';

const setup = (viewSettings: Record<string, unknown>, hoveredBookKey: string | null) => {
  useBookDataStore.setState({ booksData: { hash: { isFixedLayout: true } } as never });
  useReaderStore.setState({
    hoveredBookKey,
    viewStates: { [KEY]: { inited: true, viewSettings } } as never,
  });
  const container = document.createElement('div');
  container.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 840, bottom: 760, width: 840, height: 760 }) as DOMRect;
  const view = {
    renderer: { scrolled: false, columnCount: 1, getAttribute: () => null },
    book: { dir: 'ltr', rendition: {} },
    next: vi.fn(),
    prev: vi.fn(),
  };
  const { result } = renderHook(() =>
    usePagination(KEY, { current: view as unknown as FoliateView }, { current: container }),
  );
  const click = (clientX: number, clientY: number) =>
    act(async () => {
      await result.current.handlePageFlip({
        type: 'click',
        clientX,
        clientY,
      } as React.MouseEvent<HTMLDivElement, MouseEvent>);
    });
  return { view, click };
};

beforeEach(() => {
  resetBarToggle();
  vi.stubGlobal('innerWidth', 840);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('with the bars up it hides them instead of turning the page', async () => {
  const { view, click } = setup({}, KEY);
  await click(800, 300);
  expect(view.next).not.toHaveBeenCalled();
  expect(useReaderStore.getState().hoveredBookKey).toBeFalsy();
});

test('it runs the custom tap zone under it', async () => {
  const { view, click } = setup({ tapZones: grid }, null);
  await click(500, 20);
  expect(view.next).not.toHaveBeenCalled();
  expect(useReaderStore.getState().hoveredBookKey).toBe(KEY);
});

test('a custom Next zone moves the reading ruler before turning the page', async () => {
  const onRulerMove = vi.fn(() => true);
  eventDispatcher.onSync('reading-ruler-move', onRulerMove);
  const next: TapZoneAction[] = Array(9).fill('next');
  const { view, click } = setup({ tapZones: next, readingRulerEnabled: true }, null);
  await click(500, 300);
  eventDispatcher.offSync('reading-ruler-move', onRulerMove);
  expect(onRulerMove).toHaveBeenCalledTimes(1);
  expect(view.next).not.toHaveBeenCalled();
});
