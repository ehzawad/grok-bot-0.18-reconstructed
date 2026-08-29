import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assertPublicHttpUrl, sanitizedProcessEnv, WorkspaceGuard } from './security.mjs';
import { id, safeJsonParse, truncateText } from './util.mjs';

const SKIP_DIRECTORIES = new Set(['.git', 'node_modules', '.grokbot', 'dist', 'build', 'coverage']);

function schema(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false };
}

function tool(name, description, parameters) {
  return { type: 'function', name, description, parameters };
}

export const TOOL_DEFINITIONS = [
  tool('read_file', 'Read a UTF-8 text file from this Bot workspace or from shared/. Paths are workspace-relative.', schema({
    path: { type: 'string', description: 'Relative path. Use shared/... for the team-shared directory.' },
    max_bytes: { type: 'integer', minimum: 1, maximum: 1000000, description: 'Maximum bytes to read.' },
  }, ['path'])),
  tool('write_file', 'Create or replace a UTF-8 text file inside this Bot workspace or shared/. Parent directories are created.', schema({
    path: { type: 'string', description: 'Relative path. Use shared/... to hand work to another Bot.' },
    content: { type: 'string' },
    append: { type: 'boolean', default: false },
  }, ['path', 'content'])),
  tool('list_files', 'List files and directories in this Bot workspace or shared/.', schema({
    path: { type: 'string', default: '.' },
    recursive: { type: 'boolean', default: false },
    max_entries: { type: 'integer', minimum: 1, maximum: 2000, default: 200 },
  })),
  tool('search_files', 'Search UTF-8 files for a literal text query inside this Bot workspace or shared/.', schema({
    query: { type: 'string' },
    path: { type: 'string', default: '.' },
    max_results: { type: 'integer', minimum: 1, maximum: 500, default: 50 },
  }, ['query'])),
  tool('run_command', 'Run a shell command in the Bot workspace. This is approval-gated by default, time-bounded, output-capped, and receives a sanitized environment without API keys.', schema({
    command: { type: 'string' },
    cwd: { type: 'string', default: '.' },
    timeout_seconds: { type: 'integer', minimum: 1, maximum: 300, default: 60 },
  }, ['command'])),
  tool('fetch_url', 'Fetch a public HTTP or HTTPS URL with SSRF protection. Private, loopback, link-local, reserved, and credential-bearing URLs are rejected.', schema({
    url: { type: 'string' },
    max_bytes: { type: 'integer', minimum: 1, maximum: 1000000, default: 200000 },
  }, ['url'])),
  tool('browser_open', 'Open a public HTTP or HTTPS page in this Bot screen on the shared persistent browser computer, then return a text-and-controls snapshot.', schema({
    url: { type: 'string' },
  }, ['url'])),
  tool('browser_snapshot', 'Inspect the current browser page as text plus stable CSS selectors for visible links, buttons, and form controls.', schema({
    max_chars: { type: 'integer', minimum: 1000, maximum: 100000, default: 40000 },
  })),
  tool('browser_click', 'Click one visible browser element using a selector returned by browser_snapshot.', schema({
    selector: { type: 'string' },
  }, ['selector'])),
  tool('browser_type', 'Type into a browser input using a selector returned by browser_snapshot. Setting submit=true is approval-gated by default.', schema({
    selector: { type: 'string' },
    text: { type: 'string' },
    submit: { type: 'boolean', default: false },
  }, ['selector', 'text'])),
  tool('browser_back', 'Navigate the current Bot browser screen one step backward.', schema({})),
  tool('browser_screenshot', 'Capture the current Bot browser screen to a PNG file in its private workspace or shared/.', schema({
    path: { type: 'string', description: 'Workspace-relative PNG path.' },
    full_page: { type: 'boolean', default: false },
  }, ['path'])),
  tool('remember', 'Persist a stable fact or preference in this Bot long-term memory.', schema({
    key: { type: 'string' },
    value: { type: 'string' },
  }, ['key', 'value'])),
  tool('recall', 'Read this Bot long-term memory. Omit key to return all entries.', schema({
    key: { type: 'string' },
  })),
  tool('delegate_to_bot', 'Delegate a self-contained task to another named Bot. The target Bot runs independently and posts its result to its conversation.', schema({
    bot_name: { type: 'string' },
    task: { type: 'string' },
    context_file: { type: 'string', description: 'Optional shared/... file containing handoff context.' },
  }, ['bot_name', 'task'])),
  tool('save_skill', 'Save a reusable workflow as a named skill available to all Bots.', schema({
    name: { type: 'string' },
    description: { type: 'string' },
    instructions: { type: 'string' },
    approval_policy: { type: 'string', description: 'State what always requires human approval.' },
  }, ['name', 'instructions'])),
];

async function collectEntries(root, { recursive, maxEntries }) {
  const results = [];
  async function visit(current, prefix = '') {
    if (results.length >= maxEntries) return;
    const entries = await fs.readdir(current, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (results.length >= maxEntries) break;
      if (SKIP_DIRECTORIES.has(entry.name) && entry.isDirectory()) continue;
      const relative = path.posix.join(prefix, entry.name);
      const full = path.join(current, entry.name);
      const stat = await fs.lstat(full);
      results.push({
        path: relative,
        type: entry.isDirectory() ? 'directory' : entry.isSymbolicLink() ? 'symlink' : 'file',
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      });
      if (recursive && entry.isDirectory() && !entry.isSymbolicLink()) await visit(full, relative);
    }
  }
  await visit(root);
  return results;
}

async function searchTextFiles(root, query, maxResults) {
  const lowered = query.toLowerCase();
  const results = [];
  async function visit(current, prefix = '') {
    if (results.length >= maxResults) return;
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (results.length >= maxResults) break;
      if (SKIP_DIRECTORIES.has(entry.name) && entry.isDirectory()) continue;
      const full = path.join(current, entry.name);
      const relative = path.posix.join(prefix, entry.name);
      if (entry.isDirectory()) {
        await visit(full, relative);
        continue;
      }
      if (!entry.isFile()) continue;
      const stat = await fs.stat(full);
      if (stat.size > 2_000_000) continue;
      let text;
      try { text = await fs.readFile(full, 'utf8'); } catch { continue; }
      const lines = text.split(/\r?\n/);
      for (let index = 0; index < lines.length && results.length < maxResults; index += 1) {
        if (lines[index].toLowerCase().includes(lowered)) {
          results.push({ path: relative, line: index + 1, text: truncateText(lines[index].trim(), 500) });
        }
      }
    }
  }
  await visit(root);
  return results;
}

async function executeCommand({ command, cwd, timeoutSeconds, maxOutputBytes }) {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32'
      ? { executable: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', command] }
      : { executable: '/bin/sh', args: ['-lc', command] };
    const child = spawn(shell.executable, shell.args, {
      cwd,
      env: sanitizedProcessEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: false,
    });
    const stdout = [];
    const stderr = [];
    let bytes = 0;
    let truncated = false;
    let timedOut = false;

    const capture = (target) => (chunk) => {
      if (bytes >= maxOutputBytes) {
        truncated = true;
        return;
      }
      const remaining = maxOutputBytes - bytes;
      const slice = chunk.subarray(0, remaining);
      target.push(slice);
      bytes += slice.length;
      if (slice.length < chunk.length) truncated = true;
    };
    child.stdout.on('data', capture(stdout));
    child.stderr.on('data', capture(stderr));

    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 1_000).unref();
    }, timeoutSeconds * 1_000);

    child.on('error', (error) => {
      clearTimeout(timeout);
      resolve({ ok: false, error: error.message, stdout: '', stderr: '', exitCode: null, signal: null, timedOut, truncated });
    });
    child.on('close', (exitCode, signal) => {
      clearTimeout(timeout);
      resolve({
        ok: exitCode === 0 && !timedOut,
        exitCode,
        signal,
        timedOut,
        truncated,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
  });
}

async function fetchPublicUrl(rawUrl, { maxBytes, timeoutMs = 30_000, maxRedirects = 5 }) {
  let current = await assertPublicHttpUrl(rawUrl);
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetch(current, {
        method: 'GET',
        headers: { 'user-agent': 'grokbot-cleanroom/1.0', accept: 'text/*,application/json,application/xml;q=0.9,*/*;q=0.1' },
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`Redirect ${response.status} had no Location header.`);
      current = await assertPublicHttpUrl(new URL(location, current).toString());
      continue;
    }
    const reader = response.body?.getReader();
    const chunks = [];
    let size = 0;
    let truncated = false;
    if (reader) {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const remaining = maxBytes - size;
        if (remaining <= 0) { truncated = true; await reader.cancel(); break; }
        const slice = value.subarray(0, remaining);
        chunks.push(Buffer.from(slice));
        size += slice.length;
        if (slice.length < value.length) { truncated = true; await reader.cancel(); break; }
      }
    }
    const buffer = Buffer.concat(chunks);
    const contentType = response.headers.get('content-type') || '';
    const textLike = /^(text\/|application\/(json|xml|javascript|xhtml\+xml))/i.test(contentType);
    return {
      ok: response.ok,
      status: response.status,
      url: current.toString(),
      contentType,
      truncated,
      body: textLike ? buffer.toString('utf8') : buffer.toString('base64'),
      encoding: textLike ? 'utf8' : 'base64',
    };
  }
  throw new Error(`Too many redirects (>${maxRedirects}).`);
}

export class ToolRegistry {
  constructor({ config, store, browser, logger }) {
    this.config = config;
    this.browser = browser;
    this.store = store;
    this.logger = logger;
    this.guardCache = new Map();
  }

  definitions() {
    const definitions = [...TOOL_DEFINITIONS];
    if (this.config.enableWebSearch) definitions.unshift({ type: 'web_search' });
    if (this.config.enableXSearch) definitions.unshift({ type: 'x_search' });
    return definitions;
  }

  async #workspace(botId, requestedPath = '.', options = {}) {
    const normalized = String(requestedPath ?? '.').replaceAll('\\', '/');
    const shared = normalized === 'shared' || normalized.startsWith('shared/');
    const relative = shared ? normalized.replace(/^shared\/?/, '') || '.' : normalized;
    const root = shared
      ? path.join(this.config.computerDir, 'shared')
      : path.join(this.config.computerDir, 'bots', botId);
    if (!this.guardCache.has(root)) {
      const guard = new WorkspaceGuard(root);
      await guard.init();
      this.guardCache.set(root, guard);
    }
    const absolute = await this.guardCache.get(root).resolve(relative, options);
    return { absolute, root, relative: shared ? path.posix.join('shared', relative) : relative, shared };
  }

  async requiresApproval(name, args, context) {
    if (name === 'run_command') return this.config.requireShellApproval;
    if (name === 'browser_click') return this.config.requireBrowserClickApproval;
    if (name === 'browser_type' && Boolean(args.submit)) return this.config.requireBrowserSubmitApproval;
    if (name === 'write_file' && context?.trigger === 'routine' && String(args.path || '').startsWith('shared/')) return true;
    return false;
  }

  async execute(name, rawArguments, context) {
    const args = typeof rawArguments === 'string' ? safeJsonParse(rawArguments, null) : rawArguments;
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error(`Tool ${name} received invalid JSON arguments.`);
    const startedAt = Date.now();
    let result;
    try {
      switch (name) {
        case 'read_file': {
          const target = await this.#workspace(context.botId, args.path, { mustExist: true });
          const maxBytes = Math.min(Number(args.max_bytes || 200_000), 1_000_000);
          const handle = await fs.open(target.absolute, 'r');
          try {
            const stat = await handle.stat();
            if (!stat.isFile()) throw new Error('Path is not a regular file.');
            const length = Math.min(stat.size, maxBytes);
            const buffer = Buffer.alloc(length);
            await handle.read(buffer, 0, length, 0);
            result = { path: target.relative, size: stat.size, truncated: stat.size > length, content: buffer.toString('utf8') };
          } finally { await handle.close(); }
          break;
        }
        case 'write_file': {
          const content = String(args.content ?? '');
          if (Buffer.byteLength(content) > 2_000_000) throw new Error('write_file content exceeds 2 MB.');
          const target = await this.#workspace(context.botId, args.path);
          await fs.mkdir(path.dirname(target.absolute), { recursive: true });
          if (args.append) await fs.appendFile(target.absolute, content, { encoding: 'utf8', mode: 0o600 });
          else await fs.writeFile(target.absolute, content, { encoding: 'utf8', mode: 0o600 });
          result = { path: target.relative, bytes: Buffer.byteLength(content), append: Boolean(args.append) };
          break;
        }
        case 'list_files': {
          const target = await this.#workspace(context.botId, args.path || '.', { mustExist: true });
          const stat = await fs.stat(target.absolute);
          if (!stat.isDirectory()) throw new Error('list_files path must be a directory.');
          const entries = await collectEntries(target.absolute, {
            recursive: Boolean(args.recursive),
            maxEntries: Math.min(Number(args.max_entries || 200), 2_000),
          });
          result = { path: target.relative, entries, truncated: entries.length >= Number(args.max_entries || 200) };
          break;
        }
        case 'search_files': {
          const query = String(args.query ?? '').trim();
          if (!query) throw new Error('search_files query must not be empty.');
          const target = await this.#workspace(context.botId, args.path || '.', { mustExist: true });
          const results = await searchTextFiles(target.absolute, query, Math.min(Number(args.max_results || 50), 500));
          result = { path: target.relative, query, results };
          break;
        }
        case 'run_command': {
          const command = String(args.command ?? '').trim();
          if (!command) throw new Error('run_command command must not be empty.');
          if (command.length > 20_000) throw new Error('run_command command is too long.');
          const target = await this.#workspace(context.botId, args.cwd || '.', { mustExist: true });
          const stat = await fs.stat(target.absolute);
          if (!stat.isDirectory()) throw new Error('run_command cwd must be a directory.');
          result = await executeCommand({
            command,
            cwd: target.absolute,
            timeoutSeconds: Math.min(Number(args.timeout_seconds || 60), 300),
            maxOutputBytes: this.config.maxToolOutputBytes,
          });
          result.cwd = target.relative;
          result.command = command;
          break;
        }
        case 'fetch_url': {
          if (!this.config.allowNetworkFetch) throw new Error('Network fetching is disabled by configuration.');
          result = await fetchPublicUrl(String(args.url), { maxBytes: Math.min(Number(args.max_bytes || 200_000), 1_000_000) });
          break;
        }
        case 'browser_open': {
          if (!this.browser) throw new Error('Browser computer is unavailable.');
          result = await this.browser.open(context.botId, String(args.url));
          break;
        }
        case 'browser_snapshot': {
          if (!this.browser) throw new Error('Browser computer is unavailable.');
          result = await this.browser.snapshot(context.botId, { maxChars: Math.min(Number(args.max_chars || 40_000), 100_000) });
          break;
        }
        case 'browser_click': {
          if (!this.browser) throw new Error('Browser computer is unavailable.');
          result = await this.browser.click(context.botId, String(args.selector));
          break;
        }
        case 'browser_type': {
          if (!this.browser) throw new Error('Browser computer is unavailable.');
          result = await this.browser.type(context.botId, String(args.selector), String(args.text ?? ''), { submit: Boolean(args.submit) });
          break;
        }
        case 'browser_back': {
          if (!this.browser) throw new Error('Browser computer is unavailable.');
          result = await this.browser.back(context.botId);
          break;
        }
        case 'browser_screenshot': {
          if (!this.browser) throw new Error('Browser computer is unavailable.');
          const rawPath = String(args.path || 'browser.png');
          if (!rawPath.toLowerCase().endsWith('.png')) throw new Error('browser_screenshot path must end in .png.');
          const target = await this.#workspace(context.botId, rawPath);
          await fs.mkdir(path.dirname(target.absolute), { recursive: true });
          const image = await this.browser.screenshot(context.botId, { fullPage: Boolean(args.full_page) });
          await fs.writeFile(target.absolute, image, { mode: 0o600 });
          result = { path: target.relative, bytes: image.length, fullPage: Boolean(args.full_page) };
          break;
        }
        case 'remember': {
          const key = String(args.key ?? '').trim().slice(0, 200);
          const value = String(args.value ?? '').trim().slice(0, 20_000);
          if (!key) throw new Error('Memory key must not be empty.');
          result = await context.remember(key, value);
          break;
        }
        case 'recall': {
          result = await context.recall(args.key ? String(args.key) : null);
          break;
        }
        case 'delegate_to_bot': {
          result = await context.delegate({
            botName: String(args.bot_name ?? '').trim(),
            task: String(args.task ?? '').trim(),
            contextFile: args.context_file ? String(args.context_file) : null,
          });
          break;
        }
        case 'save_skill': {
          result = await context.saveSkill({
            name: String(args.name ?? '').trim(),
            description: String(args.description ?? '').trim(),
            instructions: String(args.instructions ?? '').trim(),
            approvalPolicy: String(args.approval_policy ?? '').trim(),
            createdByBotId: context.botId,
          });
          break;
        }
        default:
          throw new Error(`Unknown tool: ${name}`);
      }
      const durationMs = Date.now() - startedAt;
      await this.store.audit({
        type: 'tool.completed',
        actor: `bot:${context.botId}`,
        botId: context.botId,
        runId: context.runId,
        tool: name,
        arguments: args,
        durationMs,
        ok: result?.ok !== false,
      });
      return { ok: true, result, durationMs };
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      await this.store.audit({
        type: 'tool.failed',
        actor: `bot:${context.botId}`,
        botId: context.botId,
        runId: context.runId,
        tool: name,
        arguments: args,
        durationMs,
        error: error.message,
      });
      this.logger?.warn('Tool execution failed', { name, botId: context.botId, runId: context.runId, error: error.message });
      return { ok: false, error: error.message, durationMs };
    }
  }

  approvalSummary(name, rawArguments) {
    const args = typeof rawArguments === 'string' ? safeJsonParse(rawArguments, {}) : rawArguments;
    if (name === 'run_command') return `Run shell command: ${truncateText(args.command || '', 400)}`;
    if (name === 'browser_click') return `Click browser element: ${args.selector || '(missing selector)'}`;
    if (name === 'browser_type' && args.submit) return `Type into ${args.selector || '(missing selector)'} and submit the browser form.`;
    if (name === 'write_file') return `Write file: ${args.path || '(missing path)'}`;
    return `${name}: ${truncateText(JSON.stringify(args), 400)}`;
  }
}
