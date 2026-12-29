// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  buildAnnotationAppUrl,
  parseWidgetEditShelfDeepLink,
  parseWidgetGroupDeepLink,
} from '../../utils/deeplink';

describe('buildAnnotationAppUrl', () => {
  it('builds the readalong:// link with the cfi query', () => {
    expect(buildAnnotationAppUrl({ bookHash: 'abc', noteId: 'n1', cfi: '/6/4!/4/2' })).toBe(
      `readalong://book/abc/annotation/n1?cfi=${encodeURIComponent('/6/4!/4/2')}`,
    );
  });

  it('omits the cfi query when no cfi is provided', () => {
    expect(buildAnnotationAppUrl({ bookHash: 'abc', noteId: 'n1' })).toBe(
      'readalong://book/abc/annotation/n1',
    );
  });
});

describe('widget group deep link', () => {
  it('parses a group link into its axis and decoded group id', () => {
    expect(parseWidgetGroupDeepLink('readalong://widget-group/series/a1b2%20c3')).toEqual({
      groupBy: 'series',
      groupId: 'a1b2 c3',
    });
    expect(parseWidgetGroupDeepLink('readalong://widget-group/series')).toBeNull();
    // Malformed percent-encoding is rejected, not thrown.
    expect(parseWidgetGroupDeepLink('readalong://widget-group/series/a%')).toBeNull();
  });

  it('only accepts the readalong:// scheme, never the web host', () => {
    expect(
      parseWidgetGroupDeepLink('https://web.readalong.invalid/o/widget-group/series/x'),
    ).toBeNull();
  });
});

describe('widget edit-shelf deep link', () => {
  it('parses the decoded shelf id', () => {
    expect(parseWidgetEditShelfDeepLink('readalong://widget-edit-shelf/a1b2%20c3')).toEqual({
      shelfId: 'a1b2 c3',
    });
    expect(parseWidgetEditShelfDeepLink('readalong://widget-edit-shelf/')).toBeNull();
    // Malformed percent-encoding is rejected, not thrown.
    expect(parseWidgetEditShelfDeepLink('readalong://widget-edit-shelf/a%')).toBeNull();
  });

  it('only accepts the readalong:// scheme, never the web host', () => {
    expect(
      parseWidgetEditShelfDeepLink('https://web.readalong.invalid/o/widget-edit-shelf/x'),
    ).toBeNull();
  });
});
