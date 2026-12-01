import { describe, expect, it } from 'vitest';
import { isUpstreamUrl } from '@/readalong/upstream';

describe('upstream guard', () => {
  it('recognises the upstream servers and nothing else', () => {
    expect(isUpstreamUrl('https://web.readalong.invalid/api/sync')).toBe(true);
    expect(isUpstreamUrl('https://node.readalong.invalid/api/opds/proxy')).toBe(true);
    expect(isUpstreamUrl('wss://readalong.invalid/x')).toBe(true);
    expect(isUpstreamUrl('https://notreadalong.invalid/')).toBe(false);
    expect(isUpstreamUrl('https://speech.platform.bing.com/x')).toBe(false);
    expect(isUpstreamUrl('http://thestation:3910/api/status')).toBe(false);
    expect(isUpstreamUrl('/api/local')).toBe(false);
  });
});
