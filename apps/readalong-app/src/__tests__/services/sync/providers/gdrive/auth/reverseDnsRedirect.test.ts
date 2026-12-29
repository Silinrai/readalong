// @vitest-environment node
import { describe, expect, test } from 'vitest';
import {
  deriveReverseDnsRedirectScheme,
  deriveReverseDnsRedirectUri,
  isGoogleOAuthRedirectUrl,
} from '@/services/sync/providers/gdrive/auth/reverseDnsRedirect';

const CLIENT_ID = '123456789-AbCdEf.apps.googleusercontent.com';

describe('reverseDnsRedirect', () => {
  test('derives the scheme by stripping the googleusercontent suffix and lowercasing', () => {
    expect(deriveReverseDnsRedirectScheme(CLIENT_ID)).toBe(
      'com.googleusercontent.apps.123456789-abcdef',
    );
  });

  test('derives the full redirect URI with a single-slash path', () => {
    expect(deriveReverseDnsRedirectUri(CLIENT_ID)).toBe(
      'com.googleusercontent.apps.123456789-abcdef:/oauthredirect',
    );
  });

  test('tolerates a client id that is already just the identifier part', () => {
    expect(deriveReverseDnsRedirectScheme('rawid')).toBe('com.googleusercontent.apps.rawid');
  });

  test('isGoogleOAuthRedirectUrl flags any Google reverse-DNS redirect for the ingress filter', () => {
    expect(
      isGoogleOAuthRedirectUrl('com.googleusercontent.apps.ANY-id:/oauthredirect?code=x'),
    ).toBe(true);
    expect(isGoogleOAuthRedirectUrl(deriveReverseDnsRedirectUri(CLIENT_ID))).toBe(true);
    // Real app/book URLs must pass through to the consumers untouched.
    expect(isGoogleOAuthRedirectUrl('readalong://auth-callback')).toBe(false);
    expect(isGoogleOAuthRedirectUrl('file:///Users/me/book.epub')).toBe(false);
    expect(isGoogleOAuthRedirectUrl('https://web.readalong.invalid/s/abc')).toBe(false);
  });
});
