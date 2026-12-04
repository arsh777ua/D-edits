/**
 * Unified LLM Provider Adapters for OpenAI-compatible, Anthropic, and Gemini APIs.
 * Zero external dependencies — uses Node's built-in fetch.
 */

function stripTrailingSlashes(url) {
  return String(url || '').replace(/\/+$/, '');
}

/**
 * Recursively clean JSON Schema for strict providers (especially Gemini).
 */
function sanitizeSchemaForGemini(schema) {
  if (!schema || typeof schema !== 'object') return { type: 'object', properties: {} };
  if (Array.isArray(schema)) return schema.map(sanitizeSchemaForGemini);

  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === '$schema' || k === 'additionalProperties' || k === 'default' || k === 'title') {
      continue;
    }
    if (k === 'const') {
      out.enum = [v];
      continue;
    }
    if (k === 'properties' && v && typeof v === 'object') {
      const props = {};
      for (const [pk, pv] of Object.entries(v)) {
        props[pk] = sanitizeSchemaForGemini(pv);
      }
      out.properties = props;
    } else if (k === 'items' && v && typeof v === 'object') {
      out.items = sanitizeSchemaForGemini(v);
    } else if ((k === 'anyOf' || k === 'oneOf') && Array.isArray(v)) {
      // Pick first non-null branch for simple Gemini compatibility
      const nonNull = v.find((b) => b && b.type !== 'null') || v[0];
      Object.assign(out, sanitizeSchemaForGemini(nonNull));
    } else {
      out[k] = v;
    }
  }
  if (!out.type && out.properties) {
    out.type = 'object';
  }
  return out;
}

function sanitizeSchemaStandard(schema) {
  if (!schema || typeof schema !== 'object') {
    return { type: 'object', properties: {} };
  }
  const copy = { ...schema };
  delete copy.$schema;
  if (!copy.type && copy.properties) {
    copy.type = 'object';
  }
  return copy;
}

function parseCustomHeaders(rawHeaders) {
  if (!rawHeaders || typeof rawHeaders !== 'object') return {};
  const headers = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (k && typeof v === 'string' && v.trim()) {
      headers[k.trim()] = v.trim();
    }
  }
  return headers;
}

/**
 * Normalize internal conversation messages into provider-specific payloads and run one completion step.
 *
 * Internal message format:
 * - { role: 'user', content: string }
 * - { role: 'assistant', content: string, toolCalls?: Array<{ id, name, arguments }> }
 * - { role: 'tool', toolCallId: string, name: string, content: string }
 *
 * Returns:
 * - { text: string, toolCalls: Array<{ id: string, name: string, arguments: Record<string, unknown> }> }
 */
export async function callLlmStep({
  config,
  systemPrompt,
  messages,
  tools,
  signal,
}) {
  const format = config.apiFormat || 'openai';
  if (format === 'anthropic') {
    return callAnthropic({ config, systemPrompt, messages, tools, signal });
  }
  if (format === 'gemini') {
    return callGemini({ config, systemPrompt, messages, tools, signal });
  }
  return callOpenAiCompatible({ config, systemPrompt, messages, tools, signal });
}

async function callOpenAiCompatible({ config, systemPrompt, messages, tools, signal }) {
  const baseUrl = stripTrailingSlashes(config.baseUrl || 'https://api.openai.com/v1');
  const url = `${baseUrl}/chat/completions`;

  const formattedMessages = [];
  if (systemPrompt) {
    formattedMessages.push({ role: 'system', content: systemPrompt });
  }

  for (const msg of messages) {
    if (msg.role === 'user') {
      formattedMessages.push({ role: 'user', content: msg.content || '' });
    } else if (msg.role === 'assistant') {
      const entry = {
        role: 'assistant',
        content: msg.content || null,
      };
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments ?? {}),
          },
        }));
      }
      formattedMessages.push(entry);
    } else if (msg.role === 'tool') {
      formattedMessages.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
      });
    }
  }

  const body = {
    model: config.model,
    messages: formattedMessages,
  };

  if (tools && tools.length > 0) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters: sanitizeSchemaStandard(t.inputSchema),
      },
    }));
    body.tool_choice = 'auto';
  }

  const headers = {
    'Content-Type': 'application/json',
    ...parseCustomHeaders(config.customHeaders),
  };
  if (config.apiKey && config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }
  if (config.providerId === 'openrouter') {
    headers['HTTP-Referer'] = 'http://localhost:5173';
    headers['X-Title'] = 'D-EDITS Video Editor';
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg = data?.error?.message || data?.message || JSON.stringify(data) || `HTTP ${resp.status}`;
    throw new Error(`Provider error (${resp.status}): ${errMsg}`);
  }

  const choice = data?.choices?.[0];
  const message = choice?.message || {};
  let text = '';
  if (typeof message.content === 'string') {
    text = message.content;
  } else if (Array.isArray(message.content)) {
    text = message.content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('');
  }
  const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];

  const toolCalls = rawCalls.map((tc, idx) => {
    let parsedArgs = {};
    try {
      const raw = tc?.function?.arguments;
      parsedArgs = typeof raw === 'string' ? (raw.trim() ? JSON.parse(raw) : {}) : (raw || {});
    } catch {
      parsedArgs = {};
    }
    return {
      id: tc.id || `call_${Date.now()}_${idx}`,
      name: tc?.function?.name || '',
      arguments: parsedArgs,
    };
  });

  return { text, toolCalls };
}

async function callAnthropic({ config, systemPrompt, messages, tools, signal }) {
  const baseUrl = stripTrailingSlashes(config.baseUrl || 'https://api.anthropic.com/v1');
  const url = `${baseUrl}/messages`;

  const formattedMessages = [];
  for (const msg of messages) {
    if (msg.role === 'user') {
      formattedMessages.push({ role: 'user', content: msg.content || '' });
    } else if (msg.role === 'assistant') {
      const blocks = [];
      if (msg.content) {
        blocks.push({ type: 'text', text: msg.content });
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: tc.arguments ?? {},
          });
        }
      }
      formattedMessages.push({
        role: 'assistant',
        content: blocks.length > 0 ? blocks : [{ type: 'text', text: '' }],
      });
    } else if (msg.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: msg.toolCallId,
        content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
      };
      // Anthropic expects consecutive tool_results grouped into a single user message
      const prev = formattedMessages[formattedMessages.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        prev.content.push(block);
      } else {
        formattedMessages.push({ role: 'user', content: [block] });
      }
    }
  }

  const body = {
    model: config.model,
    max_tokens: 4096,
    messages: formattedMessages,
  };
  if (systemPrompt) {
    body.system = systemPrompt;
  }
  if (tools && tools.length > 0) {
    body.tools = tools.map((t) => ({
      name: t.name,
      description: t.description || '',
      input_schema: sanitizeSchemaStandard(t.inputSchema),
    }));
  }

  const headers = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
    ...parseCustomHeaders(config.customHeaders),
  };
  if (config.apiKey && config.apiKey.trim()) {
    headers['x-api-key'] = config.apiKey.trim();
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg = data?.error?.message || data?.message || JSON.stringify(data) || `HTTP ${resp.status}`;
    throw new Error(`Anthropic error (${resp.status}): ${errMsg}`);
  }

  const blocks = Array.isArray(data?.content) ? data.content : [];
  const textParts = [];
  const toolCalls = [];

  for (const block of blocks) {
    if (block.type === 'text' && block.text) {
      textParts.push(block.text);
    } else if (block.type === 'tool_use') {
      toolCalls.push({
        id: block.id || `toolu_${Date.now()}_${toolCalls.length}`,
        name: block.name,
        arguments: block.input && typeof block.input === 'object' ? block.input : {},
      });
    }
  }

  return { text: textParts.join('\n'), toolCalls };
}

async function callGemini({ config, systemPrompt, messages, tools, signal }) {
  const baseUrl = stripTrailingSlashes(
    config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
  );
  const model = encodeURIComponent(config.model || 'gemini-2.5-flash');
  const url = `${baseUrl}/models/${model}:generateContent`;

  const contents = [];
  for (const msg of messages) {
    if (msg.role === 'user') {
      contents.push({
        role: 'user',
        parts: [{ text: msg.content || '' }],
      });
    } else if (msg.role === 'assistant') {
      const parts = [];
      if (msg.content) {
        parts.push({ text: msg.content });
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          parts.push({
            functionCall: {
              name: tc.name,
              args: tc.arguments ?? {},
            },
          });
        }
      }
      contents.push({
        role: 'model',
        parts: parts.length > 0 ? parts : [{ text: '' }],
      });
    } else if (msg.role === 'tool') {
      let parsedResult;
      try {
        parsedResult = JSON.parse(msg.content);
      } catch {
        parsedResult = { text: msg.content };
      }
      const part = {
        functionResponse: {
          name: msg.name,
          response: { result: parsedResult },
        },
      };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === 'user' && prev.parts?.[0]?.functionResponse) {
        prev.parts.push(part);
      } else {
        contents.push({ role: 'user', parts: [part] });
      }
    }
  }

  const body = { contents };
  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }
  if (tools && tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description || '',
          parameters: sanitizeSchemaForGemini(t.inputSchema),
        })),
      },
    ];
  }

  const headers = {
    'Content-Type': 'application/json',
    ...parseCustomHeaders(config.customHeaders),
  };
  if (config.apiKey && config.apiKey.trim()) {
    headers['x-goog-api-key'] = config.apiKey.trim();
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg = data?.error?.message || data?.message || JSON.stringify(data) || `HTTP ${resp.status}`;
    throw new Error(`Gemini error (${resp.status}): ${errMsg}`);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const textParts = [];
  const toolCalls = [];

  for (const part of parts) {
    if (part.text) {
      textParts.push(part.text);
    } else if (part.functionCall) {
      toolCalls.push({
        id: `gemini_${Date.now()}_${toolCalls.length}`,
        name: part.functionCall.name,
        arguments:
          part.functionCall.args && typeof part.functionCall.args === 'object'
            ? part.functionCall.args
            : {},
      });
    }
  }

  return { text: textParts.join('\n'), toolCalls };
}

export async function testProviderConnection(config) {
  const result = await callLlmStep({
    config,
    systemPrompt: 'Reply with OK.',
    messages: [{ role: 'user', content: 'Say OK.' }],
    tools: [],
  });
  return { ok: true, reply: result.text || 'Connected' };
}

/**
 * Fetch available model IDs from the provider's /models endpoint.
 */
export async function fetchProviderModels(config) {
  const format = config.apiFormat || 'openai';
  const customHeaders = parseCustomHeaders(config.customHeaders);

  if (format === 'gemini') {
    const baseUrl = stripTrailingSlashes(
      config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
    );
    const headers = { ...customHeaders };
    if (config.apiKey && config.apiKey.trim()) {
      headers['x-goog-api-key'] = config.apiKey.trim();
    }
    const resp = await fetch(`${baseUrl}/models`, { headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const errMsg = data?.error?.message || `HTTP ${resp.status}`;
      throw new Error(`Failed to fetch models: ${errMsg}`);
    }
    const models = (Array.isArray(data?.models) ? data.models : [])
      .map((m) => String(m?.name || '').replace(/^models\//, ''))
      .filter(Boolean);
    return Array.from(new Set(models));
  }

  if (format === 'anthropic') {
    const baseUrl = stripTrailingSlashes(config.baseUrl || 'https://api.anthropic.com/v1');
    const headers = {
      'anthropic-version': '2023-06-01',
      ...customHeaders,
    };
    if (config.apiKey && config.apiKey.trim()) {
      headers['x-api-key'] = config.apiKey.trim();
    }
    const resp = await fetch(`${baseUrl}/models`, { headers });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const errMsg = data?.error?.message || `HTTP ${resp.status}`;
      throw new Error(`Failed to fetch models: ${errMsg}`);
    }
    const models = (Array.isArray(data?.data) ? data.data : [])
      .map((m) => String(m?.id || ''))
      .filter(Boolean);
    return Array.from(new Set(models));
  }

  // OpenAI-compatible (/models)
  const baseUrl = stripTrailingSlashes(config.baseUrl || 'https://api.openai.com/v1');
  const headers = { ...customHeaders };
  if (config.apiKey && config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }
  const resp = await fetch(`${baseUrl}/models`, { headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg = data?.error?.message || data?.message || `HTTP ${resp.status}`;
    throw new Error(`Failed to fetch models: ${errMsg}`);
  }

  const list = Array.isArray(data?.data)
    ? data.data
    : Array.isArray(data?.models)
      ? data.models
      : Array.isArray(data)
        ? data
        : [];

  const models = list
    .map((m) => (typeof m === 'string' ? m : String(m?.id || m?.name || '')))
    .filter(Boolean);

  return Array.from(new Set(models));
}
