// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const view = vi.hoisted(() => {
  const attributes = new Set<string>();
  return {
    attributes,
    renderer: {
      setAttribute: (name: string) => attributes.add(name),
      removeAttribute: (name: string) => attributes.delete(name),
      getContents: () => [],
    },
  };
});
const settings = vi.hoisted(() => ({ disableSwipe: false, pageTurnStyle: 'push' }));

vi.mock('@/store/readerStore', () => ({
  useReaderStore: {
    getState: () => ({
      getView: () => view,
      getViewSettings: () => settings,
      getProgress: () => null,
      hoveredBookKey: '',
    }),
  },
}));

import {
  dispatchTouchInterceptors,
  type TouchDetail,
} from '@/app/reader/hooks/useTouchInterceptor';
import { useNarrationGestures } from '@/readalong/narration/useNarrationGestures';
import type { TTSController } from '@/services/tts';
import { eventDispatcher } from '@/utils/event';

class FakeController extends EventTarget {
  state = 'playing';
  terminated = false;
  clearSeekPreview = vi.fn();
  emit(state: string) {
    this.state = state;
    this.dispatchEvent(new CustomEvent('tts-state-change', { detail: { state } }));
  }
}

const swipe = (phase: TouchDetail['phase'], deltaX: number): boolean =>
  dispatchTouchInterceptors('book', {
    phase,
    touch: { screenX: 500 + deltaX, screenY: 500 },
    touchStart: { screenX: 500, screenY: 500 },
    deltaX,
    deltaY: 0,
    deltaT: 100,
  });

describe('sideways swipes while narration plays', () => {
  let controller: FakeController;
  const dispatch = vi.spyOn(eventDispatcher, 'dispatch');

  const mount = () => {
    const ref = { current: controller as unknown as TTSController };
    return renderHook(() =>
      useNarrationGestures({
        bookKey: 'book',
        controller: ref.current,
        controllerRef: ref,
        ui: { setPlaying: vi.fn(), setShowBack: vi.fn(), toast: vi.fn(), translate: (s) => s },
      }),
    );
  };

  beforeEach(() => {
    controller = new FakeController();
    view.attributes.clear();
    dispatch.mockClear();
  });
  afterEach(cleanup);

  it('do not turn the page, and stop the narration', () => {
    mount();
    expect(view.attributes.has('no-swipe')).toBe(true);
    swipe('start', 0);
    expect(swipe('move', -120)).toBe(true);
    expect(swipe('end', -200)).toBe(true);
    expect(dispatch).toHaveBeenCalledWith('tts-stop', { bookKey: 'book' });
  });

  it('stay locked between paragraphs, when the controller briefly reads stopped', () => {
    mount();
    controller.emit('stopped');
    expect(view.attributes.has('no-swipe')).toBe(true);
    expect(swipe('move', -120)).toBe(true);
  });

  it('turn pages as usual once narration is paused', () => {
    mount();
    controller.emit('paused');
    expect(view.attributes.has('no-swipe')).toBe(false);
    expect(swipe('move', -120)).toBe(false);
    expect(swipe('end', -200)).toBe(false);
  });

  it('are unlocked when narration ends', () => {
    mount().unmount();
    expect(view.attributes.has('no-swipe')).toBe(false);
  });
});
