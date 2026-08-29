import { loadConfig } from '../src/config.mjs';
import { Logger } from '../src/util.mjs';
import { StateStore } from '../src/store.mjs';

const config = loadConfig();
const logger = new Logger({ level: config.logLevel, secrets: [config.apiKey] });
const store = new StateStore({ stateFile: config.stateFile, auditFile: config.auditFile, computerDir: config.computerDir, logger });
await store.init();
const state = store.snapshot();
const [coordinator, researcher, engineer] = state.bots;
const messages = [
  [coordinator.id, 'user', 'Build a concise launch brief. Ask Researcher for primary-source evidence and Engineer for a verification checklist.'],
  [coordinator.id, 'assistant', 'I split the work into two bounded handoffs and created shared/launch-context.md so both specialists use the same scope. I will consolidate their results after they post back.'],
  [researcher.id, 'user', 'Find primary evidence for the launch brief and save citations to shared/research-notes.md.'],
  [researcher.id, 'assistant', 'Research notes are complete in shared/research-notes.md. I separated verified facts from inference and flagged two unresolved claims.'],
  [engineer.id, 'user', 'Create a verification checklist for the launch and save it to shared/verification.md.'],
  [engineer.id, 'assistant', 'Verification checklist completed. It includes preflight, rollback, health checks, and post-deploy evidence collection.'],
];
for (const [botId, role, content] of messages) {
  await store.addMessage({ role, content, botId: role === 'assistant' ? botId : null, conversationType: 'bot', conversationId: botId, source: role === 'assistant' ? 'bot' : 'user' });
}
if (!store.snapshot().skills.length) {
  await store.transact((draft) => draft.skills.push({
    id: 'skill_demo_review', name: 'Evidence-backed review', description: 'Inspect, verify, and report with provenance.',
    instructions: 'Inspect primary sources, record assumptions, verify output, and return evidence.', approvalPolicy: 'External sends and production changes require approval.',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), createdByBotId: researcher.id,
  }));
}
console.log(`Demo state written to ${config.stateFile}`);
