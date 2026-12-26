import { McpServer } from '@modelcontextprotocol/server';
import { appendToGoogleDoc } from './docs.js';
import { sendEmail } from './gmail.js';
import { appendDocInputSchema, sendEmailInputSchema } from './validation.js';

export const SERVER_NAME = 'google-workspace-mcp';
export const SERVER_VERSION = '1.0.0';

/**
 * Register the two public MCP tools on an existing server instance.
 * Used by both the local stdio entry and the Vercel HTTP handler.
 */
export function registerWorkspaceTools(server: McpServer): void {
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
}

/** Shared MCP server factory for local stdio hosts. */
export function createServer(): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });
  registerWorkspaceTools(server);
  return server;
}
