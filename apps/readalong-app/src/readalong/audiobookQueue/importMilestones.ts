// Readalong: an audiobook comes into the library in three steps, so it can
// be started long before the PC finishes it:
//   1. once its first 10 chapters are voiced (the whole book if shorter),
//   2. at half of its chapters,
//   3. when it is complete.
// Each step re-imports the audiobook so far over the previous one: the import
// replaces the book and keeps the reading position, notes and statistics.
//
// What has been imported is kept per job as "<checksum>#<step>". A plain
// "<checksum>" (written before steps existed) means the finished audiobook.
import type { QueueJob } from './types';

export const FIRST_CHAPTERS = 10;

export type ImportStep = 0 | 1 | 2 | 3;
export const COMPLETE: ImportStep = 3;

/** The furthest step this job's audiobook has reached on the PC. */
export const reachedStep = (job: QueueJob): ImportStep => {
  if (!job.has_output) return 0;
  if (job.state === 'completed') return COMPLETE;
  if (job.state !== 'processing') return 0;
  const done = job.progress?.actual?.chapters_done ?? 0;
  const total = job.progress?.actual?.chapters_total ?? 0;
  if (total <= 0 || done <= 0) return 0;
  // A book of 10 chapters or fewer has no early step: it comes in whole.
  if (total <= FIRST_CHAPTERS) return 0;
  if (done * 2 >= total) return 2;
  if (done >= FIRST_CHAPTERS) return 1;
  return 0;
};

/** The step already imported for this job (0 when none). */
export const importedStep = (
  imported: Record<string, string> | undefined,
  job: Pick<QueueJob, 'id'>,
): ImportStep => {
  const value = imported?.[job.id];
  if (!value) return 0;
  const hash = value.lastIndexOf('#');
  if (hash < 0) return COMPLETE;
  const step = Number(value.slice(hash + 1));
  return step === 1 || step === 2 || step === 3 ? step : 0;
};

/** The record saved once `step` of this job is in the library. */
export const importRecord = (job: Pick<QueueJob, 'checksum'>, step: ImportStep): string =>
  `${job.checksum}#${step}`;

// The PC puts each finished audiobook in Google Drive too, so a phone connected
// to both is offered it twice (hundreds of MB). Whichever way it came in, its
// file name and time are recorded with the Drive imports. The times (finished
// on the PC, file written) differ by the time it takes to copy it.
const SAME_FILE_MS = 10 * 60 * 1000;

export const isSameFinishedFile = (
  driveImported: Record<string, string> | undefined,
  fileName: string,
  time: number,
): boolean => Math.abs(Date.parse(driveImported?.[fileName] ?? '') - time) <= SAME_FILE_MS;

/** The library has the complete audiobook of this job's book from another job:
 *  the same book in another voice. */
const hasCompleteFromAnother = (imported: Record<string, string> | undefined, job: QueueJob) =>
  Object.entries(imported ?? {}).some(
    ([id, value]) =>
      id !== job.id && (value === job.checksum || value === importRecord(job, COMPLETE)),
  );

/** Jobs with a step the library doesn't have yet. A book voiced again comes in
 *  only when complete: its first chapters would replace the whole audiobook. */
export const jobsToImport = (
  jobs: QueueJob[],
  imported: Record<string, string> | undefined,
): QueueJob[] =>
  jobs.filter((job) => {
    const step = reachedStep(job);
    return (
      step > importedStep(imported, job) &&
      (step === COMPLETE || !hasCompleteFromAnother(imported, job))
    );
  });
