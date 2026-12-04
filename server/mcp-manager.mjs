import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { DEFAULT_BRIDGE_PORT, startBridgeServer } from './mcp-bridge.mjs';

const execFileAsync = promisify(execFile);

const MCP_SERVER_KEY = 'd-edits';
const LEGACY_SERVER_KEY = 'cutlite';

let managedClient = null;
let managedTransport = null;
let managedState = {
  running: false,
  starting: false,
  toolCount: 0,
  startedAt: null,
  lastError: null,
};

function getServerPath() {
  return path.resolve(process.cwd(), 'mcp', 'dist', 'server.js');
}

function getBridgeUrl() {
  return `http://127.0.0.1:${DEFAULT_BRIDGE_PORT}`;
}

function buildStdioConfig(forVsCode = false) {
  const serverPath = getServerPath().replace(/\\/g, '/');
  const base = {
    command: 'node',
    args: [serverPath],
    env: {
      DEDITS_BRIDGE_URL: getBridgeUrl(),
    },
  };
  return forVsCode ? { type: 'stdio', ...base } : base;
}

function getAgentDefinitions() {
  const home = os.homedir();
  const appData =
    process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support')
      : path.join(home, '.config'));

  const agyConfigDir = path.join(home, '.gemini', 'config');
  const agyPath = fs.existsSync(agyConfigDir)
    ? path.join(agyConfigDir, 'mcp_config.json')
    : path.join(home, '.gemini', 'antigravity', 'mcp_config.json');

  return [
    {
      id: 'antigravity',
      name: 'Antigravity',
      category: 'agent',
      description: 'Google Antigravity IDE & Agent',
      configPath: agyPath,
      format: 'json',
      rootKey: 'mcpServers',
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      category: 'cli',
      description: 'Anthropic Claude Code CLI',
      configPath: path.join(home, '.claude.json'),
      format: 'json',
      rootKey: 'mcpServers',
    },
    {
      id: 'gemini-cli',
      name: 'Gemini CLI',
      category: 'cli',
      description: 'Google Gemini CLI',
      configPath: path.join(home, '.gemini', 'settings.json'),
      format: 'json',
      rootKey: 'mcpServers',
    },
    {
      id: 'codex-cli',
      name: 'Codex CLI',
      category: 'cli',
      description: 'OpenAI Codex CLI',
      configPath: path.join(home, '.codex', 'config.toml'),
      format: 'toml',
      rootKey: 'mcp_servers',
    },
    {
      id: 'claude-desktop',
      name: 'Claude Desktop',
      category: 'app',
      description: 'Anthropic Claude Desktop App',
      configPath: path.join(appData, 'Claude', 'claude_desktop_config.json'),
      format: 'json',
      rootKey: 'mcpServers',
    },
    {
      id: 'cursor',
      name: 'Cursor',
      category: 'ide',
      description: 'Cursor AI Code Editor',
      configPath: path.join(home, '.cursor', 'mcp.json'),
      format: 'json',
      rootKey: 'mcpServers',
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      category: 'ide',
      description: 'Codeium Windsurf IDE',
      configPath: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      format: 'json',
      rootKey: 'mcpServers',
    },
    {
      id: 'vscode',
      name: 'VS Code',
      category: 'ide',
      description: 'VS Code Copilot MCP',
      configPath: path.join(appData, 'Code', 'User', 'mcp.json'),
      format: 'json',
      rootKey: 'servers',
      isVsCode: true,
    },
    {
      id: 'project',
      name: 'Project .mcp.json',
      category: 'project',
      description: 'Workspace local MCP config',
      configPath: path.resolve(process.cwd(), '.mcp.json'),
      format: 'json',
      rootKey: 'mcpServers',
    },
  ];
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function isTomlConfigured(content, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*\\[mcp_servers\\.(?:"${escaped}"|${escaped})\\]`, 'm').test(content);
}

function removeTomlServerSection(content, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sectionRe = new RegExp(
    `\\r?\\n?^\\[mcp_servers\\.(?:"${escaped}"|${escaped})(?:\\.[^\\]]+)?\\][\\s\\S]*?(?=^\\[|\\Z)`,
    'gm'
  );
  return content.replace(sectionRe, '').trim();
}

function buildTomlSection() {
  const serverPath = getServerPath().replace(/\\/g, '/');
  return [
    `[mcp_servers.${MCP_SERVER_KEY}]`,
    `command = "node"`,
    `args = ["${serverPath}"]`,
    ``,
    `[mcp_servers.${MCP_SERVER_KEY}.env]`,
    `DEDITS_BRIDGE_URL = "${getBridgeUrl()}"`,
  ].join('\n');
}

function inspectAgent(agent) {
  const exists = fs.existsSync(agent.configPath);
  const parentExists = fs.existsSync(path.dirname(agent.configPath));
  let configured = false;

  if (exists) {
    try {
      if (agent.format === 'toml') {
        const raw = fs.readFileSync(agent.configPath, 'utf8');
        configured = isTomlConfigured(raw, MCP_SERVER_KEY);
      } else {
        const data = readJsonSafe(agent.configPath);
        const container = data?.[agent.rootKey];
        configured = Boolean(container && typeof container === 'object' && container[MCP_SERVER_KEY]);
      }
    } catch {
      configured = false;
    }
  }

  return {
    id: agent.id,
    name: agent.name,
    category: agent.category,
    description: agent.description,
    configPath: agent.configPath,
    detected: exists || parentExists,
    configured,
  };
}

function configureAgent(agent) {
  fs.mkdirSync(path.dirname(agent.configPath), { recursive: true });

  if (agent.format === 'toml') {
    let raw = fs.existsSync(agent.configPath) ? fs.readFileSync(agent.configPath, 'utf8') : '';
    raw = removeTomlServerSection(raw, MCP_SERVER_KEY);
    raw = removeTomlServerSection(raw, LEGACY_SERVER_KEY);
    const section = buildTomlSection();
    const next = raw ? `${raw}\n\n${section}\n` : `${section}\n`;
    fs.writeFileSync(agent.configPath, next, 'utf8');
    return;
  }

  const data = readJsonSafe(agent.configPath);
  if (!data[agent.rootKey] || typeof data[agent.rootKey] !== 'object') {
    data[agent.rootKey] = {};
  }
  if (LEGACY_SERVER_KEY in data[agent.rootKey]) {
    delete data[agent.rootKey][LEGACY_SERVER_KEY];
  }
  data[agent.rootKey][MCP_SERVER_KEY] = buildStdioConfig(Boolean(agent.isVsCode));
  fs.writeFileSync(agent.configPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function unconfigureAgent(agent) {
  if (!fs.existsSync(agent.configPath)) return;

  if (agent.format === 'toml') {
    let raw = fs.readFileSync(agent.configPath, 'utf8');
    raw = removeTomlServerSection(raw, MCP_SERVER_KEY);
    raw = removeTomlServerSection(raw, LEGACY_SERVER_KEY);
    fs.writeFileSync(agent.configPath, raw ? `${raw}\n` : '', 'utf8');
    return;
  }

  const data = readJsonSafe(agent.configPath);
  if (data[agent.rootKey] && typeof data[agent.rootKey] === 'object') {
    delete data[agent.rootKey][MCP_SERVER_KEY];
    delete data[agent.rootKey][LEGACY_SERVER_KEY];
    fs.writeFileSync(agent.configPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  }
}

async function checkBridgeHealth() {
  try {
    const resp = await fetch(`${getBridgeUrl()}/health`);
    if (!resp.ok) return { running: false, connectedBrowsers: 0 };
    const data = await resp.json();
    return {
      running: Boolean(data?.ok),
      connectedBrowsers: Number(data?.connectedBrowsers || 0),
    };
  } catch {
    return { running: false, connectedBrowsers: 0 };
  }
}

async function getMcpStatus() {
  const bridge = await checkBridgeHealth();
  const serverPath = getServerPath();
  return {
    serverName: MCP_SERVER_KEY,
    serverPath,
    serverBuilt: fs.existsSync(serverPath),
    bridgePort: DEFAULT_BRIDGE_PORT,
    bridgeRunning: bridge.running,
    connectedBrowsers: bridge.connectedBrowsers,
    mcpRunning: managedState.running,
    mcpStarting: managedState.starting,
    toolCount: managedState.toolCount,
    startedAt: managedState.startedAt,
    lastError: managedState.lastError,
  };
}

async function ensureMcpBuilt() {
  const serverPath = getServerPath();
  if (fs.existsSync(serverPath)) return;

  const tscBin = path.resolve(
    process.cwd(),
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'tsc.cmd' : 'tsc'
  );
  if (!fs.existsSync(tscBin)) {
    throw new Error('TypeScript compiler not found. Run "npm run build:mcp" manually.');
  }
  await execFileAsync(tscBin, ['-p', 'tsconfig.mcp.json'], {
    cwd: process.cwd(),
    shell: process.platform === 'win32',
  });
}

async function stopManagedMcp() {
  try {
    if (managedClient) {
      await managedClient.close().catch(() => {});
    }
    if (managedTransport) {
      await managedTransport.close().catch(() => {});
    }
  } finally {
    managedClient = null;
    managedTransport = null;
    managedState.running = false;
    managedState.starting = false;
    managedState.startedAt = null;
  }
}

async function startManagedMcp() {
  if (managedState.running && managedClient) {
    return getMcpStatus();
  }
  if (managedState.starting) {
    return getMcpStatus();
  }

  managedState.starting = true;
  managedState.lastError = null;

  try {
    await startBridgeServer(DEFAULT_BRIDGE_PORT);
    await ensureMcpBuilt();

    const serverPath = getServerPath();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverPath],
      cwd: process.cwd(),
      env: {
        ...process.env,
        DEDITS_BRIDGE_URL: getBridgeUrl(),
        CUTLITE_BRIDGE_URL: getBridgeUrl(),
      },
    });

    const client = new Client(
      { name: 'dedits-mcp-manager', version: '1.0.0' },
      { capabilities: {} }
    );

    client.onclose = () => {
      managedClient = null;
      managedTransport = null;
      managedState.running = false;
      managedState.startedAt = null;
    };

    await client.connect(transport);
    const toolsRes = await client.listTools();

    managedClient = client;
    managedTransport = transport;
    managedState.running = true;
    managedState.starting = false;
    managedState.toolCount = Array.isArray(toolsRes?.tools) ? toolsRes.tools.length : 0;
    managedState.startedAt = Date.now();
    managedState.lastError = null;
  } catch (err) {
    await stopManagedMcp();
    managedState.lastError = err instanceof Error ? err.message : String(err);
    throw err;
  }

  return getMcpStatus();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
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

export function attachMcpManagerMiddleware(middlewares) {
  middlewares.use('/api/mcp/status', async (_req, res) => {
    try {
      const status = await getMcpStatus();
      sendJson(res, 200, { ok: true, ...status });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  middlewares.use('/api/mcp/start', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }
    try {
      const status = await startManagedMcp();
      sendJson(res, 200, { ok: true, ...status });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        ...(await getMcpStatus()),
      });
    }
  });

  middlewares.use('/api/mcp/stop', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }
    await stopManagedMcp();
    const status = await getMcpStatus();
    sendJson(res, 200, { ok: true, ...status });
  });

  middlewares.use('/api/mcp/agents', (_req, res) => {
    try {
      const agents = getAgentDefinitions().map(inspectAgent);
      sendJson(res, 200, {
        ok: true,
        serverName: MCP_SERVER_KEY,
        serverPath: getServerPath().replace(/\\/g, '/'),
        bridgeUrl: getBridgeUrl(),
        agents,
      });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  middlewares.use('/api/mcp/configure', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const defs = getAgentDefinitions();
      const targetIds = body.all
        ? defs.map((d) => d.id)
        : Array.isArray(body.agentIds)
          ? body.agentIds
          : [];

      const results = [];
      for (const id of targetIds) {
        const agent = defs.find((d) => d.id === id);
        if (!agent) continue;
        try {
          configureAgent(agent);
          results.push({ id: agent.id, name: agent.name, ok: true, configPath: agent.configPath });
        } catch (err) {
          results.push({
            id: agent.id,
            name: agent.name,
            ok: false,
            configPath: agent.configPath,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      sendJson(res, 200, {
        ok: true,
        results,
        agents: defs.map(inspectAgent),
      });
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  middlewares.use('/api/mcp/unconfigure', async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const defs = getAgentDefinitions();
      const targetIds = Array.isArray(body.agentIds) ? body.agentIds : [];

      for (const id of targetIds) {
        const agent = defs.find((d) => d.id === id);
        if (!agent) continue;
        try {
          unconfigureAgent(agent);
        } catch {
          // ignore
        }
      }

      sendJson(res, 200, {
        ok: true,
        agents: defs.map(inspectAgent),
      });
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
