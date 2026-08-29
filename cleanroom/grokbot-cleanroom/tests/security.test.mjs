import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isPrivateAddress, sanitizedProcessEnv, WorkspaceGuard } from '../src/security.mjs';
import { temporaryDirectory } from './helpers.mjs';

test('workspace guard rejects lexical traversal and absolute paths', async () => {
  const root = await temporaryDirectory();
  const guard = await new WorkspaceGuard(root).init();
  await assert.rejects(() => guard.resolve('../escape.txt'), /escapes/);
  await assert.rejects(() => guard.resolve('/etc/passwd'), /Absolute/);
  assert.equal(await guard.resolve('notes/file.txt'), path.join(root, 'notes/file.txt'));
});

test('workspace guard rejects symlink escape', async () => {
  const root = await temporaryDirectory();
  const outside = await temporaryDirectory();
  await fs.symlink(outside, path.join(root, 'outside-link'));
  const guard = await new WorkspaceGuard(root).init();
  await assert.rejects(() => guard.resolve('outside-link/stolen.txt'), /symlink outside/);
});

test('private address detection covers common IPv4 and IPv6 ranges', () => {
  for (const address of ['127.0.0.1', '10.2.3.4', '172.20.1.1', '192.168.5.4', '169.254.1.2', '::1', 'fd00::1', 'fe80::1']) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  assert.equal(isPrivateAddress('8.8.8.8'), false);
  assert.equal(isPrivateAddress('2606:4700:4700::1111'), false);
});

test('subprocess environment removes secrets', () => {
  const cleaned = sanitizedProcessEnv({ PATH: '/bin', XAI_API_KEY: 'secret', DATABASE_PASSWORD: 'secret', SAFE_VALUE: 'ok' });
  assert.equal(cleaned.PATH, '/bin');
  assert.equal(cleaned.SAFE_VALUE, 'ok');
  assert.equal(cleaned.XAI_API_KEY, undefined);
  assert.equal(cleaned.DATABASE_PASSWORD, undefined);
});
