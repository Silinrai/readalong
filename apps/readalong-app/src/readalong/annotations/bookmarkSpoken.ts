// Readalong: save the sentence being spoken as a bookmark, and go back to
// one: open its page, or resume listening at that sentence.
import type { EnvConfigType } from '@/services/environment';
import type { TTSController } from '@/services/tts/TTSController';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { TOCItem } from '@/libs/document';
import type { BookNote } from '@/types/book';
import { nextBooknoteStamp } from '@/utils/booknoteStamp';
import { eventDispatcher } from '@/utils/event';
import { makeChapterBookmark, makeSentenceBookmark } from './listeningBookmark';
import { estimatePrintedPage } from './printedPage';
import { quoteFromRange } from './textQuote';

const saveNotes = async (envConfig: EnvConfigType, bookKey: string, notes: BookNote[]) => {
  const { updateBooknotes, saveConfig } = useBookDataStore.getState();
  const config = updateBooknotes(bookKey, notes);
  if (config) await saveConfig(envConfig, bookKey, config, useSettingsStore.getState().settings);
};

/** Returns the new bookmark, or null when nothing is being spoken. */
export const bookmarkSpokenSentence = async (
  envConfig: EnvConfigType,
  bookKey: string,
  controller: TTSController | null,
): Promise<BookNote | null> => {
  const snap = controller?.listeningSnapshot();
  const view = useReaderStore.getState().getView(bookKey);
  const config = useBookDataStore.getState().getConfig(bookKey);
  if (!snap || !view || !config) return null;
  const progress = useReaderStore.getState().getProgress(bookKey);
  const cfi = view.getCFI(snap.sectionIndex, snap.range);
  const fraction = progress?.fraction;
  const printed =
    config.printEdition && typeof fraction === 'number'
      ? estimatePrintedPage(fraction, config.printEdition)
      : null;
  const notes = config.booknotes ?? [];
  // The same sentence twice is one bookmark: refresh it instead.
  const existing = notes.find(
    (n) => n.type === 'bookmark' && n.bookmarkKind === 'sentence' && n.cfi === cfi && !n.deletedAt,
  );
  const bookmark = makeSentenceBookmark({
    cfi,
    quote: quoteFromRange(snap.range),
    chapterLabel: progress?.sectionLabel,
    page: progress?.page,
    printedPage: printed,
    listening: {
      sectionIndex: snap.sectionIndex,
      voice: snap.voice,
      narrated: snap.narrated,
      audioHref: snap.audioHref,
      seconds: snap.seconds,
    },
  });
  if (existing) {
    // Keep what the reader may have typed: the text, and an exact printed page.
    const typedPage = existing.printedPage != null && !existing.printedPageEstimated;
    Object.assign(existing, {
      ...bookmark,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: nextBooknoteStamp(existing),
      note: existing.note,
      text: existing.text || bookmark.text,
      ...(typedPage && { printedPage: existing.printedPage, printedPageEstimated: false }),
    });
  } else {
    notes.push(bookmark);
  }
  await saveNotes(envConfig, bookKey, notes);
  return existing ?? bookmark;
};

const findTocItem = (items: TOCItem[], href?: string): TOCItem | undefined => {
  if (!href) return undefined;
  for (const item of items) {
    const found = item.href === href ? item : findTocItem(item.subitems ?? [], href);
    if (found) return found;
  }
  return undefined;
};

/** Bookmark the start of the chapter now shown. */
export const bookmarkCurrentChapter = async (
  envConfig: EnvConfigType,
  bookKey: string,
): Promise<'added' | 'exists' | 'not-ready'> => {
  const { getView, getProgress } = useReaderStore.getState();
  const view = getView(bookKey);
  const progress = getProgress(bookKey);
  const { getConfig, getBookData } = useBookDataStore.getState();
  const config = getConfig(bookKey);
  if (!view || !progress || !config) return 'not-ready';
  const index = progress.index ?? view.renderer.primaryIndex;
  const doc = view.renderer.getContents().find((c) => c.index === index)?.doc;
  if (!doc?.body) return 'not-ready';
  const range = doc.createRange();
  range.setStart(doc.body, 0);
  range.collapse(true);
  // Several chapters can share one file: the contents entry then points inside
  // it ("...!/4/..."), rather than at the file as a whole.
  const toc = getBookData(bookKey)?.bookDoc?.toc ?? [];
  const entryCfi = findTocItem(toc, progress.sectionHref)?.cfi;
  const cfi = entryCfi?.includes('!/') ? entryCfi : view.getCFI(index, range);
  const notes = config.booknotes ?? [];
  if (notes.some((n) => n.type === 'bookmark' && n.cfi === cfi && !n.deletedAt)) return 'exists';
  const bookmark = makeChapterBookmark(cfi, progress.sectionLabel || '');
  notes.push(bookmark);
  await saveNotes(envConfig, bookKey, notes);
  return 'added';
};

/** Open the bookmark's page and start listening at its sentence. */
export const resumeListeningAt = async (bookKey: string, note: BookNote): Promise<boolean> => {
  const { getView, getViewState } = useReaderStore.getState();
  const view = getView(bookKey);
  if (!view) return false;
  if (getViewState(bookKey)?.ttsEnabled) {
    eventDispatcher.dispatch('tts-stop', { bookKey });
    await new Promise((r) => setTimeout(r, 300));
  }
  // Closes a sidebar lying over the page, as opening the bookmark does.
  eventDispatcher.dispatch('navigate', { bookKey, cfi: note.cfi });
  try {
    await view.goTo(note.cfi);
  } catch {
    return false;
  }
  // Let the page render, then find the sentence in it.
  for (let attempt = 0; attempt < 20; attempt++) {
    await new Promise((r) => setTimeout(r, 100));
    try {
      const { index, anchor } = view.resolveCFI(note.cfi);
      const doc = view.renderer.getContents().find((c) => c.index === index)?.doc;
      if (!doc) continue;
      const range = anchor(doc) as Range | null;
      if (!range) continue;
      eventDispatcher.dispatch('tts-speak', { bookKey, range, index, oneTime: false });
      return true;
    } catch {
      // not rendered yet
    }
  }
  return false;
};
