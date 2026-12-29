import { md5 } from 'js-md5';
import { ProofreadRule } from '@/types/book';

// Deterministic identity key for a rule. Mirrors the in-store dedup
// (scope + pattern + isRegex for book/library) so identity is consistent
// however a rule is created; selection-scope rules are per-instance, so their
// location (sectionHref/cfi) is part of the key. The replacement and the
// case/whole-word flags are intentionally excluded: the in-store dedup keys on
// pattern + isRegex, so the same pattern resolves to one rule on merge too.
const ruleContentKey = (r: ProofreadRule): string => {
  const flags = r.isRegex ? 'r' : '';
  if (r.scope === 'selection') {
    return ['selection', r.sectionHref ?? '', r.cfi ?? '', flags, r.pattern].join(' ');
  }
  return [r.scope, flags, r.pattern].join(' ');
};

/**
 * Backfill a stable, content-derived id when a rule has none (legacy data,
 * hand-edited config, or a foreign sync peer). Without this, merging
 * rules by id puts every id-less rule under `undefined`, so distinct rules
 * clobber each other (silent loss). A content-based id also makes the SAME rule
 * authored independently on two devices collapse on merge instead of
 * duplicating. A rule that already has an id is returned untouched: the id is
 * assigned once and frozen, so later edits never re-key it.
 */
export const ensureRuleId = (rule: ProofreadRule): ProofreadRule =>
  rule.id ? rule : { ...rule, id: `ph-${md5(ruleContentKey(rule))}` };
