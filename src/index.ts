import { ModelGateway } from "./gateway";
import {
  createClaudeApiProvider,
  createClaudeCliProvider,
  createCodexApiProvider,
  createCodexCliProvider,
  createCopilotCliProvider,
  createCursorCliProvider,
} from "./providers";
import { handleRequest, loadServerConfig } from "./server";

export function createGateway(): ModelGateway {
  return new ModelGateway([
    createClaudeCliProvider(),
    createCodexCliProvider(),
    createCursorCliProvider(),
    createCopilotCliProvider(),
    createClaudeApiProvider(),
    createCodexApiProvider(),
  ]);
}

if (import.meta.main) {
  const config = loadServerConfig();
  const gateway = createGateway();
  Bun.serve({
    hostname: config.host,
    port: config.port,
    fetch: (request) => handleRequest(request, gateway, config),
  });
  console.log(`ModelBridge listening on http://${config.host}:${config.port}`);
}
