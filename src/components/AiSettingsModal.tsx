import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  RefreshCw,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type {
  AiProviderConfig,
  LlmApiFormat,
  LlmProviderId,
} from '../types/ai';
import {
  getProviderPreset,
  LLM_PROVIDER_PRESETS,
} from '../utils/aiProviders';

interface AiSettingsModalProps {
  open: boolean;
  activeProviderId: LlmProviderId;
  profiles: Record<LlmProviderId, AiProviderConfig>;
  onClose: () => void;
  onSave: (
    activeProviderId: LlmProviderId,
    profiles: Record<LlmProviderId, AiProviderConfig>
  ) => void;
}

export function AiSettingsModal({
  open,
  activeProviderId,
  profiles,
  onClose,
  onSave,
}: AiSettingsModalProps) {
  const [selectedId, setSelectedId] = useState<LlmProviderId>(activeProviderId);
  const [draftProfiles, setDraftProfiles] =
    useState<Record<LlmProviderId, AiProviderConfig>>(() =>
      structuredClone(profiles)
    );
  const [showKey, setShowKey] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [headersText, setHeadersText] = useState(() => {
    const h = profiles[activeProviderId]?.customHeaders;
    return h && Object.keys(h).length > 0 ? JSON.stringify(h, null, 2) : '';
  });
  const [headersError, setHeadersError] = useState<string | null>(null);
  const [testStatus, setTestStatus] = useState<{
    state: 'idle' | 'testing' | 'ok' | 'error';
    message?: string;
  }>({ state: 'idle' });
  const [detectedModels, setDetectedModels] = useState<string[]>([]);
  const [detectingModels, setDetectingModels] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);

  const preset = getProviderPreset(selectedId);
  const current = draftProfiles[selectedId];

  const detectModels = useCallback(
    async (targetId: LlmProviderId, targetConfig: AiProviderConfig, silent = false) => {
      if (!targetConfig.baseUrl?.trim()) return;
      setDetectingModels(true);
      if (!silent) setDetectError(null);
      try {
        const resp = await fetch('/api/ai/models', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ config: targetConfig }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          models?: string[];
          error?: string;
        };
        if (!resp.ok || !data.ok || !Array.isArray(data.models)) {
          if (!silent) {
            setDetectError(data.error || `Failed to detect models (HTTP ${resp.status})`);
          }
          setDetectedModels([]);
          return;
        }
        setDetectedModels(data.models);
        setDetectError(null);
        if (data.models.length > 0) {
          setDraftProfiles((prev) => {
            const prof = prev[targetId];
            if (prof && !prof.model.trim()) {
              return {
                ...prev,
                [targetId]: { ...prof, model: data.models![0] },
              };
            }
            return prev;
          });
        }
      } catch (err) {
        if (!silent) {
          setDetectError(err instanceof Error ? err.message : 'Failed to detect models');
        }
      } finally {
        setDetectingModels(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    if (!current.baseUrl?.trim()) return;
    if (preset.requiresApiKey && !current.apiKey.trim()) return;

    const timer = window.setTimeout(() => {
      void detectModels(
        selectedId,
        {
          providerId: selectedId,
          apiFormat: current.apiFormat,
          baseUrl: current.baseUrl,
          model: '',
          apiKey: current.apiKey,
          customHeaders: current.customHeaders,
          maxSteps: 15,
        },
        true
      );
    }, 450);
    return () => window.clearTimeout(timer);
  }, [
    open,
    selectedId,
    current.baseUrl,
    current.apiKey,
    current.apiFormat,
    current.customHeaders,
    preset.requiresApiKey,
    detectModels,
  ]);

  if (!open) return null;

  const updateCurrent = (patch: Partial<AiProviderConfig>) => {
    setDraftProfiles((prev) => ({
      ...prev,
      [selectedId]: {
        ...prev[selectedId],
        ...patch,
      },
    }));
    setTestStatus({ state: 'idle' });
  };

  const handleSelectProvider = (id: LlmProviderId) => {
    setSelectedId(id);
    setShowKey(false);
    setTestStatus({ state: 'idle' });
    setDetectedModels([]);
    setDetectError(null);
    setHeadersError(null);
    const h = draftProfiles[id]?.customHeaders;
    setHeadersText(h && Object.keys(h).length > 0 ? JSON.stringify(h, null, 2) : '');
  };

  const buildValidatedConfig = (): AiProviderConfig | null => {
    let parsedHeaders: Record<string, string> | undefined;
    if (headersText.trim()) {
      try {
        const parsed = JSON.parse(headersText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setHeadersError('Custom headers must be a JSON object.');
          return null;
        }
        parsedHeaders = {};
        for (const [k, v] of Object.entries(parsed)) {
          parsedHeaders[k] = String(v);
        }
        setHeadersError(null);
      } catch {
        setHeadersError('Invalid JSON in custom headers.');
        return null;
      }
    } else {
      setHeadersError(null);
    }

    return {
      ...current,
      customHeaders: parsedHeaders,
    };
  };

  const handleTest = async () => {
    const config = buildValidatedConfig();
    if (!config) return;
    if (!config.model.trim()) {
      setTestStatus({ state: 'error', message: 'Please enter a model ID first.' });
      return;
    }

    setTestStatus({ state: 'testing' });
    try {
      const resp = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        reply?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setTestStatus({
          state: 'error',
          message: data.error || `Connection failed (HTTP ${resp.status})`,
        });
        return;
      }
      setTestStatus({
        state: 'ok',
        message: `Connected! Model replied: "${data.reply || 'OK'}"`,
      });
    } catch (err) {
      setTestStatus({
        state: 'error',
        message: err instanceof Error ? err.message : 'Network error',
      });
    }
  };

  const handleSave = () => {
    const config = buildValidatedConfig();
    if (!config) return;
    const nextProfiles = {
      ...draftProfiles,
      [selectedId]: config,
    };
    onSave(selectedId, nextProfiles);
    onClose();
  };

  const isEndpointEditable = preset.editableEndpoint || showAdvanced;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-[#14161b] border border-[#2a2d36] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#262932] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#00d4c6]/15 text-[#00d4c6] flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                AI Provider & Model Settings
              </h2>
              <p className="text-[11px] text-[#8d93a1]">
                API keys are stored locally in your browser and sent only to your selected provider.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#8d93a1] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
          {/* Provider list */}
          <div className="sm:w-56 shrink-0 border-b sm:border-b-0 sm:border-r border-[#262932] bg-[#101216] p-2.5 overflow-y-auto flex sm:flex-col gap-1">
            {LLM_PROVIDER_PRESETS.map((p) => {
              const prof = draftProfiles[p.id];
              const isSelected = p.id === selectedId;
              const isConfigured = !p.requiresApiKey || Boolean(prof?.apiKey?.trim());
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectProvider(p.id)}
                  className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-[#00d4c6]/15 text-[#00d4c6] border border-[#00d4c6]/40 font-medium'
                      : 'text-[#b0b5c0] hover:bg-[#1a1d24] hover:text-white border border-transparent'
                  }`}
                >
                  <span className="truncate">{p.name}</span>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isConfigured ? 'bg-[#00d4c6]' : 'bg-[#363a45]'
                    }`}
                    title={isConfigured ? 'Ready' : 'API key not set'}
                  />
                </button>
              );
            })}
          </div>

          {/* Provider form */}
          <div className="flex-1 p-5 overflow-y-auto space-y-4">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">{preset.name}</h3>
                <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-[#1e2028] text-[#9aa0ad] border border-[#2a2d36]">
                  {current.apiFormat} API
                </span>
              </div>
              <p className="text-xs text-[#8d93a1] mt-0.5">{preset.description}</p>
            </div>

            {selectedId === 'custom' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[#b0b5c0] mb-1">
                    Custom Name
                  </label>
                  <input
                    type="text"
                    value={current.customName ?? ''}
                    onChange={(e) => updateCurrent({ customName: e.target.value })}
                    placeholder="My Custom LLM"
                    className="w-full bg-[#0e0f12] border border-[#2a2d36] focus:border-[#00d4c6] rounded-lg px-3 py-2 text-xs text-white outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#b0b5c0] mb-1">
                    API Protocol Format
                  </label>
                  <select
                    value={current.apiFormat}
                    onChange={(e) =>
                      updateCurrent({ apiFormat: e.target.value as LlmApiFormat })
                    }
                    className="w-full bg-[#0e0f12] border border-[#2a2d36] focus:border-[#00d4c6] rounded-lg px-3 py-2 text-xs text-white outline-none"
                  >
                    <option value="openai">OpenAI-Compatible (/chat/completions)</option>
                    <option value="anthropic">Anthropic-Compatible (/messages)</option>
                    <option value="gemini">Google Gemini-Compatible</option>
                  </select>
                </div>
              </div>
            )}

            {/* Model */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-medium text-[#b0b5c0]">
                  Model ID
                </label>
                <button
                  type="button"
                  onClick={() => void detectModels(selectedId, current, false)}
                  disabled={detectingModels || !current.baseUrl?.trim()}
                  className="flex items-center gap-1 text-[11px] text-[#00d4c6] hover:text-[#18e3d5] disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${detectingModels ? 'animate-spin' : ''}`}
                  />
                  <span>{detectingModels ? 'Detecting...' : 'Detect Models'}</span>
                </button>
              </div>
              <input
                type="text"
                value={current.model}
                onChange={(e) => updateCurrent({ model: e.target.value })}
                placeholder="Enter model ID (e.g. gpt-4o)"
                className="w-full bg-[#0e0f12] border border-[#2a2d36] focus:border-[#00d4c6] rounded-lg px-3 py-2 text-xs text-white outline-none font-mono"
              />
              {detectError && (
                <p className="text-[11px] text-rose-400 mt-1">{detectError}</p>
              )}
              {(() => {
                const allModels = Array.from(
                  new Set([...detectedModels, ...preset.suggestedModels])
                );
                if (allModels.length === 0) return null;
                return (
                  <div className="flex flex-wrap gap-1.5 mt-2 max-h-28 overflow-y-auto">
                    {allModels.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateCurrent({ model: m })}
                        className={`px-2 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                          current.model === m
                            ? 'bg-[#00d4c6]/20 text-[#00d4c6] border border-[#00d4c6]/40'
                            : 'bg-[#1a1d24] text-[#9aa0ad] hover:text-white border border-[#262932]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>

            {/* API Key */}
            <div>
              <label className="block text-[11px] font-medium text-[#b0b5c0] mb-1">
                API Key {!preset.requiresApiKey && <span className="text-[#6e7482]">(Optional)</span>}
              </label>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={current.apiKey}
                  onChange={(e) => updateCurrent({ apiKey: e.target.value })}
                  placeholder={preset.keyPlaceholder || 'Enter API key'}
                  className="w-full bg-[#0e0f12] border border-[#2a2d36] focus:border-[#00d4c6] rounded-lg pl-3 pr-9 py-2 text-xs text-white outline-none font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8d93a1] hover:text-white cursor-pointer"
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                >
                  {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {/* Base URL for Ollama / Custom */}
            {isEndpointEditable && (
              <div>
                <label className="block text-[11px] font-medium text-[#b0b5c0] mb-1">
                  Base URL
                </label>
                <input
                  type="text"
                  value={current.baseUrl}
                  onChange={(e) => updateCurrent({ baseUrl: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="w-full bg-[#0e0f12] border border-[#2a2d36] focus:border-[#00d4c6] rounded-lg px-3 py-2 text-xs text-white outline-none font-mono"
                />
              </div>
            )}

            {/* Advanced collapsible */}
            <div className="border border-[#262932] rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="w-full px-3 py-2 bg-[#101216] flex items-center justify-between text-xs text-[#b0b5c0] hover:text-white cursor-pointer"
              >
                <span>Advanced Settings</span>
                {showAdvanced ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
              {showAdvanced && (
                <div className="p-3 space-y-3 bg-[#0e0f12]/60">
                  <div>
                    <label className="block text-[11px] font-medium text-[#b0b5c0] mb-1">
                      Max MCP Tool Steps per Turn
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={current.maxSteps}
                      onChange={(e) =>
                        updateCurrent({
                          maxSteps: Math.max(1, Math.min(30, Number(e.target.value) || 15)),
                        })
                      }
                      className="w-28 bg-[#0e0f12] border border-[#2a2d36] focus:border-[#00d4c6] rounded-lg px-3 py-1.5 text-xs text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#b0b5c0] mb-1">
                      Custom Instructions (appended to system prompt)
                    </label>
                    <textarea
                      rows={2}
                      value={current.systemPrompt ?? ''}
                      onChange={(e) => updateCurrent({ systemPrompt: e.target.value })}
                      placeholder="e.g., Always use bold yellow captions at y=80..."
                      className="w-full bg-[#0e0f12] border border-[#2a2d36] focus:border-[#00d4c6] rounded-lg px-3 py-2 text-xs text-white outline-none resize-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#b0b5c0] mb-1">
                      Custom HTTP Headers (JSON)
                    </label>
                    <textarea
                      rows={2}
                      value={headersText}
                      onChange={(e) => setHeadersText(e.target.value)}
                      placeholder='{"X-Custom-Header": "value"}'
                      className="w-full bg-[#0e0f12] border border-[#2a2d36] focus:border-[#00d4c6] rounded-lg px-3 py-2 text-xs text-white outline-none font-mono resize-none"
                    />
                    {headersError && (
                      <p className="text-[11px] text-rose-400 mt-1">{headersError}</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Test connection feedback */}
            {testStatus.state !== 'idle' && (
              <div
                className={`px-3 py-2 rounded-lg text-xs flex items-start gap-2 ${
                  testStatus.state === 'ok'
                    ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/30'
                    : testStatus.state === 'error'
                      ? 'bg-rose-500/10 text-rose-300 border border-rose-500/30'
                      : 'bg-[#1e2028] text-[#b0b5c0]'
                }`}
              >
                {testStatus.state === 'testing' && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 mt-0.5" />
                )}
                {testStatus.state === 'ok' && (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                )}
                {testStatus.state === 'error' && (
                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                )}
                <span className="break-all">
                  {testStatus.state === 'testing'
                    ? 'Testing connection...'
                    : testStatus.message}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#262932] bg-[#101216] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => void handleTest()}
            disabled={testStatus.state === 'testing'}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1e2028] hover:bg-[#282b36] text-[#e8eaed] border border-[#2f3340] transition-colors disabled:opacity-50 cursor-pointer"
          >
            <PlugZap className="w-3.5 h-3.5 text-[#00d4c6]" />
            <span>Test Connection</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg text-xs text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#00d4c6] hover:bg-[#18e3d5] text-[#091214] transition-colors cursor-pointer"
            >
              Save & Use {preset.id === 'custom' && current.customName ? current.customName : preset.name}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
