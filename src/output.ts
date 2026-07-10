import Ajv, { type ErrorObject, type ValidateFunction } from "ajv";
import { ModelBridgeError } from "./errors";
import type { JsonObject } from "./types";

const ajv = new Ajv({ allErrors: true, strict: false });

function stripMarkdownFence(value: string): string {
  const trimmed = value.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match?.[1]?.trim() ?? trimmed;
}

export function parseStructuredOutput(value: string): unknown {
  try {
    return JSON.parse(stripMarkdownFence(value));
  } catch {
    throw new ModelBridgeError(
      "INVALID_OUTPUT",
      "Provider returned invalid JSON for a structured request",
      502,
    );
  }
}

export function validateStructuredOutput(schema: JsonObject, value: unknown): void {
  let validate: ValidateFunction;
  try {
    validate = ajv.compile(schema);
  } catch (error) {
    throw new ModelBridgeError(
      "BAD_REQUEST",
      `Invalid JSON schema: ${error instanceof Error ? error.message : String(error)}`,
      400,
    );
  }
  if (validate(value)) return;
  throw new ModelBridgeError(
    "INVALID_OUTPUT",
    `Provider output did not match the JSON schema: ${formatErrors(validate.errors)}`,
    502,
  );
}

function formatErrors(errors: ErrorObject[] | null | undefined): string {
  if (!errors?.length) return "validation failed";
  return errors
    .slice(0, 3)
    .map((error) => `${error.instancePath || "/"} ${error.message ?? "is invalid"}`)
    .join(", ");
}

export function structuredPrompt(prompt: string, schema: JsonObject): string {
  return `${prompt}\n\nReturn only JSON matching this JSON Schema. Do not use Markdown fences.\n${JSON.stringify(schema)}`;
}
