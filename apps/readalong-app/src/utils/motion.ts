/**
 * Readalong: whether the app may move things. `data-reduce-motion` on <html> is
 * the Reduce Motion switch (Settings > Behavior); the system's own setting
 * counts as on. The CSS half is styles/readalong-motion.css.
 */
export const applyReduceMotion = (enabled: boolean) => {
  if (enabled) document.documentElement.dataset['reduceMotion'] = 'true';
  else delete document.documentElement.dataset['reduceMotion'];
};

export const prefersReducedMotion = (): boolean =>
  document.documentElement.dataset['reduceMotion'] === 'true' ||
  document.documentElement.dataset['eink'] === 'true' ||
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

export const scrollBehavior = (): ScrollBehavior => (prefersReducedMotion() ? 'auto' : 'smooth');

/** Whether pages may animate as they turn: the reader's own setting, unless motion is reduced. */
export const pagesAnimate = (viewSettings: { animated?: boolean }): boolean =>
  !!viewSettings.animated && !prefersReducedMotion();
