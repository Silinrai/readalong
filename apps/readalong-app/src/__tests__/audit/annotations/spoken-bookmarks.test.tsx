// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookNote } from '@/types/book';
import type { EnvConfigType } from '@/services/environment';
import type { TTSController } from '@/services/tts/TTSController';
import { eventDispatcher } from '@/utils/event';
import {
  buildAnnotationExport,
  convertAnnotationExportToBookNotes,
  parseAnnotationExport,
} from '@/services/annotation/providers/readalong';
import type { BookDoc } from '@/libs/document';

const CFI = 'epubcfi(/6/4!/4/2,/1:0,/1:5)';
const PAGE = 'epubcfi(/6/4!/4,/2/1:0,/8/1:10)';
const h = vi.hoisted(() => ({
  config: { booknotes: [] as unknown[] } as Record<string, unknown>,
  ribbon: false,
  sectionHref: '',
  goTo: async () => {},
}));

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/hooks/useResponsiveSize', () => ({ useResponsiveSize: (n: number) => n }));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(() => ({ settings: {} }), { getState: () => ({ settings: {} }) }),
}));
vi.mock('@/store/readerStore', () => {
  const state = {
    getView: () => ({
      getCFI: () => 'epubcfi(/6/4!/4/2,/1:0,/1:5)',
      goTo: h.goTo,
      renderer: { getContents: () => [{ index: 1, doc: document }] },
      resolveCFI: () => ({ index: 1, anchor: () => document.createRange() }),
    }),
    getProgress: () => ({
      location: PAGE,
      page: 3,
      fraction: 0.5,
      index: 1,
      sectionLabel: 'One',
      sectionHref: h.sectionHref,
    }),
    getViewState: () => ({ ribbonVisible: h.ribbon }),
    setBookmarkRibbonVisibility: (_k: string, v: boolean) => {
      h.ribbon = v;
    },
  };
  return { useReaderStore: Object.assign(() => state, { getState: () => state }) };
});
vi.mock('@/store/bookDataStore', () => {
  const state = {
    getConfig: () => h.config,
    getBookData: () => ({
      book: {},
      bookDoc: {
        toc: [
          { id: 1, label: 'One', href: 'a.xhtml', cfi: 'epubcfi(/6/4)' },
          { id: 2, label: 'Two', href: 'a.xhtml#two', cfi: 'epubcfi(/6/4!/4/20)' },
        ],
      },
    }),
    saveConfig: vi.fn(async () => {}),
    updateBooknotes: (_k: string, booknotes: unknown[]) => {
      h.config = { ...h.config, booknotes: [...booknotes] };
      return h.config;
    },
  };
  return {
    useBookDataStore: Object.assign((sel: (s: typeof state) => unknown) => sel(state), {
      getState: () => state,
    }),
    useBookConfig: () => h.config,
  };
});

import BookmarkToggler from '@/app/reader/components/BookmarkToggler';
import {
  bookmarkCurrentChapter,
  bookmarkSpokenSentence,
  resumeListeningAt,
} from '@/readalong/annotations/bookmarkSpoken';
import { setBookProgress } from '@/store/readerProgressStore';

const spoken = (extra: Partial<BookNote> = {}): BookNote => ({
  id: 's1',
  type: 'bookmark',
  bookmarkKind: 'sentence',
  cfi: CFI,
  text: 'Hello',
  note: '',
  createdAt: 1,
  updatedAt: 1,
  listening: { sectionIndex: 1, voice: 'v', narrated: true, seconds: 12 },
  ...extra,
});
const live = () => (h.config['booknotes'] as BookNote[]).filter((n) => !n.deletedAt);

beforeEach(() => {
  h.ribbon = false;
});
afterEach(cleanup);

describe('listening bookmarks survive', () => {
  it('bookmarking the same sentence again keeps the printed page the reader typed', async () => {
    h.config = {
      booknotes: [spoken({ printedPage: 212, printedPageEstimated: false })],
      printEdition: { firstPage: 1, lastPage: 101 },
    };
    const p = document.createElement('p');
    p.textContent = 'Hello';
    document.body.append(p);
    const range = document.createRange();
    range.selectNodeContents(p);
    const controller = {
      listeningSnapshot: () => ({
        sectionIndex: 1,
        range,
        voice: 'v',
        narrated: true,
        seconds: 12,
      }),
    } as unknown as TTSController;
    await bookmarkSpokenSentence({} as EnvConfigType, 'book-1', controller);
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({ printedPage: 212, printedPageEstimated: false });
  });

  it('toggling the page bookmark does not delete a sentence bookmark on the page', async () => {
    h.config = { booknotes: [spoken()] };
    act(() => setBookProgress('book-1', { location: PAGE } as never));
    render(<BookmarkToggler bookKey='book-1' />);
    await act(async () => {
      await eventDispatcher.dispatch('toggle-bookmark', { bookKey: 'book-1' });
    });
    expect(live().map((n) => n.id)).toContain('s1');
  });

  it('bookmarking the same sentence again keeps text the reader edited', async () => {
    h.config = { booknotes: [spoken({ text: 'My words' })] };
    const range = document.createRange();
    const controller = {
      listeningSnapshot: () => ({
        sectionIndex: 1,
        range,
        voice: 'v',
        narrated: true,
        seconds: 40,
      }),
    } as unknown as TTSController;
    await bookmarkSpokenSentence({} as EnvConfigType, 'book-1', controller);
    expect(live()[0]).toMatchObject({ text: 'My words', listening: { seconds: 40 } });
  });

  it('each chapter of a shared file gets its own chapter bookmark', async () => {
    h.config = { booknotes: [] };
    h.sectionHref = 'a.xhtml';
    expect(await bookmarkCurrentChapter({} as EnvConfigType, 'book-1')).toBe('added');
    h.sectionHref = 'a.xhtml#two';
    expect(await bookmarkCurrentChapter({} as EnvConfigType, 'book-1')).toBe('added');
    expect(live().map((n) => n.cfi)).toEqual([CFI, 'epubcfi(/6/4!/4/20)']);
    expect(await bookmarkCurrentChapter({} as EnvConfigType, 'book-1')).toBe('exists');
  });

  it('resuming to listen closes a sidebar over the page, as opening the bookmark does', async () => {
    const dispatch = vi.spyOn(eventDispatcher, 'dispatch');
    expect(await resumeListeningAt('book-1', spoken())).toBe(true);
    expect(dispatch).toHaveBeenCalledWith('navigate', { bookKey: 'book-1', cfi: CFI });
    expect(dispatch).toHaveBeenCalledWith('tts-speak', expect.anything());
    dispatch.mockRestore();
  });

  it('a JSON export and import keeps what makes it a listening bookmark', async () => {
    const note = spoken({ printedPage: 212, printedPageEstimated: false, chapterLabel: 'One' });
    const json = JSON.stringify(
      buildAnnotationExport({
        book: { title: 't', author: 'a' },
        groups: [{ id: 1, href: '', label: '', booknotes: [note] }],
        exportedAt: 1,
      }),
    );
    const doc = document.implementation.createHTMLDocument('');
    const range = doc.createRange();
    range.selectNodeContents(doc.body);
    const bookDoc = {
      sections: [{}, { createDocument: async () => doc }],
      resolveCFI: () => ({ index: 1, anchor: () => range }),
    } as unknown as BookDoc;
    const { notes } = await convertAnnotationExportToBookNotes(
      parseAnnotationExport(json)!,
      bookDoc,
    );
    expect(notes[0]).toMatchObject({
      bookmarkKind: 'sentence',
      listening: note.listening,
      printedPage: 212,
    });
  });
});
