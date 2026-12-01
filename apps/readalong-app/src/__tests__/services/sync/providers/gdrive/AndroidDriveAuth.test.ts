import { describe, expect, test, vi } from 'vitest';

vi.mock('@/utils/bridge', () => ({ googleAuthorize: vi.fn(), googleClearToken: vi.fn() }));

import {
  ANDROID_DRIVE_SCOPES,
  AndroidDriveAuth,
  signInWithGoogleOnAndroid,
} from '@/services/sync/providers/gdrive/AndroidDriveAuth';
import type { FetchFn } from '@/services/sync/providers/gdrive/GoogleDriveProvider';

const fetchFn = vi.fn() as unknown as FetchFn;

describe('AndroidDriveAuth', () => {
  test('asks Play services quietly and reuses the token for a while', async () => {
    let now = 0;
    const authorize = vi.fn(async () => ({ accessToken: `t${authorize.mock.calls.length}` }));
    const auth = new AndroidDriveAuth(fetchFn, authorize, vi.fn(), () => now);
    expect(await auth.getAccessToken()).toBe('t1');
    expect(await auth.getAccessToken()).toBe('t1');
    expect(authorize).toHaveBeenCalledWith(ANDROID_DRIVE_SCOPES, false);
    now = 50 * 60 * 1000;
    expect(await auth.getAccessToken()).toBe('t2');
  });

  test('asks once for callers that arrive together', async () => {
    const authorize = vi.fn(async () => ({ accessToken: 'tok' }));
    const auth = new AndroidDriveAuth(fetchFn, authorize, vi.fn());
    await Promise.all([auth.getAccessToken(), auth.getAccessToken()]);
    expect(authorize).toHaveBeenCalledTimes(1);
  });

  test('a sign-in Google wants confirmed fails as AUTH_FAILED, without showing a sheet', async () => {
    const authorize = vi.fn(async () => ({ needsConsent: true }));
    const auth = new AndroidDriveAuth(fetchFn, authorize, vi.fn());
    await expect(auth.getAccessToken()).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    expect(authorize).toHaveBeenCalledWith(ANDROID_DRIVE_SCOPES, false);
  });

  test('a rejected token is cleared, and the next call asks again', async () => {
    const authorize = vi
      .fn()
      .mockResolvedValueOnce({ accessToken: 'old' })
      .mockResolvedValueOnce({ accessToken: 'new' });
    const clear = vi.fn(async () => {});
    const auth = new AndroidDriveAuth(fetchFn, authorize, clear);
    expect(await auth.getAccessToken()).toBe('old');
    await auth.invalidate('old');
    expect(clear).toHaveBeenCalledWith('old');
    expect(await auth.getAccessToken()).toBe('new');
  });
});

describe('signInWithGoogleOnAndroid', () => {
  test('shows the account sheet and returns the token', async () => {
    const authorize = vi.fn(async () => ({ accessToken: 'tok' }));
    expect(await signInWithGoogleOnAndroid(authorize)).toBe('tok');
    expect(authorize).toHaveBeenCalledWith(ANDROID_DRIVE_SCOPES, true);
  });

  test('a cancelled sheet is an error', async () => {
    await expect(
      signInWithGoogleOnAndroid(vi.fn(async () => ({ cancelled: true }))),
    ).rejects.toThrow(/cancelled/);
  });
});
