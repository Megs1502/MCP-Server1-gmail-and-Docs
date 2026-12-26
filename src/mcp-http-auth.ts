import { timingSafeEqual } from 'node:crypto';

function unauthorizedResponse(): Response {
  return new Response(JSON.stringify({ error: 'unauthorized' }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });
}

function safeEqual(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left);
  const rightBuf = Buffer.from(right);
  if (leftBuf.length !== rightBuf.length) {
    return false;
  }
  return timingSafeEqual(leftBuf, rightBuf);
}

/**
 * Extract a Bearer token from an Authorization header.
 * Accepts the scheme case-insensitively, matching RFC 6750.
 */
export function readBearerToken(request: Request): string | undefined {
  const header = request.headers.get('authorization')?.trim() ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1];
}

/**
 * Require MCP_BEARER_TOKEN on every HTTP MCP request.
 * Missing server secret or a missing/invalid client token is unauthorized.
 */
export function authorizeMcpRequest(
  request: Request,
  expectedToken = process.env.MCP_BEARER_TOKEN,
): Response | undefined {
  const expected = expectedToken?.trim();
  const provided = readBearerToken(request);
  if (!expected || !provided || !safeEqual(provided, expected)) {
    return unauthorizedResponse();
  }
  return undefined;
}
