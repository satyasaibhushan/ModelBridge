import { describe, expect, test } from "bun:test";
import { createClaudeApiProvider, createCodexApiProvider } from "../src/providers";

const schema = {
  type: "object",
  properties: { summary: { type: "string" } },
  required: ["summary"],
  additionalProperties: false,
};

describe("API providers", () => {
  test("Claude sends the current Messages API structured-output shape", async () => {
    let request: RequestInit | undefined;
    const provider = createClaudeApiProvider({
      apiKey: "test-key",
      defaultModel: "test-model",
      fetcher: async (_input, init) => {
        request = init;
        return Response.json({
          stop_reason: "end_turn",
          content: [{ type: "text", text: '{"summary":"done"}' }],
        });
      },
    });

    const result = await provider.generate({
      prompt: "Summarize",
      output: { type: "json_schema", schema },
    });
    const body = JSON.parse(String(request?.body)) as Record<string, unknown>;
    expect(request?.headers).toMatchObject({
      "x-api-key": "test-key",
      "anthropic-version": "2023-06-01",
    });
    expect(body.output_config).toEqual({ format: { type: "json_schema", schema } });
    expect(result.structured).toEqual({ summary: "done" });
  });

  test("Codex sends Responses API text.format and disables storage", async () => {
    let request: RequestInit | undefined;
    const provider = createCodexApiProvider({
      apiKey: "test-key",
      defaultModel: "test-model",
      fetcher: async (_input, init) => {
        request = init;
        return Response.json({
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: '{"summary":"done"}' }],
            },
          ],
        });
      },
    });

    const result = await provider.generate({
      prompt: "Summarize",
      output: { type: "json_schema", name: "summary", schema },
    });
    const body = JSON.parse(String(request?.body)) as Record<string, unknown>;
    expect(body.store).toBe(false);
    expect(body.text).toEqual({
      format: { type: "json_schema", name: "summary", strict: true, schema },
    });
    expect(result.structured).toEqual({ summary: "done" });
  });
});
