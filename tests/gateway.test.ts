import { expect, test } from "bun:test";
import { ModelGateway } from "../src/gateway";
import type { ModelProvider, ProviderId } from "../src/types";

function provider(id: ProviderId, ready: boolean): ModelProvider {
  return {
    id,
    async status() {
      return {
        id,
        name: id,
        available: ready,
        authenticated: ready,
        ready,
        detail: ready ? "Ready" : "Unavailable",
        models: [],
        structuredOutput: "strict",
      };
    },
    async generate(request) {
      return { provider: id, text: request.prompt, durationMs: 1 };
    },
  };
}

test("auto selects the first ready provider", async () => {
  const gateway = new ModelGateway([
    provider("claude-cli", false),
    provider("codex-cli", true),
  ]);

  expect(await gateway.generate({ prompt: "Hello" })).toMatchObject({
    provider: "codex-cli",
    text: "Hello",
  });
});
