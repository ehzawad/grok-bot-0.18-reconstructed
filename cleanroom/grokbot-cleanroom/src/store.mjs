import fs from 'node:fs/promises';
import path from 'node:path';
import { appendJsonLine, atomicWriteJson, deepClone, id, normalizeName, nowIso } from './util.mjs';

function defaultState() {
  const createdAt = nowIso();
  const coordinatorId = id('bot');
  const researcherId = id('bot');
  const engineerId = id('bot');
  return {
    schemaVersion: 1,
    createdAt,
    updatedAt: createdAt,
    bots: [
      {
        id: coordinatorId,
        name: 'Coordinator',
        title: 'Chief of staff',
        description: 'Owns outcomes end to end, delegates specialist work, and keeps approval boundaries explicit.',
        systemPrompt: 'Coordinate work across the other bots. Decompose only when delegation improves quality or speed. Return a consolidated result.',
        status: 'idle',
        previousResponseId: null,
        memory: {},
        createdAt,
        updatedAt: createdAt,
        unread: 0,
        lastError: null,
      },
      {
        id: researcherId,
        name: 'Researcher',
        title: 'Evidence and synthesis',
        description: 'Finds evidence, compares sources, and produces provenance-aware research notes.',
        systemPrompt: 'Prefer primary sources. Distinguish facts, inference, and unresolved uncertainty. Save durable findings in workspace files.',
        status: 'idle',
        previousResponseId: null,
        memory: {},
        createdAt,
        updatedAt: createdAt,
        unread: 0,
        lastError: null,
      },
      {
        id: engineerId,
        name: 'Engineer',
        title: 'Implementation and verification',
        description: 'Builds software, runs checks, and reports concrete verification evidence.',
        systemPrompt: 'Implement the smallest complete solution. Inspect existing files before editing, run verification, and report what actually passed.',
        status: 'idle',
        previousResponseId: null,
        memory: {},
        createdAt,
        updatedAt: createdAt,
        unread: 0,
        lastError: null,
      },
    ],
    groups: [
      {
        id: id('grp'),
        name: 'Delivery team',
        botIds: [coordinatorId, researcherId, engineerId],
        createdAt,
        updatedAt: createdAt,
      },
    ],
    messages: [],
    runs: [],
    approvals: [],
    tasks: [],
    skills: [],
    routines: [],
    routineRuns: [],
  };
}

function migrateState(state) {
  if (!state || typeof state !== 'object') return defaultState();
  const base = defaultState();
  return {
    ...base,
    ...state,
    schemaVersion: 1,
    bots: Array.isArray(state.bots) ? state.bots : base.bots,
    groups: Array.isArray(state.groups) ? state.groups : [],
    messages: Array.isArray(state.messages) ? state.messages : [],
    runs: Array.isArray(state.runs) ? state.runs : [],
    approvals: Array.isArray(state.approvals) ? state.approvals : [],
    tasks: Array.isArray(state.tasks) ? state.tasks : [],
    skills: Array.isArray(state.skills) ? state.skills : [],
    routines: Array.isArray(state.routines) ? state.routines : [],
    routineRuns: Array.isArray(state.routineRuns) ? state.routineRuns : [],
  };
}

export class StateStore {
  constructor({ stateFile, auditFile, computerDir, logger }) {
    this.stateFile = stateFile;
    this.auditFile = auditFile;
    this.computerDir = computerDir;
    this.logger = logger;
    this.state = null;
    this.tail = Promise.resolve();
  }

  async init() {
    await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
    await fs.mkdir(this.computerDir, { recursive: true });
    await fs.mkdir(path.join(this.computerDir, 'shared'), { recursive: true });
    try {
      const raw = await fs.readFile(this.stateFile, 'utf8');
      this.state = migrateState(JSON.parse(raw));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        const backup = `${this.stateFile}.corrupt-${Date.now()}`;
        try { await fs.rename(this.stateFile, backup); } catch {}
        this.logger?.warn('State file was unreadable; starting from a new state.', { error: error.message, backup });
      }
      this.state = defaultState();
      await atomicWriteJson(this.stateFile, this.state);
    }
    for (const bot of this.state.bots) {
      await fs.mkdir(path.join(this.computerDir, 'bots', bot.id), { recursive: true });
    }
    return this.snapshot();
  }

  snapshot() {
    if (!this.state) throw new Error('StateStore.init() must be called first.');
    return deepClone(this.state);
  }

  async transact(mutator, audit = null) {
    const operation = async () => {
      const draft = deepClone(this.state);
      const result = await mutator(draft);
      draft.updatedAt = nowIso();
      this.state = draft;
      await atomicWriteJson(this.stateFile, draft);
      if (audit) await this.audit(audit);
      return deepClone(result);
    };
    const next = this.tail.then(operation, operation);
    this.tail = next.catch(() => {});
    return next;
  }

  async audit(entry) {
    const record = {
      id: id('audit'),
      at: nowIso(),
      ...entry,
    };
    await appendJsonLine(this.auditFile, record);
    return record;
  }

  async readAudit(limit = 200) {
    try {
      const raw = await fs.readFile(this.auditFile, 'utf8');
      return raw.trim().split('\n').filter(Boolean).slice(-limit).map((line) => JSON.parse(line));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async createBot(input = {}) {
    const createdAt = nowIso();
    const bot = {
      id: id('bot'),
      name: normalizeName(input.name, 'New Bot'),
      title: String(input.title ?? 'AI teammate').trim().slice(0, 120),
      description: String(input.description ?? '').trim().slice(0, 2_000),
      systemPrompt: String(input.systemPrompt ?? '').trim().slice(0, 20_000),
      status: 'idle',
      previousResponseId: null,
      memory: {},
      createdAt,
      updatedAt: createdAt,
      unread: 0,
      lastError: null,
    };
    await fs.mkdir(path.join(this.computerDir, 'bots', bot.id), { recursive: true });
    return this.transact((state) => {
      state.bots.push(bot);
      return bot;
    }, { type: 'bot.created', actor: 'user', botId: bot.id, name: bot.name });
  }

  async updateBot(botId, patch = {}) {
    return this.transact((state) => {
      const bot = state.bots.find((candidate) => candidate.id === botId);
      if (!bot) return null;
      if (patch.name !== undefined) bot.name = normalizeName(patch.name, bot.name);
      if (patch.title !== undefined) bot.title = String(patch.title).trim().slice(0, 120);
      if (patch.description !== undefined) bot.description = String(patch.description).trim().slice(0, 2_000);
      if (patch.systemPrompt !== undefined) bot.systemPrompt = String(patch.systemPrompt).trim().slice(0, 20_000);
      if (patch.status !== undefined) bot.status = patch.status;
      if (patch.previousResponseId !== undefined) bot.previousResponseId = patch.previousResponseId;
      if (patch.memory !== undefined) bot.memory = patch.memory;
      if (patch.unread !== undefined) bot.unread = patch.unread;
      if (patch.lastError !== undefined) bot.lastError = patch.lastError;
      bot.updatedAt = nowIso();
      return bot;
    }, { type: 'bot.updated', actor: 'system', botId, fields: Object.keys(patch) });
  }

  async deleteBot(botId) {
    return this.transact((state) => {
      const index = state.bots.findIndex((candidate) => candidate.id === botId);
      if (index < 0) return false;
      state.bots.splice(index, 1);
      state.groups.forEach((group) => { group.botIds = group.botIds.filter((idValue) => idValue !== botId); });
      state.routines = state.routines.filter((routine) => routine.botId !== botId);
      return true;
    }, { type: 'bot.deleted', actor: 'user', botId });
  }

  async addMessage(message) {
    const record = {
      id: id('msg'),
      createdAt: nowIso(),
      role: 'user',
      content: '',
      conversationType: 'bot',
      conversationId: message.botId,
      ...message,
    };
    return this.transact((state) => {
      state.messages.push(record);
      if (state.messages.length > 20_000) state.messages.splice(0, state.messages.length - 20_000);
      return record;
    });
  }

  listMessages(conversationType, conversationId, limit = 500) {
    return this.snapshot().messages
      .filter((message) => message.conversationType === conversationType && message.conversationId === conversationId)
      .slice(-limit);
  }
}
