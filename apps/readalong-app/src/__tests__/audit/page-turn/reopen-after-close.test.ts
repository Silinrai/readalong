// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { FoliateView } from '@/types/view';
import type { ViewSettings } from '@/types/book';

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/helpers/settings', () => ({ saveViewSettings: vi.fn() }));

import { useAutoScroll } from '@/app/reader/hooks/useAutoScroll';
import { useReaderStore } from '@/store/readerStore';
import { eventDispatcher } from '@/utils/event';

const KEY = 'hash-1';
const open = (key: string) => ({
  key,
  inited: true,
  error: null,
  viewSettings: { scrolled: true, autoScrollSpeed: 100 } as unknown as ViewSettings,
});
const viewRef = {
  current: {
    next: vi.fn(),
    renderer: { scrolled: true, scrollProp: 'scrollTop', containerPosition: 0, atEnd: false },
  },
} as unknown as React.RefObject<FoliateView | null>;

beforeEach(() => {
  useReaderStore.setState({
    bookKeys: [KEY],
    hoveredBookKey: null,
    viewStates: { [KEY]: open(KEY) } as never,
  });
});
afterEach(() => cleanup());

// ReaderContent skips loading when areBooksOpen() says the books
// are still open. A write that lands after the close revives a view state with
// no settings, so reopening the same book shows the spinner forever.
describe('a closed book stays closed', () => {
  test('when it is closed while Auto Scroll runs', async () => {
    const { unmount } = renderHook(() => useAutoScroll(KEY, viewRef));
    await act(() => eventDispatcher.dispatch('autoscroll-toggle', { bookKey: KEY }));
    act(() => useReaderStore.getState().clearViewState(KEY));
    unmount();
    expect(useReaderStore.getState().getViewState(KEY)).toBeNull();
    expect(useReaderStore.getState().areBooksOpen(['hash'])).toBe(false);
  });

  test('when its opening finishes after Back closed it', () => {
    useReaderStore.getState().clearViewState(KEY);
    useReaderStore.getState().setView(KEY, {} as FoliateView);
    useReaderStore.getState().setViewInited(KEY, true);
    expect(useReaderStore.getState().areBooksOpen(['hash'])).toBe(false);
  });
});

// "Go to Library" closes the book with its bars up.
test('closing a book forgets that its bars were showing', () => {
  useReaderStore.getState().setHoveredBookKey(KEY);
  useReaderStore.getState().clearViewState(KEY);
  expect(useReaderStore.getState().hoveredBookKey).toBeFalsy();
});

// Two books side by side: a tap on one is not the other's pause.
test('a tap on another book does not pause this one', async () => {
  const { result } = renderHook(() => useAutoScroll(KEY, viewRef));
  await act(() => eventDispatcher.dispatch('autoscroll-toggle', { bookKey: KEY }));
  let consumed = true;
  act(() => {
    consumed = eventDispatcher.dispatchSync('iframe-single-click', { bookKey: 'other-2' });
  });
  expect(consumed).toBe(false);
  expect(result.current.paused).toBe(false);
});
