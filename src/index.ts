#!/usr/bin/env node
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { appendToGoogleDoc } from './docs.js';
import { sendEmail } from './gmail.js';
import { appendDocInputSchema, sendEmailInputSchema } from './validation.js';

// Load .env from the project root even when a host spawns us with another cwd.
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
loadEnv({ path: resolve(projectRoot, '.env') });

const SERVER_NAME = 'google-workspace-mcp';
const SERVER_VERSION = '1.0.0';

function createServer(): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  server.registerTool(
    'send_email',
    {
      title: 'Send Email',
      description:
        'Send one plain-text email from the Google account the user has explicitly authorized via OAuth. ' +
        'Requires host-side user confirmation of recipient, subject, and body before invocation. ' +
        'Does not invent recipients or send outside a direct user-authorized request.',
      inputSchema: sendEmailInputSchema,
    },
    async (args) => {
      const result = await sendEmail(args);
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
        isError: !result.success,
      };
    },
  );

  server.registerTool(
    'append_to_google_doc',
    {
      title: 'Append to Google Doc',
      description:
        'Append plain text to the end of an existing Google Doc body without deleting or replacing existing content. ' +
        'Accepts a document ID or docs.google.com URL. MVP targets the first tab/body segment. ' +
        'Requires host-side user confirmation of the target document and exact text before invocation. ' +
        'A repeat call appends again (not idempotent).',
      inputSchema: appendDocInputSchema,
    },
    async (args) => {
      const result = await appendToGoogleDoc(args);
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
        isError: !result.success,
      };
    },
  );

  return server;
}

const handle = serveStdio(createServer);

console.error(`${SERVER_NAME} v${SERVER_VERSION} running on stdio`);

process.on('SIGINT', () => {
  void handle.close().finally(() => process.exit(0));
});

process.on('SIGTERM', () => {
  void handle.close().finally(() => process.exit(0));
});
