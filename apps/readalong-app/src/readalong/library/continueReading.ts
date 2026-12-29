// Readalong: the library on a big screen. Covers stay at least ~170 px wide
// (Readalong's auto grid gives the unfolded Fold six small ones), and a
// "Continue" card at the top resumes the book read most recently.
import type { Book } from '@/types/book';
import { isCurrentlyReadingBook } from '@/utils/book';

const MIN_COVER_PX = 170;

/** Auto column count: Readalong's, or fewer when covers would get small. */
export const readalongAutoColumns = (width: number, readalongColumns: number): number =>
  Math.max(3, Math.min(readalongColumns, Math.floor(width / MIN_COVER_PX)));

// The raw position, not the rounded percentage: the first pages of a long book
// are 0%, and its last ones 100%.
const isPartWay = ({ progress }: Book) =>
  !!progress && progress[0] > 0 && progress[0] < progress[1];

/** The book read most recently that is started, not finished and not on hold. */
export const continueReadingBook = (books: Book[]): Book | null =>
  books
    .filter((b) => isCurrentlyReadingBook(b) && isPartWay(b))
    .reduce<Book | null>((best, b) => (!best || b.updatedAt > best.updatedAt ? b : best), null);
