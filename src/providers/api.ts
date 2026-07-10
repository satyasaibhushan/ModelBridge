import { ModelBridgeError } from "../errors";
import { parseStructuredOutput, validateStructuredOutput } from "../output";
import { SerialQueue } from "../process";
import type {
  GenerateRequest,
  GenerateResult,
  ModelProvider,
  ProviderId,
  ProviderStatus,
} from "../types";

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1_000;
const ANTHROPIC_VERSION = "2023-06-01";

type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface ApiProviderConfig {
  apiKey?: string;
  defaultModel: string;
  fetcher?: Fetcher;
}

abstract class ApiProvider implements ModelProvider {
  abstract readonly id: ProviderId;
  abstract readonly name: string;
  private readonly queue = new SerialQueue();
  protected readonly apiKey?: string;
  protected readonly defaultModel: string;
  protected readonly fetcher: Fetcher;

  constructor(config: ApiProviderConfig) {
    this.apiKey = config.apiKey;
    this.defaultModel = config.defaultModel;
    this.fetcher = config.fetcher ?? fetch;
  }

  status(): Promise<ProviderStatus> {
    return Promise.resolve({
      id: this.id,
      name: this.name,
      available: true,
      authenticated: Boolean(this.apiKey),
      ready: Boolean(this.apiKey),
      detail: this.apiKey ? "Ready" : `${this.keyEnvironmentName()} is not set`,
      models: [this.defaultModel],
      structuredOutput: "strict",
    });
  }

  generate(request: GenerateRequest): Promise<GenerateResult> {
    return this.queue.run(() => this.performGenerate(request));
  }

  protected abstract keyEnvironmentName(): string;
  protected abstract performGenerate(request: GenerateRequest): Promise<GenerateResult>;

  protected requireApiKey(): string {
    if (!this.apiKey) {
      throw new ModelBridgeError(
        "AUTH_REQUIRED",
        `${this.keyEnvironmentName()} is not set`,
        401,
      );
    }
    return this.apiKey;
  }

  protected model(request: GenerateRequest): string {
    return request.model ?? this.defaultModel;
  }

  protected async postJson(
    url: string,
    headers: Record<string, string>,
    body: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetcher(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const payload = await parseJsonResponse(response);
      if (!response.ok) {
        throw new ModelBridgeError(
          response.status === 401 ? "AUTH_REQUIRED" : "PROVIDER_FAILED",
          apiFailureMessage(payload, response.status),
          response.status === 429 ? 429 : response.status === 401 ? 401 : 502,
        );
      }
      return payload;
    } catch (error) {
      if (error instanceof ModelBridgeError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new ModelBridgeError("TIMEOUT", `API request timed out after ${timeoutMs}ms`, 504);
      }
      throw new ModelBridgeError(
        "PROVIDER_FAILED",
        `API request failed: ${error instanceof Error ? error.message : String(error)}`,
        502,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

export class ClaudeApiProvider extends ApiProvider {
  readonly id = "claude-api" as const;
  readonly name = "Claude API";

  protected override keyEnvironmentName(): string {
    return "ANTHROPIC_API_KEY";
  }

  protected override async performGenerate(request: GenerateRequest): Promise<GenerateResult> {
    const startedAt = performance.now();
    const model = this.model(request);
    const body: Record<string, unknown> = {
      model,
      max_tokens: 8_192,
      messages: [{ role: "user", content: request.prompt }],
    };
    if (request.output?.type === "json_schema") {
      body.output_config = {
        format: { type: "json_schema", schema: request.output.schema },
      };
    }

    const payload = await this.postJson(
      "https://api.anthropic.com/v1/messages",
      {
        "x-api-key": this.requireApiKey(),
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body,
      request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    if (payload.stop_reason === "refusal") {
      throw new ModelBridgeError("PROVIDER_FAILED", "Claude API refused the request", 422);
    }
    const text = anthropicText(payload);
    const structured = structuredResult(request, text);
    return {
      provider: this.id,
      model,
      text,
      ...(structured === undefined ? {} : { structured }),
      durationMs: Math.round(performance.now() - startedAt),
    };
  }
}

export class CodexApiProvider extends ApiProvider {
  readonly id = "codex-api" as const;
  readonly name = "Codex API";

  protected override keyEnvironmentName(): string {
    return "OPENAI_API_KEY";
  }

  protected override async performGenerate(request: GenerateRequest): Promise<GenerateResult> {
    const startedAt = performance.now();
    const model = this.model(request);
    const body: Record<string, unknown> = {
      model,
      input: request.prompt,
      store: false,
    };
    if (request.output?.type === "json_schema") {
      body.text = {
        format: {
          type: "json_schema",
          name: schemaName(request.output.name),
          strict: true,
          schema: request.output.schema,
        },
      };
    }

    const payload = await this.postJson(
      "https://api.openai.com/v1/responses",
      { authorization: `Bearer ${this.requireApiKey()}` },
      body,
      request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    const text = openAiText(payload);
    const structured = structuredResult(request, text);
    return {
      provider: this.id,
      model,
      text,
      ...(structured === undefined ? {} : { structured }),
      durationMs: Math.round(performance.now() - startedAt),
    };
  }
}

function schemaName(value: string | undefined): string {
  const safe = (value ?? "modelbridge_output").replace(/[^a-zA-Z0-9_-]/g, "_");
  return safe.slice(0, 64) || "modelbridge_output";
}

function structuredResult(request: GenerateRequest, text: string): unknown {
  if (request.output?.type !== "json_schema") return undefined;
  const value = parseStructuredOutput(text);
  validateStructuredOutput(request.output.schema, value);
  return value;
}

async function parseJsonResponse(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : { message: text };
  } catch {
    return { message: text };
  }
}

function apiFailureMessage(payload: Record<string, unknown>, status: number): string {
  const nested = payload.error;
  if (typeof nested === "object" && nested !== null) {
    const message = (nested as Record<string, unknown>).message;
    if (typeof message === "string") return message.slice(0, 1_000);
  }
  if (typeof payload.message === "string") return payload.message.slice(0, 1_000);
  return `Provider API returned HTTP ${status}`;
}

function anthropicText(payload: Record<string, unknown>): string {
  if (!Array.isArray(payload.content)) {
    throw new ModelBridgeError("PROVIDER_FAILED", "Claude API returned no content", 502);
  }
  const text = payload.content
    .filter(
      (block): block is { type: "text"; text: string } =>
        typeof block === "object" &&
        block !== null &&
        (block as Record<string, unknown>).type === "text" &&
        typeof (block as Record<string, unknown>).text === "string",
    )
    .map((block) => block.text)
    .join("\n")
    .trim();
  if (!text) throw new ModelBridgeError("PROVIDER_FAILED", "Claude API returned no text", 502);
  return text;
}

function openAiText(payload: Record<string, unknown>): string {
  if (!Array.isArray(payload.output)) {
    throw new ModelBridgeError("PROVIDER_FAILED", "Codex API returned no output", 502);
  }
  const texts: string[] = [];
  for (const item of payload.output) {
    if (typeof item !== "object" || item === null) continue;
    const content = (item as Record<string, unknown>).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (typeof part !== "object" || part === null) continue;
      const record = part as Record<string, unknown>;
      if (record.type === "refusal" && typeof record.refusal === "string") {
        throw new ModelBridgeError("PROVIDER_FAILED", record.refusal, 422);
      }
      if (record.type === "output_text" && typeof record.text === "string") {
        texts.push(record.text);
      }
    }
  }
  const text = texts.join("\n").trim();
  if (!text) throw new ModelBridgeError("PROVIDER_FAILED", "Codex API returned no text", 502);
  return text;
}

export function createClaudeApiProvider(
  config: Partial<ApiProviderConfig> = {},
): ClaudeApiProvider {
  return new ClaudeApiProvider({
    apiKey: config.apiKey ?? Bun.env.ANTHROPIC_API_KEY,
    defaultModel:
      config.defaultModel ?? Bun.env.MODELBRIDGE_CLAUDE_API_MODEL ?? "claude-sonnet-4-6",
    ...(config.fetcher ? { fetcher: config.fetcher } : {}),
  });
}

export function createCodexApiProvider(
  config: Partial<ApiProviderConfig> = {},
): CodexApiProvider {
  return new CodexApiProvider({
    apiKey: config.apiKey ?? Bun.env.OPENAI_API_KEY,
    defaultModel: config.defaultModel ?? Bun.env.MODELBRIDGE_CODEX_API_MODEL ?? "gpt-5.4-mini",
    ...(config.fetcher ? { fetcher: config.fetcher } : {}),
  });
}
