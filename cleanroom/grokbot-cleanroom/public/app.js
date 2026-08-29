const state = {
  summary: null,
  selected: null,
  messages: [],
  activeTab: 'computer',
  search: '',
  modalSubmit: null,
  loadingMessages: false,
  computer: { botId: null, status: null, page: null, imageUrl: null, loading: false },
};

const elements = {
  botList: document.querySelector('#bot-list'),
  groupList: document.querySelector('#group-list'),
  sidebarSearch: document.querySelector('#sidebar-search'),
  selectedAvatar: document.querySelector('#selected-avatar'),
  selectedTitle: document.querySelector('#selected-title'),
  selectedSubtitle: document.querySelector('#selected-subtitle'),
  selectedStatus: document.querySelector('#selected-status'),
  messageList: document.querySelector('#message-list'),
  composer: document.querySelector('#composer'),
  messageInput: document.querySelector('#message-input'),
  sendButton: document.querySelector('#send-button'),
  composerContext: document.querySelector('#composer-context'),
  warning: document.querySelector('#configuration-warning'),
  providerChip: document.querySelector('#provider-chip'),
  inspector: document.querySelector('.inspector'),
  inspectorContent: document.querySelector('#inspector-content'),
  modal: document.querySelector('#modal'),
  modalForm: document.querySelector('#modal-form'),
  modalTitle: document.querySelector('#modal-title'),
  modalDescription: document.querySelector('#modal-description'),
  modalBody: document.querySelector('#modal-body'),
  modalSubmit: document.querySelector('#modal-submit'),
  toastRegion: document.querySelector('#toast-region'),
};

const accessToken = new URLSearchParams(location.search).get('access_token') || localStorage.getItem('constellation.accessToken') || '';
if (accessToken) localStorage.setItem('constellation.accessToken', accessToken);

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`);
  if (options.body !== undefined && !(options.body instanceof FormData)) headers.set('content-type', 'application/json');
  const response = await fetch(path, {
    ...options,
    headers,
    body: options.body === undefined || options.body instanceof FormData ? options.body : JSON.stringify(options.body),
  });
  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await response.json() : { error: await response.text() };
  if (!response.ok) throw new Error(body.error || `Request failed with HTTP ${response.status}`);
  return body;
}

async function authenticatedFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`);
  return fetch(path, { ...options, headers });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? `${parts[0][0]}${parts.at(-1)[0]}` : parts[0]?.slice(0, 2) || '?').toUpperCase();
}

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' }).format(date);
}

function statusLabel(status) {
  return String(status || 'idle').replaceAll('_', ' ');
}

function toast(message, type = 'success') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  elements.toastRegion.append(node);
  setTimeout(() => node.remove(), 4_500);
}

function selectedEntity() {
  if (!state.summary || !state.selected) return null;
  const collection = state.selected.type === 'bot' ? state.summary.bots : state.summary.groups;
  return collection.find((item) => item.id === state.selected.id) || null;
}

function findLastMessage(type, id) {
  if (!state.summary) return null;
  return null;
}

async function loadSummary({ preserveSelection = true } = {}) {
  const previous = preserveSelection ? state.selected : null;
  state.summary = await api('/api/summary');
  elements.warning.classList.toggle('hidden', state.summary.config.apiConfigured);
  elements.providerChip.textContent = `${state.summary.config.provider} / ${state.summary.config.model}`;

  const stillExists = previous && (previous.type === 'bot'
    ? state.summary.bots.some((bot) => bot.id === previous.id)
    : state.summary.groups.some((group) => group.id === previous.id));
  if (stillExists) state.selected = previous;
  else if (state.summary.bots.length) state.selected = { type: 'bot', id: state.summary.bots[0].id };
  else if (state.summary.groups.length) state.selected = { type: 'group', id: state.summary.groups[0].id };
  else state.selected = null;

  renderSidebar();
  renderHeader();
  renderInspector();
  if (!preserveSelection || !previous || previous.type !== state.selected?.type || previous.id !== state.selected?.id) await loadMessages();
}

function renderSidebar() {
  const query = state.search.toLowerCase();
  const bots = state.summary?.bots.filter((bot) => `${bot.name} ${bot.title} ${bot.description}`.toLowerCase().includes(query)) || [];
  const groups = state.summary?.groups.filter((group) => group.name.toLowerCase().includes(query)) || [];
  elements.botList.replaceChildren(...bots.map((bot) => entityRow('bot', bot)));
  elements.groupList.replaceChildren(...groups.map((group) => entityRow('group', group)));
}

function entityRow(type, entity) {
  const selected = state.selected?.type === type && state.selected.id === entity.id;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `entity-row${selected ? ' selected' : ''}`;
  button.dataset.type = type;
  button.dataset.id = entity.id;

  const avatar = document.createElement('div');
  avatar.className = `entity-avatar${type === 'group' ? ' group' : ''}`;
  avatar.textContent = initials(entity.name);

  const copy = document.createElement('div');
  copy.className = 'entity-copy';
  const name = document.createElement('div');
  name.className = 'entity-name';
  name.textContent = entity.name;
  const preview = document.createElement('div');
  preview.className = 'entity-preview';
  preview.textContent = type === 'bot' ? entity.title || entity.description || 'AI teammate' : `${entity.botIds.length} Bots`;
  copy.append(name, preview);

  const meta = document.createElement('div');
  meta.className = 'entity-meta';
  if (type === 'bot' && entity.unread) {
    const dot = document.createElement('span');
    dot.className = 'unread-dot';
    dot.title = `${entity.unread} unread`;
    meta.append(dot);
  } else if (type === 'bot') {
    meta.textContent = entity.status === 'working' ? 'Working' : '';
  }

  button.append(avatar, copy, meta);
  button.addEventListener('click', () => selectEntity(type, entity.id));
  return button;
}

async function selectEntity(type, id) {
  state.selected = { type, id };
  renderSidebar();
  renderHeader();
  renderInspector();
  await loadMessages();
}

function renderHeader() {
  const entity = selectedEntity();
  if (!entity) {
    elements.selectedAvatar.textContent = 'C';
    elements.selectedAvatar.className = 'entity-avatar large';
    elements.selectedTitle.textContent = 'Constellation';
    elements.selectedSubtitle.textContent = 'Create a Bot to begin';
    elements.selectedStatus.textContent = 'Idle';
    elements.selectedStatus.className = 'status-pill';
    elements.messageInput.disabled = true;
    elements.sendButton.disabled = true;
    elements.composerContext.textContent = 'No conversation selected';
    return;
  }
  elements.selectedAvatar.textContent = initials(entity.name);
  elements.selectedAvatar.className = `entity-avatar large${state.selected.type === 'group' ? ' group' : ''}`;
  elements.selectedTitle.textContent = entity.name;
  if (state.selected.type === 'bot') {
    elements.selectedSubtitle.textContent = [entity.title, entity.description].filter(Boolean).join(' - ') || 'AI teammate';
    elements.selectedStatus.textContent = statusLabel(entity.status);
    elements.selectedStatus.className = `status-pill ${entity.status || ''}`;
    elements.composerContext.textContent = `Message ${entity.name}. Use shared/... for cross-Bot files.`;
  } else {
    const names = entity.botIds.map((botId) => state.summary.bots.find((bot) => bot.id === botId)?.name).filter(Boolean);
    elements.selectedSubtitle.textContent = names.join(', ') || 'No Bots';
    elements.selectedStatus.textContent = `${names.length} Bots`;
    elements.selectedStatus.className = 'status-pill';
    elements.composerContext.textContent = 'Use @BotName to direct a group message; omit mentions to ask all members.';
  }
  elements.messageInput.disabled = false;
  elements.sendButton.disabled = !elements.messageInput.value.trim();
  elements.messageInput.placeholder = `Message ${entity.name}`;
}

async function loadMessages() {
  const selected = state.selected;
  if (!selected) {
    state.messages = [];
    renderMessages();
    return;
  }
  state.loadingMessages = true;
  const endpoint = selected.type === 'bot' ? `/api/bots/${selected.id}/messages` : `/api/groups/${selected.id}/messages`;
  try {
    const body = await api(endpoint);
    if (state.selected?.type === selected.type && state.selected.id === selected.id) {
      state.messages = body.messages;
      renderMessages();
      if (selected.type === 'bot') {
        const bot = state.summary.bots.find((candidate) => candidate.id === selected.id);
        if (bot) bot.unread = 0;
        renderSidebar();
      }
    }
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    state.loadingMessages = false;
  }
}

function renderMessageContent(container, content) {
  const source = String(content || '');
  const segments = source.split(/```/);
  segments.forEach((segment, index) => {
    if (index % 2 === 1) {
      const newline = segment.indexOf('\n');
      const code = newline >= 0 ? segment.slice(newline + 1) : segment;
      const pre = document.createElement('pre');
      const codeNode = document.createElement('code');
      codeNode.textContent = code.replace(/\n$/, '');
      pre.append(codeNode);
      container.append(pre);
      return;
    }
    const paragraphs = segment.split(/\n{2,}/);
    for (const paragraph of paragraphs) {
      if (!paragraph) continue;
      const p = document.createElement('p');
      p.textContent = paragraph;
      p.style.whiteSpace = 'pre-wrap';
      container.append(p);
    }
  });
}

function renderMessages() {
  elements.messageList.replaceChildren();
  if (!state.selected) {
    elements.messageList.append(emptyState('No teammate selected', 'Create or select a Bot, then give it a concrete outcome to own.'));
    return;
  }
  if (!state.messages.length) {
    const entity = selectedEntity();
    const text = state.selected.type === 'bot'
      ? `${entity.name} keeps a durable role, local workspace, memory, and model continuation. Give it a real task; it can use files, public web fetches, delegation, skills, routines, and approval-gated shell commands.`
      : 'Messages without an @mention go to every Bot in the group. Mention one or more Bots to direct the handoff.';
    elements.messageList.append(emptyState(`Start with ${entity.name}`, text));
    return;
  }

  for (const message of state.messages) {
    const wrapper = document.createElement('article');
    wrapper.className = `message ${message.role}`;
    const card = document.createElement('div');
    card.className = 'message-card';
    const author = document.createElement('div');
    author.className = 'message-author';
    const bot = message.botId ? state.summary.bots.find((candidate) => candidate.id === message.botId) : null;
    author.textContent = message.role === 'user' ? 'You' : message.role === 'system' ? 'System' : bot?.name || selectedEntity()?.name || 'Bot';
    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';
    renderMessageContent(bubble, message.content);
    const time = document.createElement('div');
    time.className = 'message-time';
    time.textContent = formatTime(message.createdAt);
    card.append(author, bubble, time);
    wrapper.append(card);
    elements.messageList.append(wrapper);
  }
  requestAnimationFrame(() => { elements.messageList.scrollTop = elements.messageList.scrollHeight; });
}

function emptyState(title, text) {
  const root = document.createElement('div');
  root.className = 'empty-state';
  const inner = document.createElement('div');
  inner.className = 'empty-state-inner';
  const heading = document.createElement('h2');
  heading.textContent = title;
  const paragraph = document.createElement('p');
  paragraph.textContent = text;
  inner.append(heading, paragraph);
  root.append(inner);
  return root;
}

function renderInspector() {
  document.querySelectorAll('.inspector-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.tab === state.activeTab));
  elements.inspectorContent.replaceChildren();
  if (!state.summary) return;
  if (state.activeTab === 'computer') renderComputerTab();
  else if (state.activeTab === 'routines') renderRoutinesTab();
  else if (state.activeTab === 'skills') renderSkillsTab();
  else if (state.activeTab === 'approvals') renderApprovalsTab();
  else if (state.activeTab === 'runs') renderRunsTab();
}

function section(title) {
  const node = document.createElement('section');
  node.className = 'inspector-section';
  const heading = document.createElement('h2');
  heading.textContent = title;
  node.append(heading);
  return node;
}

function card(title, text = '') {
  const node = document.createElement('div');
  node.className = 'inspector-card';
  const heading = document.createElement('h3');
  heading.textContent = title;
  node.append(heading);
  if (text) {
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    node.append(paragraph);
  }
  return node;
}

function actionButton(label, action, data = {}, className = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `small-button ${className}`.trim();
  button.textContent = label;
  button.dataset.action = action;
  Object.entries(data).forEach(([key, value]) => { button.dataset[key] = value; });
  return button;
}

function renderComputerTab() {
  const selected = selectedEntity();
  const selectedBot = selected && state.selected.type === 'bot' ? selected : null;

  const visual = document.createElement('div');
  visual.id = 'computer-preview';
  visual.className = 'placeholder-screen';
  visual.textContent = selectedBot
    ? `No active browser page for ${selectedBot.name}. The browser starts lazily when the Bot uses browser_open.`
    : 'Select a Bot to inspect its browser screen and workspace.';
  elements.inspectorContent.append(visual);

  if (selectedBot) {
    const previewActions = document.createElement('div');
    previewActions.className = 'card-actions computer-actions';
    previewActions.append(actionButton('Refresh screen', 'refresh-computer', { botId: selectedBot.id }));
    elements.inspectorContent.append(previewActions);
  }

  const systemSection = section('Runtime');
  const runtimeCard = card('Local-first control plane');
  const dl = document.createElement('dl');
  dl.className = 'meta-grid';
  const entries = [
    ['Provider', state.summary.config.provider],
    ['Model', state.summary.config.model],
    ['API key', state.summary.config.apiConfigured ? 'Configured server-side' : 'Not configured'],
    ['Time zone', state.summary.config.timeZone],
    ['Response continuity', state.summary.config.storeResponses ? 'Provider state + local transcript' : 'Local transcript fallback'],
    ['Shell', state.summary.config.shellApprovalRequired ? 'Approval-gated' : 'Enabled without approval'],
    ['Public fetch', state.summary.config.networkFetchEnabled ? 'SSRF-guarded' : 'Disabled'],
    ['xAI web search', state.summary.config.webSearchEnabled ? 'Enabled' : 'Disabled'],
    ['xAI X search', state.summary.config.xSearchEnabled ? 'Enabled' : 'Disabled'],
    ['Browser computer', state.summary.config.browserEnabled ? (state.summary.config.browserHeadless ? 'Enabled, headless' : 'Enabled, visible') : 'Disabled'],
    ['Browser clicks', state.summary.config.browserClickApprovalRequired ? 'Approval-gated' : 'Enabled without approval'],
    ['Browser submit', state.summary.config.browserSubmitApprovalRequired ? 'Approval-gated' : 'Enabled without approval'],
  ];
  for (const [label, value] of entries) {
    const dt = document.createElement('dt'); dt.textContent = label;
    const dd = document.createElement('dd'); dd.textContent = value;
    dl.append(dt, dd);
  }
  runtimeCard.append(dl);
  systemSection.append(runtimeCard);
  elements.inspectorContent.append(systemSection);

  if (selectedBot) {
    const botSection = section('Selected Bot');
    const botCard = card(selectedBot.name, selectedBot.description || selectedBot.title || 'AI teammate');
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    actions.append(
      actionButton('Edit profile', 'edit-bot', { botId: selectedBot.id }),
      actionButton('New routine', 'new-routine', { botId: selectedBot.id }),
      actionButton('Delete', 'delete-bot', { botId: selectedBot.id }, 'danger'),
    );
    botCard.append(actions);
    botSection.append(botCard);
    const workspaceCard = card('Workspace boundaries', `Private path: computer/bots/${selectedBot.id}\nShared handoff path: computer/shared\nBrowser profile: shared across all Bots`);
    botSection.append(workspaceCard);
    elements.inspectorContent.append(botSection);
    queueMicrotask(() => refreshComputerPreview(selectedBot.id));
  } else if (selected && state.selected.type === 'group') {
    const groupSection = section('Group members');
    for (const botId of selected.botIds) {
      const bot = state.summary.bots.find((candidate) => candidate.id === botId);
      if (bot) groupSection.append(card(bot.name, bot.title));
    }
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    actions.append(actionButton('Edit group', 'edit-group', { groupId: selected.id }), actionButton('Delete group', 'delete-group', { groupId: selected.id }, 'danger'));
    groupSection.append(actions);
    elements.inspectorContent.append(groupSection);
  }
}

async function refreshComputerPreview(botId) {
  const preview = document.querySelector('#computer-preview');
  if (!preview || !botId || state.computer.loading) return;
  state.computer.loading = true;
  preview.textContent = 'Inspecting browser computer...';
  try {
    const data = await api(`/api/computer/status?botId=${encodeURIComponent(botId)}`);
    state.computer.botId = botId;
    state.computer.status = data.status;
    state.computer.page = data.page;
    if (state.computer.imageUrl) {
      URL.revokeObjectURL(state.computer.imageUrl);
      state.computer.imageUrl = null;
    }
    if (!data.status.enabled) {
      preview.textContent = 'Browser automation is disabled by configuration.';
      return;
    }
    if (!data.status.available) {
      preview.textContent = 'No compatible Chrome, Chromium, or Edge executable was found. Set GROKBOT_BROWSER_PATH.';
      return;
    }
    if (!data.page?.active) {
      preview.textContent = 'No active browser page. Ask this Bot to open a public website; its persistent screen will appear here.';
      return;
    }
    const response = await authenticatedFetch(`/api/computer/screenshot?botId=${encodeURIComponent(botId)}&t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Screenshot failed with HTTP ${response.status}`);
    const blob = await response.blob();
    const imageUrl = URL.createObjectURL(blob);
    state.computer.imageUrl = imageUrl;
    preview.replaceChildren();
    const image = document.createElement('img');
    image.className = 'computer-screen-image';
    image.alt = `Current browser screen for ${selectedEntity()?.name || 'Bot'}`;
    image.src = imageUrl;
    const caption = document.createElement('div');
    caption.className = 'computer-caption';
    caption.textContent = [data.page.title, data.page.url].filter(Boolean).join(' - ') || 'Active browser page';
    preview.append(image, caption);
  } catch (error) {
    preview.textContent = `Browser preview unavailable: ${error.message}`;
  } finally {
    state.computer.loading = false;
  }
}

function renderRoutinesTab() {
  const selected = selectedEntity();
  const header = section('Scheduled work');
  const add = actionButton('Create routine', 'new-routine', state.selected?.type === 'bot' ? { botId: state.selected.id } : {});
  header.append(add);
  elements.inspectorContent.append(header);
  const routines = state.summary.routines.filter((routine) => !selected || state.selected.type !== 'bot' || routine.botId === selected.id);
  if (!routines.length) {
    elements.inspectorContent.append(card('No routines', 'A routine assigns a tested workflow to one Bot on a cron schedule.'));
    return;
  }
  for (const routine of routines) {
    const bot = state.summary.bots.find((candidate) => candidate.id === routine.botId);
    const node = card(routine.name, `${bot?.name || 'Unknown Bot'} - ${routine.schedule} (${routine.timeZone})\n${routine.instructions}`);
    const top = document.createElement('div');
    top.className = 'card-row';
    const badge = document.createElement('span');
    badge.className = `badge ${routine.enabled ? 'active' : ''}`;
    badge.textContent = routine.enabled ? 'Enabled' : 'Paused';
    node.prepend(top);
    top.append(document.createTextNode(''), badge);
    if (routine.nextRuns?.length) {
      const next = document.createElement('p');
      next.textContent = `Next: ${formatTime(routine.nextRuns[0])}`;
      node.append(next);
    }
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    actions.append(
      actionButton('Run now', 'run-routine', { routineId: routine.id }),
      actionButton(routine.enabled ? 'Pause' : 'Enable', 'toggle-routine', { routineId: routine.id, enabled: String(!routine.enabled) }),
      actionButton('Delete', 'delete-routine', { routineId: routine.id }, 'danger'),
    );
    node.append(actions);
    elements.inspectorContent.append(node);
  }
}

function renderSkillsTab() {
  const header = section('Reusable workflows');
  header.append(actionButton('Create skill', 'new-skill'));
  elements.inspectorContent.append(header);
  if (!state.summary.skills.length) {
    elements.inspectorContent.append(card('No skills', 'A skill records steps, validation rules, output requirements, and approval boundaries.'));
    return;
  }
  for (const skill of state.summary.skills) {
    const node = card(skill.name, skill.description || skill.instructions);
    if (skill.approvalPolicy) {
      const policy = document.createElement('p');
      policy.textContent = `Approval policy: ${skill.approvalPolicy}`;
      node.append(policy);
    }
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    actions.append(actionButton('Delete', 'delete-skill', { skillId: skill.id }, 'danger'));
    node.append(actions);
    elements.inspectorContent.append(node);
  }
}

function renderApprovalsTab() {
  const approvals = state.summary.approvals.filter((approval) => state.selected?.type !== 'bot' || approval.botId === state.selected.id);
  const header = section('Human decisions');
  const count = document.createElement('span');
  count.className = `badge ${approvals.length ? 'warning' : ''}`;
  count.textContent = `${approvals.length} pending`;
  header.append(count);
  elements.inspectorContent.append(header);
  if (!approvals.length) {
    elements.inspectorContent.append(card('Nothing waiting', 'Shell commands and selected consequential actions pause here before execution.'));
    return;
  }
  for (const approval of approvals) {
    const bot = state.summary.bots.find((candidate) => candidate.id === approval.botId);
    const node = card(approval.tool, `${bot?.name || 'Bot'} requests approval.\n${approval.summary}`);
    const args = document.createElement('pre');
    args.textContent = JSON.stringify(approval.arguments, null, 2);
    node.append(args);
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    actions.append(
      actionButton('Approve', 'resolve-approval', { approvalId: approval.id, decision: 'approve' }, 'approve'),
      actionButton('Deny', 'resolve-approval', { approvalId: approval.id, decision: 'deny' }, 'deny'),
    );
    node.append(actions);
    elements.inspectorContent.append(node);
  }
}

function renderRunsTab() {
  const header = section('Recent executions');
  elements.inspectorContent.append(header);
  const runs = state.summary.recentRuns.filter((run) => state.selected?.type !== 'bot' || run.botId === state.selected.id).slice(0, 40);
  if (!runs.length) {
    elements.inspectorContent.append(card('No runs yet', 'Each message, delegation, and routine creates an auditable run.'));
    return;
  }
  for (const run of runs) {
    const bot = state.summary.bots.find((candidate) => candidate.id === run.botId);
    const node = card(bot?.name || 'Deleted Bot', truncate(run.input, 180));
    const row = document.createElement('div');
    row.className = 'card-row';
    const badge = document.createElement('span');
    badge.className = `badge ${run.status === 'completed' ? 'active' : run.status === 'waiting_approval' ? 'warning' : ''}`;
    badge.textContent = statusLabel(run.status);
    const time = document.createElement('span');
    time.className = 'entity-meta';
    time.textContent = formatTime(run.createdAt);
    row.append(time, badge);
    node.prepend(row);
    const meta = document.createElement('p');
    meta.textContent = `${run.steps} model step${run.steps === 1 ? '' : 's'} - ${run.usage?.totalTokens || 0} tokens${run.usage?.costUsd ? ` - $${run.usage.costUsd.toFixed(6)}` : ''}`;
    node.append(meta);
    if (run.error) {
      const error = document.createElement('p');
      error.textContent = run.error;
      error.style.color = '#f6a3a9';
      node.append(error);
    }
    elements.inspectorContent.append(node);
  }
}

function truncate(text, limit) {
  const value = String(text || '');
  return value.length <= limit ? value : `${value.slice(0, limit)}...`;
}

function field({ name, label, type = 'text', value = '', placeholder = '', required = false, options = null, rows = 4 }) {
  const wrapper = document.createElement('div');
  wrapper.className = 'field';
  const labelNode = document.createElement('label');
  labelNode.htmlFor = `field-${name}`;
  labelNode.textContent = label;
  let input;
  if (type === 'textarea') {
    input = document.createElement('textarea');
    input.rows = rows;
    input.value = value;
  } else if (type === 'select') {
    input = document.createElement('select');
    for (const option of options || []) {
      const optionNode = document.createElement('option');
      optionNode.value = option.value;
      optionNode.textContent = option.label;
      optionNode.selected = option.value === value;
      input.append(optionNode);
    }
  } else {
    input = document.createElement('input');
    input.type = type;
    input.value = value;
  }
  input.id = `field-${name}`;
  input.name = name;
  input.placeholder = placeholder;
  input.required = required;
  wrapper.append(labelNode, input);
  return wrapper;
}

function openModal({ title, description = '', submitLabel = 'Save', body, onSubmit }) {
  elements.modalTitle.textContent = title;
  elements.modalDescription.textContent = description;
  elements.modalSubmit.textContent = submitLabel;
  elements.modalBody.replaceChildren(...body);
  state.modalSubmit = onSubmit;
  elements.modal.showModal();
  const first = elements.modalBody.querySelector('input, textarea, select');
  setTimeout(() => first?.focus(), 0);
}

function closeModal() {
  state.modalSubmit = null;
  elements.modal.close();
}

function formObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function openNewBot(existing = null) {
  openModal({
    title: existing ? `Edit ${existing.name}` : 'Create a Bot',
    description: 'A Bot is one persistent, named teammate with a durable role, workspace, memory, and conversation.',
    submitLabel: existing ? 'Save profile' : 'Create Bot',
    body: [
      field({ name: 'name', label: 'Name', value: existing?.name || '', placeholder: 'Researcher', required: true }),
      field({ name: 'title', label: 'Title', value: existing?.title || '', placeholder: 'Evidence and synthesis' }),
      field({ name: 'description', label: 'Durable description', type: 'textarea', value: existing?.description || '', rows: 3 }),
      field({ name: 'systemPrompt', label: 'Owner instructions', type: 'textarea', value: existing?.systemPrompt || '', rows: 7 }),
    ],
    onSubmit: async (form) => {
      const payload = formObject(form);
      const body = existing
        ? await api(`/api/bots/${existing.id}`, { method: 'PATCH', body: payload })
        : await api('/api/bots', { method: 'POST', body: payload });
      closeModal();
      toast(existing ? 'Bot profile updated.' : 'Bot created.');
      await loadSummary();
      await selectEntity('bot', body.bot.id);
    },
  });
}

function openGroup(existing = null) {
  const nameField = field({ name: 'name', label: 'Group name', value: existing?.name || '', placeholder: 'Launch team', required: true });
  const list = document.createElement('div');
  list.className = 'field';
  const label = document.createElement('label');
  label.textContent = 'Members';
  const checkboxes = document.createElement('div');
  checkboxes.className = 'checkbox-list';
  for (const bot of state.summary.bots) {
    const row = document.createElement('label');
    row.className = 'checkbox-row';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'botIds';
    input.value = bot.id;
    input.checked = existing?.botIds.includes(bot.id) || false;
    const span = document.createElement('span');
    span.textContent = bot.name;
    row.append(input, span);
    checkboxes.append(row);
  }
  list.append(label, checkboxes);
  openModal({
    title: existing ? `Edit ${existing.name}` : 'Create a group',
    description: 'Groups make handoffs visible. Use @BotName to direct a message, or omit mentions to ask all members.',
    submitLabel: existing ? 'Save group' : 'Create group',
    body: [nameField, list],
    onSubmit: async (form) => {
      const data = new FormData(form);
      const payload = { name: data.get('name'), botIds: data.getAll('botIds') };
      if (!payload.botIds.length) throw new Error('Select at least one Bot.');
      const body = existing
        ? await api(`/api/groups/${existing.id}`, { method: 'PATCH', body: payload })
        : await api('/api/groups', { method: 'POST', body: payload });
      closeModal();
      toast(existing ? 'Group updated.' : 'Group created.');
      await loadSummary();
      await selectEntity('group', body.group.id);
    },
  });
}

function openRoutine(preselectedBotId = null) {
  const botId = preselectedBotId || (state.selected?.type === 'bot' ? state.selected.id : state.summary.bots[0]?.id);
  openModal({
    title: 'Create a routine',
    description: 'Use a five-field cron expression. The routine runs in the selected IANA time zone and remains behind normal approval boundaries.',
    submitLabel: 'Create routine',
    body: [
      field({ name: 'name', label: 'Name', placeholder: 'Weekday research brief', required: true }),
      field({ name: 'botId', label: 'Owning Bot', type: 'select', value: botId, options: state.summary.bots.map((bot) => ({ value: bot.id, label: bot.name })) }),
      field({ name: 'schedule', label: 'Cron schedule', value: '0 8 * * 1-5', required: true }),
      field({ name: 'timeZone', label: 'IANA time zone', value: state.summary.config.timeZone, required: true }),
      field({ name: 'instructions', label: 'Workflow instructions', type: 'textarea', rows: 8, required: true, placeholder: 'Prepare the current brief. Cite sources. Do not send external messages.' }),
    ],
    onSubmit: async (form) => {
      await api('/api/routines', { method: 'POST', body: formObject(form) });
      closeModal();
      toast('Routine created.');
      state.activeTab = 'routines';
      await loadSummary();
    },
  });
}

function openSkill() {
  openModal({
    title: 'Create a skill',
    description: 'Record when to use the workflow, required inputs, steps, validation, output, and approval boundaries.',
    submitLabel: 'Save skill',
    body: [
      field({ name: 'name', label: 'Name', placeholder: 'Evidence-backed technical review', required: true }),
      field({ name: 'description', label: 'Description', type: 'textarea', rows: 3 }),
      field({ name: 'instructions', label: 'Workflow instructions', type: 'textarea', rows: 10, required: true }),
      field({ name: 'approvalPolicy', label: 'Approval policy', type: 'textarea', rows: 3, placeholder: 'Always require approval before external sends or production changes.' }),
    ],
    onSubmit: async (form) => {
      await api('/api/skills', { method: 'POST', body: formObject(form) });
      closeModal();
      toast('Skill saved.');
      state.activeTab = 'skills';
      await loadSummary();
    },
  });
}

function openSettings() {
  const config = state.summary.config;
  openModal({
    title: 'Runtime settings',
    description: 'Secrets are read only from the server process environment and are never returned to the browser.',
    submitLabel: 'Close',
    body: [
      field({ name: 'provider', label: 'Provider', value: config.provider, required: false }),
      field({ name: 'model', label: 'Model', value: config.model, required: false }),
      field({ name: 'baseUrl', label: 'Base URL', value: config.baseUrl, required: false }),
      field({ name: 'timeZone', label: 'Time zone', value: config.timeZone, required: false }),
      field({ name: 'webSearch', label: 'xAI web search', value: config.webSearchEnabled ? 'Enabled' : 'Disabled', required: false }),
      field({ name: 'browser', label: 'Browser computer', value: config.browserEnabled ? 'Enabled' : 'Disabled', required: false }),
      field({ name: 'browserClicks', label: 'Browser clicks', value: config.browserClickApprovalRequired ? 'Require approval' : 'Allowed without approval', required: false }),
      field({ name: 'browserSubmit', label: 'Browser form submit', value: config.browserSubmitApprovalRequired ? 'Require approval' : 'Allowed without approval', required: false }),
      field({ name: 'api', label: 'API key status', value: config.apiConfigured ? 'Configured server-side' : 'Missing XAI_API_KEY', required: false }),
    ].map((node) => { node.querySelector('input')?.setAttribute('readonly', ''); return node; }),
    onSubmit: async () => closeModal(),
  });
}

async function handleInspectorAction(button) {
  const action = button.dataset.action;
  if (!action) return;
  try {
    if (action === 'new-routine') return openRoutine(button.dataset.botId || null);
    if (action === 'new-skill') return openSkill();
    if (action === 'refresh-computer') return refreshComputerPreview(button.dataset.botId);
    if (action === 'edit-bot') return openNewBot(state.summary.bots.find((bot) => bot.id === button.dataset.botId));
    if (action === 'edit-group') return openGroup(state.summary.groups.find((group) => group.id === button.dataset.groupId));
    if (action === 'run-routine') {
      await api(`/api/routines/${button.dataset.routineId}/run`, { method: 'POST', body: {} });
      toast('Routine run queued.');
    } else if (action === 'toggle-routine') {
      await api(`/api/routines/${button.dataset.routineId}`, { method: 'PATCH', body: { enabled: button.dataset.enabled === 'true' } });
      toast('Routine updated.');
    } else if (action === 'delete-routine') {
      if (!confirm('Delete this routine? This cannot be undone.')) return;
      await api(`/api/routines/${button.dataset.routineId}`, { method: 'DELETE' });
      toast('Routine deleted.');
    } else if (action === 'delete-skill') {
      if (!confirm('Delete this skill?')) return;
      await api(`/api/skills/${button.dataset.skillId}`, { method: 'DELETE' });
      toast('Skill deleted.');
    } else if (action === 'resolve-approval') {
      await api(`/api/approvals/${button.dataset.approvalId}/decision`, { method: 'POST', body: { decision: button.dataset.decision } });
      toast(button.dataset.decision === 'approve' ? 'Tool call approved.' : 'Tool call denied.');
    } else if (action === 'delete-bot') {
      if (!confirm('Delete this Bot and its routines? Workspace files are retained on disk.')) return;
      await api(`/api/bots/${button.dataset.botId}`, { method: 'DELETE' });
      toast('Bot deleted.');
      state.selected = null;
    } else if (action === 'delete-group') {
      if (!confirm('Delete this group? Bot conversations remain.')) return;
      await api(`/api/groups/${button.dataset.groupId}`, { method: 'DELETE' });
      toast('Group deleted.');
      state.selected = null;
    }
    await loadSummary();
    await loadMessages();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function sendCurrentMessage() {
  const content = elements.messageInput.value.trim();
  if (!content || !state.selected) return;
  elements.sendButton.disabled = true;
  elements.messageInput.disabled = true;
  try {
    const endpoint = state.selected.type === 'bot'
      ? `/api/bots/${state.selected.id}/messages`
      : `/api/groups/${state.selected.id}/messages`;
    await api(endpoint, { method: 'POST', body: { content } });
    elements.messageInput.value = '';
    autoSizeComposer();
    await loadMessages();
    await loadSummary();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    elements.messageInput.disabled = false;
    elements.sendButton.disabled = !elements.messageInput.value.trim();
    elements.messageInput.focus();
  }
}

function autoSizeComposer() {
  elements.messageInput.style.height = 'auto';
  elements.messageInput.style.height = `${Math.min(elements.messageInput.scrollHeight, 210)}px`;
}

let refreshTimer = null;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    const selectedBefore = state.selected ? { ...state.selected } : null;
    await loadSummary();
    if (selectedBefore && state.selected?.type === selectedBefore.type && state.selected.id === selectedBefore.id) await loadMessages();
  }, 120);
}

function connectEvents() {
  const url = accessToken ? `/api/events?access_token=${encodeURIComponent(accessToken)}` : '/api/events';
  const stream = new EventSource(url);
  const types = ['bot.created', 'bot.updated', 'bot.deleted', 'group.created', 'group.updated', 'group.deleted', 'message.created', 'run.queued', 'run.started', 'run.step', 'run.completed', 'run.failed', 'run.waiting_approval', 'tool.completed', 'approval.requested', 'approval.resolved', 'routine.created', 'routine.updated', 'routine.deleted', 'skill.saved', 'skill.deleted', 'task.delegated'];
  types.forEach((type) => stream.addEventListener(type, scheduleRefresh));
  stream.onerror = () => {};
}

document.querySelector('#new-bot-button').addEventListener('click', () => openNewBot());
document.querySelector('#new-bot-inline').addEventListener('click', () => openNewBot());
document.querySelector('#new-group-button').addEventListener('click', () => openGroup());
document.querySelector('#settings-button').addEventListener('click', openSettings);
document.querySelector('#modal-close').addEventListener('click', closeModal);
document.querySelector('#modal-cancel').addEventListener('click', closeModal);

elements.sidebarSearch.addEventListener('input', () => {
  state.search = elements.sidebarSearch.value.trim();
  renderSidebar();
});

document.querySelectorAll('.inspector-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    state.activeTab = tab.dataset.tab;
    renderInspector();
  });
});

elements.inspectorContent.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (button) handleInspectorAction(button);
});

elements.composer.addEventListener('submit', (event) => {
  event.preventDefault();
  sendCurrentMessage();
});

elements.messageInput.addEventListener('input', () => {
  autoSizeComposer();
  elements.sendButton.disabled = !elements.messageInput.value.trim() || !state.selected;
});

elements.messageInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendCurrentMessage();
  }
});

elements.modalForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!state.modalSubmit) return;
  elements.modalSubmit.disabled = true;
  try {
    await state.modalSubmit(elements.modalForm);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    elements.modalSubmit.disabled = false;
  }
});

elements.modal.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeModal();
});

(async function boot() {
  try {
    await loadSummary({ preserveSelection: false });
    await loadMessages();
    connectEvents();
  } catch (error) {
    toast(error.message, 'error');
    elements.messageList.append(emptyState('Unable to connect', error.message));
  }
})();
