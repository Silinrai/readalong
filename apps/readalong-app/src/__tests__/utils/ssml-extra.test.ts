// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { genSSMLRaw } from '@/utils/ssml';

describe('genSSMLRaw', () => {
  it('should wrap text in speak tags with mark name="-1"', () => {
    const result = genSSMLRaw('Hello world');
    expect(result).toContain('<speak');
    expect(result).toContain('</speak>');
    expect(result).toContain('<mark name="-1"/>');
    expect(result).toContain('Hello world');
  });

  it('should include xmlns and xml:lang attributes', () => {
    const result = genSSMLRaw('test');
    expect(result).toContain('xmlns="http://www.w3.org/2001/10/synthesis"');
    expect(result).toContain('xml:lang="en"');
  });

  it('should place mark before the text content', () => {
    const result = genSSMLRaw('Some text');
    const markIndex = result.indexOf('<mark name="-1"/>');
    const textIndex = result.indexOf('Some text');
    expect(markIndex).toBeLessThan(textIndex);
  });
});
