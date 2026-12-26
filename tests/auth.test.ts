import { afterEach, describe, expect, it } from 'vitest';
import {
  getAuthClient,
  getEnvRefreshToken,
  isVercelRuntime,
  loadEnvClientCredentials,
  resetEnvAuthClientForTests,
  shouldPersistGoogleTokens,
  usesEnvGoogleAuth,
} from '../src/auth.js';
import { AppError } from '../src/types.js';

const ENV_KEYS = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REFRESH_TOKEN',
  'VERCEL',
  'VERCEL_ENV',
] as const;

const originalEnv: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) {
  originalEnv[key] = process.env[key];
}

function restoreEnv(): void {
  for (const key of ENV_KEYS) {
    const value = originalEnv[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  resetEnvAuthClientForTests();
}

afterEach(() => {
  restoreEnv();
});

describe('env Google auth detection', () => {
  it('uses env auth only when client id, secret, and refresh token are all set', () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_REFRESH_TOKEN;
    expect(usesEnvGoogleAuth()).toBe(false);

    process.env.GOOGLE_CLIENT_ID = 'client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
    expect(loadEnvClientCredentials()).toEqual({
      client_id: 'client-id',
      client_secret: 'client-secret',
    });
    expect(usesEnvGoogleAuth()).toBe(false);

    process.env.GOOGLE_REFRESH_TOKEN = 'refresh-token';
    expect(getEnvRefreshToken()).toBe('refresh-token');
    expect(usesEnvGoogleAuth()).toBe(true);
  });

  it('does not persist tokens when env auth or Vercel runtime is active', () => {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_REFRESH_TOKEN;
    expect(shouldPersistGoogleTokens()).toBe(true);

    process.env.GOOGLE_CLIENT_ID = 'client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
    process.env.GOOGLE_REFRESH_TOKEN = 'refresh-token';
    expect(shouldPersistGoogleTokens()).toBe(false);

    delete process.env.GOOGLE_REFRESH_TOKEN;
    process.env.VERCEL = '1';
    expect(isVercelRuntime()).toBe(true);
    expect(shouldPersistGoogleTokens()).toBe(false);
  });

  it('fails closed on Vercel when Google env secrets are missing', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_REFRESH_TOKEN;
    process.env.VERCEL = '1';

    await expect(getAuthClient()).rejects.toMatchObject({
      name: 'AppError',
      code: 'AUTH_MISSING',
    } satisfies Partial<AppError>);
  });
});
