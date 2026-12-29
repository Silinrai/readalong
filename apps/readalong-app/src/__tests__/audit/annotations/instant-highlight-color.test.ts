import { bookDataStoreHooks } from '@/__tests__/helpers/book-data-store-mock';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';

// The instant-highlight start is anchored to a DOM position at pointer-down so
// the highlight survives a page scroll: after a corner auto page-turn the same
// screen coordinates resolve to different content, but the anchored start must
// stay put so the range spans both pages.

const h = vi.hoisted(() => ({
  settings: {
    globalReadSettings: {
      highlightStyle: 'highlight',
      highlightStyles: { highlight: '#ffff00' },
    },
  },
  view: { getCFI: vi.fn(() => 'cfi'), addAnnotation: vi.fn() },
}));

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(() => ({ settings: h.settings }), {
    getState: () => ({ settings: h.settings }),
  }),
}));
const stores = vi.hoisted(() => ({
  saveConfig: vi.fn(),
  updateBooknotes: vi.fn(() => ({})),
  booknotes: [] as BookNote[],
  isFixedLayout: true,
}));

vi.mock('@/store/bookDataStore', () => ({
  ...bookDataStoreHooks(() => ({
    getConfig: () => ({ booknotes: stores.booknotes }),
    getBookData: () => ({ isFixedLayout: stores.isFixedLayout }),
    saveConfig: stores.saveConfig,
    updateBooknotes: stores.updateBooknotes,
  })),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    getView: () => h.view,
    getViewsById: () => [h.view],
    getViewSettings: () => ({
      enableAnnotationQuickActions: true,
      annotationQuickAction: 'highlight',
    }),
    getProgress: () => ({ page: 1 }),
  }),
}));
vi.mock('@/app/reader/utils/annotatorUtil', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/reader/utils/annotatorUtil')>()),
  toParentViewportPoint: (_doc: Document, x: number, y: number) => ({ x, y }),
}));

import { useInstantAnnotation } from '@/app/reader/hooks/useInstantAnnotation';
import type { TextSelection } from '@/utils/sel';
import type { BookNote } from '@/types/book';

let p1: HTMLElement;
let p2: HTMLElement;
let t1: Text;
let t2: Text;
// Whether the page has "turned": after a turn the same screen coords resolve to
// page 2's content.
let scrolled = false;

const setup = () => {
  const captured: { selection: TextSelection | null } = { selection: null };
  const setSelection = vi.fn((s: TextSelection | null) => {
    captured.selection = s;
  });
  const setEditingAnnotation = vi.fn();
  const getAnnotationText = vi.fn(async (range: Range) => range.toString());
  const hook = renderHook(() =>
    useInstantAnnotation({
      bookKey: 'book-1',
      getAnnotationText,
      setSelection: setSelection as never,
      setEditingAnnotation: setEditingAnnotation as never,
      setExternalDragPoint: vi.fn(),
    }),
  );
  return { ...hook, captured, setSelection, setEditingAnnotation, getAnnotationText };
};

const pointer = (x: number, y: number) =>
  ({ button: 0, clientX: x, clientY: y }) as unknown as PointerEvent;

beforeEach(() => {
  vi.clearAllMocks();
  stores.booknotes = [];
  stores.isFixedLayout = true;
  scrolled = false;
  p1 = document.createElement('p');
  p1.textContent = 'first page text here';
  p2 = document.createElement('p');
  p2.textContent = 'second page text here';
  document.body.append(p1, p2);
  t1 = p1.firstChild as Text;
  t2 = p2.firstChild as Text;

  // start zone is x < 40, end zone is x >= 40. After a turn both map to page 2.
  (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = (
    x: number,
  ) =>
    x < 40
      ? { offsetNode: scrolled ? t2 : t1, offset: 2 }
      : { offsetNode: scrolled ? t2 : t1, offset: 8 };

  // jsdom has no layout: make every range "cover" the point so the selectable-
  // content check passes, and give ranges a measurable box.
  Range.prototype.getClientRects = () =>
    [{ left: 0, right: 1000, top: 0, bottom: 1000 }] as unknown as DOMRectList;
});

afterEach(() => {
  document.body.replaceChildren();
  cleanup();
});

describe('instant highlight colour', () => {
  test('uses the colour chosen now, not the one when the book opened', () => {
    const { result, rerender, setEditingAnnotation } = setup();
    // Any global setting saved through settingsPatch or saveViewSettings replaces the
    // settings object; a colour picked after that lands on the new one.
    h.settings = {
      globalReadSettings: {
        highlightStyle: 'highlight',
        highlightStyles: { highlight: '#ff0000' },
      },
    };
    rerender();
    result.current.handleInstantAnnotationPointerDown(document, 0, pointer(10, 10));
    result.current.handleInstantAnnotationPointerMove(document, 0, pointer(60, 10));
    expect(setEditingAnnotation).toHaveBeenLastCalledWith(
      expect.objectContaining({ color: '#ff0000' }),
    );
  });
});
