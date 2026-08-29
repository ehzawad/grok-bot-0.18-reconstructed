import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

async function nearestExistingAncestor(candidate) {
  let current = candidate;
  while (true) {
    try {
      return await fs.realpath(current);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      current = parent;
    }
  }
}

export class WorkspaceGuard {
  constructor(root) {
    this.root = path.resolve(root);
    this.realRoot = null;
  }

  async init() {
    await fs.mkdir(this.root, { recursive: true });
    this.realRoot = await fs.realpath(this.root);
    return this;
  }

  async resolve(relativePath = '.', { mustExist = false } = {}) {
    if (!this.realRoot) await this.init();
    const value = String(relativePath ?? '.');
    if (value.includes('\0')) throw new Error('Path contains a NUL byte.');
    if (path.isAbsolute(value)) throw new Error('Absolute paths are not allowed.');
    const lexical = path.resolve(this.root, value);
    if (!isInside(this.root, lexical)) throw new Error('Path escapes the workspace.');

    if (mustExist) {
      const real = await fs.realpath(lexical);
      if (!isInside(this.realRoot, real)) throw new Error('Symlink escapes the workspace.');
      return real;
    }

    const existingAncestor = await nearestExistingAncestor(lexical);
    if (!isInside(this.realRoot, existingAncestor)) throw new Error('Path traverses a symlink outside the workspace.');
    return lexical;
  }
}

export function sanitizedProcessEnv(source = process.env) {
  const result = {};
  const deny = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|COOKIE|CREDENTIAL|AUTH|SESSION)/i;
  const allowAlways = new Set(['PATH', 'HOME', 'USER', 'SHELL', 'LANG', 'LC_ALL', 'TERM', 'TMPDIR', 'TMP', 'TEMP']);
  for (const [key, value] of Object.entries(source)) {
    if (allowAlways.has(key) || !deny.test(key)) result[key] = value;
  }
  delete result.XAI_API_KEY;
  delete result.GROKBOT_ACCESS_TOKEN;
  return result;
}

function ipv4ToNumber(ip) {
  return ip.split('.').reduce((accumulator, part) => (accumulator << 8) + Number(part), 0) >>> 0;
}

function inIpv4Range(ip, base, prefix) {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipv4ToNumber(ip) & mask) === (ipv4ToNumber(base) & mask);
}

export function isPrivateAddress(address) {
  const kind = net.isIP(address);
  if (kind === 4) {
    return [
      ['0.0.0.0', 8],
      ['10.0.0.0', 8],
      ['100.64.0.0', 10],
      ['127.0.0.0', 8],
      ['169.254.0.0', 16],
      ['172.16.0.0', 12],
      ['192.0.0.0', 24],
      ['192.0.2.0', 24],
      ['192.168.0.0', 16],
      ['198.18.0.0', 15],
      ['198.51.100.0', 24],
      ['203.0.113.0', 24],
      ['224.0.0.0', 4],
      ['240.0.0.0', 4],
    ].some(([base, prefix]) => inIpv4Range(address, base, prefix));
  }
  if (kind === 6) {
    const normalized = address.toLowerCase();
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) return true;
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      return net.isIP(mapped) === 4 ? isPrivateAddress(mapped) : true;
    }
    return false;
  }
  return true;
}

export async function assertPublicHttpUrl(rawUrl) {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https URLs are allowed.');
  if (url.username || url.password) throw new Error('URLs containing credentials are not allowed.');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw new Error('Private, loopback, link-local, and reserved network addresses are blocked.');
    return url;
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records.length) throw new Error('Hostname did not resolve.');
  for (const record of records) {
    if (isPrivateAddress(record.address)) throw new Error(`Hostname resolves to a blocked address: ${record.address}`);
  }
  return url;
}
