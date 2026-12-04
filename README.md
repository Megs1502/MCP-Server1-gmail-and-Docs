# google-workspace-mcp

Local [Model Context Protocol](https://modelcontextprotocol.io) server that connects Cursor, Google Antigravity, and Claude to your Google account with exactly two tools:

| Tool | Action |
| --- | --- |
| `send_email` | Send one plain-text email through Gmail |
| `append_to_google_doc` | Append plain text to an existing Google Doc (does not overwrite) |

Both tools are **write actions**. Your MCP host should show the arguments and ask for confirmation before calling them.

See [`problemStatement.md`](./problemStatement.md) and [`architecture.md`](./architecture.md) for the full specification.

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
- Tokens and credentials stay on disk locally; never log them.
- Email headers are validated against CR/LF injection; MIME is built with Nodemailer.
- Ambiguous Gmail/Docs write failures are **not** auto-retried (duplicate risk).

---

## Project layout

```text
src/
  index.ts          MCP stdio server + tool registration
  auth.ts           OAuth load / refresh / Google clients
  gmail.ts          send_email
  docs.ts           append_to_google_doc
  validation.ts     Zod schemas + Doc ID extraction
  errors.ts         Google API → structured failures
  types.ts          Shared result types
scripts/
  authorize.ts      npm run auth
tests/              Vitest + mocked Google clients
```

---

## License

MIT
