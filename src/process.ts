import { ModelBridgeError } from "./errors";

export interface ProcessRequest {
  command: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  stdin?: string;
  env?: Record<string, string | undefined>;
}

export interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type ProcessRunner = (request: ProcessRequest) => Promise<ProcessResult>;

export const runProcess: ProcessRunner = async (request) => {
  let process: ReturnType<typeof Bun.spawn>;
  try {
    process = Bun.spawn([request.command, ...request.args], {
      cwd: request.cwd,
      env: { ...Bun.env, ...request.env },
      stdin: request.stdin === undefined ? "ignore" : new Blob([request.stdin]),
      stdout: "pipe",
      stderr: "pipe",
    });
  } catch (error) {
    throw new ModelBridgeError(
      "PROVIDER_UNAVAILABLE",
      `Could not start ${request.command}: ${error instanceof Error ? error.message : String(error)}`,
      503,
    );
  }

  const stdoutPromise = readPipe(process.stdout);
  const stderrPromise = readPipe(process.stderr);
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const exitCode = await Promise.race([
      process.exited,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          process.kill();
          reject(
            new ModelBridgeError(
              "TIMEOUT",
              `${request.command} timed out after ${request.timeoutMs}ms`,
              504,
            ),
          );
        }, request.timeoutMs);
      }),
    ]);
    const [stdout, stderr] = await Promise.all([stdoutPromise, stderrPromise]);
    return { exitCode, stdout, stderr };
  } finally {
    if (timer) clearTimeout(timer);
  }
};

function readPipe(
  pipe: ReadableStream<Uint8Array> | number | undefined,
): Promise<string> {
  if (typeof pipe === "number" || pipe === undefined) return Promise.resolve("");
  return new Response(pipe).text();
}

export function findExecutable(command: string): string | null {
  return Bun.which(command);
}

export class SerialQueue {
  private tail: Promise<void> = Promise.resolve();

  async run<T>(job: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release = (): void => undefined;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await job();
    } finally {
      release();
    }
  }
}
