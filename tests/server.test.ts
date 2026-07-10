import { describe, expect, test } from "bun:test";
import { ModelGateway } from "../src/gateway";
import { handleRequest } from "../src/server";
import type { ModelProvider } from "../src/types";

const provider: ModelProvider = {
  id: "claude-cli",
  async status() {
    return {
      id: "claude-cli",
      name: "Claude CLI",
      available: true,
      authenticated: true,
      ready: true,
      detail: "Ready",
      models: ["sonnet"],
      structuredOutput: "strict",
    };
  },
  async generate(request) {
    return { provider: "claude-cli", text: request.prompt, durationMs: 1 };
  },
};

describe("HTTP server", () => {
  test("lists provider status", async () => {
    const response = await handleRequest(
      new Request("http://localhost/v1/providers"),
      new ModelGateway([provider]),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      providers: [{ id: "claude-cli", ready: true }],
    });
  });

  test("generates through the shared contract", async () => {
    const response = await handleRequest(
      new Request("http://localhost/v1/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "claude-cli", prompt: "Hello" }),
      }),
      new ModelGateway([provider]),
    );
    expect(await response.json()).toMatchObject({ provider: "claude-cli", text: "Hello" });
  });

  test("protects model routes when configured with a token", async () => {
    const response = await handleRequest(
      new Request("http://localhost/v1/providers"),
      new ModelGateway([provider]),
      { token: "secret" },
    );
    expect(response.status).toBe(401);
  });
});
