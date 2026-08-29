import test from 'node:test';
import assert from 'node:assert/strict';
import { createApplication } from '../src/server.mjs';
import { temporaryDirectory, testConfig, waitFor } from './helpers.mjs';

test('HTTP API exposes health, Bot creation, messages and run status', async (t) => {
  const root = await temporaryDirectory();
  const app = await createApplication({ config: testConfig(root), startScheduler: false });
  const address = await app.start();
  t.after(() => app.stop());

  const health = await fetch(`${address.url}/api/health`).then((response) => response.json());
  assert.equal(health.ok, true);
  assert.equal(health.config.provider, 'mock');

  const createdResponse = await fetch(`${address.url}/api/bots`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'API Bot' }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();

  const messageResponse = await fetch(`${address.url}/api/bots/${created.bot.id}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: 'hello through HTTP' }),
  });
  assert.equal(messageResponse.status, 202);
  const { run } = await messageResponse.json();
  await waitFor(async () => {
    const body = await fetch(`${address.url}/api/runs/${run.id}`).then((response) => response.json());
    return body.run.status === 'completed';
  });

  const messages = await fetch(`${address.url}/api/bots/${created.bot.id}/messages`).then((response) => response.json());
  assert.equal(messages.messages.length, 2);
});
