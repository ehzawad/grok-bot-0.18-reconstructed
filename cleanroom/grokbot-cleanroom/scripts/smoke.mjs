import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApplication } from '../src/server.mjs';
import { loadConfig } from '../src/config.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'grokbot-smoke-'));
const loaded = loadConfig({
  cwd: root,
  env: {
    GROKBOT_PROVIDER: 'mock',
    GROKBOT_HOST: '127.0.0.1',
    GROKBOT_PORT: '0',
    GROKBOT_DATA_DIR: '.data',
    GROKBOT_LOG_LEVEL: 'error',
    GROKBOT_TIME_ZONE: 'UTC',
  },
});
const config = Object.freeze({ ...loaded, publicDir: path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public') });
const app = await createApplication({ config, startScheduler: false });
try {
  const bot = app.store.snapshot().bots[0];
  const run = await app.runtime.sendMessage({ botId: bot.id, content: '__TEST_TOOL_LOOP__' });
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline && app.runtime.getRun(run.id)?.status !== 'completed') {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (app.runtime.getRun(run.id)?.status !== 'completed') throw new Error('Smoke run did not complete.');
  const output = await fs.readFile(path.join(config.computerDir, 'bots', bot.id, 'hello.txt'), 'utf8');
  if (!output.includes('clean-room agent runtime')) throw new Error('Smoke tool output was not written.');
  console.log(JSON.stringify({ ok: true, runId: run.id, outputFile: 'hello.txt' }, null, 2));
} finally {
  await app.stop();
  await fs.rm(root, { recursive: true, force: true });
}
