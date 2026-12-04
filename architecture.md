# Architecture: google-workspace-mcp

Architecture for the local, two-tool Google Workspace MCP server defined in [`problemStatement.md`](./problemStatement.md).

| Field | Value |
| --- | --- |
| **Runtime** | Node.js 20+ |
| **Language** | TypeScript |
| **Transport** | MCP over stdio |
| **Auth model** | Google OAuth 2.0 (installed/desktop app, single local user) |
| **Public tools** | `send_email`, `append_to_google_doc` |

---

## 1. Goals of this architecture

- Keep the server small, readable, and beginner-friendly.
- Isolate MCP transport concerns from Google API business logic.
- Share one local OAuth credential store across Cursor, Antigravity, and Claude.
- Fail safely: validate early, never invent recipients/docs, never report false success.
- Preserve stdout for MCP JSON-RPC only; send diagnostics to stderr.

---

## 2. System context

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                         Developer's machine                             │
│                                                                         │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐                   │
│  │    Cursor    │  │ Antigravity  │  │ Claude Code/ │                   │
│  │              │  │   IDE/CLI    │  │   Desktop    │                   │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘                   │
│         │                 │                 │                           │
│         │    MCP tool calls / responses (stdio JSON-RPC)                │
│         └─────────────────┼─────────────────┘                           │
│                           v                                             │
│         ┌─────────────────────────────────────┐                         │
│         │   google-workspace-mcp (Node.js)    │                         │
│         │   dist/index.js                     │                         │
│         └───────────────┬─────────────────────┘                         │
│                         │                                               │
│         ┌───────────────┼───────────────────┐                           │
│         │               │                   │                           │
│         v               v                   v                           │
│   local credentials   Gmail API         Docs API                        │
│   + token files       (send only)       (append only)                   │
└─────────────────────────────────────────────────────────────────────────┘
                          │                   │
                          v                   v
                   Google Cloud / Workspace APIs
```

**Important boundaries**

- MCP hosts spawn the server as a child process; they do not embed Google credentials.
- OAuth is configured once for the OS user, then reused by any local host that launches the same binary.
- Write confirmation (email content / doc append) is a host-side responsibility before tool invocation.

---

## 3. Logical components

```text
┌──────────────────────────────────────────────────────────────────┐
│                        MCP Host (Cursor / etc.)                  │
│  NL request → tool selection → user confirmation → tool call     │
└───────────────────────────────┬──────────────────────────────────┘
                                │ stdio
┌───────────────────────────────v──────────────────────────────────┐
│                     src/index.ts (MCP façade)                    │
│  McpServer + serveStdio                                          │
│  Registers tools, maps Zod schemas, returns structured results   │
└───────┬─────────────────────────┬────────────────────┬───────────┘
        │                         │                    │
        v                         v                    v
┌───────────────┐       ┌─────────────────┐   ┌────────────────┐
│ validation.ts │       │    gmail.ts     │   │    docs.ts     │
│ Zod + helpers │       │ MIME + Gmail    │   │ Docs append    │
│ Doc ID parse  │       │ users.messages  │   │ batchUpdate    │
└───────┬───────┘       └────────┬────────┘   └────────┬───────┘
        │                        │                     │
        │                        └──────────┬──────────┘
        │                                   v
        │                          ┌────────────────┐
        └─────────────────────────►│    auth.ts     │
                                   │ load/refresh   │
                                   │ OAuth client   │
                                   └────────┬───────┘
                                            │
                                   ┌────────v───────┐
                                   │ Local secrets  │
                                   │ credentials +  │
                                   │ token JSON     │
                                   └────────────────┘

Separate process (setup only):
scripts/authorize.ts  →  browser OAuth consent  →  write token file
```

### Component responsibilities

| Module | Responsibility | Must not |
| --- | --- | --- |
| `src/index.ts` | Boot MCP server, register exactly two tools, wire handlers, keep stdout clean | Contain Google API details or MIME encoding |
| `src/validation.ts` | Zod schemas, email/header checks, Docs ID/URL extraction, size limits | Call Google APIs |
| `src/auth.ts` | Load OAuth client JSON, load/save tokens, refresh access tokens, build authenticated Google clients | Perform tool business logic |
| `src/gmail.ts` | Build MIME message, call `users.messages.send`, map API errors | Accept arbitrary `from` / invent recipients |
| `src/docs.ts` | Normalize append text, call `documents.batchUpdate` with `insertText` + `endOfSegmentLocation` | Replace, delete, or create documents |
| `scripts/authorize.ts` | One-time interactive browser login; persist refreshable token | Run as part of normal MCP request path |

---

## 4. Runtime process model

### 4.1 One-time authorization process

```text
Developer terminal
      │
      │  npm run auth
      v
scripts/authorize.ts
      │
      ├─ read GOOGLE_OAUTH_CREDENTIALS_PATH
      ├─ open local browser OAuth consent
      ├─ request scopes:
      │     gmail.send
      │     documents
      ├─ receive auth code / tokens
      └─ write GOOGLE_OAUTH_TOKEN_PATH (user-private file)
```

Authorization is **offline / interactive** and separate from the MCP server lifetime. The MCP process never opens a browser during a tool call.

### 4.2 MCP server process

```text
MCP host spawns:
  node /ABSOLUTE/PATH/google-workspace-mcp/dist/index.js

stdio:
  stdin  ← JSON-RPC requests (initialize, tools/list, tools/call)
  stdout → JSON-RPC responses / notifications only
  stderr → diagnostics / errors for humans

Lifecycle:
  1. Load env paths
  2. Construct McpServer
  3. Register send_email + append_to_google_doc
  4. serveStdio(...)
  5. On tool call: validate → auth client → Google API → structured result
```

The same built artifact is registered in every host. Business logic does not branch by client.

---

## 5. Request flows

### 5.1 `send_email`

```text
Host confirms args with user
        │
        v
tools/call send_email { to, subject, body }
        │
        v
validation.ts
  - required nonempty fields
  - single valid email
  - reject CR/LF in to/subject (header injection)
        │
        v
auth.ts → authenticated gmail client (refresh if needed)
        │
        v
gmail.ts
  - build UTF-8 MIME with vetted builder
  - base64url-encode raw payload
  - gmail.users.messages.send({ userId: "me", requestBody: { raw } })
        │
        ├─ success → { success, message, messageId, threadId }
        └─ failure → { success:false, error, message }  (no retry on ambiguous send)
```

**Design notes**

- Sender is always the authorized account (`me`), never a model-supplied `from`.
- Ambiguous failures must not auto-retry (duplicate delivery risk).

### 5.2 `append_to_google_doc`

```text
Host confirms args with user
        │
        v
tools/call append_to_google_doc { documentId, content }
        │
        v
validation.ts
  - nonempty content
  - accept raw ID or docs.google.com/document/d/... URL
  - extract document ID safely
        │
        v
auth.ts → authenticated docs client (refresh if needed)
        │
        v
docs.ts
  - normalize leading newline so append does not glue to prior text
  - documents.batchUpdate insertText + endOfSegmentLocation
  - MVP: first/body tab only
        │
        ├─ success → { success, message, documentId, documentUrl }
        └─ failure → { success:false, error, message }  (no retry on ambiguous append)
```

**Design notes**

- Append is not idempotent: a second call appends again.
- Existing content must never be replaced or cleared.
- `endOfSegmentLocation` inserts before the segment’s final newline; empty vs nonempty docs need explicit tests.

---

## 6. Authentication architecture

```text
┌────────────────────────────┐
│ OAuth Desktop Client JSON  │  ← downloaded from Google Cloud, gitignored
│ GOOGLE_OAUTH_CREDENTIALS_  │
│ PATH                       │
└─────────────┬──────────────┘
              │
              v
┌────────────────────────────┐
│ Token store JSON           │  ← refresh + access tokens, gitignored
│ GOOGLE_OAUTH_TOKEN_PATH    │     restrictive OS permissions
└─────────────┬──────────────┘
              │
              v
┌────────────────────────────┐
│ auth.ts                    │
│  getAuthClient()           │
│   - load credentials       │
│   - load tokens            │
│   - refresh if expired     │
│   - persist new tokens     │
│   - return OAuth2 client   │
└─────────────┬──────────────┘
              │
       ┌──────┴──────┐
       v             v
  gmail({auth})  docs({auth})
```

**Scopes (MVP)**

- `https://www.googleapis.com/auth/gmail.send`
- `https://www.googleapis.com/auth/documents`

**Auth failure modes (return actionable errors)**

| Condition | Expected behavior |
| --- | --- |
| Missing credentials file | Instruct user to create Google Cloud OAuth desktop client + set path |
| Missing/invalid token | Instruct user to run `npm run auth` |
| Expired access token + valid refresh | Refresh silently and continue |
| Revoked refresh / missing scopes | Human-readable reauthorization error |
| Workspace policy blocks OAuth | Stop and report; do not circumvent |

No service-account impersonation in MVP.

---

## 7. Data and I/O contracts

### 7.1 Configuration (env)

| Variable | Purpose |
| --- | --- |
| `GOOGLE_OAUTH_CREDENTIALS_PATH` | Absolute path to OAuth client JSON |
| `GOOGLE_OAUTH_TOKEN_PATH` | Absolute path to persisted user token JSON |

Only path placeholders belong in `.env.example`. Real `.env`, credentials, and tokens stay out of version control.

### 7.2 Tool I/O shapes

**`send_email` input**

```ts
{ to: string; subject: string; body: string }
```

**`send_email` output**

```ts
| { success: true; message: string; messageId: string; threadId: string }
| { success: false; error: string; message: string }
```

**`append_to_google_doc` input**

```ts
{ documentId: string; content: string } // ID or Docs URL
```

**`append_to_google_doc` output**

```ts
| { success: true; message: string; documentId: string; documentUrl: string }
| { success: false; error: string; message: string }
```

### 7.3 Logging contract

| Stream | Allowed content |
| --- | --- |
| stdout | MCP JSON-RPC only |
| stderr | Non-sensitive diagnostics |
| Never logged | Tokens, auth codes, full email bodies, sensitive doc text |

---

## 8. Error handling strategy

```text
                    ┌────────────────────┐
                    │   Tool invoked     │
                    └─────────┬──────────┘
                              v
                    ┌────────────────────┐
                    │ Input validation   │──fail──► VALIDATION_ERROR
                    └─────────┬──────────┘
                              v
                    ┌────────────────────┐
                    │ Auth / token load  │──fail──► AUTH_* / REAUTH_REQUIRED
                    └─────────┬──────────┘
                              v
                    ┌────────────────────┐
                    │ Google API call    │
                    └─────────┬──────────┘
                              │
        ┌───────────┬─────────┼─────────┬──────────┐
        v           v         v         v          v
      401         403       404       429        5xx
   refresh or   permission  not       rate      upstream
   reauth err   denied      found     limit     failure
```

Rules:

1. Validate before any network call.
2. Map Google errors to stable `error` codes + human `message`.
3. Retry only when safe (e.g., token refresh). Do **not** auto-retry ambiguous write operations.
4. Never set `success: true` unless the Google write is confirmed.

Suggested error code families: `VALIDATION_ERROR`, `AUTH_MISSING`, `AUTH_EXPIRED`, `REAUTH_REQUIRED`, `GMAIL_PERMISSION_DENIED`, `DOCS_PERMISSION_DENIED`, `DOCS_NOT_FOUND`, `RATE_LIMITED`, `GOOGLE_API_ERROR`, `UNKNOWN_ERROR`.

---

## 9. Security architecture

| Concern | Approach |
| --- | --- |
| Write actions | Tools are explicit; host must confirm args before invocation |
| Prompt injection | Server only acts on direct tool calls with validated args; never follows instructions from email/doc content |
| Credential storage | Local files outside git; restrictive permissions on token file |
| Header injection | Reject CR/LF in email headers; use MIME builder, not string concat |
| Least privilege | MVP scopes limited to Gmail send + Docs edit |
| Transport | Local stdio only; no HTTP listener in MVP |
| Multi-tenancy | Single OS user; no shared cloud store |

---

## 10. Project structure mapping

```text
google-workspace-mcp/
├── src/
│   ├── index.ts          # MCP façade / tool registration / stdio entry
│   ├── auth.ts           # OAuth client + token persistence/refresh
│   ├── gmail.ts          # send_email implementation
│   ├── docs.ts           # append_to_google_doc implementation
│   └── validation.ts     # schemas + Doc ID extraction
├── scripts/
│   └── authorize.ts      # interactive OAuth bootstrap
├── tests/
│   ├── gmail.test.ts     # mocked Gmail send + validation cases
│   └── docs.test.ts      # mocked Docs append + URL parsing cases
├── .env.example
├── .gitignore
├── package.json          # auth / build / start / test scripts
├── tsconfig.json
├── README.md
├── problemStatement.md
└── architecture.md
```

### Dependency layering (allowed imports)

```text
index.ts  → validation, auth, gmail, docs
gmail.ts  → validation (types/helpers), auth
docs.ts   → validation, auth
auth.ts   → (env/fs/googleapis only)
validation.ts → (zod/pure helpers only; no auth/googleapis)
authorize.ts → auth helpers / googleapis OAuth flow
```

Avoid circular imports. Keep Google SDK usage inside `auth`, `gmail`, `docs`, and `authorize`.

---

## 11. Technology choices (architecture rationale)

| Layer | Choice | Architectural reason |
| --- | --- | --- |
| MCP SDK v2 | `@modelcontextprotocol/server` (`McpServer`, `serveStdio`) | Stable official local-server surface |
| Validation | Zod | Single source of truth for tool schemas advertised to hosts |
| Google client | `googleapis` | Official Gmail + Docs clients with shared OAuth2 client |
| OAuth bootstrap | Desktop OAuth (+ optional `@google-cloud/local-auth`) | One local user, browser consent, refreshable tokens |
| Email | Standards-compliant MIME builder | Correct UTF-8 + injection resistance |
| Tests | Node test runner or Vitest + mocked Google clients | Fast CI without real sends/appends |

---

## 12. Client integration architecture

All hosts launch the **same** server binary:

```text
command: node
args:    [/ABSOLUTE/PATH/google-workspace-mcp/dist/index.js]
```

| Host | Config location |
| --- | --- |
| Cursor | `.cursor/mcp.json` or `~/.cursor/mcp.json` |
| Antigravity | `.agents/mcp_config.json` or `~/.gemini/config/mcp_config.json` |
| Claude Code | `claude mcp add ...` |
| Claude Desktop | `claude_desktop_config.json` |

Credentials stay in the server process environment / local files—not duplicated per host config.

Discovery contract: `tools/list` returns only `send_email` and `append_to_google_doc` with their input schemas.

---

## 13. Testing architecture

```text
                    ┌─────────────────────┐
                    │   Unit / component  │
                    │   (mocked googleapis)│
                    └──────────┬──────────┘
                               │
         ┌─────────────────────┼─────────────────────┐
         v                     v                     v
   validation.ts          gmail.ts               docs.ts
   ID extraction          MIME + send once       batchUpdate once
   injection reject       auth error mapping     append-only behavior

                    ┌─────────────────────┐
                    │ Manual / Inspector  │
                    └──────────┬──────────┘
                               │
                               v
                    real OAuth + test mailbox/doc
                    + one host (Cursor/Antigravity/Claude)
```

Critical assertions:

- Exactly one Google write call on valid input.
- Invalid input never reaches Google.
- stdout remains MCP-only.
- Append preserves prior content; second append duplicates intentionally.

---

## 14. Build and deployment topology (local only)

```text
Source (TypeScript)
        │  npm run build
        v
dist/index.js  ──spawned by──► MCP hosts
scripts authorize (tsx/node) ──run by──► developer for setup

No cloud deploy, no HTTP MCP transport, no database in MVP.
```

---

## 15. Extension points (post-MVP, not in initial build)

Keep these seams available without implementing them now:

| Extension | Likely touch point |
| --- | --- |
| `tabId` for multi-tab Docs | `docs.ts` + validation schema |
| Narrower Docs scope (`drive.file`) | `auth.ts` scopes + authorize UX |
| HTML / attachments / CC | `gmail.ts` MIME builder (new fields) |
| HTTP transport | new entrypoint beside stdio `index.ts` |
| Additional tools | register in `index.ts` only after MVP acceptance |

Do not add these before the two-tool MVP is complete.

---

## 16. Implementation order (architecture-aligned)

1. Scaffold package + TypeScript + scripts.
2. `auth.ts` + `scripts/authorize.ts` (token persistence/refresh).
3. `validation.ts` + `gmail.ts` + mocked tests.
4. `docs.ts` + mocked tests.
5. `index.ts` tool registration + stdio serve.
6. Inspector verification.
7. README + host configs.
8. End-to-end Google checks with test email/doc.

---

## 17. Non-goals (architectural exclusions)

- Multi-user credential stores
- Hosted / shared MCP endpoint
- Browser automation against Gmail/Docs UI
- Read/search/list tools
- Document creation or rich editing
- Background schedulers or bulk senders

---

This architecture is the structural blueprint for implementing [`problemStatement.md`](./problemStatement.md): one local stdio MCP server, two write tools, shared OAuth, and client-agnostic business logic.
