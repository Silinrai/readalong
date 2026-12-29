'use client';

import { useEffect, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { Book } from '@/types/book';
import { useAppLockStore } from '@/store/appLockStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useReaderStore } from '@/store/readerStore';
import { clearBookProgress } from '@/store/readerProgressStore';
import environmentConfig, { isTauriAppPlatform } from '@/services/environment';
import { getOSPlatform } from '@/utils/misc';
import { isAudiobook } from '@/utils/audiobook';
import { eventDispatcher } from '@/utils/event';
import { isMainAppWindow } from '@/utils/window';

// Keep the published slice deliberately small: the most recently updated books,
// not the whole shelf, so the car only ever sees what it needs.
export const MAX_CAR_MEDIA_BOOKS = 10;

export interface CarMediaBook {
  hash: string;
  title: string;
  author: string;
  isAudiobook: boolean;
  format: Book['format'];
  coverHash: string | null;
  artworkReady: boolean;
}

type CoverThumbnail = { coverHash: string | null; url: string };

export const getCarMediaLibraryBooks = (
  library: Book[],
  coverThumbnails: Map<string, CoverThumbnail> = new Map(),
): CarMediaBook[] =>
  library
    .filter(
      (book) =>
        !book.deletedAt &&
        // `downloadedAt` never syncs (types/book.ts), so a row that arrived
        // from the cloud carries `undefined`, not `null`. Testing `!== null`
        // admits every one of them and the car offers books with no bytes on
        // this device; match the truthiness test used everywhere else.
        (!!book.downloadedAt || !!book.filePath || !!book.url || book.format === 'ABS'),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_CAR_MEDIA_BOOKS)
    .map((book) => {
      const { hash, title, author, coverHash } = book;
      const normalizedCoverHash = coverHash ?? null;
      const thumbnail = coverThumbnails.get(hash);
      return {
        hash,
        title,
        author,
        isAudiobook: isAudiobook(book),
        format: book.format,
        coverHash: normalizedCoverHash,
        artworkReady: !!thumbnail && thumbnail.coverHash === normalizedCoverHash,
      };
    });

const CarMediaLibraryPublisher = () => {
  const library = useLibraryStore((state) => state.library);
  const libraryLoaded = useLibraryStore((state) => state.libraryLoaded);
  const coverThumbnails = useLibraryStore((state) => state.coverThumbnails);
  const isLockInitialized = useAppLockStore((state) => state.isInitialized);
  const isUnlocked = useAppLockStore((state) => state.isUnlocked);

  // App Lock exists to keep the shelf away from whoever is holding the phone.
  // The car browse tree has to disappear with it — and because the native side
  // persists the last published list, locking has to publish an empty one
  // rather than simply stop publishing.
  const locked = !isLockInitialized || !isUnlocked;

  const booksJson = useMemo(
    () => JSON.stringify(locked ? [] : getCarMediaLibraryBooks(library, coverThumbnails)),
    [coverThumbnails, library, locked],
  );

  useEffect(() => {
    if (!libraryLoaded) return;
    void invoke('plugin:native-tts|update_media_library', {
      payload: { booksJson },
    }).catch((error) => console.warn('Failed to update car media library:', error));
  }, [booksJson, libraryLoaded]);

  // CarPlay starts a book in Swift while the phone is locked, because iOS
  // suspends this WebView then (#7566). Back on screen, the reader takes over:
  // the native player stops, having saved its position to the book's config,
  // so an open copy of the book reloads from disk and reads on if it played.
  // Not behind App Lock: the native player keeps going until it opens.
  useEffect(() => {
    if (locked || !isMainAppWindow()) return;

    const takeOver = async () => {
      if (document.visibilityState !== 'visible') return;
      const { bookHash, playing } = await invoke<{ bookHash: string | null; playing: boolean }>(
        'plugin:native-tts|take_cold_playback',
      );
      if (!bookHash) return;
      // recreateViewer, but each pane keeps whether it is the primary one.
      // Its old progress goes first: autoplay starts once the view has
      // progress, and the old page's would start it there.
      const { viewStates, initViewState } = useReaderStore.getState();
      for (const [key, viewState] of Object.entries(viewStates)) {
        if (key.startsWith(`${bookHash}-`) && viewState.key === key) {
          clearBookProgress(key);
          // A failed reload shows its error on the view; autoplay then stops.
          initViewState(environmentConfig, bookHash, key, viewState.isPrimary, true).catch(
            (error) => console.warn('Failed to reload the book for CarPlay Read Aloud:', error),
          );
        }
      }
      if (playing) {
        const url = `readalong://book/${encodeURIComponent(bookHash)}?autoplay=tts`;
        eventDispatcher.dispatch('app-incoming-url', { urls: [url] });
      }
    };
    const onVisibilityChange = () => {
      takeOver().catch((error) => console.warn('Failed to take over CarPlay Read Aloud:', error));
    };
    onVisibilityChange();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [locked]);

  return null;
};

// Only CarPlay reads the published library. Android has no car controls: its narration is not
// media. Elsewhere each library write (a page turn's progress among them) would re-render this.
const CarMediaLibraryBridge = () =>
  isTauriAppPlatform() && getOSPlatform() === 'ios' ? <CarMediaLibraryPublisher /> : null;

export default CarMediaLibraryBridge;
