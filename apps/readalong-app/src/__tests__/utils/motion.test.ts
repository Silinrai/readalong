import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyReduceMotion,
  pagesAnimate,
  prefersReducedMotion,
  scrollBehavior,
} from '@/utils/motion';

const systemPrefersReduced = (matches: boolean) =>
  vi.stubGlobal('matchMedia', () => ({ matches }) as MediaQueryList);

describe('reduce motion', () => {
  afterEach(() => {
    applyReduceMotion(false);
    vi.unstubAllGlobals();
  });

  it('lets things move by default', () => {
    systemPrefersReduced(false);
    expect(prefersReducedMotion()).toBe(false);
    expect(scrollBehavior()).toBe('smooth');
    expect(pagesAnimate({ animated: true })).toBe(true);
    expect(pagesAnimate({ animated: false })).toBe(false);
  });

  it('holds everything still while the switch is on, and releases it when off', () => {
    systemPrefersReduced(false);
    applyReduceMotion(true);
    expect(document.documentElement.dataset['reduceMotion']).toBe('true');
    expect(scrollBehavior()).toBe('auto');
    expect(pagesAnimate({ animated: true })).toBe(false);

    applyReduceMotion(false);
    expect(document.documentElement.hasAttribute('data-reduce-motion')).toBe(false);
    expect(prefersReducedMotion()).toBe(false);
  });

  it('follows the system setting with the switch off', () => {
    systemPrefersReduced(true);
    expect(prefersReducedMotion()).toBe(true);
    expect(pagesAnimate({ animated: true })).toBe(false);
  });
});
