import { describe, expect, test } from "bun:test";
import { ModelBridgeError } from "../src/errors";
import { parseGenerateRequest } from "../src/request";

describe("parseGenerateRequest", () => {
  test("parses a structured request", () => {
    expect(
      parseGenerateRequest({
        provider: "codex-cli",
        prompt: "Summarize this",
        output: {
          type: "json_schema",
          name: "summary",
          schema: { type: "object" },
        },
      }),
    ).toEqual({
      provider: "codex-cli",
      prompt: "Summarize this",
      output: {
        type: "json_schema",
        name: "summary",
        schema: { type: "object" },
      },
    });
  });

  test("rejects unknown providers", () => {
    expect(() => parseGenerateRequest({ provider: "other", prompt: "Hello" })).toThrow(
      ModelBridgeError,
    );
  });

  test("requires a prompt", () => {
    expect(() => parseGenerateRequest({ prompt: "  " })).toThrow("prompt is required");
  });
});
