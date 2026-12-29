import { describe, expect, it } from 'vitest';
import type { Book } from '@/types/book';
import { withReadingStatus } from '@/app/library/utils/libraryUtils';
import { continueReadingBook } from '@/readalong/library/continueReading';

const book = (hash: string, updatedAt: number, progress: [number, number], extra = {}) =>
  ({
    hash,
    title: hash,
    author: '',
    format: 'EPUB',
    createdAt: 0,
    updatedAt,
    progress,
    ...extra,
  }) as Book;

describe('Continue card', () => {
  it('does not offer a book the reader just put On hold', () => {
    const reading = book('reading', 2, [40, 100]);
    const held = withReadingStatus(book('held', 1, [10, 100]), 'abandoned');
    expect(continueReadingBook([reading, held])?.hash).toBe('reading');
  });

  it('offers the long book just started, before it rounds up to 1%', () => {
    const older = book('older', 1, [40, 100]);
    const justStarted = book('just-started', 2, [4, 1000]);
    expect(continueReadingBook([older, justStarted])?.hash).toBe('just-started');
  });
});
