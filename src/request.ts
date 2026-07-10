import { ModelBridgeError } from "./errors";
import {
  providerIds,
  type GenerateRequest,
  type JsonObject,
  type OutputRequest,
  type ProviderSelection,
} from "./types";

const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 30 * 60 * 1_000;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseProvider(value: unknown): ProviderSelection | undefined {
  if (value === undefined) return undefined;
  if (value === "auto" || providerIds.includes(value as never)) {
    return value as ProviderSelection;
  }
  throw new ModelBridgeError("BAD_REQUEST", `Unknown provider: ${String(value)}`, 400);
}

function parseOutput(value: unknown): OutputRequest | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) {
    throw new ModelBridgeError("BAD_REQUEST", "output must be an object", 400);
  }
  if (value.type === "text") return { type: "text" };
  if (value.type !== "json_schema" || !isObject(value.schema)) {
    throw new ModelBridgeError(
      "BAD_REQUEST",
      "output must be text or include a JSON schema",
      400,
    );
  }
  if (value.name !== undefined && typeof value.name !== "string") {
    throw new ModelBridgeError("BAD_REQUEST", "output.name must be a string", 400);
  }
  return {
    type: "json_schema",
    ...(value.name ? { name: value.name } : {}),
    schema: value.schema,
  };
}

export function parseGenerateRequest(value: unknown): GenerateRequest {
  if (!isObject(value)) {
    throw new ModelBridgeError("BAD_REQUEST", "Request body must be an object", 400);
  }
  if (typeof value.prompt !== "string" || value.prompt.trim().length === 0) {
    throw new ModelBridgeError("BAD_REQUEST", "prompt is required", 400);
  }
  if (value.model !== undefined && typeof value.model !== "string") {
    throw new ModelBridgeError("BAD_REQUEST", "model must be a string", 400);
  }
  if (
    value.timeoutMs !== undefined &&
    (!Number.isInteger(value.timeoutMs) ||
      (value.timeoutMs as number) < MIN_TIMEOUT_MS ||
      (value.timeoutMs as number) > MAX_TIMEOUT_MS)
  ) {
    throw new ModelBridgeError(
      "BAD_REQUEST",
      `timeoutMs must be between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`,
      400,
    );
  }

  return {
    prompt: value.prompt,
    ...(parseProvider(value.provider) ? { provider: parseProvider(value.provider) } : {}),
    ...(value.model ? { model: value.model } : {}),
    ...(parseOutput(value.output) ? { output: parseOutput(value.output) } : {}),
    ...(value.timeoutMs ? { timeoutMs: value.timeoutMs as number } : {}),
  };
}
