import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export function id(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function deepClone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

export function parseInteger(value, fallback, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return clamp(parsed, min, max);
}

export function sleep(ms, signal) {
  if (signal?.aborted) return Promise.reject(signal.reason ?? new Error('Aborted'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason ?? new Error('Aborted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export async function atomicWriteJson(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  await fs.writeFile(temporaryPath, payload, { mode: 0o600 });
  await fs.rename(temporaryPath, filePath);
}

export async function appendJsonLine(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.appendFile(filePath, `${JSON.stringify(value)}\n`, { mode: 0o600 });
}

export function truncateText(value, maxLength = 200_000) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}\n...[truncated ${text.length - maxLength} characters]`;
}

export function safeJsonParse(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function normalizeName(value, fallback = 'Untitled') {
  const cleaned = String(value ?? '').trim().replace(/\s+/g, ' ');
  return cleaned.slice(0, 80) || fallback;
}

export function isLoopbackHost(host) {
  return ['127.0.0.1', '::1', 'localhost'].includes(String(host).toLowerCase());
}

export function redactObject(value, secretValues = []) {
  const exactSecrets = secretValues.filter(Boolean).map(String);
  const redactString = (input) => {
    let output = input;
    for (const secret of exactSecrets) {
      if (secret.length >= 6) output = output.split(secret).join('[REDACTED]');
    }
    output = output.replace(/\b(?:xai|sk|ghp|github_pat)_[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_TOKEN]');
    output = output.replace(/\bBearer\s+[A-Za-z0-9._~-]{12,}\b/gi, 'Bearer [REDACTED]');
    return output;
  };

  const walk = (current, key = '') => {
    if (/key|token|secret|password|cookie|authorization/i.test(key)) return '[REDACTED]';
    if (typeof current === 'string') return redactString(current);
    if (Array.isArray(current)) return current.map((item) => walk(item));
    if (current && typeof current === 'object') {
      return Object.fromEntries(Object.entries(current).map(([k, v]) => [k, walk(v, k)]));
    }
    return current;
  };
  return walk(value);
}

export function contentTypeFor(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return ({
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon',
  })[extension] ?? 'application/octet-stream';
}

export async function readRequestJson(request, { limitBytes = 1_048_576 } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limitBytes) {
      const error = new Error(`Request body exceeds ${limitBytes} bytes`);
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error('Request body must be valid JSON');
    error.statusCode = 400;
    throw error;
  }
}

export function sendJson(response, statusCode, value, headers = {}) {
  const payload = Buffer.from(JSON.stringify(value));
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.length,
    'cache-control': 'no-store',
    ...headers,
  });
  response.end(payload);
}

export function sendText(response, statusCode, value, contentType = 'text/plain; charset=utf-8', headers = {}) {
  const payload = Buffer.from(String(value));
  response.writeHead(statusCode, {
    'content-type': contentType,
    'content-length': payload.length,
    ...headers,
  });
  response.end(payload);
}

export function minuteKey(date, timeZone = 'UTC') {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}@${timeZone}`;
}

export class Logger {
  constructor({ level = 'info', secrets = [] } = {}) {
    this.level = level;
    this.secrets = secrets;
    this.ranks = { debug: 10, info: 20, warn: 30, error: 40 };
  }

  #write(level, message, data) {
    if ((this.ranks[level] ?? 100) < (this.ranks[this.level] ?? 20)) return;
    const record = {
      time: nowIso(),
      level,
      message,
      ...(data === undefined ? {} : { data: redactObject(data, this.secrets) }),
    };
    const line = JSON.stringify(record);
    (level === 'error' ? console.error : console.log)(line);
  }

  debug(message, data) { this.#write('debug', message, data); }
  info(message, data) { this.#write('info', message, data); }
  warn(message, data) { this.#write('warn', message, data); }
  error(message, data) { this.#write('error', message, data); }
}
