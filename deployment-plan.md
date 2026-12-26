# Deployment Plan: google-workspace-mcp on Vercel

Plan for hosting this MCP server on Vercel so Cursor, Claude, and other hosts can call `send_email` and `append_to_google_doc` over HTTPS.

Related docs: [`problemStatement.md`](./problemStatement.md), [`architecture.md`](./architecture.md), [`README.md`](./README.md).

| Field | Value |
| --- | --- |
| **Current transport** | Local stdio (`serveStdio`) |
| **Target transport** | Streamable HTTP at `/api/mcp` |
| **Runtime** | Vercel Functions (Node.js) |
| **Tools** | Unchanged: `send_email`, `append_to_google_doc` |
| **Recommended shape** | Standalone Vercel Function + `mcp-handler` v2 |
| **Auth target** | Bearer token on MCP requests; Google tokens stored as Vercel env secrets |

---

## 1. Why a plan is required

Vercel cannot run the current server as-is. The published binary is a local child process that speaks MCP on stdin/stdout and reads OAuth files from disk.

| Current local design | Vercel constraint | Required change |
| --- | --- | --- |
| `node dist/index.js` over stdio | Vercel is HTTP-only; hosts connect with a URL | Add Streamable HTTP endpoint |
| `credentials.json` and token file on disk | Serverless functions have no durable local filesystem | Store Google client id/secret + refresh token in env |
| Desktop OAuth (`installed` client, `http://127.0.0.1:3000/oauth2callback`) | Vercel URLs are public HTTPS | Use a **Web** OAuth client if browser login is hosted; Phase 1 can keep desktop auth **locally** and copy the refresh token into Vercel |
| Single OS user, no MCP auth | A public URL can be called by anyone | Require `Authorization: Bearer …` before tools run |
| stdout reserved for JSON-RPC | Functions log normally | Keep secrets out of logs; stdio rule no longer applies on Vercel |

**Decision:** Keep the existing stdio server for local Cursor. Add a parallel HTTP entry for Vercel. Tool logic (`validation`, `gmail`, `docs`, error mapping) stays shared.

---

## 2. Goals and non-goals

### Goals

- Expose the same two tools at `https://<project>.vercel.app/api/mcp`.
- Reuse `src/gmail.ts`, `src/docs.ts`, `src/validation.ts`, and `src/errors.ts`.
- Never commit Google credentials, refresh tokens, or the MCP bearer secret.
- Require MCP-request authentication before any Gmail/Docs write.
- Connect Cursor with a `url` config instead of `command` / `args`.
- Keep local stdio working after the HTTP work lands.

### Non-goals (this deployment)

- Multi-user Google accounts / per-user token database.
- Reading Gmail, searching Drive, creating Docs, or adding more tools.
- Replacing local `npm run auth` in Phase 1.
- Implementing full MCP OAuth 2.1 / Client ID Metadata Documents (Phase 3).
- Long-running jobs; Gmail send and Docs append fit inside a function timeout.

---

## 3. Target architecture

```text
Cursor / Claude / Inspector
        |
        |  Streamable HTTP  POST/GET  /api/mcp
        |  Authorization: Bearer <MCP_BEARER_TOKEN>
        v
┌─────────────────────────────────────────────┐
│  Vercel Function  api/mcp.ts                │
│  mcp-handler createMcpHandler               │
│  withMcpAuth (required: true)               │
│                                             │
│  register send_email + append_to_google_doc │
└───────────────┬─────────────────────────────┘
                │
                ├─ src/validation.ts
                ├─ src/gmail.ts  ──► Gmail API
                ├─ src/docs.ts   ──► Google Docs API
                └─ src/auth.ts   ──► env: client id/secret + refresh token
```

**Local (unchanged):** host spawns `node dist/index.js` → stdio.

**Remote:** host calls the Vercel URL → HTTP.

---

## 4. Recommended stack

| Layer | Choice | Why |
| --- | --- | --- |
| Host | Vercel Functions (no Next.js) | Smallest change; this repo is already a Node/TS MCP, not a web app |
| MCP HTTP adapter | `mcp-handler@2` | Official Vercel adapter; Streamable HTTP; SDK v2; no Redis |
| MCP SDK | existing `@modelcontextprotocol/server` v2 | Same `McpServer` + `registerTool` |
| Protocol | Streamable HTTP | Vercel current default; legacy `/sse` is not required |
| Secrets | Vercel Environment Variables | No disk token file |
| MCP auth (Phase 1) | Static bearer token | Enough for a personal Gmail/Docs write endpoint |
| Google auth (Phase 1) | Refresh token minted locally | Desktop OAuth already works; Vercel only refreshes |

Alternative if a UI is wanted later: Next.js App Router `app/api/mcp/route.ts`. Not required for this two-tool server.

---

## 5. Phased rollout

### Phase 1 — Personal Vercel deploy (recommended first)

Single Google account (the one already authorized locally). Tools write as that account.

1. Extract shared tool registration from `src/index.ts` into `src/server.ts`.
2. Keep `src/index.ts` as the stdio entry (`serveStdio`).
3. Add `api/mcp.ts` as the Vercel HTTP entry.
4. Update `src/auth.ts` to support:
   - **Local:** credentials JSON path + token file (current behavior).
   - **Vercel:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`.
5. Protect `/api/mcp` with `MCP_BEARER_TOKEN`.
6. Deploy, then point Cursor at the URL with the bearer header.
7. Run Inspector + one real send/append against a test mailbox/doc.

### Phase 2 — Hardening

- Vercel WAF / rate limit on `/api/mcp`.
- Deployment Protection on Preview; production stays reachable with the bearer token.
- Optional MCP Observability (`registerMcpOTel`) if tracing cost is acceptable.
- Confirm preview vs production env vars are separate.

### Phase 3 — Multi-user (only if needed later)

- Web OAuth client + hosted `/api/oauth/callback`.
- Per-user token store (Vercel KV / database). Do not write tokens to `/tmp` as the source of truth.
- MCP OAuth (`withMcpAuth` + protected-resource metadata) so Cursor/Claude can sign in per user.
- Out of scope until Phase 1 is stable.

---

## 6. Code changes (implementation checklist)

Implement only after this plan is accepted. Keep the two-tool MVP.

### 6.1 Shared server factory

Create `src/server.ts` exporting `createServer()` with the two `registerTool` calls currently in `src/index.ts`.

`src/index.ts` becomes:

```ts
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer } from './server.js';

serveStdio(createServer);
```

### 6.2 Vercel function

Create `api/mcp.ts`:

```ts
import { createMcpHandler } from 'mcp-handler';
import { createServer } from '../src/server.js';

const mcpHandler = createMcpHandler(() => createServer());

export default {
  async fetch(request: Request): Promise<Response> {
    const expected = process.env.MCP_BEARER_TOKEN;
    const header = request.headers.get('authorization') ?? '';
    if (!expected || header !== `Bearer ${expected}`) {
      return new Response(JSON.stringify({ error: 'unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    }
    return mcpHandler(request);
  },
};
```

Adjust the `mcp-handler` call shape to the installed v2 API (`createMcpHandler` may return a function or `{ fetch }`). Verify against the package types at implementation time.

Wrap with `withMcpAuth({ required: true })` if using `mcp-handler` auth helpers instead of the manual bearer check.

### 6.3 Auth on Vercel

Extend `src/auth.ts`:

- If `GOOGLE_REFRESH_TOKEN` (and client id/secret) are set, build `OAuth2Client` from env and `setCredentials({ refresh_token })`.
- Else fall back to local file paths.
- On refresh, **do not** try to write a token file on Vercel. Keep the refresh token in env; access tokens can live in memory for that invocation.
- Never log tokens, codes, email bodies, or doc text.

### 6.4 Project files to add

```text
api/mcp.ts                 # Vercel Streamable HTTP entry
src/server.ts              # shared McpServer factory
vercel.json                # optional: maxDuration, headers
.env.example               # document new vars (placeholders only)
```

Suggested `vercel.json`:

```json
{
  "functions": {
    "api/mcp.ts": {
      "maxDuration": 30
    }
  }
}
```

30s is enough for Gmail send and Docs append. Raise only if Google latency requires it.

### 6.5 Dependencies

```bash
npm install mcp-handler@2
```

Keep `@modelcontextprotocol/server@2` and `zod@4`. Add `"engines": { "node": ">=20" }` already present; Vercel Functions docs currently assume a current Node LTS.

`package.json` stays `"type": "module"`.

### 6.6 `.gitignore`

Keep ignoring:

- `.env`
- `secrets/`
- `*-token.json`
- `.vercel`

Do not add `secrets/credentials.json` or `secrets/google-workspace-mcp-token.json` to the repo.

---

## 7. Google Cloud changes

### Phase 1 (fastest, matches current setup)

Keep the existing **Desktop** OAuth client.

1. Locally: `npm run auth` (already done).
2. Read `refresh_token` from `secrets/google-workspace-mcp-token.json`.
3. Put client id, client secret, and refresh token into **Vercel env** (not git).
4. Vercel function only refreshes access tokens and calls Gmail/Docs.

No Vercel redirect URI is required for Phase 1.

### Phase 3 (hosted Google login)

Create a **Web application** OAuth client:

| Setting | Value |
| --- | --- |
| Authorized JavaScript origins | `https://<project>.vercel.app` |
| Authorized redirect URIs | `https://<project>.vercel.app/api/oauth/callback` |

Keep scopes:

- `https://www.googleapis.com/auth/gmail.send`
- `https://www.googleapis.com/auth/documents`

If the consent screen is External + Testing, keep the account as a test user.

---

## 8. Environment variables

Set in Vercel → Project → Settings → Environment Variables. Use different values for Production and Preview where possible.

| Variable | Purpose | Secret |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | OAuth client id | yes |
| `GOOGLE_CLIENT_SECRET` | OAuth client secret | yes |
| `GOOGLE_REFRESH_TOKEN` | Long-lived Google refresh token | yes |
| `MCP_BEARER_TOKEN` | Shared secret MCP hosts must send | yes |

Optional / local-only (do **not** rely on these on Vercel):

| Variable | Purpose |
| --- | --- |
| `GOOGLE_OAUTH_CREDENTIALS_PATH` | Local credentials JSON |
| `GOOGLE_OAUTH_TOKEN_PATH` | Local token JSON |

Generate `MCP_BEARER_TOKEN` with a long random string (32+ bytes). Rotate it if it leaks.

Update `.env.example` with **placeholder** names only.

---

## 9. Security requirements for a public URL

These tools send real email and edit real Docs. Treat the Vercel URL as a production write API.

1. **Never deploy unauthenticated.** Vercel’s sample `roll_dice` is public; this server must not be.
2. Require `Authorization: Bearer <MCP_BEARER_TOKEN>` on every `/api/mcp` request.
3. Keep host-side user confirmation: Cursor/Claude should still show recipient/subject/body or doc + text before calling tools.
4. Do not log Google tokens, refresh tokens, bearer token, full email bodies, or document content.
5. Do not auto-retry ambiguous Gmail send or Docs append.
6. Enable rate limiting on `/api/mcp` (Vercel WAF or application check).
7. Production: do not leave Deployment Protection off **and** auth off. If Protection is on, MCP clients must send `x-vercel-protection-bypass` or Protection must allow the MCP host.
8. Refresh-token leak = full Gmail send + Docs edit for that Google account. Rotate by revoking access at [Google Account permissions](https://myaccount.google.com/permissions), running `npm run auth` again, and updating Vercel env.
9. Preview deployments should not use the production Google refresh token.

---

## 10. Deploy procedure

### 10.1 Prerequisites

- Node.js 20+ locally
- Vercel account
- GitHub repo: `https://github.com/Megs1502/MCP-Server1-gmail-and-Docs`
- Working local token in `secrets/google-workspace-mcp-token.json`
- Phase 1 code from section 6 implemented and tests passing

### 10.2 Install Vercel CLI

```powershell
$env:Path = "C:\Program Files\nodejs;" + $env:Path
npm i -g vercel
vercel login
```

### 10.3 Link the project

From `C:\MCP_Server_1`:

```powershell
vercel link
```

Choose the existing GitHub repo or create a Vercel project. Prefer connecting GitHub so pushes to `main` deploy automatically.

### 10.4 Set secrets

```powershell
vercel env add GOOGLE_CLIENT_ID
vercel env add GOOGLE_CLIENT_SECRET
vercel env add GOOGLE_REFRESH_TOKEN
vercel env add MCP_BEARER_TOKEN
```

Repeat for Production and Preview as needed. Values come from:

- `secrets/credentials.json` → `installed.client_id` / `installed.client_secret`
- `secrets/google-workspace-mcp-token.json` → `refresh_token`

### 10.5 Local HTTP smoke test

```powershell
vercel dev --local
```

In another terminal:

```powershell
npx @modelcontextprotocol/inspector@latest --cli http://localhost:3000/api/mcp --transport http --method tools/list
```

Include the bearer header if the Inspector/CLI supports custom headers. Confirm only `send_email` and `append_to_google_doc`.

### 10.6 Deploy

```powershell
vercel deploy
```

Production:

```powershell
vercel deploy --prod
```

First Vercel deploy of a new project goes to production. Confirm auth is on **before** that first production deploy.

### 10.7 Verify production

```text
https://<project>.vercel.app/api/mcp
```

```powershell
npx @modelcontextprotocol/inspector@latest --cli https://<project>.vercel.app/api/mcp --transport http --method tools/list
```

Then:

1. Call `send_email` to an address you own; confirm exactly one message.
2. Append to a test Google Doc; confirm prior content remains.
3. Call without the bearer token; expect `401`.
4. Call with a bad token; expect `401`.

---

## 11. Client configuration after deploy

Replace placeholders. Do not commit the bearer token.

### Cursor

`.cursor/mcp.json` or `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "google-workspace": {
      "url": "https://<project>.vercel.app/api/mcp",
      "headers": {
        "Authorization": "Bearer ${env:MCP_BEARER_TOKEN}"
      }
    }
  }
}
```

Set `MCP_BEARER_TOKEN` in the user environment. Restart Cursor / refresh MCP servers.

Local stdio config can remain for offline use; do not run both against the same Google account without intending two independent servers.

### Claude Code

Use Claude’s remote MCP / connector flow with:

```text
https://<project>.vercel.app/api/mcp
```

and the same `Authorization` header if the client supports custom headers.

### Claude Desktop

If the installed version only supports stdio, keep the local server **or** use a stdio bridge such as `mcp-remote` pointing at the Vercel URL. Prefer native remote URL config when available.

### MCP Inspector

Transport: **HTTP**. URL: `/api/mcp`. Tool calls are `POST`; opening the URL in a browser (`GET`) is not a tool test.

---

## 12. Test plan

| Check | Expected |
| --- | --- |
| `npm test` | Existing mocked unit tests still pass |
| `tools/list` over HTTP locally | Exactly two tools |
| Request without bearer | `401`, no Google API call |
| Valid `send_email` on production | One Gmail send; `messageId` / `threadId` returned |
| Valid Docs URL | ID extracted; content appended; original text kept |
| Invalid input | Validation error; no Google write |
| Revoked refresh token | `REAUTH_REQUIRED`; no false success |
| Logs in Vercel | No tokens, bodies, or doc text |
| Local `npm start` | Stdio server still works |

Manual: connect Cursor to the Vercel URL and invoke both tools after reviewing arguments.

---

## 13. Observability (optional)

After Phase 1 is verified:

1. Use `mcp-handler` 2.4.0+.
2. Register MCP OpenTelemetry once (`registerMcpOTel`).
3. In Vercel project Settings → Tracing, add a sampling rule for `/api/mcp`.
4. Inspect Observability → MCP after a tool call.

Indexed MCP spans can incur tracing charges. Skip this until needed.

---

## 14. Rollback

| Failure | Action |
| --- | --- |
| Bad deploy | Vercel Instant Rollback to previous deployment |
| Leaked bearer or refresh token | Rotate secrets; revoke Google app access; redeploy env |
| Tools send from wrong Google account | Revoke, re-run local `npm run auth` with the intended account, update `GOOGLE_REFRESH_TOKEN` |
| Cursor cannot connect | Check URL includes `/api/mcp`, bearer header, Deployment Protection, and function logs |

Local stdio remains the fallback if Vercel is down.

---

## 15. Risks

| Risk | Mitigation |
| --- | --- |
| Public unauthenticated writes | Bearer required before first prod deploy |
| Refresh token in Vercel dashboard | Limit who can view env; rotate on leak |
| Serverless cold start | Acceptable for occasional tool calls; Fluid compute helps bursts |
| Function timeout | 30s maxDuration; Gmail/Docs are short I/O |
| Token file writes on Vercel | Auth path must skip disk persistence |
| Desktop vs Web OAuth mismatch | Phase 1 keeps desktop auth local; Phase 3 uses Web client + HTTPS redirect |
| Preview using prod Google account | Separate preview env / token |
| Prompt injection via email/doc content | Tools run only on direct host calls; still require user confirmation |

---

## 16. Implementation sequence

1. Add `src/server.ts`; keep stdio `src/index.ts` working.
2. Teach `src/auth.ts` env-based Google credentials.
3. Add `api/mcp.ts` + bearer check.
4. Add `vercel.json`, env placeholders, `.gitignore` for `.vercel`.
5. `npm test` and local `vercel dev` Inspector checks.
6. Set Vercel env secrets.
7. Deploy with auth enabled.
8. Production Inspector + test email + test Doc.
9. Point Cursor at the Vercel URL.
10. Optional: WAF, tracing, then Phase 3 multi-user OAuth.

Do not add extra tools, a dashboard, or multi-user storage before Phase 1 writes work safely.

---

## 17. Acceptance criteria

- [ ] `https://<project>.vercel.app/api/mcp` lists only `send_email` and `append_to_google_doc`.
- [ ] Unauthenticated requests are rejected.
- [ ] A valid send uses the authorized Google account and returns Gmail ids.
- [ ] A valid append preserves existing Doc content.
- [ ] Google client secret, refresh token, and MCP bearer token are only in Vercel env / local gitignored files.
- [ ] Local stdio server still runs with `npm start`.
- [ ] Cursor can invoke both tools via the remote URL after user confirmation.
- [ ] README documents the Vercel URL config and env vars.

---

## 18. References

- [Build an MCP Server on Vercel](https://vercel.com/docs/mcp/build)
- [MCP on Vercel Functions](https://vercel.com/docs/mcp/build/vercel-functions)
- [MCP on Next.js](https://vercel.com/docs/mcp/build/nextjs)
- [`mcp-handler`](https://github.com/vercel-labs/mcp-handler)
- [MCP SDK v2 — Serve over HTTP](https://ts.sdk.modelcontextprotocol.io/v2/serving/http)
- [Cursor MCP](https://cursor.com/docs/mcp)

---

**Next step after this plan:** implement Phase 1 (shared server factory, HTTP function, env-based Google auth, bearer protection), then deploy. This document does not deploy the server by itself.
