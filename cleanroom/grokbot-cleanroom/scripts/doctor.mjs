import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { findBrowserExecutable } from '../src/browser.mjs';
import { loadConfig } from '../src/config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const strict = process.argv.includes('--strict');
const mock = process.argv.includes('--mock');
const results = [];

function record(name, status, detail, required = true) {
  results.push({ name, status, detail, required });
}

const major = Number(process.versions.node.split('.')[0]);
record('Node.js', major >= 22 ? 'PASS' : 'FAIL', `v${process.versions.node}; requires 22 or newer`);

let config;
try {
  config = loadConfig({
    cwd: root,
    env: mock ? { ...process.env, GROKBOT_PROVIDER: 'mock' } : process.env,
  });
  record('Configuration', 'PASS', '.env parsed and bind policy accepted');
} catch (error) {
  record('Configuration', 'FAIL', error.message);
}

if (config) {
  const keyReady = config.provider === 'mock' || Boolean(config.apiKey);
  record('Model credentials', keyReady ? 'PASS' : 'FAIL', keyReady ? `${config.provider} provider is configured` : 'XAI_API_KEY is missing');

  try {
    await fs.mkdir(config.dataDir, { recursive: true, mode: 0o700 });
    const probe = path.join(config.dataDir, `.doctor-${process.pid}`);
    await fs.writeFile(probe, 'ok', { mode: 0o600 });
    await fs.rm(probe, { force: true });
    record('Persistent data directory', 'PASS', config.dataDir);
  } catch (error) {
    record('Persistent data directory', 'FAIL', error.message);
  }

  if (config.browserEnabled) {
    const browser = await findBrowserExecutable(config.browserPath);
    record('Browser computer', browser ? 'PASS' : 'WARN', browser || 'Chrome, Chromium, or Edge not found; browser tools will be unavailable', strict);
  } else {
    record('Browser computer', 'WARN', 'Disabled by GROKBOT_BROWSER_ENABLED=false', false);
  }

  const loopback = ['127.0.0.1', '::1', 'localhost'].includes(config.host.toLowerCase());
  const protectedBind = loopback || Boolean(config.accessToken) || config.trustLocalPortForward;
  record('HTTP exposure', protectedBind ? 'PASS' : 'FAIL', loopback ? `Loopback-only bind: ${config.host}:${config.port}` : 'Non-loopback bind is protected by an access token or trusted local port forward');
}

const width = Math.max(...results.map((entry) => entry.name.length));
for (const entry of results) console.log(`${entry.status.padEnd(4)}  ${entry.name.padEnd(width)}  ${entry.detail}`);

const failures = results.filter((entry) => entry.status === 'FAIL' || (strict && entry.required && entry.status === 'WARN'));
if (failures.length) {
  console.error(`\nDoctor found ${failures.length} blocking issue${failures.length === 1 ? '' : 's'}.`);
  process.exitCode = 1;
} else {
  console.log('\nConstellation is ready to start.');
}
