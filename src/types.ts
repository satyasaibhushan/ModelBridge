export const providerIds = [
  "claude-cli",
  "codex-cli",
  "cursor-cli",
  "copilot-cli",
  "claude-api",
  "codex-api",
] as const;

export type ProviderId = (typeof providerIds)[number];
export type ProviderSelection = ProviderId | "auto";
export type JsonObject = Record<string, unknown>;

export interface TextOutput {
  type: "text";
}

export interface JsonSchemaOutput {
  type: "json_schema";
  name?: string;
  schema: JsonObject;
}

export type OutputRequest = TextOutput | JsonSchemaOutput;

export interface GenerateRequest {
  provider?: ProviderSelection;
  model?: string;
  prompt: string;
  output?: OutputRequest;
  timeoutMs?: number;
}

export interface GenerateResult {
  provider: ProviderId;
  model?: string;
  text: string;
  structured?: unknown;
  durationMs: number;
}

export type StructuredOutputSupport = "strict" | "validated";

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  available: boolean;
  authenticated: boolean;
  ready: boolean;
  detail: string;
  models: string[];
  structuredOutput: StructuredOutputSupport;
}

export interface ModelProvider {
  readonly id: ProviderId;
  status(): Promise<ProviderStatus>;
  generate(request: GenerateRequest): Promise<GenerateResult>;
}
