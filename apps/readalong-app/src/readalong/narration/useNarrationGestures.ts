// Readalong: gestures that steer narration while it runs.
//
// - Drag up or down on a page: an outline marks the narrated line under the
//   finger and follows it, on whichever page of a two-page spread was touched.
//   Letting go plays from that line.
// - Swipe sideways while it plays: narration off, and the page stays put.
//   While it is paused: narration off, and the page turns as usual.
//
// Taps do not move the narration: the middle of the page shows the menu and
// the sides turn the page (narration follows), via Readalong's zones or the
// custom tap zones (tapZoneActions.ts).
import { useEffect, useRef } from 'react';
import type { TTSController } from '@/services/tts';
import { useReaderStore } from '@/store/readerStore';
import { eventDispatcher } from '@/utils/event';
import { applyPageTurnAttributes } from '@/app/reader/hooks/useCapturedTurn';
import {
  registerTouchInterceptor,
  TOUCH_SWIPE_THRESHOLD_PX,
  type TouchDetail,
} from '@/app/reader/hooks/useTouchInterceptor';
import { classifyNarrationSwipe, isNarrationDrag, textRangeNearWindowPoint } from './gestures';
import { markSwipeOff, markUserPageTurn, setSwipeLock } from './turnIntent';
import { startsOnSystemGestureEdge } from '@/readalong/gestureEdge';
import type { NarrationUi } from './useNarrationFollow';

// Above the fixed-layout swipe flip (0) and the captured turn (5); the reading
// ruler is checked explicitly instead.
const NARRATION_SWIPE_PRIORITY = 50;
// The sideways swipe's own page turn animates first; stopping narration
// re-lays out the page (the mini player's space goes), so it waits.
const SWIPE_OFF_STOP_DELAY_MS = 350;

// Touches report screen coordinates; the window point is found the way
// Readalong's tap zones find it (usePagination).
const windowPoint = (detail: TouchDetail) => ({
  x: detail.touch.screenX - window.screenX,
  y: detail.touch.screenY - window.screenY,
});

export const useNarrationGestures = ({
  bookKey,
  controller,
  controllerRef,
  ui,
}: {
  bookKey: string;
  controller: TTSController | null;
  controllerRef: React.MutableRefObject<TTSController | null>;
  ui: NarrationUi;
}) => {
  const uiRef = useRef(ui);
  uiRef.current = ui;

  useEffect(() => {
    if (!controller) return;
    const live = () => controllerRef.current === controller;
    // Not just 'playing': between paragraphs the state briefly reads stopped.
    const sounding = () => !controller.state.includes('paused') && !controller.terminated;

    // The paginator follows the finger itself, so it is told too.
    const lockedViews = new Set<NonNullable<ReturnType<typeof getCurrentView>>>();
    function getCurrentView() {
      return useReaderStore.getState().getView(bookKey);
    }
    const setPageLock = (locked: boolean) => {
      const view = getCurrentView();
      const viewSettings = useReaderStore.getState().getViewSettings(bookKey);
      if (!view || !viewSettings) return;
      setSwipeLock(view, locked);
      if (locked) lockedViews.add(view);
      const isFixedLayout = view.book?.rendition?.layout === 'pre-paginated';
      applyPageTurnAttributes(view, viewSettings, isFixedLayout);
    };
    const syncPageLock = () => setPageLock(sounding());
    controller.addEventListener('tts-state-change', syncPageLock);
    syncPageLock();

    const playFrom = (range: Range, index: number) => {
      void controller.playFromRange(range, index).then((result) => {
        if (!live() || result === 'superseded') return;
        const { setPlaying, setShowBack, toast, translate: _ } = uiRef.current;
        if (result === 'started') {
          setPlaying(true);
          setShowBack(false);
        } else {
          // The jump may have stopped playback before finding nothing (S-2).
          if (controller.state === 'stop-paused') {
            setPlaying(false);
            setShowBack(true);
          }
          toast(_('No narration for this sentence'));
        }
      });
    };

    // The narrated line under the finger, on whichever page it is.
    const lineUnderFinger = (detail: TouchDetail): { range: Range; index: number } | null => {
      const view = useReaderStore.getState().getView(bookKey);
      if (!view) return null;
      const { x, y } = windowPoint(detail);
      const hit = textRangeNearWindowPoint(view.renderer.getContents(), x, y);
      if (!hit) return null;
      const range = controller.narrationRangeNear(hit.range);
      return range ? { range, index: hit.index } : null;
    };

    let drag: { range: Range; index: number } | null = null;
    let dragging = false;
    // A touch that started on the system's bottom gesture strip is Android's.
    let systemEdge = false;
    const endDrag = () => {
      if (drag) controller.clearSeekPreview();
      drag = null;
      dragging = false;
    };
    const unregister = registerTouchInterceptor(
      `narration-swipe-${bookKey}`,
      (bk, detail) => {
        if (bk !== bookKey || !live()) return false;
        const { getView, getViewSettings, hoveredBookKey } = useReaderStore.getState();
        const viewSettings = getViewSettings(bookKey);
        if (viewSettings?.scrolled || viewSettings?.readingRulerEnabled) return false;
        // While it plays, a sideways swipe never turns the page: it is taken
        // here, from every other swipe handler, and only stops the narration.
        const sideways =
          Math.abs(detail.deltaX) >= TOUCH_SWIPE_THRESHOLD_PX &&
          Math.abs(detail.deltaX) > Math.abs(detail.deltaY);
        if (sounding() && sideways && !dragging) {
          if (detail.phase === 'move') return true;
          if (detail.phase === 'end') {
            const stops =
              !hoveredBookKey &&
              !viewSettings?.disableSwipe &&
              classifyNarrationSwipe(detail.deltaX, detail.deltaY) === 'turn';
            if (stops) {
              const { toast, translate: _ } = uiRef.current;
              toast(_('Narration off'));
              eventDispatcher.dispatch('tts-stop', { bookKey });
            }
            return true;
          }
        }
        // Toolbars up: the swipe is about them.
        if (hoveredBookKey) {
          endDrag();
          return false;
        }
        if (detail.phase === 'start' || detail.phase === 'cancel') {
          endDrag();
          systemEdge =
            detail.phase === 'start' && startsOnSystemGestureEdge(detail.touchStart.screenY);
          return false;
        }
        if (systemEdge) return false;
        if (detail.phase === 'move') {
          if (!dragging && !isNarrationDrag(detail.deltaX, detail.deltaY)) return false;
          dragging = true;
          const target = lineUnderFinger(detail);
          if (target && target.range !== drag?.range) {
            drag = target;
            controller.previewNarrationRange(target.range);
          }
          return true;
        }
        // phase === 'end'
        if (dragging) {
          const target = lineUnderFinger(detail) ?? drag;
          endDrag();
          if (target) playFrom(target.range, target.index);
          return true;
        }
        if (classifyNarrationSwipe(detail.deltaX, detail.deltaY) === 'turn') {
          if (viewSettings?.disableSwipe) return false;
          // Paused. "I'll read now": narration off, the page turns. Only if
          // it did turn: a short swipe springs back, and the voice goes on.
          const view = getView(bookKey);
          const before = useReaderStore.getState().getProgress(bookKey)?.location;
          markSwipeOff(view);
          // A slow turn animation can land after the first look: look twice.
          const check = (lastTry: boolean) => {
            if (!live()) return;
            const after = useReaderStore.getState().getProgress(bookKey)?.location;
            if (after === before) {
              if (!lastTry) setTimeout(() => check(true), SWIPE_OFF_STOP_DELAY_MS * 2);
              return;
            }
            const { toast, translate: _ } = uiRef.current;
            toast(_('Narration off'));
            eventDispatcher.dispatch('tts-stop', { bookKey });
          };
          setTimeout(() => check(false), SWIPE_OFF_STOP_DELAY_MS);
        }
        return false;
      },
      NARRATION_SWIPE_PRIORITY,
    );

    return () => {
      unregister();
      endDrag();
      controller.removeEventListener('tts-state-change', syncPageLock);
      const current = getCurrentView();
      if (current) setPageLock(false);
      for (const view of lockedViews) setSwipeLock(view, false);
    };
  }, [bookKey, controller, controllerRef]);
};

// Re-exported for usePagination, which records hand turns.
export { markUserPageTurn };
