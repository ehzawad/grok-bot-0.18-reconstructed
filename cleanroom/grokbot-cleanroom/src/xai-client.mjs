import { id, sleep, truncateText } from './util.mjs';

export class ProviderError extends Error {
  constructor(message, { status = 0, code = null, body = null, retryable = false } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.code = code;
    this.body = body;
    this.retryable = retryable;
  }
}

function extractError(body, status) {
  const error = body?.error ?? body;
  return new ProviderError(
    error?.message || `Model provider returned HTTP ${status}`,
    {
      status,
      code: error?.code || error?.type || null,
      body,
      retryable: status === 408 || status === 409 || status === 429 || status >= 500,
    },
  );
}

export function responseText(response) {
  if (typeof response?.output_text === 'string' && response.output_text) return response.output_text;
  const pieces = [];
  for (const item of response?.output ?? []) {
    if (item.type !== 'message') continue;
    for (const content of item.content ?? []) {
      if (typeof content.text === 'string') pieces.push(content.text);
      else if (typeof content.output_text === 'string') pieces.push(content.output_text);
    }
  }
  return pieces.join('\n').trim();
}

export function responseFunctionCalls(response) {
  return (response?.output ?? [])
    .filter((item) => item.type === 'function_call')
    .map((item) => ({
      id: item.id || id('fc'),
      callId: item.call_id,
      name: item.name,
      arguments: item.arguments || '{}',
      status: item.status || 'completed',
    }));
}

export class XAIResponsesClient {
  constructor(config, logger) {
    this.config = config;
    this.logger = logger;
  }

  async createResponse({ input, instructions, tools = [], previousResponseId = null, promptCacheKey = null, signal = null }) {
    if (!this.config.apiKey) {
      throw new ProviderError('XAI_API_KEY is not configured. Add it to .env and restart the server.', { code: 'api_key_missing' });
    }

    const body = {
      model: this.config.model,
      input,
      tools,
      tool_choice: 'auto',
      parallel_tool_calls: true,
      store: this.config.storeResponses,
      reasoning: { effort: this.config.reasoningEffort },
    };
    if (!this.config.storeResponses) body.include = ['reasoning.encrypted_content'];
    if (instructions) body.instructions = instructions;
    if (previousResponseId) body.previous_response_id = previousResponseId;
    if (promptCacheKey) body.prompt_cache_key = promptCacheKey;

    let lastError = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(new Error('Model request timed out.')), this.config.requestTimeoutMs);
      const onAbort = () => controller.abort(signal.reason ?? new Error('Request aborted.'));
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      try {
        this.logger?.debug('Calling xAI Responses API', {
          model: this.config.model,
          previousResponseId,
          inputItems: Array.isArray(input) ? input.length : 1,
          toolCount: tools.length,
          attempt,
        });
        const response = await fetch(`${this.config.baseUrl}/responses`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.config.apiKey}`,
            'content-type': 'application/json',
            accept: 'application/json',
            'user-agent': 'grokbot-cleanroom/1.0',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const raw = await response.text();
        let parsed;
        try { parsed = raw ? JSON.parse(raw) : {}; } catch { parsed = { raw: truncateText(raw, 10_000) }; }
        if (!response.ok) throw extractError(parsed, response.status);
        return parsed;
      } catch (error) {
        const normalized = error instanceof ProviderError
          ? error
          : new ProviderError(error.message || 'Model request failed.', {
            code: error.name === 'AbortError' ? 'timeout' : 'network_error',
            retryable: error.name === 'AbortError' || error instanceof TypeError,
          });
        lastError = normalized;
        if (!normalized.retryable || attempt >= 3) throw normalized;
        const retryAfter = Math.min(8_000, 500 * (2 ** attempt)) + Math.floor(Math.random() * 250);
        this.logger?.warn('Retrying model request', { attempt: attempt + 1, retryAfter, error: normalized.message, code: normalized.code });
        await sleep(retryAfter, signal);
      } finally {
        clearTimeout(timeout);
        if (signal) signal.removeEventListener('abort', onAbort);
      }
    }
    throw lastError;
  }
}

export class MockResponsesClient {
  constructor(config, logger) {
    this.config = config;
    this.logger = logger;
    this.chains = new Map();
  }

  async createResponse({ input, previousResponseId = null }) {
    await sleep(15);
    const responseId = id('resp');
    const items = Array.isArray(input) ? input : [{ role: 'user', content: String(input) }];
    const text = items.map((item) => item.content ?? item.output ?? '').join('\n');

    if (items.some((item) => item.type === 'function_call_output')) {
      const outputs = items.filter((item) => item.type === 'function_call_output').map((item) => item.output).join('\n');
      return {
        id: responseId,
        status: 'completed',
        output_text: `Completed the requested tool work.\n\n${outputs}`,
        output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: `Completed the requested tool work.\n\n${outputs}` }] }],
        usage: { input_tokens: 8, output_tokens: 12, total_tokens: 20 },
      };
    }

    if (text.includes('__TEST_TOOL_LOOP__') || text.toLowerCase().includes('create a demo file')) {
      this.chains.set(responseId, true);
      return {
        id: responseId,
        status: 'completed',
        output: [{
          type: 'function_call',
          id: id('fc'),
          call_id: id('call'),
          name: 'write_file',
          arguments: JSON.stringify({ path: 'hello.txt', content: 'Hello from the clean-room agent runtime.\n' }),
          status: 'completed',
        }],
        usage: { input_tokens: 8, output_tokens: 10, total_tokens: 18 },
      };
    }

    if (text.toLowerCase().includes('run a command')) {
      return {
        id: responseId,
        status: 'completed',
        output: [{
          type: 'function_call',
          id: id('fc'),
          call_id: id('call'),
          name: 'run_command',
          arguments: JSON.stringify({ command: 'printf "approved-command\\n"' }),
          status: 'completed',
        }],
      };
    }

    const answer = previousResponseId
      ? `Mock continuation received: ${truncateText(text, 500)}`
      : `Mock agent received: ${truncateText(text, 500)}`;
    return {
      id: responseId,
      status: 'completed',
      output_text: answer,
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: answer }] }],
      usage: { input_tokens: 8, output_tokens: 10, total_tokens: 18 },
    };
  }
}

export function createProviderClient(config, logger) {
  if (config.provider === 'mock') return new MockResponsesClient(config, logger);
  if (config.provider !== 'xai') throw new Error(`Unsupported GROKBOT_PROVIDER: ${config.provider}`);
  return new XAIResponsesClient(config, logger);
}
