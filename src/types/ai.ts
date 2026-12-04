export type LlmProviderId =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'mistral'
  | 'xai'
  | 'ollama'
  | 'custom';

export type LlmApiFormat = 'openai' | 'anthropic' | 'gemini';

export interface LlmProviderPreset {
  id: LlmProviderId;
  name: string;
  description: string;
  apiFormat: LlmApiFormat;
  defaultBaseUrl: string;
  requiresApiKey: boolean;
  defaultModel: string;
  suggestedModels: string[];
  editableEndpoint?: boolean;
  keyPlaceholder?: string;
}

export interface AiProviderConfig {
  providerId: LlmProviderId;
  customName?: string;
  apiFormat: LlmApiFormat;
  baseUrl: string;
  model: string;
  apiKey: string;
  customHeaders?: Record<string, string>;
  systemPrompt?: string;
  maxSteps: number;
}

export interface ToolCallLog {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: 'running' | 'success' | 'error';
  result?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ToolCallLog[];
  error?: string;
  createdAt: number;
}
