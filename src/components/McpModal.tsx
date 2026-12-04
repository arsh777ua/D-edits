import {
  Check,
  CheckCircle2,
  Loader2,
  Play,
  Plug,
  RefreshCw,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

export interface McpStatusInfo {
  serverName: string;
  serverPath: string;
  serverBuilt: boolean;
  bridgePort: number;
  bridgeRunning: boolean;
  connectedBrowsers: number;
  mcpRunning: boolean;
  mcpStarting: boolean;
  toolCount: number;
  startedAt: number | null;
  lastError: string | null;
}

export interface McpAgentInfo {
  id: string;
  name: string;
  category: 'agent' | 'cli' | 'ide' | 'app' | 'project';
  description: string;
  configPath: string;
  detected: boolean;
  configured: boolean;
}

interface McpModalProps {
  open: boolean;
  onClose: () => void;
  onStatusChange?: (status: McpStatusInfo) => void;
}

const CATEGORY_LABEL: Record<McpAgentInfo['category'], string> = {
  agent: 'Agent',
  cli: 'CLI',
  ide: 'IDE',
  app: 'App',
  project: 'Project',
};

export function McpModal({ open, onClose, onStatusChange }: McpModalProps) {
  const [status, setStatus] = useState<McpStatusInfo | null>(null);
  const [agents, setAgents] = useState<McpAgentInfo[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [serverBusy, setServerBusy] = useState(false);
  const [configuring, setConfiguring] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, agentsRes] = await Promise.all([
        fetch('/api/mcp/status').then((r) => r.json()),
        fetch('/api/mcp/agents').then((r) => r.json()),
      ]);
      if (statusRes?.ok) {
        setStatus(statusRes);
        onStatusChange?.(statusRes);
      }
      if (agentsRes?.ok && Array.isArray(agentsRes.agents)) {
        setAgents(agentsRes.agents);
        setSelectedIds((prev) => {
          if (prev.size > 0) return prev;
          const initial = new Set<string>();
          for (const a of agentsRes.agents as McpAgentInfo[]) {
            if (a.detected || a.configured) initial.add(a.id);
          }
          return initial;
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to load MCP status',
      });
    } finally {
      setLoading(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    if (!open) return;
    void loadAll();
  }, [open, loadAll]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleToggleServer = async () => {
    setServerBusy(true);
    setFeedback(null);
    try {
      const endpoint = status?.mcpRunning ? '/api/mcp/stop' : '/api/mcp/start';
      const res = await fetch(endpoint, { method: 'POST' });
      const data = await res.json();
      if (data?.serverName) {
        setStatus(data);
        onStatusChange?.(data);
      }
      if (!res.ok || !data.ok) {
        setFeedback({
          ok: false,
          text: data?.error || 'Failed to update MCP server state',
        });
      } else {
        setFeedback({
          ok: true,
          text: data.mcpRunning
            ? `D-EDITS MCP server started (${data.toolCount} tools ready)`
            : 'D-EDITS MCP server stopped',
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Request failed',
      });
    } finally {
      setServerBusy(false);
    }
  };

  const toggleAgent = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfigure = async (all: boolean) => {
    const targetIds = all ? agents.map((a) => a.id) : Array.from(selectedIds);
    if (targetIds.length === 0) return;

    setConfiguring(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/mcp/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(all ? { all: true } : { agentIds: targetIds }),
      });
      const data = await res.json();
      if (Array.isArray(data?.agents)) {
        setAgents(data.agents);
      }
      const results = (data?.results || []) as Array<{ ok: boolean; name: string; error?: string }>;
      const okCount = results.filter((r) => r.ok).length;
      const failed = results.filter((r) => !r.ok);
      if (failed.length > 0) {
        setFeedback({
          ok: false,
          text: `Configured ${okCount}, failed ${failed.length}: ${failed[0].name} (${failed[0].error})`,
        });
      } else {
        setFeedback({
          ok: true,
          text: `Configured "d-edits" MCP for ${okCount} ${okCount === 1 ? 'CLI/agent' : 'CLIs/agents'}.`,
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to configure MCP',
      });
    } finally {
      setConfiguring(false);
    }
  };

  const handleUnconfigure = async (id: string) => {
    setConfiguring(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/mcp/unconfigure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentIds: [id] }),
      });
      const data = await res.json();
      if (Array.isArray(data?.agents)) {
        setAgents(data.agents);
      }
      setFeedback({ ok: true, text: 'Removed D-EDITS MCP from selected config.' });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to remove MCP config',
      });
    } finally {
      setConfiguring(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[#14161b] border border-[#262932] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#242730] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#00d4c6]/15 border border-[#00d4c6]/30 text-[#00d4c6] flex items-center justify-center">
              <Plug className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">D-EDITS MCP Server</h2>
              <p className="text-[11px] text-[#8d93a1]">
                Start the server & configure it for all or selected CLIs and agents
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              title="Refresh status"
              className="p-1.5 rounded-lg text-[#8d93a1] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded-lg text-[#8d93a1] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto custom-scrollbar">
          {/* Server Control Card */}
          <div className="rounded-xl bg-[#101216] border border-[#242730] p-3.5 flex items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    status?.mcpRunning
                      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                      : status?.bridgeRunning
                        ? 'bg-amber-400'
                        : 'bg-[#5c6270]'
                  }`}
                />
                <span className="text-xs font-semibold text-white">
                  {status?.mcpRunning
                    ? `MCP Server Running (${status.toolCount} tools)`
                    : 'MCP Server Stopped'}
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1b1e26] text-[#9aa0ad] border border-[#2a2d36]">
                  {status?.serverName || 'd-edits'}
                </span>
              </div>
              <div className="text-[11px] text-[#8d93a1] flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span>
                  Bridge:{' '}
                  <span className={status?.bridgeRunning ? 'text-emerald-400' : 'text-[#9aa0ad]'}>
                    {status?.bridgeRunning ? `Online (:${status.bridgePort})` : 'Offline'}
                  </span>
                </span>
                <span>
                  Browser:{' '}
                  <span className={status?.connectedBrowsers ? 'text-[#00d4c6]' : 'text-[#9aa0ad]'}>
                    {status?.connectedBrowsers ? `${status.connectedBrowsers} connected` : 'Waiting'}
                  </span>
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleToggleServer()}
              disabled={serverBusy}
              className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                status?.mcpRunning
                  ? 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30'
                  : 'bg-[#00d4c6] hover:bg-[#18e3d5] text-[#091214]'
              }`}
            >
              {serverBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : status?.mcpRunning ? (
                <Square className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              <span>{status?.mcpRunning ? 'Stop Server' : 'Start Server'}</span>
            </button>
          </div>

          {feedback && (
            <div
              className={`rounded-lg px-3 py-2 text-xs flex items-center gap-2 border ${
                feedback.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {feedback.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0" />
              )}
              <span className="break-words">{feedback.text}</span>
            </div>
          )}

          {/* CLI & Agent Configuration */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">
                Configure CLIs & Agents
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set(agents.map((a) => a.id)))}
                  className="text-[#00d4c6] hover:underline cursor-pointer"
                >
                  Select All
                </button>
                <span className="text-[#3a3f4b]">•</span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(new Set(agents.filter((a) => a.detected).map((a) => a.id)))
                  }
                  className="text-[#9aa0ad] hover:text-white cursor-pointer"
                >
                  Detected
                </button>
                <span className="text-[#3a3f4b]">•</span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-[#9aa0ad] hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="space-y-1.5 max-h-64 overflow-y-auto custom-scrollbar pr-1">
              {agents.map((agent) => {
                const checked = selectedIds.has(agent.id);
                return (
                  <div
                    key={agent.id}
                    onClick={() => toggleAgent(agent.id)}
                    className={`flex items-center justify-between gap-3 px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                      checked
                        ? 'bg-[#1a1f27] border-[#00d4c6]/45'
                        : 'bg-[#101216] border-[#242730] hover:border-[#343846]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                          checked
                            ? 'bg-[#00d4c6] border-[#00d4c6] text-[#091214]'
                            : 'border-[#3a3f4b] bg-[#14161b]'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-medium text-white truncate">
                            {agent.name}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#1e212a] text-[#8d93a1] border border-[#2b2f3a]">
                            {CATEGORY_LABEL[agent.category]}
                          </span>
                        </div>
                        <div
                          className="text-[10px] font-mono text-[#6e7482] truncate"
                          title={agent.configPath}
                        >
                          {agent.configPath}
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {agent.configured ? (
                        <>
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            Configured
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleUnconfigure(agent.id)}
                            disabled={configuring}
                            title={`Remove D-EDITS MCP from ${agent.name}`}
                            className="p-1 rounded text-[#7e8494] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : agent.detected ? (
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#00d4c6]/10 text-[#00d4c6] border border-[#00d4c6]/25">
                          Detected
                        </span>
                      ) : (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#1a1d24] text-[#6e7482] border border-[#262932]">
                          Not found
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#242730] bg-[#101216] flex items-center justify-between gap-3">
          <span className="text-[11px] text-[#8d93a1]">
            {selectedIds.size} of {agents.length} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleConfigure(true)}
              disabled={configuring || agents.length === 0}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-[#d0d4dc] hover:text-white bg-[#1e2028] hover:bg-[#262933] border border-[#2d313d] transition-colors cursor-pointer disabled:opacity-40"
            >
              Configure All
            </button>
            <button
              type="button"
              onClick={() => void handleConfigure(false)}
              disabled={configuring || selectedIds.size === 0}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#00d4c6] hover:bg-[#18e3d5] text-[#091214] transition-colors cursor-pointer disabled:opacity-40"
            >
              {configuring && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Configure Selected ({selectedIds.size})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
