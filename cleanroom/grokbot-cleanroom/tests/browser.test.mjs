import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import { BrowserManager, findBrowserExecutable } from '../src/browser.mjs';
import { Logger } from '../src/util.mjs';
import { temporaryDirectory, testConfig } from './helpers.mjs';

test('shared browser computer starts, snapshots a Bot screen, and captures PNG', async (t) => {
  const executable = await findBrowserExecutable();
  if (!executable) return t.skip('No Chrome/Chromium/Edge executable is available.');
  const cwd = await temporaryDirectory('grokbot-browser-');
  const config = testConfig(cwd, {
    GROKBOT_BROWSER_ENABLED: 'true',
    GROKBOT_BROWSER_HEADLESS: 'true',
    GROKBOT_BROWSER_PATH: executable,
  });
  const browser = new BrowserManager({ config, logger: new Logger({ level: 'error' }) });
  t.after(async () => {
    await browser.stop();
    await fs.rm(cwd, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });

  const snapshot = await browser.snapshot('bot-test');
  const page = await browser.currentInfo('bot-test');
  assert.equal(page.active, true);
  assert.equal(page.url, 'about:blank');
  assert.equal(snapshot.readyState, 'complete');
  const image = await browser.screenshot('bot-test');
  assert.equal(image.subarray(1, 4).toString('ascii'), 'PNG');
});
