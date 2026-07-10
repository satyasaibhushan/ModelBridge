export type ErrorCode =
  | "BAD_REQUEST"
  | "AUTH_REQUIRED"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_FAILED"
  | "TIMEOUT"
  | "INVALID_OUTPUT";

export class ModelBridgeError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status = 500,
  ) {
    super(message);
    this.name = "ModelBridgeError";
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
