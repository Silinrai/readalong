/**
 * Android {@link DriveAuth}: tokens come from Google Play services (the
 * system account sheet), not from a browser sign-in. Google blocks browser
 * sign-in that returns to an Android app through a custom link, so the
 * Android build signs in natively. Play services keeps the grant and returns
 * a fresh token on each call, so nothing is stored here but a short cache.
 */
import { FileSyncError } from '@/services/sync/file/provider';
import { googleAuthorize, googleClearToken } from '@/utils/bridge';
import type { DriveAuth, FetchFn } from './GoogleDriveProvider';
import { resolveGoogleAccountLabel } from './googleDriveAuth';

/** drive.file: write the app's own sync files. drive.readonly: read the
 *  user's own folders (the PC's "Audiobook Inbox"). */
export const ANDROID_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
];

/** Google access tokens last an hour; ask again well before that. */
const TOKEN_REUSE_MS = 45 * 60 * 1000;

type Authorize = typeof googleAuthorize;
type ClearToken = typeof googleClearToken;

export class AndroidDriveAuth implements DriveAuth {
  private token: string | null = null;
  private fetchedAt = 0;
  private inFlight: Promise<string> | null = null;

  constructor(
    private readonly fetchFn: FetchFn,
    private readonly authorize: Authorize = googleAuthorize,
    private readonly clearToken: ClearToken = googleClearToken,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async getAccessToken(): Promise<string> {
    if (this.token && this.now() - this.fetchedAt < TOKEN_REUSE_MS) return this.token;
    this.inFlight ??= this.fetchToken().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async fetchToken(): Promise<string> {
    const res = await this.authorize(ANDROID_DRIVE_SCOPES, false);
    if (!res.accessToken) {
      throw new FileSyncError(
        'Google Drive needs you to sign in again; reconnect in Settings',
        'AUTH_FAILED',
      );
    }
    this.token = res.accessToken;
    this.fetchedAt = this.now();
    return res.accessToken;
  }

  /** Drive rejected `token` (401): forget it here and in Play services. */
  async invalidate(token: string): Promise<void> {
    if (this.token === token) this.token = null;
    await this.clearToken(token).catch(() => {});
  }

  async accountLabel(): Promise<string | null> {
    return resolveGoogleAccountLabel(await this.getAccessToken(), this.fetchFn);
  }
}

/** Show Google's account sheet; resolves once the user has signed in. */
export const signInWithGoogleOnAndroid = async (authorize: Authorize = googleAuthorize) => {
  const res = await authorize(ANDROID_DRIVE_SCOPES, true);
  if (res.cancelled) throw new Error('Sign-in was cancelled');
  if (!res.accessToken) throw new Error('Google did not grant access to Drive');
  return res.accessToken;
};
