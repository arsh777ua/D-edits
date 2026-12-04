import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Send,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AiProviderConfig, ChatMessage, ToolCallLog } from '../types/ai';
import { getProviderPreset } from '../utils/aiProviders';
import { uid } from '../utils/time';

interface AiChatPanelProps {
  open: boolean;
  config: AiProviderConfig;
  onClose: () => void;
  onOpenSettings: () => void;
  fillContainer?: boolean;
}

const QUICK_PROMPTS = [
  'Inspect my timeline & clips',
  'Remove silence from my video',
  'Add a bold title at 0s',
  'List available SFX & graphic presets',
];

function ToolCallBadge({ tool }: { tool: ToolCallLog }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-lg border border-[#262932] bg-[#101216] overflow-hidden text-[11px]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 hover:bg-[#181b22] transition-colors cursor-pointer text-left"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {tool.status === 'running' && (
            <Loader2 className="w-3 h-3 text-[#00d4c6] animate-spin shrink-0" />
          )}
          {tool.status === 'success' && (
            <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
          )}
          {tool.status === 'error' && (
            <XCircle className="w-3 h-3 text-rose-400 shrink-0" />
          )}
          <Wrench className="w-3 h-3 text-[#8d93a1] shrink-0" />
          <span className="font-mono text-[#e8eaed] truncate">{tool.name}</span>
        </div>
        {expanded ? (
          <ChevronDown className="w-3 h-3 text-[#8d93a1] shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-[#8d93a1] shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="px-2.5 py-2 border-t border-[#22252e] space-y-1.5 bg-[#0b0c0f]">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#6e7482] mb-0.5">
              Arguments
            </div>
            <pre className="text-[10px] font-mono text-[#b0b5c0] whitespace-pre-wrap break-all max-h-28 overflow-y-auto">
              {JSON.stringify(tool.arguments ?? {}, null, 2)}
            </pre>
          </div>
          {tool.result !== undefined && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#6e7482] mb-0.5">
                Result
              </div>
              <pre
                className={`text-[10px] font-mono whitespace-pre-wrap break-all max-h-36 overflow-y-auto ${
                  tool.status === 'error' ? 'text-rose-300' : 'text-[#9aa0ad]'
                }`}
              >
                {tool.result}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AiChatPanel({
  open,
  config,
  onClose,
  onOpenSettings,
  fillContainer = false,
}: AiChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [toolCount, setToolCount] = useState<number | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    fetch('/api/ai/tools')
      .then((r) => r.json())
      .then((data: { ok?: boolean; tools?: unknown[]; error?: string }) => {
        if (data.ok && Array.isArray(data.tools)) {
          setToolCount(data.tools.length);
          setMcpError(null);
        } else {
          setMcpError(data.error || 'MCP tools unavailable');
        }
      })
      .catch(() => {
        setMcpError('Cannot reach AI backend');
      });
  }, [open]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isStreaming]);

  if (!open) return null;

  const preset = getProviderPreset(config.providerId);
  const providerLabel =
    config.providerId === 'custom' && config.customName
      ? config.customName
      : preset.name;
  const needsKey = preset.requiresApiKey && !config.apiKey.trim();

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  };

  const sendMessage = async (
    textOverride?: string,
    opts?: { displayUserText?: string; maxStepsOverride?: number }
  ) => {
    const prompt = (textOverride ?? input).trim();
    if (!prompt || isStreaming) return;

    if (needsKey) {
      onOpenSettings();
      return;
    }

    const userMsg: ChatMessage = {
      id: uid('msg'),
      role: 'user',
      content: opts?.displayUserText ?? prompt,
      createdAt: Date.now(),
    };

    const assistantId = uid('msg');
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      toolCalls: [],
      createdAt: Date.now(),
    };

    const historyPayload = [
      ...messages.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user' as const, content: prompt },
    ];

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    if (!textOverride) setInput('');
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const patchAssistant = (updater: (msg: ChatMessage) => ChatMessage) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? updater(m) : m))
      );
    };

    try {
      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config,
          messages: historyPayload,
          maxSteps: opts?.maxStepsOverride ?? config.maxSteps,
        }),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`Request failed with HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let eventName = 'message';
          let dataStr = '';
          for (const line of lines) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataStr += line.slice(5).trim();
            }
          }
          if (!dataStr) continue;

          const payload = JSON.parse(dataStr) as Record<string, unknown>;

          if (eventName === 'message' && typeof payload.text === 'string') {
            patchAssistant((m) => ({
              ...m,
              content: m.content ? `${m.content}\n\n${payload.text}` : String(payload.text),
            }));
          } else if (eventName === 'tool_call') {
            const tc: ToolCallLog = {
              id: String(payload.id ?? uid('tc')),
              name: String(payload.name ?? ''),
              arguments:
                payload.arguments && typeof payload.arguments === 'object'
                  ? (payload.arguments as Record<string, unknown>)
                  : {},
              status: 'running',
            };
            patchAssistant((m) => ({
              ...m,
              toolCalls: [...(m.toolCalls ?? []), tc],
            }));
          } else if (eventName === 'tool_result') {
            const tcId = String(payload.id ?? '');
            const isErr = Boolean(payload.isError);
            const resText = String(payload.result ?? '');
            patchAssistant((m) => ({
              ...m,
              toolCalls: (m.toolCalls ?? []).map((t) =>
                t.id === tcId
                  ? { ...t, status: isErr ? 'error' : 'success', result: resText }
                  : t
              ),
            }));
          } else if (eventName === 'error') {
            patchAssistant((m) => ({
              ...m,
              error: String(payload.message ?? 'Unknown error'),
            }));
          }
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        patchAssistant((m) => ({
          ...m,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
    }
  };

  return (
    <aside
      className={`${
        fillContainer
          ? 'w-full h-full'
          : 'w-[360px] shrink-0 border-l border-[#262932]'
      } bg-[#14161b] flex flex-col min-h-0`}
    >
      {/* Header */}
      <div className="h-11 shrink-0 px-3 border-b border-[#262932] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-md bg-[#00d4c6]/15 text-[#00d4c6] flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <span className="text-xs font-semibold text-white truncate">
            AI Video Assistant
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenSettings}
            title="AI Provider & Model Settings"
            className="p-1.5 rounded-md text-[#9aa0ad] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (!isStreaming) setMessages([]);
              }}
              disabled={isStreaming}
              title="Clear Chat"
              className="p-1.5 rounded-md text-[#9aa0ad] hover:text-white hover:bg-[#1e2028] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Close AI Assistant"
            className="p-1.5 rounded-md text-[#9aa0ad] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Active Provider & MCP Status Bar */}
      <div className="px-3 py-1.5 border-b border-[#22252e] bg-[#101216] flex items-center justify-between gap-2 text-[11px]">
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex items-center gap-1.5 text-[#b0b5c0] hover:text-[#00d4c6] transition-colors truncate cursor-pointer"
          title="Click to change AI provider or model"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#00d4c6] shrink-0" />
          <span className="font-medium truncate">{providerLabel}</span>
          <span className="text-[#6e7482] font-mono truncate">
            · {config.model || 'No model'}
          </span>
        </button>

        {toolCount !== null ? (
          <span className="text-[10px] text-[#6e7482] shrink-0 font-mono">
            {toolCount} MCP tools
          </span>
        ) : mcpError ? (
          <span className="text-[10px] text-rose-400 shrink-0" title={mcpError}>
            MCP offline
          </span>
        ) : null}
      </div>

      {/* API Key Warning */}
      {needsKey && (
        <div className="mx-3 mt-3 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-[11px] flex items-start gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
          <div className="flex-1">
            <span>API key required for {providerLabel}. </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="underline font-medium text-amber-300 hover:text-white cursor-pointer"
            >
              Configure API key
            </button>
          </div>
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-3 py-6">
            <div className="w-10 h-10 rounded-xl bg-[#00d4c6]/10 border border-[#00d4c6]/25 text-[#00d4c6] flex items-center justify-center mb-3">
              <Bot className="w-5 h-5" />
            </div>
            <h3 className="text-xs font-semibold text-white">
              Edit with Natural Language
            </h3>
            <p className="text-[11px] text-[#8d93a1] mt-1 leading-relaxed">
              Ask me to trim clips, remove silence, add text or captions, apply SFX, and more using D-EDITS MCP tools.
            </p>
            <div className="w-full mt-4 space-y-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void sendMessage(q)}
                  className="w-full text-left px-3 py-2 rounded-lg bg-[#1a1d24] hover:bg-[#222630] border border-[#262932] text-[11px] text-[#c8cdd6] hover:text-white transition-colors cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              {msg.role === 'user' ? (
                <div className="max-w-[88%] px-3 py-2 rounded-xl rounded-tr-sm bg-[#00d4c6]/15 border border-[#00d4c6]/30 text-xs text-[#e8eaed] whitespace-pre-wrap">
                  {msg.content}
                </div>
              ) : (
                <div className="w-full space-y-2">
                  {msg.toolCalls && msg.toolCalls.length > 0 && (
                    <div className="space-y-1.5">
                      {msg.toolCalls.map((tc) => (
                        <ToolCallBadge key={tc.id} tool={tc} />
                      ))}
                    </div>
                  )}

                  {msg.content && (
                    <div className="px-3 py-2 rounded-xl rounded-tl-sm bg-[#1a1d24] border border-[#262932] text-xs text-[#e8eaed] whitespace-pre-wrap leading-relaxed">
                      {msg.content}
                    </div>
                  )}

                  {msg.error && (
                    <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                      {msg.error}
                    </div>
                  )}

                  {isStreaming &&
                    msg.id === messages[messages.length - 1]?.id &&
                    !msg.content &&
                    (!msg.toolCalls || msg.toolCalls.length === 0) && (
                      <div className="flex items-center gap-2 text-xs text-[#8d93a1] px-1">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00d4c6]" />
                        <span>Thinking...</span>
                      </div>
                    )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Composer */}
      <div className="p-3 border-t border-[#262932] bg-[#101216]">
        <div className="flex items-end gap-2 bg-[#0e0f12] border border-[#2a2d36] focus-within:border-[#00d4c6] rounded-xl p-2">
          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage();
              }
            }}
            placeholder={
              needsKey
                ? 'Configure API key to start...'
                : 'Tell AI how to edit your video...'
            }
            className="flex-1 bg-transparent text-xs text-white placeholder-[#6e7482] outline-none resize-none max-h-28 py-1 px-1"
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={handleStop}
              title="Stop generation"
              className="p-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 transition-colors shrink-0 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void sendMessage()}
              disabled={!input.trim()}
              title="Send (Enter)"
              className="p-2 rounded-lg bg-[#00d4c6] hover:bg-[#18e3d5] text-[#091214] disabled:opacity-35 disabled:pointer-events-none transition-colors shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
