import { md5 } from '@/utils/md5';

/** A stable id for an Audiobookshelf server, from its URL. */
export const computeAbsServerContentId = (url: string): string =>
  md5(`abs:${url.trim().toLowerCase()}`);
