import { describe, expect, it } from 'vitest';
import { authorizeMcpRequest, readBearerToken } from '../src/mcp-http-auth.js';

function requestWithAuth(header?: string): Request {
  const headers = new Headers();
  if (header !== undefined) {
    headers.set('authorization', header);
  }
  return new Request('https://example.test/api/mcp', { method: 'POST', headers });
}

describe('MCP HTTP bearer auth', () => {
  it('reads a Bearer token from the Authorization header', () => {
    expect(readBearerToken(requestWithAuth('Bearer secret-token'))).toBe('secret-token');
    expect(readBearerToken(requestWithAuth('bearer secret-token'))).toBe('secret-token');
    expect(readBearerToken(requestWithAuth())).toBeUndefined();
  });

  it('rejects requests when the server secret is missing', async () => {
    const denied = authorizeMcpRequest(requestWithAuth('Bearer anything'), '');
    expect(denied).toBeDefined();
    expect(denied?.status).toBe(401);
    await expect(denied?.json()).resolves.toEqual({ error: 'unauthorized' });
  });

  it('rejects missing or invalid bearer tokens', async () => {
    expect(authorizeMcpRequest(requestWithAuth(), 'expected-token')?.status).toBe(401);
    expect(authorizeMcpRequest(requestWithAuth('Bearer wrong-token'), 'expected-token')?.status).toBe(
      401,
    );
  });

  it('allows a matching bearer token', () => {
    expect(authorizeMcpRequest(requestWithAuth('Bearer expected-token'), 'expected-token')).toBeUndefined();
  });
});
