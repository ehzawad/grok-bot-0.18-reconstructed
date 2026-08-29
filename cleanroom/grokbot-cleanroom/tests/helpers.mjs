import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.mjs';

export async function temporaryDirectory(prefix = 'grokbot-test-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export function testConfig(cwd, overrides = {}) {
  const base = loadConfig({
    cwd,
    env: {
      GROKBOT_PROVIDER: 'mock',
      GROKBOT_HOST: '127.0.0.1',
      GROKBOT_PORT: '0',
      GROKBOT_DATA_DIR: '.data',
      GROKBOT_LOG_LEVEL: 'error',
      GROKBOT_REQUIRE_SHELL_APPROVAL: 'true',
      GROKBOT_ALLOW_NETWORK_FETCH: 'false',
      GROKBOT_MAX_AGENT_STEPS: '12',
      GROKBOT_MODEL: 'mock-model',
      GROKBOT_BASE_URL: 'https://api.x.ai/v1',
      GROKBOT_STORE_RESPONSES: 'true',
      GROKBOT_TIME_ZONE: 'UTC',
      ...overrides,
    },
  });
  return Object.freeze({
    ...base,
    publicDir: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public'),
  });
}

export async function waitFor(predicate, { timeoutMs = 5_000, intervalMs = 20, message = 'Timed out waiting for condition.' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(message);
}
