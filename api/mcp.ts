import { createMcpHandler } from 'mcp-handler';
import { authorizeMcpRequest } from '../src/mcp-http-auth.js';
import { registerWorkspaceTools, SERVER_NAME, SERVER_VERSION } from '../src/server.js';

const mcpHandler = createMcpHandler(
  (server) => {
    registerWorkspaceTools(server);
  },
  {
    serverInfo: {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
  },
);

export default {
  async fetch(request: Request): Promise<Response> {
    const unauthorized = authorizeMcpRequest(request);
    if (unauthorized) {
      return unauthorized;
    }
    return mcpHandler(request);
  },
};
