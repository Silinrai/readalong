// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getBookWithUpdatedMetadata } from '@/utils/book';
import type { Book } from '@/types/book';

const base: Book = {
  hash: 'h1',
  format: 'EPUB',
  title: 'T',
  author: 'A',
  createdAt: 1,
  updatedAt: 2,
};

const book = (over: Partial<Book>): Book => ({ ...base, ...over });

describe('getBookWithUpdatedMetadata stamps metadataUpdatedAt', () => {
  it('sets metadataUpdatedAt and leaves updatedAt (Date Read) alone (#6414)', () => {
    const before = Date.now();
    const original = book({});
    const updated = getBookWithUpdatedMetadata(original, {
      title: 'New',
      author: 'A',
      language: 'sv',
    });
    expect(updated.metadataUpdatedAt).toBeGreaterThanOrEqual(before);
    expect(updated.updatedAt).toBe(original.updatedAt);
  });
});
