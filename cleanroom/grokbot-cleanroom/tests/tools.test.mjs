import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import { ToolRegistry } from '../src/tools.mjs';
import { temporaryDirectory, testConfig } from './helpers.mjs';

test('consequential local and browser tools require approval by default', async (t) => {
  const cwd = await temporaryDirectory('grokbot-tools-');
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const config = testConfig(cwd);
  const tools = new ToolRegistry({ config, store: {}, browser: null, logger: null });
  const context = { trigger: 'user' };

  assert.equal(await tools.requiresApproval('run_command', { command: 'pwd' }, context), true);
  assert.equal(await tools.requiresApproval('browser_click', { selector: 'button' }, context), true);
  assert.equal(await tools.requiresApproval('browser_type', { selector: 'input', text: 'draft', submit: false }, context), false);
  assert.equal(await tools.requiresApproval('browser_type', { selector: 'input', text: 'send', submit: true }, context), true);
  assert.equal(await tools.requiresApproval('read_file', { path: 'notes.md' }, context), false);
});
