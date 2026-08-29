import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { StateStore } from '../src/store.mjs';
import { temporaryDirectory } from './helpers.mjs';

function makeStore(root) {
  return new StateStore({
    stateFile: path.join(root, 'state.json'),
    auditFile: path.join(root, 'audit.jsonl'),
    computerDir: path.join(root, 'computer'),
    logger: null,
  });
}

test('state store initializes defaults and persists atomic changes', async () => {
  const root = await temporaryDirectory();
  const first = makeStore(root);
  await first.init();
  assert.equal(first.snapshot().bots.length, 3);
  const bot = await first.createBot({ name: 'Verifier', title: 'Test evidence' });
  await first.addMessage({ role: 'user', content: 'hello', botId: bot.id, conversationType: 'bot', conversationId: bot.id });

  const second = makeStore(root);
  await second.init();
  assert(second.snapshot().bots.some((candidate) => candidate.id === bot.id));
  assert.equal(second.listMessages('bot', bot.id).at(-1).content, 'hello');
});

test('transactions serialize concurrent updates', async () => {
  const root = await temporaryDirectory();
  const store = makeStore(root);
  await store.init();
  await Promise.all(Array.from({ length: 30 }, (_, index) => store.transact((state) => {
    state.skills.push({ id: `s${index}`, name: `Skill ${index}` });
  })));
  assert.equal(store.snapshot().skills.length, 30);
});
