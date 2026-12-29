// Readalong: fetch a finished queue book so importBooks can take it.
import type { SelectedFile } from '@/hooks/useFileSelector';
import type { AppService } from '@/types/system';
import { QueueError, type QueueClient } from './client';
import type { QueueJob } from './types';

export type NativeFiles = Pick<AppService, 'createDir' | 'resolveFilePath'>;

export const QUEUE_CACHE = 'readalong-queue';

/** Where a job's audiobook so far is downloaded to (base 'Cache'). */
export const queueTempPath = (job: Pick<QueueJob, 'id'>, step: number) =>
  `${QUEUE_CACHE}/${job.id}-${step}.epub`;

/** The name the PC gives the finished audiobook (inbox.py, audiosync). */
export const finishedFileName = ({ title, kind }: Pick<QueueJob, 'title' | 'kind'>): string => {
  const name = title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Audiobook';
  return kind === 'sync' ? `${name.replace(/\s+/g, ' ')} (synced).epub` : `${name} (narrated).epub`;
};

const NOT_AN_EPUB = "The PC sent something that isn't an audiobook EPUB; it will be tried again";

/** An EPUB is a zip whose first entry is "mimetype" = application/epub+zip. */
export const looksLikeEpub = (head: Uint8Array): boolean => {
  if (head.length < 58) return false;
  const zip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  const text = new TextDecoder('latin1').decode(head.subarray(30, 58));
  return zip && text === 'mimetypeapplication/epub+zip';
};

/** The native download's response headers say it's an EPUB (the download
 *  itself already fails on a short or broken transfer). */
export const headersLookLikeEpub = (headers: unknown): boolean => {
  if (!headers || typeof headers !== 'object') return true; // nothing to judge by
  const type = Object.entries(headers as Record<string, string>).find(
    ([key]) => key.toLowerCase() === 'content-type',
  )?.[1];
  return !type || type.toLowerCase().includes('epub') || type.includes('octet-stream');
};

/** A finished job's narrated EPUB, ready for importBooks. Natively it is
 *  streamed to `tempPath` and imported by path: these books are hundreds of
 *  MB (book 6: 566 MB), and held in the WebView as an ArrayBuffer plus a File
 *  copy they ran out of memory and failed silently. */
export const fetchQueueBook = async (
  client: Pick<QueueClient, 'download' | 'downloadUrl'>,
  job: Pick<QueueJob, 'id' | 'title' | 'kind'>,
  tempPath: string,
  native: NativeFiles | null,
  download: (url: string, dst: string) => Promise<unknown>,
  signal?: AbortSignal,
): Promise<SelectedFile> => {
  const name = finishedFileName(job);
  if (!native) {
    const data = await client.download(job.id, { signal });
    if (!looksLikeEpub(new Uint8Array(data, 0, Math.min(64, data.byteLength)))) {
      throw new QueueError(NOT_AN_EPUB);
    }
    return { file: new File([data], name, { type: 'application/epub+zip' }) };
  }
  await native.createDir(QUEUE_CACHE, 'Cache', true);
  const dst = await native.resolveFilePath(tempPath, 'Cache');
  const headers = await download(client.downloadUrl(job.id), dst);
  if (!headersLookLikeEpub(headers)) throw new QueueError(NOT_AN_EPUB);
  return { path: dst, name };
};
