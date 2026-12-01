import { describe, expect, it } from 'vitest';

import {
  importRecord,
  importedStep,
  jobsToImport,
  reachedStep,
} from '@/readalong/audiobookQueue/importMilestones';
import { canHideJob } from '@/readalong/audiobookQueue/queueStore';
import type { QueueJob } from '@/readalong/audiobookQueue/types';

const job = (over: Partial<QueueJob> & { done?: number; total?: number }): QueueJob => {
  const { done = 0, total = 0, ...rest } = over;
  return {
    id: 'j',
    checksum: 'abc',
    state: 'processing',
    has_output: true,
    progress: { actual: { chapters_done: done, chapters_total: total } },
    ...rest,
  } as unknown as QueueJob;
};

describe('when an audiobook comes into the library', () => {
  it('first after 10 chapters, then at half, then complete', () => {
    expect(reachedStep(job({ done: 9, total: 60 }))).toBe(0);
    expect(reachedStep(job({ done: 10, total: 60 }))).toBe(1);
    expect(reachedStep(job({ done: 29, total: 60 }))).toBe(1);
    expect(reachedStep(job({ done: 30, total: 60 }))).toBe(2);
    expect(reachedStep(job({ state: 'completed', done: 60, total: 60 }))).toBe(3);
  });

  it('a short book comes in whole', () => {
    expect(reachedStep(job({ done: 8, total: 8 }))).toBe(0);
    expect(reachedStep(job({ state: 'completed', done: 8, total: 8 }))).toBe(3);
  });

  it('half comes first when half is fewer than 10 chapters', () => {
    expect(reachedStep(job({ done: 7, total: 14 }))).toBe(2);
  });

  it('nothing comes in without a file, or for a waiting or failed job', () => {
    expect(reachedStep(job({ has_output: false, done: 20, total: 40 }))).toBe(0);
    expect(reachedStep(job({ state: 'waiting', done: 20, total: 40 }))).toBe(0);
    expect(reachedStep(job({ state: 'failed', done: 20, total: 40 }))).toBe(0);
  });
});

describe('each step is imported once', () => {
  it('imports a step the library does not have yet, and only that', () => {
    const j = job({ done: 12, total: 60 });
    expect(jobsToImport([j], {})).toEqual([j]);
    expect(jobsToImport([j], { j: importRecord(j, 1) })).toEqual([]);
    const half = job({ done: 30, total: 60 });
    expect(jobsToImport([half], { j: importRecord(j, 1) })).toEqual([half]);
  });

  it('a record from before steps existed means the complete audiobook', () => {
    expect(importedStep({ j: 'abc' }, { id: 'j' })).toBe(3);
    const done = job({ state: 'completed', done: 60, total: 60 });
    expect(jobsToImport([done], { j: 'abc' })).toEqual([]);
  });

  it('a completed audiobook stays in the list until its complete version is in', () => {
    const done = job({ state: 'completed', done: 60, total: 60 });
    expect(canHideJob(done, { j: importRecord(done, 2) })).toBe(false);
    expect(canHideJob(done, { j: importRecord(done, 3) })).toBe(true);
  });
});
