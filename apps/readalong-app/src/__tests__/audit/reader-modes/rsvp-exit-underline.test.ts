import { expect, test } from 'vitest';
import { expandRangeToSentence } from '@/app/reader/components/rsvp/RSVPControl';

test('the exit underline covers the sentence of the word itself, not of an earlier same word', () => {
  const doc = new DOMParser().parseFromString(
    '<p>The cat sat. A dog ran. The cat slept. Done.</p>',
    'text/html',
  );
  const text = doc.querySelector('p')!.firstChild!;
  const start = text.textContent!.lastIndexOf('cat');
  const range = doc.createRange();
  range.setStart(text, start);
  range.setEnd(text, start + 3);
  expect(expandRangeToSentence(range, doc).toString()).toBe('The cat slept.');
});
