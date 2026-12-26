import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelBridgeError } from "../errors";
import {
  findExecutable,
  runProcess,
  SerialQueue,
  type ProcessRequest,
  type ProcessResult,
  type ProcessRunner,
} from "../process";
import { parseStructuredOutput, structuredPrompt, validateStructuredOutput } from "../output";
import type {
  GenerateRequest,
  GenerateResult,
  ModelProvider,
  ProviderId,
  ProviderStatus,
  StructuredOutputSupport,
} from "../types";

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1_000;
const STATUS_TIMEOUT_MS = 10_000;

interface PreparedCommand {
  args: string[];
  stdin?: string;
  readResult(result: ProcessResult): Promise<{ text: string; structured?: unknown }>;
}

interface CommandLineDefinition {
  id: ProviderId;
  name: string;
  command: string;
  statusArgs: string[];
  models: string[];
  structuredOutput: StructuredOutputSupport;
  prepare(request: GenerateRequest, directory: string): Promise<PreparedCommand>;
}

export class CommandLineProvider implements ModelProvider {
  readonly id: ProviderId;
  private readonly queue = new SerialQueue();

  constructor(
    private readonly definition: CommandLineDefinition,
    private readonly runner: ProcessRunner = runProcess,
    private readonly executableFinder: typeof findExecutable = findExecutable,
  ) {
    this.id = definition.id;
  }

  async status(): Promise<ProviderStatus> {
    const executable = this.executableFinder(this.definition.command);
    if (!executable) {
      return this.statusResult(false, false, `${this.definition.command} is not installed`);
    }

    const result = await this.runner({
      command: executable,
      args: this.definition.statusArgs,
      cwd: tmpdir(),
      timeoutMs: STATUS_TIMEOUT_MS,
    }).catch((error: unknown) => ({
      exitCode: 1,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
    }));

    if (result.exitCode === 0) return this.statusResult(true, true, "Ready");
    return this.statusResult(true, false, conciseFailure(result));
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    return this.queue.run(async () => {
      const executable = this.executableFinder(this.definition.command);
      if (!executable) {
        throw new ModelBridgeError(
          "PROVIDER_UNAVAILABLE",
          `${this.definition.command} is not installed`,
          503,
        );
      }

      const directory = await mkdtemp(join(tmpdir(), "modelbridge-"));
      const startedAt = performance.now();
      try {
        const prepared = await this.definition.prepare(request, directory);
        const processRequest: ProcessRequest = {
          command: executable,
          args: prepared.args,
          cwd: directory,
          timeoutMs: request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          ...(prepared.stdin === undefined ? {} : { stdin: prepared.stdin }),
        };
        const result = await this.runner(processRequest);
        if (result.exitCode !== 0) {
          throw new ModelBridgeError("PROVIDER_FAILED", conciseFailure(result), 502);
        }

        const output = await prepared.readResult(result);
        let structured = output.structured;
        if (request.output?.type === "json_schema") {
          structured ??= parseStructuredOutput(output.text);
          validateStructuredOutput(request.output.schema, structured);
        }

        return {
          provider: this.id,
          ...(request.model ? { model: request.model } : {}),
          text: output.text,
          ...(structured === undefined ? {} : { structured }),
          durationMs: Math.round(performance.now() - startedAt),
        };
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  }

  private statusResult(
    available: boolean,
    authenticated: boolean,
    detail: string,
  ): ProviderStatus {
    return {
      id: this.id,
      name: this.definition.name,
      available,
      authenticated,
      ready: available && authenticated,
      detail,
      models: this.definition.models,
      structuredOutput: this.definition.structuredOutput,
    };
  }
}

function conciseFailure(result: ProcessResult): string {
  const lines = `${result.stderr}\n${result.stdout}`
    .replace(/\x1b\[[0-9;]*m/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const significant = lines.filter(
    (line) => !/^\d{4}-\d{2}-\d{2}T\S+\s+WARN\b/.test(line) && !/^WARN\b/.test(line),
  );
  const message = (significant.length > 0 ? significant : lines)
    .slice(-8)
    .join("\n");
  return (message || "Provider command failed").slice(-1_000);
}

function modelArgs(model: string | undefined): string[] {
  return model ? ["--model", model] : [];
}

function promptedRequest(request: GenerateRequest): string {
  return request.output?.type === "json_schema"
    ? structuredPrompt(request.prompt, request.output.schema)
    : request.prompt;
}

function stdoutResult(result: ProcessResult): Promise<{ text: string }> {
  return Promise.resolve({ text: result.stdout.trim() });
}

export function createClaudeCliProvider(
  runner?: ProcessRunner,
  executableFinder?: typeof findExecutable,
): CommandLineProvider {
  return new CommandLineProvider(
    {
      id: "claude-cli",
      name: "Claude CLI",
      command: "claude",
      statusArgs: ["auth", "status", "--json"],
      models: ["sonnet", "haiku", "opus"],
      structuredOutput: "strict",
      async prepare(request) {
        const args = [
          "-p",
          "-",
          "--output-format",
          "json",
          "--tools",
          "",
          "--no-session-persistence",
          "--safe-mode",
          ...modelArgs(request.model),
        ];
        if (request.output?.type === "json_schema") {
          args.push("--json-schema", JSON.stringify(request.output.schema));
        }
        return {
          args,
          stdin: request.prompt,
          async readResult(result) {
            let payload: unknown;
            try {
              payload = JSON.parse(result.stdout);
            } catch {
              throw new ModelBridgeError(
                "PROVIDER_FAILED",
                "Claude CLI returned an unreadable response",
                502,
              );
            }
            if (typeof payload !== "object" || payload === null) {
              throw new ModelBridgeError("PROVIDER_FAILED", "Claude CLI returned no result", 502);
            }
            const record = payload as Record<string, unknown>;
            const structured = record.structured_output;
            const resultText = typeof record.result === "string" ? record.result : "";
            return {
              text: structured === undefined ? resultText : JSON.stringify(structured),
              ...(structured === undefined ? {} : { structured }),
            };
          },
        };
      },
    },
    runner,
    executableFinder,
  );
}

export function createCodexCliProvider(
  runner?: ProcessRunner,
  executableFinder?: typeof findExecutable,
): CommandLineProvider {
  return new CommandLineProvider(
    {
      id: "codex-cli",
      name: "Codex CLI",
      command: "codex",
      statusArgs: ["login", "status"],
      models: ["gpt-5.4-mini", "gpt-5.5"],
      structuredOutput: "strict",
      async prepare(request, directory) {
        const outputPath = join(directory, "response.txt");
        const args = [
          "exec",
          "--skip-git-repo-check",
          "--ephemeral",
          "--sandbox",
          "read-only",
          "--output-last-message",
          outputPath,
          ...modelArgs(request.model),
        ];
        if (request.output?.type === "json_schema") {
          const schemaPath = join(directory, "schema.json");
          await Bun.write(schemaPath, JSON.stringify(request.output.schema));
          args.push("--output-schema", schemaPath);
        }
        args.push("-");
        return {
          args,
          stdin: request.prompt,
          async readResult() {
            return { text: (await readFile(outputPath, "utf8")).trim() };
          },
        };
      },
    },
    runner,
    executableFinder,
  );
}

export function createCursorCliProvider(
  runner?: ProcessRunner,
  executableFinder?: typeof findExecutable,
): CommandLineProvider {
  return new CommandLineProvider(
    {
      id: "cursor-cli",
      name: "Cursor CLI",
      command: "cursor-agent",
      statusArgs: ["status"],
      models: ["auto", "composer-2", "kimi-k2.5"],
      structuredOutput: "validated",
      async prepare(request, directory) {
        return {
          args: [
            "-p",
            "--output-format",
            "text",
            "--mode",
            "ask",
            "--sandbox",
            "enabled",
            "--workspace",
            directory,
            ...modelArgs(request.model),
            promptedRequest(request),
          ],
          readResult: stdoutResult,
        };
      },
    },
    runner,
    executableFinder,
  );
}

export function createCopilotCliProvider(
  runner?: ProcessRunner,
  executableFinder?: typeof findExecutable,
): CommandLineProvider {
  return new CommandLineProvider(
    {
      id: "copilot-cli",
      name: "GitHub Copilot CLI",
      command: "copilot",
      statusArgs: ["--version"],
      models: ["auto"],
      structuredOutput: "validated",
      async prepare(request) {
        return {
          args: [
            "-p",
            promptedRequest(request),
            "--silent",
            "--stream",
            "off",
            "--no-custom-instructions",
            "--no-ask-user",
            "--disable-builtin-mcps",
            "--available-tools=",
            "--no-color",
            "--log-level",
            "error",
            ...modelArgs(request.model),
          ],
          readResult: stdoutResult,
        };
      },
    },
    runner,
    executableFinder,
  );
}
