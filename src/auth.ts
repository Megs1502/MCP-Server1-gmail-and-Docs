import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { google } from 'googleapis';
import type { Auth } from 'googleapis';
import { AppError } from './types.js';

export const SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/documents',
] as const;

type InstalledCredentials = {
  client_id: string;
  client_secret: string;
  redirect_uris?: string[];
};

type CredentialsFile = {
  installed?: InstalledCredentials;
  web?: InstalledCredentials;
};

export function getCredentialsPath(): string {
  const path = process.env.GOOGLE_OAUTH_CREDENTIALS_PATH?.trim();
  if (!path) {
    throw new AppError(
      'AUTH_MISSING',
      'GOOGLE_OAUTH_CREDENTIALS_PATH is not set. Copy .env.example to .env and point it at your OAuth Desktop client JSON.',
    );
  }
  return path;
}

export function getTokenPath(): string {
  const path = process.env.GOOGLE_OAUTH_TOKEN_PATH?.trim();
  if (!path) {
    throw new AppError(
      'AUTH_MISSING',
      'GOOGLE_OAUTH_TOKEN_PATH is not set. Copy .env.example to .env and choose a user-private token file path.',
    );
  }
  return path;
}

export function loadClientCredentials(): InstalledCredentials {
  const credentialsPath = getCredentialsPath();
  if (!existsSync(credentialsPath)) {
    throw new AppError(
      'AUTH_MISSING',
      `OAuth credentials file not found at ${credentialsPath}. Download a Desktop OAuth client JSON from Google Cloud Console and update GOOGLE_OAUTH_CREDENTIALS_PATH.`,
    );
  }

  let parsed: CredentialsFile;
  try {
    parsed = JSON.parse(readFileSync(credentialsPath, 'utf8')) as CredentialsFile;
  } catch {
    throw new AppError(
      'AUTH_MISSING',
      `Could not parse OAuth credentials JSON at ${credentialsPath}.`,
    );
  }

  const installed = parsed.installed ?? parsed.web;
  if (!installed?.client_id || !installed?.client_secret) {
    throw new AppError(
      'AUTH_MISSING',
      'OAuth credentials JSON must contain an "installed" (or "web") object with client_id and client_secret.',
    );
  }

  return installed;
}

export function createOAuth2Client(
  credentials: InstalledCredentials = loadClientCredentials(),
): Auth.OAuth2Client {
  const redirectUri = credentials.redirect_uris?.[0] ?? 'http://127.0.0.1:3000/oauth2callback';
  return new google.auth.OAuth2(credentials.client_id, credentials.client_secret, redirectUri);
}

export function saveToken(tokens: Auth.Credentials, tokenPath = getTokenPath()): void {
  const dir = dirname(tokenPath);
  mkdirSync(dir, { recursive: true });
  writeFileSync(tokenPath, JSON.stringify(tokens, null, 2), { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(tokenPath, 0o600);
  } catch {
    // Best-effort on platforms that ignore POSIX modes (e.g. Windows).
  }
}

export function loadSavedToken(tokenPath = getTokenPath()): Auth.Credentials | null {
  if (!existsSync(tokenPath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(tokenPath, 'utf8')) as Auth.Credentials;
  } catch {
    throw new AppError(
      'AUTH_MISSING',
      `Token file at ${tokenPath} is unreadable or invalid JSON. Delete it and run npm run auth again.`,
    );
  }
}

/**
 * Returns an authenticated OAuth2 client, refreshing the access token when possible.
 */
export async function getAuthClient(): Promise<Auth.OAuth2Client> {
  const client = createOAuth2Client();
  const tokenPath = getTokenPath();
  const tokens = loadSavedToken(tokenPath);

  if (!tokens?.refresh_token && !tokens?.access_token) {
    throw new AppError(
      'REAUTH_REQUIRED',
      `No OAuth token found at ${tokenPath}. Run \`npm run auth\` in an interactive terminal, sign in, and grant Gmail-send and Docs access.`,
    );
  }

  client.setCredentials(tokens);

  client.on('tokens', (fresh) => {
    try {
      const merged = { ...loadSavedToken(tokenPath), ...fresh };
      saveToken(merged, tokenPath);
    } catch (err) {
      console.error('Failed to persist refreshed Google tokens:', err);
    }
  });

  // Force a refresh when only a refresh_token is present or access token looks expired.
  const expiry = tokens.expiry_date ?? 0;
  const expired = expiry !== 0 && Date.now() >= expiry - 60_000;
  if (expired || (!tokens.access_token && tokens.refresh_token)) {
    try {
      const { credentials } = await client.refreshAccessToken();
      client.setCredentials(credentials);
      saveToken({ ...tokens, ...credentials }, tokenPath);
    } catch {
      throw new AppError(
        'REAUTH_REQUIRED',
        'Google access token refresh failed. The refresh token may be revoked or scopes may be missing. Run `npm run auth` again.',
      );
    }
  }

  return client;
}

export function getGmailClient(auth: Auth.OAuth2Client) {
  return google.gmail({ version: 'v1', auth });
}

export function getDocsClient(auth: Auth.OAuth2Client) {
  return google.docs({ version: 'v1', auth });
}
