#!/usr/bin/env node
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer, SERVER_NAME, SERVER_VERSION } from './server.js';

// Load .env from the project root even when a host spawns us with another cwd.
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
loadEnv({ path: resolve(projectRoot, '.env') });

const handle = serveStdio(createServer);

console.error(`${SERVER_NAME} v${SERVER_VERSION} running on stdio`);

process.on('SIGINT', () => {
  void handle.close().finally(() => process.exit(0));
});

process.on('SIGTERM', () => {
  void handle.close().finally(() => process.exit(0));
});
