/**
 * One-time interactive OAuth bootstrap.
 * Opens a browser, waits for consent, and writes a refreshable token file.
 *
 * Usage: npm run auth
 */
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseUrl } from 'node:url';
import { config as loadEnv } from 'dotenv';
import open from './open-url.js';
import {
  SCOPES,
  createOAuth2Client,
  getCredentialsPath,
  getTokenPath,
  loadClientCredentials,
  saveToken,
} from '../src/auth.js';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
loadEnv({ path: resolve(projectRoot, '.env') });

const LOCAL_PORT = Number(process.env.OAUTH_CALLBACK_PORT ?? 3000);
const REDIRECT_PATH = '/oauth2callback';

async function main(): Promise<void> {
  console.error('Google Workspace MCP — OAuth authorization');
  console.error(`Credentials: ${getCredentialsPath()}`);
  console.error(`Token will be saved to: ${getTokenPath()}`);
  console.error(`Scopes:\n  - ${SCOPES.join('\n  - ')}`);

  const credentials = loadClientCredentials();
  // Prefer loopback redirect for installed apps.
  const redirectUri = `http://127.0.0.1:${LOCAL_PORT}${REDIRECT_PATH}`;
  const client = createOAuth2Client({
    ...credentials,
    redirect_uris: [redirectUri],
  });

  const authUrl = client.generateAuthUrl({
    access_type: 'offline',
    // select_account lets you pick the correct Google account; consent forces refresh_token.
    prompt: 'select_account consent',
    scope: [...SCOPES],
  });

  const code = await waitForAuthorizationCode(authUrl, redirectUri);
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) {
    console.error(
      'Warning: Google did not return a refresh_token. If you previously authorized this client, revoke access at https://myaccount.google.com/permissions and run auth again.',
    );
  }

  saveToken(tokens);
  console.error('Authorization successful. Token saved.');
  console.error('You can now build and start the MCP server (`npm run build` / host config).');
}

function waitForAuthorizationCode(authUrl: string, redirectUri: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      try {
        const reqUrl = parseUrl(req.url ?? '', true);
        if (reqUrl.pathname !== REDIRECT_PATH) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }

        const error = reqUrl.query.error;
        if (error) {
          res.writeHead(400, { 'Content-Type': 'text/plain' });
          res.end(`Authorization failed: ${String(error)}`);
          server.close();
          reject(new Error(`OAuth error: ${String(error)}`));
          return;
        }

        const code = reqUrl.query.code;
        if (typeof code !== 'string' || !code) {
          res.writeHead(400, { 'Content-Type': 'text/plain' });
          res.end('Missing authorization code');
          server.close();
          reject(new Error('Missing authorization code in OAuth callback'));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<html><body><h1>Authorization complete</h1><p>You can close this window and return to the terminal.</p></body></html>',
        );
        server.close();
        resolve(code);
      } catch (err) {
        server.close();
        reject(err);
      }
    });

    server.listen(LOCAL_PORT, '127.0.0.1', () => {
      console.error(`Listening for OAuth callback on ${redirectUri}`);
      console.error('Opening browser for Google sign-in…');
      console.error('Choose the Google account that should send mail / edit Docs.');
      console.error(`If the browser does not open, visit:\n${authUrl}`);
      void open(authUrl).catch((err) => {
        console.error(
          'Could not auto-open the browser:',
          err instanceof Error ? err.message : err,
        );
        console.error('Copy the URL above into Chrome/Edge (use an Incognito window if the wrong account opens).');
      });
    });

    server.on('error', reject);
  });
}

main().catch((err) => {
  console.error('Authorization failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
