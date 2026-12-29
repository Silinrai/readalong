// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import { createGoogleDriveProvider } from '@/services/sync/providers/gdrive/GoogleDriveProvider';

const refuse = (reason: string) =>
  new Response(JSON.stringify({ error: { errors: [{ reason }] } }), { status: 403 });
const make = (fetchFn: () => Promise<Response>) =>
  createGoogleDriveProvider({ getAccessToken: async () => 'T' }, fetchFn, {
    sleep: async () => {},
  });

describe('Drive 403 answers', () => {
  test('a full Drive is not reported as an expired session', async () => {
    const provider = make(async () => refuse('storageQuotaExceeded'));
    const error = await provider.readText('/Readalong/x.json').catch((e) => e);
    expect(error.code).not.toBe('AUTH_FAILED');
  });

  test('a 403 rate limit is retried like a 429', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(refuse('userRateLimitExceeded'))
      .mockResolvedValue(new Response(JSON.stringify({ files: [] }), { status: 200 }));
    await expect(make(fetchFn).readText('/Readalong/x.json')).resolves.toBeNull();
  });
});
