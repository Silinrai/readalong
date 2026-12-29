// @vitest-environment node
import { describe, test, expect } from 'vitest';
import type { ProofreadRule } from '@/types/book';
import { ensureRuleId } from '@/utils/proofread';

function rule(overrides: Partial<ProofreadRule> = {}): ProofreadRule {
  return {
    id: 'r1',
    scope: 'book',
    pattern: 'foo',
    replacement: 'bar',
    isRegex: false,
    enabled: true,
    caseSensitive: true,
    order: 1000,
    wholeWord: true,
    onlyForTTS: false,
    ...overrides,
  };
}

describe('ensureRuleId', () => {
  test('backfills a missing id deterministically from content', () => {
    const a = ensureRuleId(rule({ id: '', scope: 'book', pattern: 'teh', replacement: 'the' }));
    const b = ensureRuleId(rule({ id: '', scope: 'book', pattern: 'teh', replacement: 'THE' }));
    expect(a.id).toBeTruthy();
    // Identity mirrors the in-store dedup (scope + pattern + isRegex); the
    // replacement is NOT part of it, so the same pattern collapses to one id.
    expect(b.id).toBe(a.id);
  });

  test('a different pattern / scope / isRegex yields a different id', () => {
    const base = ensureRuleId(rule({ id: '', scope: 'book', pattern: 'teh' })).id;
    expect(ensureRuleId(rule({ id: '', scope: 'book', pattern: 'other' })).id).not.toBe(base);
    expect(ensureRuleId(rule({ id: '', scope: 'library', pattern: 'teh' })).id).not.toBe(base);
    expect(
      ensureRuleId(rule({ id: '', scope: 'book', pattern: 'teh', isRegex: true })).id,
    ).not.toBe(base);
  });

  test('leaves an existing id untouched', () => {
    expect(ensureRuleId(rule({ id: 'fixed' })).id).toBe('fixed');
  });
});
