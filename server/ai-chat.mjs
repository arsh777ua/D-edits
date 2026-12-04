import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  callLlmStep,
  fetchProviderModels,
  testProviderConnection,
} from './llm-providers.mjs';

const SYSTEM_PROMPT = `You are the AI Video Editing Assistant built into D-EDITS, an interactive timeline video editor.
You edit the user's video by calling the provided D-EDITS MCP tools.

Guidelines:
1. Always inspect the current project state first using \`get_editor_state\` before making edits, unless you already have the exact state from this turn.
2. All timeline positions (\`startTime\`, \`playhead\`, \`time\`, \`duration\`, \`sourceStart\`, \`sourceEnd\`) are in seconds.
3. Track types are \`video\`, \`audio\`, \`text\`, \`captions\`, and \`graphics\`. Upper overlay layers use higher \`trackIndex\` (0 = base, 1+ = overlay).
4. Prefer clean, non-destructive edits. When splitting, trimming, or deleting, double-check clip IDs and timestamps from \`get_editor_state\`.
5. After completing edits, briefly summarize what you changed on the timeline so the user knows what happened.`;

let mcpClientPromise = null;

async function getMcpClient() {
  if (mcpClientPromise) {
    try {
      return await mcpClientPromise;
    } catch {
      mcpClientPromise = null;
    }
  }

  mcpClientPromise = (async () => {
    const serverPath = path.resolve(process.cwd(), 'mcp', 'dist', 'server.js');
    if (!fs.existsSync(serverPath)) {
      throw new Error(
        'MCP server build not found at mcp/dist/server.js. Run "npm run build:mcp" first.'
      );
    }

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverPath],
      cwd: process.cwd(),
      env: {
        ...process.env,
        DEDITS_BRIDGE_URL: `http://127.0.0.1:${process.env.DEDITS_BRIDGE_PORT || process.env.CUTLITE_BRIDGE_PORT || 8766}`,
        CUTLITE_BRIDGE_URL: `http://127.0.0.1:${process.env.DEDITS_BRIDGE_PORT || process.env.CUTLITE_BRIDGE_PORT || 8766}`,
      },
    });

    const client = new Client(
      { name: 'dedits-ai-chatbot', version: '1.0.0' },
      { capabilities: {} }
    );

    client.onclose = () => {
      mcpClientPromise = null;
    };

    await client.connect(transport);
    return client;
  })();

  return mcpClientPromise;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 10 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function sendSse(res, event, data) {
  if (!res.writableEnded) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}

function extractMcpText(result) {
  if (!result || !Array.isArray(result.content)) {
    return JSON.stringify(result ?? {});
  }
  return result.content
    .map((c) => (c.type === 'text' ? c.text : JSON.stringify(c)))
    .join('\n');
}

export function attachAiChatMiddleware(middlewares) {
  middlewares.use('/api/ai/tools', async (_req, res) => {
    try {
      const client = await getMcpClient();
      const { tools } = await client.listTools();
      sendJson(res, 200, {
        ok: true,
        tools: tools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  middlewares.use('/api/ai/models', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }
    try {
      const { config } = await readJsonBody(req);
      if (!config || !config.baseUrl) {
        sendJson(res, 400, { ok: false, error: 'Missing provider config or baseUrl' });
        return;
      }
      const models = await fetchProviderModels(config);
      sendJson(res, 200, { ok: true, models });
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  middlewares.use('/api/ai/test', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }
    try {
      const { config } = await readJsonBody(req);
      if (!config || !config.model) {
        sendJson(res, 400, { ok: false, error: 'Missing provider config or model' });
        return;
      }
      const result = await testProviderConnection(config);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  middlewares.use('/api/ai/chat', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) {
        abortController.abort();
      }
    });

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    try {
      const body = await readJsonBody(req);
      const { config, messages = [], maxSteps = 15 } = body;

      if (!config || !config.model) {
        sendSse(res, 'error', { message: 'Missing AI provider configuration or model.' });
        res.end();
        return;
      }

      const client = await getMcpClient();
      const { tools } = await client.listTools();

      const conversation = [...messages];
      const stepsLimit = Math.max(1, Math.min(Number(maxSteps) || 15, 30));

      for (let step = 0; step < stepsLimit; step++) {
        if (abortController.signal.aborted) break;

        const { text, toolCalls } = await callLlmStep({
          config,
          systemPrompt: config.systemPrompt?.trim()
            ? `${SYSTEM_PROMPT}\n\nUser custom instructions:\n${config.systemPrompt.trim()}`
            : SYSTEM_PROMPT,
          messages: conversation,
          tools,
          signal: abortController.signal,
        });

        if (text) {
          sendSse(res, 'message', { text });
        }

        if (!toolCalls || toolCalls.length === 0) {
          if (!text && step === 0) {
            sendSse(res, 'message', {
              text: '(The model returned an empty response. Check your model selection or provider logs.)',
            });
          }
          sendSse(res, 'done', { steps: step + 1 });
          res.end();
          return;
        }

        conversation.push({
          role: 'assistant',
          content: text,
          toolCalls,
        });

        for (const tc of toolCalls) {
          if (abortController.signal.aborted) break;

          sendSse(res, 'tool_call', {
            id: tc.id,
            name: tc.name,
            arguments: tc.arguments,
          });

          let toolText = '';
          let isError = false;
          try {
            const mcpRes = await client.callTool({
              name: tc.name,
              arguments: tc.arguments ?? {},
            });
            isError = Boolean(mcpRes?.isError);
            toolText = extractMcpText(mcpRes);
          } catch (err) {
            isError = true;
            toolText = err instanceof Error ? err.message : String(err);
          }

          sendSse(res, 'tool_result', {
            id: tc.id,
            name: tc.name,
            isError,
            result: toolText,
          });

          conversation.push({
            role: 'tool',
            toolCallId: tc.id,
            name: tc.name,
            content: toolText,
          });
        }
      }

      sendSse(res, 'done', {
        steps: stepsLimit,
        reachedLimit: true,
      });
      res.end();
    } catch (err) {
      if (!abortController.signal.aborted) {
        sendSse(res, 'error', {
          message: err instanceof Error ? err.message : String(err),
        });
      }
      if (!res.writableEnded) {
        res.end();
      }
    }
  });
}
