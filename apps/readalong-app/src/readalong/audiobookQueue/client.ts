// Readalong: talks to the audiobook queue on the PC (poc/genqueue). Home
// Wi-Fi or Tailscale today; the PC answers on port 3910 and needs the pairing
// code it prints (`python -m genqueue code`).
//
// In the app, requests go out through tauri-plugin-http (from Rust), so
// Android's cleartext rule and CORS don't apply to a LAN address; the web
// build uses window.fetch (the PC sends CORS headers).
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { isTauriAppPlatform } from '@/services/environment';
import type { QueueJob, QueueSettings, QueueStatus, VoiceProfile } from './types';

/** Sends one file as a request body to `url` with `headers`; resolves with
 *  the response text, rejects (QueueError) on failure. */
export type SendFile = (url: string, headers: Record<string, string>) => Promise<string>;

export class QueueError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;

export const queueFetch = (): Fetch =>
  isTauriAppPlatform() ? (tauriFetch as unknown as Fetch) : window.fetch.bind(window);

/** "192.168.0.9" or "pc:3910" or a full URL -> "http://192.168.0.9:3910". */
export const normalizeQueueUrl = (input: string): string => {
  let url = input.trim().replace(/\/+$/, '');
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  try {
    const parsed = new URL(url);
    if (!parsed.port && parsed.protocol === 'http:') parsed.port = '3910';
    return parsed.origin;
  } catch {
    return url;
  }
};

export const sha256Hex = async (data: ArrayBuffer): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
};

/** A download fails after this long with nothing arriving (not in total). */
export const DOWNLOAD_STALL_MS = 60_000;

const downloadError = (e: unknown, stalled: boolean, signal?: AbortSignal) =>
  signal?.aborted
    ? new QueueError('Download cancelled')
    : stalled
      ? new QueueError('The PC stopped sending the audiobook; it will be tried again')
      : new QueueError(
          `The connection dropped during the download (${(e as Error)?.message || e})`,
        );

export class QueueClient {
  constructor(
    readonly baseUrl: string,
    private readonly token: string,
    private readonly fetcher: Fetch = queueFetch(),
  ) {}

  private async request<T>(path: string, init: RequestInit = {}, timeoutMs = 15000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: { Authorization: `Bearer ${this.token}`, ...(init.headers ?? {}) },
      });
    } catch (e) {
      throw new QueueError(
        controller.signal.aborted
          ? 'The PC did not answer in time'
          : `Can't reach the PC (${(e as Error).message || e})`,
      );
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      let message = `${response.status}`;
      try {
        message = ((await response.json()) as { error?: string }).error || message;
      } catch {
        // not JSON
      }
      throw new QueueError(message, response.status);
    }
    return (await response.json()) as T;
  }

  private post<T>(path: string, body: unknown = {}): Promise<T> {
    return this.request<T>(path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    });
  }

  /** No pairing code needed: is anything there, and is VoiceStudio up? */
  async health(): Promise<{
    ok: boolean;
    voicestudio: boolean;
    version: string;
  }> {
    return this.request('/api/health');
  }

  status(): Promise<QueueStatus> {
    return this.request('/api/status');
  }

  async profiles(): Promise<VoiceProfile[]> {
    return (await this.request<{ profiles: VoiceProfile[] }>('/api/profiles', {}, 30000)).profiles;
  }

  profileAudioUrl(profileId: string): string {
    return `${this.baseUrl}/api/profiles/${encodeURIComponent(profileId)}/audio?token=${encodeURIComponent(this.token)}`;
  }

  coverUrl(jobId: string): string {
    return `${this.baseUrl}/api/jobs/${jobId}/cover?token=${encodeURIComponent(this.token)}`;
  }

  async lookup(sha256: string, profile: string): Promise<QueueJob | null> {
    const q = `sha256=${sha256}&profile=${encodeURIComponent(profile)}`;
    return (await this.request<{ job: QueueJob | null }>(`/api/lookup?${q}`)).job;
  }

  /** Send a book. A book the PC already has (same file, same voice) isn't
   *  sent again: the existing job comes back with `created: false`. */
  async submit(
    data: ArrayBuffer,
    filename: string,
    profile: string,
    priority = 0,
  ): Promise<{ job: QueueJob; created: boolean }> {
    const existing = await this.lookup(await sha256Hex(data), profile);
    if (existing && !['failed', 'cancelled'].includes(existing.state)) {
      return { job: existing, created: false };
    }
    return this.request(
      '/api/jobs',
      {
        method: 'POST',
        body: new Uint8Array(data),
        headers: {
          'Content-Type': 'application/epub+zip',
          // Headers are ASCII; the PC decodes these.
          'X-Filename': encodeURIComponent(filename),
          'X-Profile': encodeURIComponent(profile),
          'X-Priority': String(priority),
        },
      },
      10 * 60 * 1000,
    );
  }

  // --- sync a book to its audiobook ---------------------------------------
  // The EPUB starts a job, each audio file follows (X-Part keeps their
  // order), and start hands it to the PC. Files go as plain streamed bodies:
  // an audiobook is too big to hold in memory.

  /** POST a file's bytes: `send` does the transfer (see sendFile). */
  private async sendTo<T>(
    path: string,
    headers: Record<string, string>,
    send: SendFile,
  ): Promise<T> {
    const text = await send(`${this.baseUrl}${path}`, {
      Authorization: `Bearer ${this.token}`,
      ...headers,
    });
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new QueueError('The PC sent an answer the app could not read');
    }
  }

  async createSync(filename: string, send: SendFile): Promise<QueueJob> {
    return (
      await this.sendTo<{ job: QueueJob }>(
        '/api/sync',
        {
          'Content-Type': 'application/epub+zip',
          'X-Filename': encodeURIComponent(filename),
        },
        send,
      )
    ).job;
  }

  async sendSyncAudio(id: string, part: number, filename: string, send: SendFile) {
    return (
      await this.sendTo<{ job: QueueJob }>(
        `/api/jobs/${id}/audio`,
        {
          'Content-Type': 'application/octet-stream',
          'X-Filename': encodeURIComponent(filename),
          'X-Part': String(part),
        },
        send,
      )
    ).job;
  }

  startSync = (id: string) => this.post<QueueStatus & { job: QueueJob }>(`/api/jobs/${id}/start`);

  cancel = (id: string) => this.post<QueueStatus>(`/api/jobs/${id}/cancel`);
  retry = (id: string, force = false) => this.post<QueueStatus>(`/api/jobs/${id}/retry`, { force });
  /** Voice a book the PC already has in another voice (nothing re-sent). */
  revoice = (id: string, profile: string, priority = 0) =>
    this.post<QueueStatus & { job: QueueJob; created: boolean }>(`/api/jobs/${id}/revoice`, {
      profile,
      priority,
    });
  setPriority = (id: string, priority: number) =>
    this.post<QueueStatus>(`/api/jobs/${id}/priority`, { priority });
  move = (id: string, to: 'top' | 'up' | 'down' | 'bottom') =>
    this.post<QueueStatus>(`/api/jobs/${id}/move`, { to });
  /** Remove a finished job from the list; its audiobook stays on the PC. */
  hide = (id: string) => this.post<QueueStatus>(`/api/jobs/${id}/hide`);
  pause = () => this.post<QueueStatus>('/api/queue/pause');
  resume = () => this.post<QueueStatus>('/api/queue/resume');
  cancelPending = () => this.post<QueueStatus>('/api/queue/cancel-pending');
  clearFinished = () => this.post<QueueStatus>('/api/queue/clear-finished');

  async updateSettings(changes: Partial<QueueSettings>): Promise<QueueSettings> {
    return (
      await this.request<{ settings: QueueSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(changes),
        headers: { 'Content-Type': 'application/json' },
      })
    ).settings;
  }

  /** Where the narrated EPUB can be fetched with a plain GET (for a native
   *  download straight to disk: these books run to hundreds of MB). */
  downloadUrl(id: string): string {
    return `${this.baseUrl}/api/jobs/${id}/download?token=${encodeURIComponent(this.token)}`;
  }

  /** The narrated EPUB of a job, in memory (web build only; the app
   *  downloads to disk with downloadUrl). No limit on the total time, which
   *  a big audiobook needs; it fails when nothing arrives for `stallMs`,
   *  and stops when `signal` aborts. */
  async download(
    id: string,
    { signal, stallMs = DOWNLOAD_STALL_MS }: { signal?: AbortSignal; stallMs?: number } = {},
  ): Promise<ArrayBuffer> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort);
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        controller.abort();
      }, stallMs);
    };
    try {
      arm();
      let response: Response;
      try {
        response = await this.fetcher(`${this.baseUrl}/api/jobs/${id}/download`, {
          headers: { Authorization: `Bearer ${this.token}` },
          signal: controller.signal,
        });
      } catch (e) {
        throw downloadError(e, stalled, signal);
      }
      if (!response.ok) {
        throw new QueueError(
          response.status === 401
            ? 'Download refused: the pairing code was rejected'
            : `Download failed (${response.status})`,
          response.status,
        );
      }
      const expected = Number(response.headers.get('Content-Length') || 0);
      const reader = response.body?.getReader();
      if (!reader) return await response.arrayBuffer();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          arm();
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          size += value.byteLength;
        }
      } catch (e) {
        throw downloadError(e, stalled, signal);
      }
      if (expected && size !== expected) {
        throw new QueueError('The download was cut off; it will be tried again');
      }
      const out = new Uint8Array(size);
      let at = 0;
      for (const chunk of chunks) {
        out.set(chunk, at);
        at += chunk.byteLength;
      }
      return out.buffer;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
}
