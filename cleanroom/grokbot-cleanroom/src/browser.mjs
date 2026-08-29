import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertPublicHttpUrl, sanitizedProcessEnv } from './security.mjs';
import { sleep, truncateText } from './util.mjs';

const EXECUTABLE_CANDIDATES = process.platform === 'darwin'
  ? [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ]
  : process.platform === 'win32'
    ? [
        path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ]
    : [
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/snap/bin/chromium',
      ];

async function exists(filePath) {
  if (!filePath) return false;
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function findBrowserExecutable(explicitPath = '') {
  if (explicitPath && await exists(explicitPath)) return explicitPath;
  for (const candidate of EXECUTABLE_CANDIDATES) {
    if (await exists(candidate)) return candidate;
  }
  return null;
}

class CdpSession {
  constructor(url, logger) {
    this.url = url;
    this.logger = logger;
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect(timeoutMs = 10_000) {
    if (this.socket?.readyState === WebSocket.OPEN) return;
    await new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url);
      this.socket = socket;
      const timeout = setTimeout(() => reject(new Error('Timed out connecting to browser DevTools.')), timeoutMs);
      socket.addEventListener('open', () => {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
      socket.addEventListener('error', () => {
        clearTimeout(timeout);
        reject(new Error('Could not connect to browser DevTools.'));
      }, { once: true });
      socket.addEventListener('message', (event) => this.#handleMessage(event.data));
      socket.addEventListener('close', () => this.#closePending(new Error('Browser DevTools connection closed.')));
    });
  }

  #handleMessage(raw) {
    let message;
    try { message = JSON.parse(String(raw)); } catch { return; }
    if (message.id) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message || 'Browser DevTools command failed.'));
      else pending.resolve(message.result || {});
      return;
    }
    if (message.method) {
      for (const listener of this.listeners.get(message.method) || []) {
        try { listener(message.params || {}); } catch (error) { this.logger?.warn('Browser event listener failed', { method: message.method, error: error.message }); }
      }
    }
  }

  #closePending(error) {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  async send(method, params = {}, timeoutMs = 30_000) {
    await this.connect();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Browser DevTools command timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timeout); resolve(value); },
        reject: (error) => { clearTimeout(timeout); reject(error); },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) || new Set();
    listeners.add(listener);
    this.listeners.set(method, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(method);
    };
  }

  close() {
    this.socket?.close();
    this.socket = null;
  }
}

function evaluationValue(result) {
  if (result?.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'Browser evaluation failed.');
  }
  return result?.result?.value;
}

async function waitForFile(filePath, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { return await fs.readFile(filePath, 'utf8'); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${path.basename(filePath)}.`);
}

function signalProcessTree(child, signal) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return false;
  if (process.platform !== 'win32' && child.pid) {
    try {
      process.kill(-child.pid, signal);
      return true;
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  try {
    return child.kill(signal);
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

async function waitForProcessExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return true;
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      cleanup();
      resolve(false);
    }, timeoutMs);
    const onExit = () => {
      cleanup();
      resolve(true);
    };
    const cleanup = () => {
      clearTimeout(timeout);
      child.off('exit', onExit);
    };
    child.once('exit', onExit);
  });
}

function browserLaunchArguments(config, profileDir) {
  const args = [
    `--user-data-dir=${profileDir}`,
    '--remote-debugging-port=0',
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-domain-reliability',
    '--disable-extensions',
    '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication',
    '--disable-sync',
    '--metrics-recording-only',
    '--password-store=basic',
    '--use-mock-keychain',
    '--disable-dev-shm-usage',
    '--window-size=1440,960',
    'about:blank',
  ];
  if (config.browserHeadless) args.unshift('--headless=new');
  if (typeof process.getuid === 'function' && process.getuid() === 0) args.unshift('--no-sandbox');
  return args;
}

export class BrowserManager {
  constructor({ config, logger }) {
    this.config = config;
    this.logger = logger;
    this.process = null;
    this.port = null;
    this.browserExecutable = null;
    this.profileDir = path.join(config.dataDir, 'browser-profile');
    this.pages = new Map();
    this.starting = null;
    this.lastError = null;
  }

  async status() {
    const discovered = this.browserExecutable || await findBrowserExecutable(this.config.browserPath);
    return {
      enabled: this.config.browserEnabled,
      available: Boolean(discovered),
      running: Boolean(this.process && this.port),
      executable: discovered ? path.basename(discovered) : null,
      headless: this.config.browserHeadless,
      sharedProfile: true,
      pageCount: this.pages.size,
      lastError: this.lastError,
    };
  }

  async start() {
    if (!this.config.browserEnabled) throw new Error('Browser automation is disabled by GROKBOT_BROWSER_ENABLED.');
    if (this.process && this.port) return;
    if (this.starting) return this.starting;
    this.starting = this.#start().finally(() => { this.starting = null; });
    return this.starting;
  }

  async #start() {
    this.browserExecutable = await findBrowserExecutable(this.config.browserPath);
    if (!this.browserExecutable) throw new Error('No supported Chrome, Chromium, or Edge executable was found. Set GROKBOT_BROWSER_PATH explicitly.');
    await fs.mkdir(this.profileDir, { recursive: true });
    await fs.rm(path.join(this.profileDir, 'DevToolsActivePort'), { force: true });
    const args = browserLaunchArguments(this.config, this.profileDir);
    const child = spawn(this.browserExecutable, args, {
      env: sanitizedProcessEnv({ HOME: process.env.HOME || os.homedir() }),
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: process.platform !== 'win32',
    });
    this.process = child;
    let stderr = '';
    child.stderr?.on('data', (chunk) => { stderr = truncateText(`${stderr}${chunk}`, 20_000); });
    child.once('exit', (code, signal) => {
      this.logger?.warn('Browser process exited', { code, signal, stderr: truncateText(stderr, 2_000) });
      this.process = null;
      this.port = null;
      for (const page of this.pages.values()) {
        page.releaseNetworkGuard?.();
        page.session.close();
      }
      this.pages.clear();
    });
    child.once('error', (error) => { this.lastError = error.message; });
    try {
      const active = await waitForFile(path.join(this.profileDir, 'DevToolsActivePort'));
      const [port] = active.trim().split(/\r?\n/);
      this.port = Number(port);
      if (!Number.isInteger(this.port) || this.port <= 0) throw new Error('Browser returned an invalid DevTools port.');
      this.lastError = null;
      this.logger?.info('Shared browser computer started', { executable: this.browserExecutable, port: this.port, headless: this.config.browserHeadless });
    } catch (error) {
      this.lastError = `${error.message}${stderr ? `: ${truncateText(stderr, 1_000)}` : ''}`;
      signalProcessTree(child, 'SIGTERM');
      await waitForProcessExit(child, 2_000);
      this.process = null;
      this.port = null;
      throw new Error(this.lastError);
    }
  }

  async #devtools(pathname, options = {}) {
    await this.start();
    const response = await fetch(`http://127.0.0.1:${this.port}${pathname}`, options);
    if (!response.ok) throw new Error(`Browser DevTools HTTP ${response.status}: ${await response.text()}`);
    return response.json();
  }

  async #page(botId) {
    await this.start();
    const existing = this.pages.get(botId);
    if (existing) {
      try {
        await existing.session.send('Runtime.evaluate', { expression: '1', returnByValue: true }, 3_000);
        return existing;
      } catch {
        existing.releaseNetworkGuard?.();
        existing.session.close();
        this.pages.delete(botId);
      }
    }
    const target = await this.#devtools('/json/new?about%3Ablank', { method: 'PUT' });
    const session = new CdpSession(target.webSocketDebuggerUrl, this.logger);
    await session.connect();
    await Promise.all([
      session.send('Page.enable'),
      session.send('Runtime.enable'),
      session.send('Network.enable'),
      session.send('Fetch.enable', {
        patterns: [
          { urlPattern: 'http://*', requestStage: 'Request' },
          { urlPattern: 'https://*', requestStage: 'Request' },
        ],
      }),
    ]);

    const releaseNetworkGuard = session.on('Fetch.requestPaused', (event) => {
      void this.#guardBrowserRequest(session, event);
    });
    const page = { targetId: target.id, session, releaseNetworkGuard };
    this.pages.set(botId, page);
    return page;
  }


  async #guardBrowserRequest(session, event) {
    const requestId = event?.requestId;
    const rawUrl = event?.request?.url;
    if (!requestId || !rawUrl) return;
    try {
      await assertPublicHttpUrl(rawUrl);
      await session.send('Fetch.continueRequest', { requestId }, 15_000);
    } catch (error) {
      this.logger?.warn('Blocked browser request to a non-public address', {
        url: truncateText(rawUrl, 1_000),
        resourceType: event?.resourceType || null,
        error: error.message,
      });
      await session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, 15_000).catch(() => {});
    }
  }

  async #evaluate(botId, expression, { awaitPromise = true, timeoutMs = 30_000 } = {}) {
    const page = await this.#page(botId);
    const result = await page.session.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    }, timeoutMs);
    return evaluationValue(result);
  }

  async open(botId, rawUrl) {
    const url = await assertPublicHttpUrl(rawUrl);
    const page = await this.#page(botId);
    await page.session.send('Page.navigate', { url: url.toString() }, 30_000);
    await this.#waitForReady(botId);
    return this.snapshot(botId);
  }

  async #waitForReady(botId, timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const ready = await this.#evaluate(botId, 'document.readyState', { timeoutMs: 3_000 });
        if (ready === 'interactive' || ready === 'complete') return;
      } catch {}
      await sleep(150);
    }
    throw new Error('Timed out waiting for the browser page to become ready.');
  }

  async snapshot(botId, { maxChars = 40_000 } = {}) {
    const cap = Math.min(Math.max(Number(maxChars) || 40_000, 1_000), 100_000);
    const expression = `(() => {
      const clean = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
      const candidates = [...document.querySelectorAll('a[href],button,input,textarea,select,[role="button"],[contenteditable="true"]')]
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        })
        .slice(0, 300)
        .map((element, index) => {
          const marker = String(index + 1);
          element.setAttribute('data-constellation-id', marker);
          return {
            id: marker,
            selector: '[data-constellation-id="' + marker + '"]',
            tag: element.tagName.toLowerCase(),
            type: element.getAttribute('type') || '',
            role: element.getAttribute('role') || '',
            name: element.getAttribute('name') || '',
            ariaLabel: element.getAttribute('aria-label') || '',
            text: clean(element.innerText || element.value || element.getAttribute('title') || element.getAttribute('alt')).slice(0, 300),
            href: element.href || '',
            disabled: Boolean(element.disabled || element.getAttribute('aria-disabled') === 'true')
          };
        });
      return {
        url: location.href,
        title: document.title,
        readyState: document.readyState,
        text: clean(document.body ? document.body.innerText : '').slice(0, ${cap}),
        elements: candidates
      };
    })()`;
    return this.#evaluate(botId, expression);
  }

  async click(botId, selector) {
    const value = String(selector || '').trim();
    if (!value || value.length > 1_000) throw new Error('browser_click requires a valid CSS selector.');
    const expression = `(() => {
      const selector = ${JSON.stringify(value)};
      const element = document.querySelector(selector);
      if (!element) throw new Error('No element matches selector: ' + selector);
      element.scrollIntoView({ block: 'center', inline: 'center' });
      element.click();
      return { clicked: selector, tag: element.tagName.toLowerCase(), text: String(element.innerText || element.value || '').trim().slice(0, 300) };
    })()`;
    const result = await this.#evaluate(botId, expression);
    await sleep(300);
    return { ...result, page: await this.snapshot(botId, { maxChars: 20_000 }) };
  }

  async type(botId, selector, text, { submit = false } = {}) {
    const value = String(selector || '').trim();
    const content = String(text ?? '');
    if (!value || value.length > 1_000) throw new Error('browser_type requires a valid CSS selector.');
    if (content.length > 100_000) throw new Error('browser_type text exceeds 100,000 characters.');
    const expression = `(async () => {
      const selector = ${JSON.stringify(value)};
      const text = ${JSON.stringify(content)};
      const element = document.querySelector(selector);
      if (!element) throw new Error('No element matches selector: ' + selector);
      element.scrollIntoView({ block: 'center', inline: 'center' });
      element.focus();
      if (element.isContentEditable) {
        element.textContent = text;
      } else {
        const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
        if (setter) setter.call(element, text); else element.value = text;
      }
      element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      if (${submit ? 'true' : 'false'}) {
        const form = element.closest('form');
        if (form?.requestSubmit) form.requestSubmit();
        else element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
      }
      return { selector, submitted: ${submit ? 'true' : 'false'}, characters: text.length };
    })()`;
    const result = await this.#evaluate(botId, expression);
    await sleep(submit ? 500 : 100);
    return { ...result, page: await this.snapshot(botId, { maxChars: 20_000 }) };
  }

  async back(botId) {
    const page = await this.#page(botId);
    await page.session.send('Runtime.evaluate', { expression: 'history.back()', returnByValue: true, userGesture: true });
    await sleep(300);
    return this.snapshot(botId);
  }

  async screenshot(botId, { fullPage = false } = {}) {
    const page = await this.#page(botId);
    if (fullPage) {
      const metrics = await page.session.send('Page.getLayoutMetrics');
      const contentSize = metrics.cssContentSize || metrics.contentSize;
      const result = await page.session.send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: contentSize.width, height: Math.min(contentSize.height, 20_000), scale: 1 },
      }, 60_000);
      return Buffer.from(result.data, 'base64');
    }
    const result = await page.session.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, 30_000);
    return Buffer.from(result.data, 'base64');
  }

  async currentInfo(botId) {
    if (!this.pages.has(botId)) return { active: false, url: null, title: null, error: null };
    try {
      const snapshot = await this.snapshot(botId, { maxChars: 1_000 });
      return { active: true, url: snapshot.url, title: snapshot.title };
    } catch (error) {
      return { active: false, url: null, title: null, error: error.message };
    }
  }

  async stop() {
    for (const page of this.pages.values()) {
      page.releaseNetworkGuard?.();
      page.session.close();
    }
    this.pages.clear();
    if (!this.process) return;
    const child = this.process;
    this.process = null;
    this.port = null;
    signalProcessTree(child, 'SIGTERM');
    if (!await waitForProcessExit(child, 2_000)) {
      signalProcessTree(child, 'SIGKILL');
      await waitForProcessExit(child, 2_000);
    }
    // Chromium may finish releasing profile files just after its process tree exits.
    await sleep(100);
  }
}
