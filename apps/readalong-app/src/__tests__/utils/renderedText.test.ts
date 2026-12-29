// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest';
import { getRenderedRunsFromRange } from '@/utils/sel';

// Quote cards (#5830) need the passage as the reader sees it, not the raw DOM text.
const rangeOver = (html: string, from = 0, to?: number) => {
  document.body.innerHTML = `<style>.hidden { display: none; }</style><div id="root">${html}</div>`;
  const root = document.getElementById('root')!;
  const range = document.createRange();
  range.setStart(root, from);
  range.setEnd(root, to ?? root.childNodes.length);
  return range;
};

describe('getRenderedRunsFromRange', () => {
  test('returns bold and italic runs from the computed styles', () => {
    const range = rangeOver(
      '<p><span style="font-weight: 700">30</span> And Philip ran thither to ' +
        '<i style="font-style: italic">him</i> , and heard</p>',
    );
    expect(getRenderedRunsFromRange(range)).toEqual([
      { text: '30', bold: true, italic: false },
      { text: ' And Philip ran thither to ', bold: false, italic: false },
      { text: 'him', bold: false, italic: true },
      { text: ' , and heard', bold: false, italic: false },
    ]);
  });
});
