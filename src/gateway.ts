import { ModelBridgeError } from "./errors";
import type {
  GenerateRequest,
  GenerateResult,
  ModelProvider,
  ProviderId,
  ProviderStatus,
} from "./types";

export class ModelGateway {
  private readonly providers = new Map<ProviderId, ModelProvider>();

  constructor(providers: ModelProvider[]) {
    for (const provider of providers) this.providers.set(provider.id, provider);
  }

  statuses(): Promise<ProviderStatus[]> {
    return Promise.all([...this.providers.values()].map((provider) => provider.status()));
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    if (request.provider && request.provider !== "auto") {
      const provider = this.providers.get(request.provider);
      if (!provider) {
        throw new ModelBridgeError(
          "PROVIDER_UNAVAILABLE",
          `Provider ${request.provider} is not configured`,
          503,
        );
      }
      return provider.generate(request);
    }

    const statuses = await this.statuses();
    const ready = statuses.find((status) => status.ready);
    if (!ready) {
      throw new ModelBridgeError(
        "PROVIDER_UNAVAILABLE",
        "No model provider is ready",
        503,
      );
    }
    const provider = this.providers.get(ready.id);
    if (!provider) {
      throw new ModelBridgeError("PROVIDER_UNAVAILABLE", "Provider disappeared", 503);
    }
    return provider.generate(request);
  }
}
