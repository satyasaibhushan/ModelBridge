import { ModelBridgeError, errorMessage } from "./errors";
import type { ModelGateway } from "./gateway";
import { parseGenerateRequest } from "./request";

export interface ServerConfig {
  host: string;
  port: number;
  token?: string;
}

export function loadServerConfig(): ServerConfig {
  const port = Number(Bun.env.MODELBRIDGE_PORT ?? 4141);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("MODELBRIDGE_PORT must be a valid port number");
  }
  return {
    host: Bun.env.MODELBRIDGE_HOST ?? "127.0.0.1",
    port,
    ...(Bun.env.MODELBRIDGE_TOKEN ? { token: Bun.env.MODELBRIDGE_TOKEN } : {}),
  };
}

export async function handleRequest(
  request: Request,
  gateway: ModelGateway,
  config: Pick<ServerConfig, "token"> = {},
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/health") {
    return json({ status: "ok" });
  }
  if (!isAuthorized(request, config.token)) {
    return json(
      { error: { code: "AUTH_REQUIRED", message: "Invalid ModelBridge token" } },
      401,
    );
  }

  try {
    if (request.method === "GET" && url.pathname === "/v1/providers") {
      return json({ providers: await gateway.statuses() });
    }
    if (request.method === "POST" && url.pathname === "/v1/generate") {
      const body: unknown = await request.json().catch(() => {
        throw new ModelBridgeError("BAD_REQUEST", "Request body must be valid JSON", 400);
      });
      return json(await gateway.generate(parseGenerateRequest(body)));
    }
    return json({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404);
  } catch (error) {
    if (error instanceof ModelBridgeError) {
      return json({ error: { code: error.code, message: error.message } }, error.status);
    }
    return json({ error: { code: "INTERNAL_ERROR", message: errorMessage(error) } }, 500);
  }
}

function isAuthorized(request: Request, token: string | undefined): boolean {
  if (!token) return true;
  return request.headers.get("authorization") === `Bearer ${token}`;
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: { "cache-control": "no-store" },
  });
}
