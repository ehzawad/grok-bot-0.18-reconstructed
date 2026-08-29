import fs from 'node:fs';
import path from 'node:path';
import { isLoopbackHost, parseBoolean, parseInteger } from './util.mjs';

function loadDotEnv(filePath, env) {
  if (!fs.existsSync(filePath)) return;
  const source = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 1) continue;
    const key = line.slice(0, separator).trim();
    if (env[key] !== undefined) continue;
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[key] = value.replace(/\\n/g, '\n');
  }
}

export function loadConfig({ cwd = process.cwd(), env = process.env } = {}) {
  loadDotEnv(path.join(cwd, '.env'), env);

  const host = env.GROKBOT_HOST || '127.0.0.1';
  const accessToken = env.GROKBOT_ACCESS_TOKEN || '';
  const trustLocalPortForward = parseBoolean(env.GROKBOT_TRUST_LOCAL_PORT_FORWARD, false);
  if (!isLoopbackHost(host) && !accessToken && !trustLocalPortForward) {
    throw new Error('Refusing a non-loopback bind without GROKBOT_ACCESS_TOKEN. Containers using a localhost-only port forward may set GROKBOT_TRUST_LOCAL_PORT_FORWARD=true.');
  }

  const provider = (env.GROKBOT_PROVIDER || 'xai').toLowerCase();
  const dataDir = path.resolve(cwd, env.GROKBOT_DATA_DIR || '.grokbot');
  const model = env.GROKBOT_MODEL || 'grok-4.6';
  const baseUrl = String(env.GROKBOT_BASE_URL || 'https://api.x.ai/v1').replace(/\/+$/, '');
  const apiKey = env.XAI_API_KEY || '';

  return Object.freeze({
    cwd,
    provider,
    host,
    port: parseInteger(env.GROKBOT_PORT, 3210, { min: 0, max: 65535 }),
    dataDir,
    stateFile: path.join(dataDir, 'state.json'),
    auditFile: path.join(dataDir, 'audit.jsonl'),
    computerDir: path.join(dataDir, 'computer'),
    publicDir: path.resolve(cwd, 'public'),
    model,
    baseUrl,
    apiKey,
    accessToken,
    trustLocalPortForward,
    timeZone: env.GROKBOT_TIME_ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    logLevel: env.GROKBOT_LOG_LEVEL || 'info',
    storeResponses: parseBoolean(env.GROKBOT_STORE_RESPONSES, true),
    reasoningEffort: env.GROKBOT_REASONING_EFFORT || 'high',
    maxAgentSteps: parseInteger(env.GROKBOT_MAX_AGENT_STEPS, 24, { min: 1, max: 100 }),
    requestTimeoutMs: parseInteger(env.GROKBOT_REQUEST_TIMEOUT_MS, 360_000, { min: 5_000, max: 3_600_000 }),
    requireShellApproval: parseBoolean(env.GROKBOT_REQUIRE_SHELL_APPROVAL, true),
    allowNetworkFetch: parseBoolean(env.GROKBOT_ALLOW_NETWORK_FETCH, true),
    enableWebSearch: parseBoolean(env.GROKBOT_ENABLE_WEB_SEARCH, true),
    enableXSearch: parseBoolean(env.GROKBOT_ENABLE_X_SEARCH, false),
    browserEnabled: parseBoolean(env.GROKBOT_BROWSER_ENABLED, true),
    browserPath: env.GROKBOT_BROWSER_PATH || '',
    browserHeadless: parseBoolean(env.GROKBOT_BROWSER_HEADLESS, true),
    requireBrowserClickApproval: parseBoolean(env.GROKBOT_REQUIRE_BROWSER_CLICK_APPROVAL, true),
    requireBrowserSubmitApproval: parseBoolean(env.GROKBOT_REQUIRE_BROWSER_SUBMIT_APPROVAL, true),
    maxToolOutputBytes: parseInteger(env.GROKBOT_MAX_TOOL_OUTPUT_BYTES, 200_000, { min: 4_096, max: 5_000_000 }),
    maxRequestBodyBytes: 1_048_576,
    version: '1.0.0',
  });
}

export function publicConfig(config) {
  return {
    version: config.version,
    provider: config.provider,
    model: config.model,
    baseUrl: config.baseUrl,
    apiConfigured: config.provider === 'mock' || Boolean(config.apiKey),
    host: config.host,
    port: config.port,
    accessProtected: Boolean(config.accessToken),
    trustedLocalPortForward: Boolean(config.trustLocalPortForward),
    timeZone: config.timeZone,
    storeResponses: config.storeResponses,
    shellApprovalRequired: config.requireShellApproval,
    networkFetchEnabled: config.allowNetworkFetch,
    webSearchEnabled: config.enableWebSearch,
    xSearchEnabled: config.enableXSearch,
    browserEnabled: config.browserEnabled,
    browserHeadless: config.browserHeadless,
    browserClickApprovalRequired: config.requireBrowserClickApproval,
    browserSubmitApprovalRequired: config.requireBrowserSubmitApproval,
  };
}
