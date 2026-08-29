import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserManager } from './browser.mjs';
import { loadConfig, publicConfig } from './config.mjs';
import { EventBus } from './events.mjs';
import { AgentRuntime, publicRun, RoutineScheduler } from './runtime.mjs';
import { StateStore } from './store.mjs';
import { ToolRegistry } from './tools.mjs';
import { createProviderClient } from './xai-client.mjs';
import { contentTypeFor, id, Logger, normalizeName, nowIso, readRequestJson, sendJson, sendText } from './util.mjs';

function routePattern(pathname, pattern) {
  const pathParts = pathname.split('/').filter(Boolean);
  const patternParts = pattern.split('/').filter(Boolean);
  if (pathParts.length !== patternParts.length) return null;
  const params = {};
  for (let index = 0; index < patternParts.length; index += 1) {
    const expected = patternParts[index];
    const actual = pathParts[index];
    if (expected.startsWith(':')) params[expected.slice(1)] = decodeURIComponent(actual);
    else if (expected !== actual) return null;
  }
  return params;
}

function methodIs(request, method) {
  return request.method?.toUpperCase() === method;
}

function authorize(request, url, config) {
  if (!config.accessToken) return true;
  const header = request.headers.authorization || '';
  const queryToken = url.searchParams.get('access_token') || '';
  return header === `Bearer ${config.accessToken}` || queryToken === config.accessToken;
}

function safeSummary(state, config) {
  const pendingApprovals = state.approvals.filter((approval) => approval.status === 'pending');
  const activeRuns = state.runs.filter((run) => ['queued', 'running', 'waiting_approval', 'queued_resume'].includes(run.status));
  return {
    config: publicConfig(config),
    bots: state.bots,
    groups: state.groups,
    skills: state.skills,
    routines: state.routines,
    approvals: pendingApprovals,
    activeRuns,
    recentRuns: state.runs.slice(-100).reverse().map(publicRun),
    tasks: state.tasks.slice(-100).reverse(),
    routineRuns: state.routineRuns.slice(-100).reverse(),
    counts: {
      bots: state.bots.length,
      groups: state.groups.length,
      skills: state.skills.length,
      routines: state.routines.length,
      pendingApprovals: pendingApprovals.length,
      activeRuns: activeRuns.length,
    },
    updatedAt: state.updatedAt,
  };
}

export async function createApplication({ config = null, providerClient = null, startScheduler = true } = {}) {
  const resolvedConfig = config || loadConfig();
  const logger = new Logger({ level: resolvedConfig.logLevel, secrets: [resolvedConfig.apiKey, resolvedConfig.accessToken] });
  const store = new StateStore({
    stateFile: resolvedConfig.stateFile,
    auditFile: resolvedConfig.auditFile,
    computerDir: resolvedConfig.computerDir,
    logger,
  });
  await store.init();
  const events = new EventBus({ logger });
  const client = providerClient || createProviderClient(resolvedConfig, logger);
  const browser = new BrowserManager({ config: resolvedConfig, logger });
  const tools = new ToolRegistry({ config: resolvedConfig, store, browser, logger });
  const runtime = new AgentRuntime({ config: resolvedConfig, store, client, tools, events, logger });
  const scheduler = new RoutineScheduler({ runtime, store, events, logger });
  if (startScheduler) scheduler.start();

  const server = http.createServer(async (request, response) => {
    const requestId = id('req');
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    try {
      if (url.pathname.startsWith('/api/') && !authorize(request, url, resolvedConfig)) {
        return sendJson(response, 401, { error: 'Unauthorized', requestId }, { 'www-authenticate': 'Bearer' });
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/health') {
        return sendJson(response, 200, {
          ok: true,
          requestId,
          time: nowIso(),
          config: publicConfig(resolvedConfig),
          browser: await browser.status(),
          state: { updatedAt: store.snapshot().updatedAt },
        });
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/events') {
        events.addClient(response);
        return;
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/computer/status') {
        const botId = url.searchParams.get('botId');
        const status = await browser.status();
        const page = botId ? await browser.currentInfo(botId) : null;
        return sendJson(response, 200, { status, page });
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/computer/screenshot') {
        const botId = url.searchParams.get('botId');
        if (!botId || !runtime.getBot(botId)) return sendJson(response, 404, { error: 'Bot not found.', requestId });
        const image = await browser.screenshot(botId, { fullPage: url.searchParams.get('full_page') === 'true' });
        response.writeHead(200, {
          'content-type': 'image/png',
          'content-length': image.length,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        response.end(image);
        return;
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/summary') {
        return sendJson(response, 200, safeSummary(store.snapshot(), resolvedConfig));
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/bots') {
        return sendJson(response, 200, { bots: store.snapshot().bots });
      }

      if (methodIs(request, 'POST') && url.pathname === '/api/bots') {
        const body = await readRequestJson(request, { limitBytes: resolvedConfig.maxRequestBodyBytes });
        const bot = await store.createBot(body);
        events.publish('bot.created', { botId: bot.id });
        return sendJson(response, 201, { bot });
      }

      let params = routePattern(url.pathname, '/api/bots/:botId');
      if (params && methodIs(request, 'GET')) {
        const bot = runtime.getBot(params.botId);
        if (!bot) return sendJson(response, 404, { error: 'Bot not found.', requestId });
        return sendJson(response, 200, { bot });
      }
      if (params && methodIs(request, 'PATCH')) {
        const body = await readRequestJson(request, { limitBytes: resolvedConfig.maxRequestBodyBytes });
        const bot = await store.updateBot(params.botId, body);
        if (!bot) return sendJson(response, 404, { error: 'Bot not found.', requestId });
        events.publish('bot.updated', { botId: bot.id });
        return sendJson(response, 200, { bot });
      }
      if (params && methodIs(request, 'DELETE')) {
        const deleted = await store.deleteBot(params.botId);
        if (!deleted) return sendJson(response, 404, { error: 'Bot not found.', requestId });
        events.publish('bot.deleted', { botId: params.botId });
        return sendJson(response, 200, { deleted: true });
      }

      params = routePattern(url.pathname, '/api/bots/:botId/messages');
      if (params && methodIs(request, 'GET')) {
        const bot = runtime.getBot(params.botId);
        if (!bot) return sendJson(response, 404, { error: 'Bot not found.', requestId });
        const limit = Math.min(Number(url.searchParams.get('limit') || 500), 2_000);
        const messages = store.listMessages('bot', params.botId, limit);
        if (bot.unread) await store.updateBot(bot.id, { unread: 0 });
        return sendJson(response, 200, { messages });
      }
      if (params && methodIs(request, 'POST')) {
        const body = await readRequestJson(request, { limitBytes: resolvedConfig.maxRequestBodyBytes });
        const run = await runtime.sendMessage({ botId: params.botId, content: body.content, source: 'user' });
        return sendJson(response, 202, { run });
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/groups') {
        return sendJson(response, 200, { groups: store.snapshot().groups });
      }
      if (methodIs(request, 'POST') && url.pathname === '/api/groups') {
        const body = await readRequestJson(request, { limitBytes: resolvedConfig.maxRequestBodyBytes });
        const snapshot = store.snapshot();
        const botIds = [...new Set(Array.isArray(body.botIds) ? body.botIds : [])].filter((botId) => snapshot.bots.some((bot) => bot.id === botId));
        if (!botIds.length) return sendJson(response, 400, { error: 'A group must contain at least one existing Bot.', requestId });
        const group = {
          id: id('grp'),
          name: normalizeName(body.name, 'New Group'),
          botIds,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        };
        await store.transact((state) => { state.groups.push(group); }, { type: 'group.created', actor: 'user', groupId: group.id });
        events.publish('group.created', { groupId: group.id });
        return sendJson(response, 201, { group });
      }

      params = routePattern(url.pathname, '/api/groups/:groupId');
      if (params && methodIs(request, 'PATCH')) {
        const body = await readRequestJson(request, { limitBytes: resolvedConfig.maxRequestBodyBytes });
        const group = await store.transact((state) => {
          const mutable = state.groups.find((candidate) => candidate.id === params.groupId);
          if (!mutable) return null;
          if (body.name !== undefined) mutable.name = normalizeName(body.name, mutable.name);
          if (Array.isArray(body.botIds)) mutable.botIds = [...new Set(body.botIds)].filter((botId) => state.bots.some((bot) => bot.id === botId));
          mutable.updatedAt = nowIso();
          return mutable;
        }, { type: 'group.updated', actor: 'user', groupId: params.groupId });
        if (!group) return sendJson(response, 404, { error: 'Group not found.', requestId });
        events.publish('group.updated', { groupId: group.id });
        return sendJson(response, 200, { group });
      }
      if (params && methodIs(request, 'DELETE')) {
        const deleted = await store.transact((state) => {
          const before = state.groups.length;
          state.groups = state.groups.filter((group) => group.id !== params.groupId);
          return state.groups.length < before;
        }, { type: 'group.deleted', actor: 'user', groupId: params.groupId });
        if (!deleted) return sendJson(response, 404, { error: 'Group not found.', requestId });
        events.publish('group.deleted', { groupId: params.groupId });
        return sendJson(response, 200, { deleted: true });
      }

      params = routePattern(url.pathname, '/api/groups/:groupId/messages');
      if (params && methodIs(request, 'GET')) {
        const group = store.snapshot().groups.find((candidate) => candidate.id === params.groupId);
        if (!group) return sendJson(response, 404, { error: 'Group not found.', requestId });
        const limit = Math.min(Number(url.searchParams.get('limit') || 500), 2_000);
        return sendJson(response, 200, { messages: store.listMessages('group', params.groupId, limit) });
      }
      if (params && methodIs(request, 'POST')) {
        const body = await readRequestJson(request, { limitBytes: resolvedConfig.maxRequestBodyBytes });
        const runs = await runtime.sendGroupMessage({ groupId: params.groupId, content: body.content, source: 'user' });
        return sendJson(response, 202, { runs });
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/skills') {
        return sendJson(response, 200, { skills: store.snapshot().skills });
      }
      if (methodIs(request, 'POST') && url.pathname === '/api/skills') {
        const body = await readRequestJson(request, { limitBytes: resolvedConfig.maxRequestBodyBytes });
        const skill = await runtime.createSkill(body);
        return sendJson(response, 201, { skill });
      }
      params = routePattern(url.pathname, '/api/skills/:skillId');
      if (params && methodIs(request, 'DELETE')) {
        const deleted = await store.transact((state) => {
          const before = state.skills.length;
          state.skills = state.skills.filter((skill) => skill.id !== params.skillId);
          return state.skills.length < before;
        }, { type: 'skill.deleted', actor: 'user', skillId: params.skillId });
        if (!deleted) return sendJson(response, 404, { error: 'Skill not found.', requestId });
        events.publish('skill.deleted', { skillId: params.skillId });
        return sendJson(response, 200, { deleted: true });
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/routines') {
        return sendJson(response, 200, { routines: store.snapshot().routines });
      }
      if (methodIs(request, 'POST') && url.pathname === '/api/routines') {
        const body = await readRequestJson(request, { limitBytes: resolvedConfig.maxRequestBodyBytes });
        const routine = await runtime.createRoutine(body);
        return sendJson(response, 201, { routine });
      }
      params = routePattern(url.pathname, '/api/routines/:routineId');
      if (params && methodIs(request, 'PATCH')) {
        const body = await readRequestJson(request, { limitBytes: resolvedConfig.maxRequestBodyBytes });
        const routine = await runtime.updateRoutine(params.routineId, body);
        if (!routine) return sendJson(response, 404, { error: 'Routine not found.', requestId });
        events.publish('routine.updated', { routineId: routine.id });
        return sendJson(response, 200, { routine });
      }
      if (params && methodIs(request, 'DELETE')) {
        const deleted = await runtime.deleteRoutine(params.routineId);
        if (!deleted) return sendJson(response, 404, { error: 'Routine not found.', requestId });
        events.publish('routine.deleted', { routineId: params.routineId });
        return sendJson(response, 200, { deleted: true });
      }
      params = routePattern(url.pathname, '/api/routines/:routineId/run');
      if (params && methodIs(request, 'POST')) {
        const routineRun = await runtime.runRoutine(params.routineId, { scheduled: false });
        return sendJson(response, 202, { routineRun });
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/approvals') {
        const status = url.searchParams.get('status');
        const approvals = store.snapshot().approvals.filter((approval) => !status || approval.status === status).slice(-500).reverse();
        return sendJson(response, 200, { approvals });
      }
      params = routePattern(url.pathname, '/api/approvals/:approvalId/decision');
      if (params && methodIs(request, 'POST')) {
        const body = await readRequestJson(request, { limitBytes: resolvedConfig.maxRequestBodyBytes });
        const approval = await runtime.resolveApproval(params.approvalId, body.decision, 'user');
        return sendJson(response, 200, { approval });
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/runs') {
        const status = url.searchParams.get('status');
        const runs = store.snapshot().runs.filter((run) => !status || run.status === status).slice(-500).reverse().map(publicRun);
        return sendJson(response, 200, { runs });
      }
      params = routePattern(url.pathname, '/api/runs/:runId');
      if (params && methodIs(request, 'GET')) {
        const run = runtime.getRun(params.runId);
        if (!run) return sendJson(response, 404, { error: 'Run not found.', requestId });
        return sendJson(response, 200, { run });
      }

      if (methodIs(request, 'GET') && url.pathname === '/api/audit') {
        const limit = Math.min(Number(url.searchParams.get('limit') || 200), 2_000);
        return sendJson(response, 200, { records: await store.readAudit(limit) });
      }

      if (url.pathname.startsWith('/api/')) {
        return sendJson(response, 404, { error: 'API route not found.', requestId });
      }

      if (!['GET', 'HEAD'].includes(request.method || 'GET')) return sendText(response, 405, 'Method Not Allowed');
      const requested = url.pathname === '/' ? '/index.html' : url.pathname;
      const normalized = path.posix.normalize(requested).replace(/^\.\.\//, '');
      const candidate = path.resolve(resolvedConfig.publicDir, `.${normalized}`);
      if (!candidate.startsWith(`${resolvedConfig.publicDir}${path.sep}`) && candidate !== path.join(resolvedConfig.publicDir, 'index.html')) {
        return sendText(response, 403, 'Forbidden');
      }
      try {
        const stat = await fs.stat(candidate);
        if (!stat.isFile()) throw Object.assign(new Error('Not a file'), { code: 'ENOENT' });
        const content = await fs.readFile(candidate);
        response.writeHead(200, {
          'content-type': contentTypeFor(candidate),
          'content-length': content.length,
          'cache-control': 'no-cache',
          'content-security-policy': "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
        });
        if (methodIs(request, 'HEAD')) response.end();
        else response.end(content);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const fallback = await fs.readFile(path.join(resolvedConfig.publicDir, 'index.html'));
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': fallback.length,
          'cache-control': 'no-cache',
          'content-security-policy': "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
        });
        response.end(fallback);
      }
    } catch (error) {
      const statusCode = error.statusCode || (error.code === 'ENOENT' ? 404 : 500);
      logger.error('Request failed', { requestId, method: request.method, path: url.pathname, statusCode, error: error.message, stack: resolvedConfig.logLevel === 'debug' ? error.stack : undefined });
      if (!response.headersSent) sendJson(response, statusCode, { error: error.message || 'Internal Server Error', requestId });
      else response.end();
    }
  });

  let address = null;
  async function start() {
    if (server.listening) return address;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(resolvedConfig.port, resolvedConfig.host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    address = server.address();
    const displayHost = resolvedConfig.host.includes(':') ? `[${resolvedConfig.host}]` : resolvedConfig.host;
    const url = `http://${displayHost}:${address.port}`;
    logger.info('Constellation started', { url, provider: resolvedConfig.provider, model: resolvedConfig.model, dataDir: resolvedConfig.dataDir });
    return { ...address, url };
  }

  async function stop() {
    scheduler.stop();
    events.close();
    await browser.stop();
    if (!server.listening) return;
    await new Promise((resolve) => server.close(resolve));
  }

  return { config: resolvedConfig, logger, store, events, client, browser, tools, runtime, scheduler, server, start, stop };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const application = await createApplication();
  const address = await application.start();
  console.log(`\nConstellation is running at ${address.url}\n`);
  const shutdown = async (signal) => {
    application.logger.info('Shutting down', { signal });
    await application.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
