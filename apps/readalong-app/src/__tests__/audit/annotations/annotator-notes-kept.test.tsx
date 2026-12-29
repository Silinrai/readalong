// @vitest-environment happy-dom
// Notes the Annotator must not lose.

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eventDispatcher } from '@/utils/event';
import { BookNote } from '@/types/book';

// Stand in for the two presentation surfaces so the test can assert *where*
// the editor was handed to, and drive its save/cancel without laying a popup
// or a sheet out in jsdom. Hoisted, because vi.mock factories run before any
// top-level const in this file is initialised.
const stub = vi.hoisted(() => {
  const render = (
    surface: string,
    noteEditor?: { value: string; onSave: (note: string) => void; onCancel: () => void } | null,
    onEditNote?: (note: { id: string }) => void,
  ) => {
    if (!noteEditor) {
      // The bubble's pencil lives on the popup even with no editor open.
      return onEditNote ? (
        <button onClick={() => onEditNote({ id: 'existing-note' })}>stub-edit-note</button>
      ) : null;
    }
    return (
      <div data-testid={`note-editor-${surface}`}>
        <span data-testid={`note-editor-${surface}-value`}>{noteEditor.value}</span>
        <button onClick={() => noteEditor.onSave('a thought worth keeping')}>stub-save</button>
        <button onClick={() => noteEditor.onCancel()}>stub-cancel</button>
      </div>
    );
  };
  return { render };
});

type NoteEditorStub = {
  value: string;
  onSave: (note: string) => void;
  onCancel: () => void;
};

const h = vi.hoisted(() => ({
  on: null as null | { onRelocate?: (e: Event) => void },
  actions: null as null | Record<string, () => boolean>,
  config: { booknotes: [] as BookNote[], viewSettings: {} },
  viewSettings: {
    // A non-empty toolbar so the popup actually renders (Annotator suppresses
    // it entirely when there is nothing to show).
    annotationToolbarItems: ['copy'] as string[],
    noteExportConfig: {},
    copyToNotebook: false,
    rtl: false,
    vertical: false,
  },
  saveConfig: vi.fn(),
  updateBooknotes: vi.fn(),
  setConfig: vi.fn(),
  setSideBarVisible: vi.fn(),
  setSearchBarVisible: vi.fn(),
  deselect: vi.fn(),
  suppressNativeSelectionHandles: vi.fn(),
  views: [] as { addAnnotation: ReturnType<typeof vi.fn> }[],
  isSideBarVisible: false,
  isTextSelected: { current: true },
  // On for a test that lays the book cell and the selection out itself.
  realPopupGeometry: false,
  popupPlacement: null as null | { top: number; triangleY: number },
}));

const settings = {
  globalReadSettings: {
    highlightStyle: 'highlight',
    highlightStyles: { highlight: 'yellow', underline: 'green', squiggly: 'blue' },
  },
};

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ token: null, user: null }) }));

vi.mock('@/hooks/useShortcuts', () => ({
  default: (actions: Record<string, () => boolean>) => {
    h.actions = actions;
  },
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: {} }),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (value: string) => value,
}));

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (value: number) => value,
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(
    () => ({
      settings,
      setSettingsDialogBookKey: vi.fn(),
      setSettingsDialogOpen: vi.fn(),
      setActiveSettingsItemId: vi.fn(),
    }),
    { getState: () => ({ settings }) },
  ),
}));

vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({ isDarkMode: false }),
}));

vi.mock('@/store/bookDataStore', () => {
  const state = {
    getConfig: () => h.config,
    setConfig: h.setConfig,
    saveConfig: h.saveConfig,
    getBookData: () => ({
      book: { format: 'EPUB', primaryLanguage: 'en' },
      bookDoc: { metadata: { language: 'en' } },
      isFixedLayout: false,
    }),
    updateBooknotes: h.updateBooknotes,
  };
  // Annotator reads this store with selectors; useSaveBooknoteNoteText
  // destructures it. Serve both call styles.
  return {
    useBookDataStore: (selector?: (value: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});

vi.mock('@/store/readerStore', () => {
  const state = {
    getView: () => ({
      deselect: h.deselect,
      getCFIProgress: async () => ({ location: { current: 4 } }),
    }),
    getViewsById: () => h.views,
    getViewSettings: () => h.viewSettings,
  };
  return {
    useReaderStore: (selector?: (value: typeof state) => unknown) =>
      selector ? selector(state) : state,
  };
});

vi.mock('@/store/readerProgressStore', () => ({
  getBookProgress: () => ({ page: 1 }),
  useBookProgress: () => ({ page: 1, sectionHref: 'chapter.xhtml' }),
}));

vi.mock('@/store/notebookStore', () => ({
  useNotebookStore: () => ({
    setNotebookVisible: vi.fn(),
    setNotebookActiveTab: vi.fn(),
  }),
}));

vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: () => ({
    clearBooknotesNav: vi.fn(),
    get isSideBarVisible() {
      return h.isSideBarVisible;
    },
    setSideBarVisible: h.setSideBarVisible,
    setSearchBarVisible: h.setSearchBarVisible,
  }),
}));

vi.mock('@/store/customDictionaryStore', () => ({
  useCustomDictionaryStore: Object.assign(
    () => ({ loadCustomDictionaries: vi.fn().mockResolvedValue(undefined) }),
    { getState: () => ({ settings: { providerEnabled: {} } }) },
  ),
}));

vi.mock('@/store/deviceStore', () => ({
  useDeviceControlStore: () => ({ listenToNativeTouchEvents: vi.fn() }),
}));

vi.mock('@/hooks/useFileSelector', () => ({
  useFileSelector: () => ({ selectFiles: vi.fn() }),
}));

vi.mock('@/app/reader/hooks/useNotesSync', () => ({ useNotesSync: () => {} }));
vi.mock('@/app/reader/hooks/useBookOrbitNotesSync', () => ({ useBookOrbitNotesSync: () => {} }));
vi.mock('@/app/reader/hooks/useGrimmoryNotesSync', () => ({ useGrimmoryNotesSync: () => {} }));
vi.mock('@/app/reader/hooks/useReadwiseSync', () => ({ useReadwiseSync: () => {} }));
vi.mock('@/app/reader/hooks/useHardcoverSync', () => ({ useHardcoverSync: () => {} }));
vi.mock('@/app/reader/hooks/usePageboundSync', () => ({ usePageboundSync: () => {} }));
vi.mock('@/app/reader/hooks/useNotionSync', () => ({ useNotionSync: () => {} }));
vi.mock('@/app/reader/hooks/useFoliateEvents', () => ({
  useFoliateEvents: (_view: unknown, on: { onRelocate?: (e: Event) => void }) => {
    h.on = on;
  },
}));
vi.mock('@/app/reader/hooks/useRendererInputListeners', () => ({
  useRendererInputListeners: () => {},
}));

vi.mock('@/app/reader/hooks/useTextSelector', () => ({
  useTextSelector: () => ({
    isTextSelected: h.isTextSelected,
    isInstantAnnotating: { current: false },
    handleScroll: vi.fn(),
    handleTouchStart: vi.fn(),
    handleTouchMove: vi.fn(),
    handleTouchEnd: vi.fn(),
    handleMouseDown: vi.fn(),
    handlePointerDown: vi.fn(),
    handlePointerMove: vi.fn(),
    handleNativeTouchMove: vi.fn(),
    handlePointerCancel: vi.fn(),
    handlePointerUp: vi.fn(),
    handleDoubleClick: vi.fn(),
    handleSelectionchange: vi.fn(),
    handleShowPopup: vi.fn(),
    handleUpToPopup: vi.fn(),
    handleContextmenu: vi.fn(),
    dragSelectionTo: vi.fn(),
    suppressNativeSelectionHandles: h.suppressNativeSelectionHandles,
    noteAutoTurnPoint: { current: null },
    cancelAutoTurn: vi.fn(),
    onAutoTurn: vi.fn(),
  }),
}));

// jsdom lays nothing out, so the real popup positioning bails on a zero rect
// and the toolbar popup never renders. Feed it fixed anchor points instead.
vi.mock('@/utils/sel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/sel')>();
  return {
    ...actual,
    getPosition: (...args: Parameters<typeof actual.getPosition>) =>
      h.realPopupGeometry
        ? actual.getPosition(...args)
        : { point: { x: 120, y: 200 }, dir: 'up' as const },
    getPopupPosition: (...args: Parameters<typeof actual.getPopupPosition>) =>
      h.realPopupGeometry
        ? actual.getPopupPosition(...args)
        : { point: { x: 120, y: 140 }, dir: 'up' as const },
  };
});

vi.mock('@/services/transformService', () => ({
  transformContent: ({ content }: { content: string }) => Promise.resolve(content),
}));

vi.mock('@/app/reader/components/annotator/AnnotationRangeEditor', async () => {
  const { useState } = await import('react');
  // Renders the annotation it was mounted for next to the one it is showing:
  // the real editor latches its target on mount.
  const RangeEditor = (props: { annotation: { id: string } }) => {
    const [mountedFor] = useState(props.annotation.id);
    return (
      <div data-testid='annotation-range-editor' data-mounted-for={mountedFor}>
        {props.annotation.id}
      </div>
    );
  };
  return { default: RangeEditor };
});
vi.mock('@/app/reader/components/annotator/SelectionRangeEditor', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/DictionaryPopup', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/DictionarySheet', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/TranslatorPopup', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/ProofreadPopup', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/ExportMarkdownDialog', () => ({ default: () => null }));
vi.mock('@/app/reader/components/annotator/ImportAnnotationsDialog', () => ({
  default: () => null,
}));

vi.mock('@/app/reader/components/annotator/AnnotationPopup', () => ({
  default: (props: {
    noteEditor?: NoteEditorStub | null;
    onEditNote?: (note: { id: string }) => void;
    position: { point: { y: number } };
    trianglePosition: { point: { y: number } };
  }) => {
    h.popupPlacement = { top: props.position.point.y, triangleY: props.trianglePosition.point.y };
    return stub.render('popup', props.noteEditor, props.onEditNote);
  },
}));
vi.mock('@/app/reader/components/annotator/NoteEditorSheet', () => ({
  default: (props: NoteEditorStub) => stub.render('sheet', props),
}));

import Annotator from '@/app/reader/components/annotator/Annotator';

const setViewport = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', { value: width, writable: true, configurable: true });
  Object.defineProperty(window, 'innerHeight', {
    value: height,
    writable: true,
    configurable: true,
  });
};

const selectText = async () => {
  // repositionPopups needs the book's grid cell to measure against.
  if (!document.querySelector('#gridcell-book-1')) {
    const gridCell = document.createElement('div');
    gridCell.id = 'gridcell-book-1';
    document.body.append(gridCell);
  }
  const paragraph = document.createElement('p');
  paragraph.textContent = 'selected text';
  document.body.append(paragraph);
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  await act(async () => {
    await eventDispatcher.dispatch('footnote-selection', {
      key: 'book-1',
      range,
      index: 0,
      cfi: 'epubcfi(/6/2!/4/2)',
    });
  });
};

const annotate = async () => {
  render(<Annotator bookKey='book-1' contentInsets={{ top: 0, right: 0, bottom: 0, left: 0 }} />);
  await selectText();
  act(() => {
    h.actions?.['onAnnotateSelection']?.();
  });
};

beforeEach(() => {
  h.actions = null;
  h.config.booknotes = [];
  h.views = [];
  h.viewSettings.copyToNotebook = false;
  // Mirror the real store: write back whatever array it is handed, since the
  // note-text save builds a new array rather than mutating in place.
  h.updateBooknotes.mockImplementation((_bookKey: string, booknotes: BookNote[]) => {
    h.config = { ...h.config, booknotes: [...booknotes] };
    return h.config;
  });
  setViewport(1280, 800);
  h.isSideBarVisible = false;
  h.isTextSelected.current = true;
  vi.clearAllMocks();
});

afterEach(cleanup);

afterEach(() => {
  vi.useRealTimers();
});

const note = (id: string, extra: Partial<BookNote> = {}): BookNote => ({
  id,
  type: 'annotation',
  style: 'highlight',
  color: 'yellow',
  cfi: `epubcfi(/6/2!/4/${id.length * 2})`,
  text: id,
  note: '',
  page: 3,
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});

describe('Annotator keeps notes', () => {
  test('the page back-fill does not drop notes made while it was waiting', async () => {
    vi.useFakeTimers();
    // A chapter bookmark is saved without a page, so opening the book starts the back-fill.
    h.config.booknotes = [note('chapter', { type: 'bookmark', page: undefined })];
    render(<Annotator bookKey='book-1' contentInsets={{ top: 0, right: 0, bottom: 0, left: 0 }} />);

    // What every "add" path does: push onto the stored list and hand it back.
    for (const id of ['first', 'second']) {
      h.config.booknotes.push(note(id));
      h.updateBooknotes('book-1', h.config.booknotes);
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    expect(h.config.booknotes[0]!.page).toBe(5);
    expect(h.config.booknotes.map((n) => n.id)).toEqual(['chapter', 'first', 'second']);
  });

  test('highlighting keeps a note that was saved elsewhere since the last render', async () => {
    render(<Annotator bookKey='book-1' contentInsets={{ top: 0, right: 0, bottom: 0, left: 0 }} />);
    await selectText();
    // As when narration bookmarks a sentence, or a sync merges notes in.
    h.updateBooknotes('book-1', [...h.config.booknotes, note('elsewhere')]);
    act(() => {
      h.actions?.['onAnnotateSelection']?.();
    });
    const live = h.config.booknotes.filter((n) => !n.deletedAt);
    expect(live.map((n) => n.id)).toContain('elsewhere');
    expect(live).toHaveLength(2);
  });

  test('the page back-fill leaves notes deleted meanwhile deleted', async () => {
    vi.useFakeTimers();
    h.config.booknotes = [
      note('gone', { type: 'bookmark', page: undefined }),
      note('chapter', { type: 'bookmark', page: undefined }),
    ];
    render(<Annotator bookKey='book-1' contentInsets={{ top: 0, right: 0, bottom: 0, left: 0 }} />);
    h.updateBooknotes(
      'book-1',
      h.config.booknotes.map((n) => (n.id === 'gone' ? { ...n, deletedAt: 9 } : n)),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(h.config.booknotes.map((n) => [n.id, n.deletedAt, n.page])).toEqual([
      ['gone', 9, undefined],
      ['chapter', undefined, 5],
    ]);
  });

  test('a relayout (fold, rotate) does not close the note being typed', async () => {
    setViewport(390, 844);
    await annotate();
    expect(screen.getByTestId('note-editor-sheet')).toBeTruthy();
    const relocate = (cfi: string) =>
      act(() => h.on?.onRelocate?.(new CustomEvent('relocate', { detail: { cfi } })));
    h.isTextSelected.current = false; // as opening the editor leaves it
    relocate('epubcfi(/6/2!/4,/2/1:0,/8/1:10)');
    relocate('epubcfi(/6/2!/4,/2/1:0,/16/1:10)');
    expect(screen.queryByTestId('note-editor-sheet')).toBeTruthy();
  });
});
