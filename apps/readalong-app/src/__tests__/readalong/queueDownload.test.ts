import { describe, expect, it, vi } from 'vitest';

import { QueueClient, QueueError } from '@/readalong/audiobookQueue/client';
import {
  fetchQueueBook,
  headersLookLikeEpub,
  looksLikeEpub,
} from '@/readalong/audiobookQueue/fetchBook';

// The start of a real EPUB: a zip whose first entry is "mimetype".
const epubBytes = (size = 1000): Uint8Array => {
  const out = new Uint8Array(size);
  out.set([0x50, 0x4b, 0x03, 0x04]);
  out.set(new TextEncoder().encode('mimetypeapplication/epub+zip'), 30);
  return out;
};

const streamOf = (chunks: Uint8Array[], { failAfter }: { failAfter?: number } = {}) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk, i) => {
        if (failAfter !== undefined && i === failAfter) {
          controller.error(new TypeError('network connection lost'));
          return;
        }
        if (failAfter === undefined || i < failAfter) controller.enqueue(chunk);
      });
      if (failAfter === undefined) controller.close();
    },
  });

const response = (body: ReadableStream<Uint8Array> | string, init: ResponseInit = {}) =>
  new Response(body as BodyInit, init);

const clientWith = (fetcher: (url: string, init: RequestInit) => Promise<Response>) =>
  new QueueClient('http://pc:3910', 'tok', fetcher as unknown as typeof fetch);

describe('web download of an audiobook', () => {
  it('downloads the whole file with the pairing code', async () => {
    const data = epubBytes(5000);
    const fetcher = vi.fn(async () =>
      response(streamOf([data.subarray(0, 2000), data.subarray(2000)]), {
        headers: { 'Content-Length': '5000' },
      }),
    );
    const out = new Uint8Array(await clientWith(fetcher).download('j1'));
    expect(out).toEqual(data);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://pc:3910/api/jobs/j1/download');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer tok');
  });

  it.each([
    [404, 'Download failed (404)'],
    [500, 'Download failed (500)'],
    [401, 'Download refused: the pairing code was rejected'],
  ])('reports an HTTP %i', async (status, message) => {
    const client = clientWith(async () => response('{}', { status }));
    await expect(client.download('j')).rejects.toThrow(message);
  });

  it('fails when the PC stops sending, instead of waiting for ever', async () => {
    const client = clientWith(
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted')));
        }),
    );
    await expect(client.download('j', { stallMs: 20 })).rejects.toThrow(
      'The PC stopped sending the audiobook',
    );
  });

  it('fails when the connection drops during the transfer', async () => {
    const data = epubBytes(3000);
    const client = clientWith(async () =>
      response(streamOf([data.subarray(0, 1000), data.subarray(1000)], { failAfter: 1 }), {
        headers: { 'Content-Length': '3000' },
      }),
    );
    await expect(client.download('j')).rejects.toThrow('The connection dropped');
  });

  it('fails when fewer bytes arrive than the PC announced', async () => {
    const client = clientWith(async () =>
      response(streamOf([epubBytes(1000)]), { headers: { 'Content-Length': '5000' } }),
    );
    await expect(client.download('j')).rejects.toThrow('The download was cut off');
  });

  it('stops when cancelled', async () => {
    const cancel = new AbortController();
    const client = clientWith(
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted')));
        }),
    );
    const pending = client.download('j', { signal: cancel.signal });
    cancel.abort();
    await expect(pending).rejects.toThrow('Download cancelled');
  });

  it('a retry after an interruption downloads cleanly', async () => {
    const data = epubBytes(2000);
    let attempt = 0;
    const client = clientWith(async () => {
      attempt += 1;
      return attempt === 1
        ? response(streamOf([data.subarray(0, 500), data], { failAfter: 1 }), {
            headers: { 'Content-Length': '2000' },
          })
        : response(streamOf([data]), { headers: { 'Content-Length': '2000' } });
    });
    await expect(client.download('j')).rejects.toBeInstanceOf(QueueError);
    expect(new Uint8Array(await client.download('j'))).toEqual(data);
  });
});

describe('a download is checked before it is imported', () => {
  it('recognises an EPUB by its first bytes', () => {
    expect(looksLikeEpub(epubBytes(64))).toBe(true);
    expect(looksLikeEpub(new TextEncoder().encode('{"error": "Not found"}'))).toBe(false);
    expect(looksLikeEpub(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(false);
  });

  it("refuses a web download that isn't an EPUB", async () => {
    const client = {
      download: async () =>
        new TextEncoder().encode('<html>proxy error</html>').buffer as ArrayBuffer,
      downloadUrl: () => '',
    };
    await expect(
      fetchQueueBook(client, { id: 'j', title: 'T' }, '', null, async () => ({})),
    ).rejects.toThrow("isn't an audiobook EPUB");
  });

  it('accepts a web download that is an EPUB', async () => {
    const client = {
      download: async () => epubBytes(200).buffer as ArrayBuffer,
      downloadUrl: () => '',
    };
    const selected = await fetchQueueBook(
      client,
      { id: 'j', title: 'T' },
      '',
      null,
      async () => ({}),
    );
    expect((selected as { file: File }).file.size).toBe(200);
  });

  it('checks the native download by its content type', async () => {
    expect(headersLookLikeEpub({ 'content-type': 'application/epub+zip' })).toBe(true);
    expect(headersLookLikeEpub({ 'content-type': 'text/html' })).toBe(false);
    const native = {
      createDir: async () => {},
      resolveFilePath: async (p: string) => `/cache/${p}`,
    };
    const client = { download: async () => new ArrayBuffer(0), downloadUrl: () => 'u' };
    await expect(
      fetchQueueBook(client, { id: 'j', title: 'T' }, 'q/j.epub', native, async () => ({
        'content-type': 'application/json',
      })),
    ).rejects.toThrow("isn't an audiobook EPUB");
  });
});
