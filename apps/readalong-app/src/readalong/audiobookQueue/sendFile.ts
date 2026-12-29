// Readalong: send a file the user picked to the PC as a plain streamed request
// body, with progress. An audiobook can be a gigabyte, so it never passes
// through JavaScript memory:
// - in the app, the native uploader streams it from disk. Android hands out
//   picked files as content:// links, which it can't open, so the file is
//   first copied into the app's cache (and removed afterwards).
// - in the web build, XMLHttpRequest sends the File (fetch can't report
//   upload progress).
import type { SelectedFile } from '@/hooks/useFileSelector';
import type { AppService } from '@/types/system';
import { tauriUpload } from '@/utils/transfer';
import { QueueError, type SendFile } from './client';

export interface PickedFile {
  name: string;
  /** Bytes, when known before sending (web build). */
  size?: number;
  /** Send it; `onProgress(sent, total)` as it goes. */
  send: (
    url: string,
    headers: Record<string, string>,
    onProgress?: (sent: number, total: number) => void,
    onStage?: (stage: 'copying' | 'sending') => void,
    signal?: AbortSignal,
  ) => Promise<string>;
}

const CACHE_DIR = 'readalong-sync-upload';
/** Copies in there that are being made or sent now. */
let copies = 0;

/** The PC's error text out of a failed native upload ("HttpErrorCode(409, {...})"). */
export const uploadErrorMessage = (e: unknown): string => {
  const raw = (e as Error)?.message ?? String(e);
  const json = raw.match(/\{.*\}/s)?.[0];
  if (json) {
    try {
      const error = (JSON.parse(json) as { error?: string }).error;
      if (error) return error;
    } catch {
      // not JSON
    }
  }
  return raw;
};

const webSend =
  (file: File): PickedFile['send'] =>
  (url, headers, onProgress, _onStage, signal) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => onProgress?.(e.loaded, e.lengthComputable ? e.total : 0);
      xhr.onload = () =>
        xhr.status >= 200 && xhr.status < 300
          ? resolve(xhr.responseText)
          : reject(
              new QueueError(uploadErrorMessage(xhr.responseText) || `${xhr.status}`, xhr.status),
            );
      xhr.onerror = () => reject(new QueueError("Can't reach the PC"));
      xhr.onabort = () => reject(new QueueError('Upload cancelled'));
      signal?.addEventListener('abort', () => xhr.abort());
      xhr.send(file);
    });

const nativeSend =
  (path: string, name: string, appService: AppService): PickedFile['send'] =>
  async (url, headers, onProgress, onStage, signal) => {
    let temp: string | null = null;
    let filePath = path;
    try {
      if (appService.isMobileApp) {
        onStage?.('copying');
        const safe = name.replace(/[^\w.\- ]+/g, '_').slice(-80);
        copies += 1;
        temp = `${CACHE_DIR}/${Date.now()}-${safe}`;
        await appService.createDir(CACHE_DIR, 'Cache', true);
        await appService.copyFile(path, 'None', temp, 'Cache');
        filePath = await appService.resolveFilePath(temp, 'Cache');
      }
      if (signal?.aborted) throw new QueueError('Upload cancelled');
      onStage?.('sending');
      return await tauriUpload(
        url,
        filePath,
        'POST',
        (p) => onProgress?.(p.progress, p.total),
        new Map(Object.entries(headers)),
        signal,
      );
    } catch (e) {
      throw e instanceof QueueError ? e : new QueueError(uploadErrorMessage(e));
    } finally {
      if (temp) {
        await appService.deleteFile(temp, 'Cache').catch(() => {});
        copies -= 1;
      }
    }
  };

/** Remove copies left by an app that was closed while sending (up to a whole
 *  audiobook each). Skipped while this app is sending one. */
export const removeLeftoverCopies = async (appService: AppService) => {
  if (!appService.isMobileApp || copies > 0) return;
  await appService.deleteDir(CACHE_DIR, 'Cache', true).catch(() => {});
};

/** A picked file, ready to send; null if it can't be read. */
export const pickedFile = (
  selected: SelectedFile,
  appService: AppService | null,
): PickedFile | null => {
  if (selected.file) {
    return {
      name: selected.file.name,
      size: selected.file.size,
      send: webSend(selected.file),
    };
  }
  if (selected.path && appService) {
    const name = selected.name || selected.path.split(/[\\/]/).pop() || 'file';
    return { name, send: nativeSend(selected.path, name, appService) };
  }
  return null;
};

/** Adapts a PickedFile to the client's SendFile, reporting progress. */
export const asSendFile =
  (
    file: PickedFile,
    onProgress?: (sent: number, total: number) => void,
    onStage?: (stage: 'copying' | 'sending') => void,
    signal?: AbortSignal,
  ): SendFile =>
  (url, headers) =>
    file.send(url, headers, onProgress, onStage, signal);
