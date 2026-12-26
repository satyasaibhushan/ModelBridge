import { describe, expect, test } from "bun:test";
import {
  createClaudeCliProvider,
  createCodexCliProvider,
  createCopilotCliProvider,
  createCursorCliProvider,
} from "../src/providers";
import type { ProcessRequest, ProcessRunner } from "../src/process";

const fakeExecutableFinder = (command: string) => command;

function fakeRunner(
  handler: (request: ProcessRequest) => { stdout?: string; stderr?: string; exitCode?: number },
): ProcessRunner {
  return async (request) => ({
    exitCode: 0,
    stdout: "",
    stderr: "",
    ...handler(request),
  });
}

describe("command-line providers", () => {
  test("Claude uses schema-constrained, tool-free print mode", async () => {
    let invocation: ProcessRequest | undefined;
    const provider = createClaudeCliProvider(
      fakeRunner((request) => {
        invocation = request;
        return {
          stdout: JSON.stringify({ result: '{"summary":"done"}', structured_output: { summary: "done" } }),
        };
      }),
      fakeExecutableFinder,
    );

    const result = await provider.generate({
      prompt: "Summarize",
      output: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: { summary: { type: "string" } },
          required: ["summary"],
          additionalProperties: false,
        },
      },
    });

    expect(invocation?.args).toContain("--json-schema");
    expect(invocation?.args).toContain("--tools");
    expect(result.structured).toEqual({ summary: "done" });
  });

  test("Codex uses an output schema and last-message file", async () => {
    let invocation: ProcessRequest | undefined;
    const provider = createCodexCliProvider(
      fakeRunner((request) => {
        invocation = request;
        const outputIndex = request.args.indexOf("--output-last-message") + 1;
        Bun.write(request.args[outputIndex]!, '{"ok":true}');
        return {};
      }),
      fakeExecutableFinder,
    );

    const result = await provider.generate({
      prompt: "Return status",
      output: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: { ok: { type: "boolean" } },
          required: ["ok"],
        },
      },
    });

    expect(invocation?.args).toContain("--output-schema");
    expect(invocation?.args).toContain("--sandbox");
    expect(result.structured).toEqual({ ok: true });
  });

  test("Cursor requests ask mode without force", async () => {
    let invocation: ProcessRequest | undefined;
    const provider = createCursorCliProvider(
      fakeRunner((request) => {
        invocation = request;
        return { stdout: "answer" };
      }),
      fakeExecutableFinder,
    );

    await provider.generate({ prompt: "Hello" });
    expect(invocation?.args).toContain("ask");
    expect(invocation?.args).not.toContain("--force");
    expect(invocation?.args).not.toContain("-f");
  });

  test("Copilot disables tools and repository instructions", async () => {
    let invocation: ProcessRequest | undefined;
    const provider = createCopilotCliProvider(
      fakeRunner((request) => {
        invocation = request;
        return { stdout: "answer" };
      }),
      fakeExecutableFinder,
    );

    await provider.generate({ prompt: "Hello" });
    expect(invocation?.args).toContain("--available-tools=");
    expect(invocation?.args).toContain("--no-custom-instructions");
    expect(invocation?.args).toContain("--disable-builtin-mcps");
  });
});
