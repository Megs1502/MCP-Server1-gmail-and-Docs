# google-workspace-mcp

[Model Context Protocol](https://modelcontextprotocol.io) server that connects Cursor, Google Antigravity, and Claude to your Google account with exactly two tools:

| Tool | Action |
| --- | --- |
| `send_email` | Send one plain-text email through Gmail |
| `append_to_google_doc` | Append plain text to an existing Google Doc (does not overwrite) |

Both tools are **write actions**. Your MCP host should show the arguments and ask for confirmation before calling them.

Local hosts spawn the stdio server. Remote hosts can call the same tools over HTTPS at `/api/mcp` after a Vercel deploy.

See [`problemStatement.md`](./problemStatement.md), [`architecture.md`](./architecture.md), and [`deployment-plan.md`](./deployment-plan.md) for the full specification.

---

## Prerequisites

- Node.js **20+**
- A Google account you can authorize for Gmail send + Docs edit
- A Google Cloud project with OAuth Desktop credentials

---

## 1. Google Cloud setup

1. Create or choose a [Google Cloud project](https://console.cloud.google.com/).
2. Enable **Gmail API** and **Google Docs API**.
3. Open **Google Auth Platform** (OAuth consent):
   - Configure branding / audience.
   - Add scopes:
     - `https://www.googleapis.com/auth/gmail.send`
     - `https://www.googleapis.com/auth/documents`
   - If the app is **External** and in testing mode, add your Google account as a test user.
4. Create an **OAuth 2.0 Client ID** of type **Desktop app**.
   - Where offered, identify the app as an AI-powered agent.
5. Download the client JSON and store it **outside version control**, for example:

   ```text
   C:\Users\<you>\secrets\google-workspace-mcp-credentials.json
   ```

6. If Google Workspace organizational policy blocks OAuth or third-party agent access, stop and resolve that with your admin — do not circumvent it.

---

## 2. Install and configure

```bash
npm install
cp .env.example .env
```

Edit `.env` with **absolute** paths:

```env
GOOGLE_OAUTH_CREDENTIALS_PATH=/ABSOLUTE/PATH/TO/credentials.json
GOOGLE_OAUTH_TOKEN_PATH=/ABSOLUTE/USER-PRIVATE/PATH/google-workspace-mcp-token.json
```

Windows example:

```env
GOOGLE_OAUTH_CREDENTIALS_PATH=C:\Users\you\secrets\google-workspace-mcp-credentials.json
GOOGLE_OAUTH_TOKEN_PATH=C:\Users\you\secrets\google-workspace-mcp-token.json
```

Never commit `.env`, the credentials JSON, or the token file.

---

## 3. Authorize once

Run in an interactive terminal (opens a browser):

```bash
npm run auth
```

Sign in and grant **Gmail send** and **Docs** access. A refreshable token is written to `GOOGLE_OAUTH_TOKEN_PATH`.

If Google does not return a refresh token (common when re-authorizing the same client), revoke the app at [Google Account permissions](https://myaccount.google.com/permissions) and run `npm run auth` again.

---

## 4. Build and run

```bash
npm run build
npm start
```

`npm start` waits on stdio for an MCP host. For development without building:

```bash
npm run dev
```

Logs go to **stderr** only. **stdout** is reserved for MCP JSON-RPC.

### Scripts

| Script | Purpose |
| --- | --- |
| `npm run auth` | Interactive OAuth login |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run `dist/index.js` over stdio |
| `npm run dev` | Run TypeScript entry with `tsx` |
| `npm test` | Mocked unit tests |
| `npm run typecheck` | Typecheck `src/` and `api/` |

---

## 5. Register with MCP hosts

Replace `/ABSOLUTE/PATH/google-workspace-mcp` with this project’s absolute path. Point every host at the **same** built server:

```text
node /ABSOLUTE/PATH/google-workspace-mcp/dist/index.js
```

If the process needs env vars, set them in the host’s `env` block or ensure a `.env` file is present in the project (loaded via `dotenv` on startup). Do not put secrets into git-tracked config files.

### Cursor

Project: `.cursor/mcp.json` or global: `~/.cursor/mcp.json`

```json
{
  "mcpServers": {
    "google-workspace": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/google-workspace-mcp/dist/index.js"]
    }
  }
}
```

### Google Antigravity

Workspace: `.agents/mcp_config.json` or global: `~/.gemini/config/mcp_config.json`

```json
{
  "mcpServers": {
    "google-workspace": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/google-workspace-mcp/dist/index.js"]
    }
  }
}
```

In the IDE: **MCP Servers → Manage MCP Servers → View raw config**, then refresh. In the CLI: `/mcp`.

### Claude Code

```bash
claude mcp add google-workspace -- node /ABSOLUTE/PATH/google-workspace-mcp/dist/index.js
```

Inspect with `/mcp`.

### Claude Desktop

Add under `mcpServers` in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "google-workspace": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/google-workspace-mcp/dist/index.js"]
    }
  }
}
```

### Remote Cursor config (Vercel)

After deploying, point Cursor at the HTTPS endpoint and send the bearer token from the user environment. Do not commit the token.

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

Keep the local stdio config for offline use. Do not point both at the same Google account unless you intend two independent servers.

### MCP Inspector (manual test)

```bash
npx @modelcontextprotocol/inspector node /ABSOLUTE/PATH/google-workspace-mcp/dist/index.js
```

Confirm both `send_email` and `append_to_google_doc` appear under Tools.

---

## Tools

### `send_email`

```json
{
  "to": "alex@example.com",
  "subject": "Project update",
  "body": "Hi Alex, the first milestone is complete."
}
```

Success returns `messageId` and `threadId`. The sender is always the authorized account (`me`).

### `append_to_google_doc`

```json
{
  "documentId": "DOCUMENT_ID_OR_GOOGLE_DOC_URL",
  "content": "Weekly update\nCompleted the first milestone."
}
```

Appends to the document **body / first tab** (MVP). Existing content is preserved. A second call appends again (not idempotent).

---

## Security notes

- Confirm recipient/subject/body or document + text in the host before invoking tools.
- Tokens and credentials stay on disk locally, or in Vercel environment variables for the remote server; never log them.
- The public `/api/mcp` URL requires `Authorization: Bearer <MCP_BEARER_TOKEN>` before any Gmail or Docs write.
- Email headers are validated against CR/LF injection; MIME is built with Nodemailer.
- Ambiguous Gmail/Docs write failures are **not** auto-retried (duplicate risk).

---

## Project layout

```text
src/
  index.ts          MCP stdio entry
  server.ts         Shared McpServer factory + tool registration
  auth.ts           OAuth load / refresh / Google clients (files or env)
  mcp-http-auth.ts  Bearer check for the HTTP endpoint
  gmail.ts          send_email
  docs.ts           append_to_google_doc
  validation.ts     Zod schemas + Doc ID extraction
  errors.ts         Google API → structured failures
  types.ts          Shared result types
api/
  mcp.ts            Vercel Streamable HTTP entry (`/api/mcp`)
scripts/
  authorize.ts      npm run auth
tests/              Vitest + mocked Google clients
```

---

## Deploy on Vercel

Phase 1 hosts the same two tools at `https://<project>.vercel.app/api/mcp`. Google login still happens locally; Vercel only refreshes the stored refresh token.

### Environment variables

Set these in Vercel → Project → Settings → Environment Variables. Use placeholders only in git.

| Variable | Purpose |
| --- | --- |
| `GOOGLE_CLIENT_ID` | OAuth client id |
| `GOOGLE_CLIENT_SECRET` | OAuth client secret |
| `GOOGLE_REFRESH_TOKEN` | Refresh token from local `npm run auth` |
| `MCP_BEARER_TOKEN` | Shared secret MCP hosts must send |

Local file paths (`GOOGLE_OAUTH_CREDENTIALS_PATH`, `GOOGLE_OAUTH_TOKEN_PATH`) stay for stdio. Do not rely on them on Vercel.

Copy the client id/secret from the Desktop credentials JSON and `refresh_token` from the token file created by `npm run auth`. Generate `MCP_BEARER_TOKEN` as a long random string (32+ bytes).

### Deploy steps

1. Use the Phase 1 code in this repo: shared server factory, `/api/mcp`, env Google auth, and bearer protection.
2. `npm test`
3. Link the project (`vercel link`) and set the four secrets above for Production (and Preview separately if used).
4. Confirm auth is required **before** the first production deploy.
5. `vercel deploy --prod`
6. Verify `tools/list` over HTTP, a real test send/append, and `401` without a valid bearer token.

This project is a Vercel Function, not a static site. `vercel.json` typechecks the code and uses `public/` as the output directory so Vercel does not look for a missing frontend build.

Preview deployments should not use the production Google refresh token.

If Deployment Protection is on, MCP clients must send `x-vercel-protection-bypass` or Protection must allow the MCP host.

Full rollout notes: [`deployment-plan.md`](./deployment-plan.md).

---

## License

MIT
