import type {
  AiProviderConfig,
  LlmProviderId,
  LlmProviderPreset,
} from '../types/ai';

export const LLM_PROVIDER_PRESETS: LlmProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    description: 'GPT-4.1, GPT-4o, and o-series models',
    apiFormat: 'openai',
    defaultBaseUrl: 'https://api.openai.com/v1',
    requiresApiKey: true,
    defaultModel: 'gpt-4o',
    suggestedModels: ['gpt-4.1', 'gpt-4o', 'gpt-4o-mini', 'o3-mini'],
    keyPlaceholder: 'sk-...',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    description: 'Claude Sonnet 4, 3.7 Sonnet, and 3.5 Haiku',
    apiFormat: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    requiresApiKey: true,
    defaultModel: 'claude-sonnet-4-20250514',
    suggestedModels: [
      'claude-sonnet-4-20250514',
      'claude-3-7-sonnet-latest',
      'claude-3-5-haiku-latest',
    ],
    keyPlaceholder: 'sk-ant-...',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    description: 'Gemini 2.5 Flash, 2.5 Pro, and 2.0 Flash',
    apiFormat: 'gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresApiKey: true,
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    keyPlaceholder: 'AIza...',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    description: 'Unified gateway to 100+ models',
    apiFormat: 'openai',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    requiresApiKey: true,
    defaultModel: 'anthropic/claude-sonnet-4',
    suggestedModels: [
      'anthropic/claude-sonnet-4',
      'openai/gpt-4o',
      'google/gemini-2.5-flash',
      'deepseek/deepseek-chat-v3-0324',
    ],
    keyPlaceholder: 'sk-or-...',
  },
  {
    id: 'groq',
    name: 'Groq',
    description: 'Ultra-fast Llama & Qwen inference',
    apiFormat: 'openai',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    requiresApiKey: true,
    defaultModel: 'llama-3.3-70b-versatile',
    suggestedModels: [
      'llama-3.3-70b-versatile',
      'meta-llama/llama-4-scout-17b-16e-instruct',
      'qwen/qwen3-32b',
    ],
    keyPlaceholder: 'gsk_...',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    description: 'DeepSeek-V3 and DeepSeek-R1',
    apiFormat: 'openai',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    requiresApiKey: true,
    defaultModel: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    keyPlaceholder: 'sk-...',
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    description: 'Mistral Large, Medium, and Small',
    apiFormat: 'openai',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    requiresApiKey: true,
    defaultModel: 'mistral-large-latest',
    suggestedModels: ['mistral-large-latest', 'mistral-small-latest', 'codestral-latest'],
    keyPlaceholder: 'Mistral API key',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    description: 'Grok 3 and Grok 3 Mini',
    apiFormat: 'openai',
    defaultBaseUrl: 'https://api.x.ai/v1',
    requiresApiKey: true,
    defaultModel: 'grok-3-latest',
    suggestedModels: ['grok-3-latest', 'grok-3-mini-latest'],
    keyPlaceholder: 'xai-...',
  },
  {
    id: 'ollama',
    name: 'Ollama (Local)',
    description: 'Run local models with zero API cost',
    apiFormat: 'openai',
    defaultBaseUrl: 'http://localhost:11434/v1',
    requiresApiKey: false,
    defaultModel: 'qwen2.5:14b',
    suggestedModels: ['qwen2.5:14b', 'llama3.1:8b', 'mistral:7b'],
    editableEndpoint: true,
    keyPlaceholder: 'Optional (leave blank for local Ollama)',
  },
  {
    id: 'custom',
    name: 'Custom Provider',
    description: 'Any OpenAI, Anthropic, or Gemini compatible endpoint (LM Studio, vLLM, Azure, proxy)',
    apiFormat: 'openai',
    defaultBaseUrl: 'http://localhost:1234/v1',
    requiresApiKey: false,
    defaultModel: '',
    suggestedModels: [],
    editableEndpoint: true,
    keyPlaceholder: 'Optional API key',
  },
];

const STORAGE_KEY_ACTIVE = 'dedits.ai.activeProvider.v1';
const STORAGE_KEY_PROFILES = 'dedits.ai.providerProfiles.v1';

export function getProviderPreset(id: LlmProviderId): LlmProviderPreset {
  return (
    LLM_PROVIDER_PRESETS.find((p) => p.id === id) ?? LLM_PROVIDER_PRESETS[0]
  );
}

export function buildDefaultConfig(id: LlmProviderId): AiProviderConfig {
  const preset = getProviderPreset(id);
  return {
    providerId: preset.id,
    customName: preset.id === 'custom' ? 'Custom Endpoint' : undefined,
    apiFormat: preset.apiFormat,
    baseUrl: preset.defaultBaseUrl,
    model: preset.defaultModel,
    apiKey: '',
    maxSteps: 15,
  };
}

export function loadAiSettings(): {
  activeProviderId: LlmProviderId;
  profiles: Record<LlmProviderId, AiProviderConfig>;
} {
  const profiles = {} as Record<LlmProviderId, AiProviderConfig>;
  for (const preset of LLM_PROVIDER_PRESETS) {
    profiles[preset.id] = buildDefaultConfig(preset.id);
  }

  let activeProviderId: LlmProviderId = 'openai';

  try {
    const savedActive = localStorage.getItem(STORAGE_KEY_ACTIVE) as LlmProviderId | null;
    if (savedActive && profiles[savedActive]) {
      activeProviderId = savedActive;
    }

    const rawProfiles = localStorage.getItem(STORAGE_KEY_PROFILES);
    if (rawProfiles) {
      const parsed = JSON.parse(rawProfiles) as Partial<
        Record<LlmProviderId, Partial<AiProviderConfig>>
      >;
      for (const preset of LLM_PROVIDER_PRESETS) {
        const saved = parsed[preset.id];
        if (saved && typeof saved === 'object') {
          profiles[preset.id] = {
            ...profiles[preset.id],
            ...saved,
            providerId: preset.id,
          };
        }
      }
    }
  } catch {
    // Ignore storage read errors
  }

  return { activeProviderId, profiles };
}

export function saveAiSettings(
  activeProviderId: LlmProviderId,
  profiles: Record<LlmProviderId, AiProviderConfig>
) {
  try {
    localStorage.setItem(STORAGE_KEY_ACTIVE, activeProviderId);
    localStorage.setItem(STORAGE_KEY_PROFILES, JSON.stringify(profiles));
  } catch {
    // Ignore storage write errors
  }
}
