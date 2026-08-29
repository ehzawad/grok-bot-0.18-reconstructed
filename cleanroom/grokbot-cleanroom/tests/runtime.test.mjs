import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createApplication } from '../src/server.mjs';
import { temporaryDirectory, testConfig, waitFor } from './helpers.mjs';

test('agent runtime completes a function-calling tool loop', async (t) => {
  const root = await temporaryDirectory();
  const app = await createApplication({ config: testConfig(root), startScheduler: false });
  t.after(() => app.stop());
  const bot = app.store.snapshot().bots[0];
  const run = await app.runtime.sendMessage({ botId: bot.id, content: '__TEST_TOOL_LOOP__' });
  const completed = await waitFor(() => {
    const current = app.runtime.getRun(run.id);
    return current?.status === 'completed' ? current : null;
  });
  assert.equal(completed.steps, 2);
  const file = await fs.readFile(path.join(app.config.computerDir, 'bots', bot.id, 'hello.txt'), 'utf8');
  assert.match(file, /clean-room agent runtime/);
  const messages = app.store.listMessages('bot', bot.id);
  assert.match(messages.at(-1).content, /Completed the requested tool work/);
});

test('approval-gated shell command pauses and resumes exactly once', async (t) => {
  const root = await temporaryDirectory();
  const app = await createApplication({ config: testConfig(root), startScheduler: false });
  t.after(() => app.stop());
  const bot = app.store.snapshot().bots[0];
  const run = await app.runtime.sendMessage({ botId: bot.id, content: 'Please run a command for the approval test.' });
  const waiting = await waitFor(() => {
    const current = app.runtime.getRun(run.id);
    return current?.status === 'waiting_approval' ? current : null;
  });
  assert(waiting.pendingBatch.calls[0].approvalId);
  const approval = app.store.snapshot().approvals.find((candidate) => candidate.runId === run.id);
  await app.runtime.resolveApproval(approval.id, 'approve');
  const completed = await waitFor(() => app.runtime.getRun(run.id)?.status === 'completed' && app.runtime.getRun(run.id));
  assert.equal(completed.steps, 2);
  assert.equal(app.store.snapshot().approvals.find((candidate) => candidate.id === approval.id).status, 'approved');
});

test('group message is stored once and routed to all group members', async (t) => {
  const root = await temporaryDirectory();
  const app = await createApplication({ config: testConfig(root), startScheduler: false });
  t.after(() => app.stop());
  const group = app.store.snapshot().groups[0];
  const runs = await app.runtime.sendGroupMessage({ groupId: group.id, content: 'Report your role.' });
  assert.equal(runs.length, group.botIds.length);
  await waitFor(() => runs.every((run) => app.runtime.getRun(run.id)?.status === 'completed'));
  const groupMessages = app.store.listMessages('group', group.id);
  assert.equal(groupMessages.filter((message) => message.role === 'user').length, 1);
  assert.equal(groupMessages.filter((message) => message.role === 'assistant').length, group.botIds.length);
});

test('store=false replays local response items through a stateless tool loop', async (t) => {
  const root = await temporaryDirectory();
  const requests = [];
  const providerClient = {
    async createResponse(request) {
      requests.push(structuredClone(request));
      assert.equal(request.previousResponseId, null);
      if (requests.length === 1) {
        return {
          id: 'resp_stateless_1',
          output: [
            { type: 'reasoning', status: 'completed', encrypted_content: 'opaque-test-reasoning' },
            { type: 'function_call', call_id: 'call_stateless_1', name: 'write_file', arguments: JSON.stringify({ path: 'stateless.txt', content: 'persisted locally\n' }) },
          ],
          usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7 },
        };
      }
      assert(request.input.some((item) => item.type === 'function_call'));
      assert(request.input.some((item) => item.type === 'function_call_output'));
      return {
        id: 'resp_stateless_2',
        output_text: 'Stateless tool loop completed.',
        output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Stateless tool loop completed.' }] }],
        usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
      };
    },
  };
  const app = await createApplication({
    config: testConfig(root, { GROKBOT_STORE_RESPONSES: 'false' }),
    providerClient,
    startScheduler: false,
  });
  t.after(() => app.stop());
  const bot = app.store.snapshot().bots[0];
  const run = await app.runtime.sendMessage({ botId: bot.id, content: 'Exercise the stateless tool loop.' });
  const completed = await waitFor(() => app.runtime.getRun(run.id)?.status === 'completed' && app.runtime.getRun(run.id));
  assert.equal(completed.steps, 2);
  assert.equal(requests.length, 2);
  assert.equal(app.store.snapshot().bots.find((item) => item.id === bot.id).previousResponseId, null);
  assert.equal(await fs.readFile(path.join(app.config.computerDir, 'bots', bot.id, 'stateless.txt'), 'utf8'), 'persisted locally\n');
});
