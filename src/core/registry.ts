import { createBuiltInAdapters } from "../adapters/index.ts";
import { defaultAdapterDeps, type AdapterDeps } from "../adapters/deps.ts";
import type { AdapterContract } from "./adapter.ts";

export class RegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegistryError";
  }
}

export class AdapterRegistry {
  private readonly adapters = new Map<string, AdapterContract>();

  register(adapter: AdapterContract): this {
    if (this.adapters.has(adapter.id)) {
      throw new RegistryError(`Adapter "${adapter.id}" is already registered.`);
    }
    this.adapters.set(adapter.id, adapter);
    return this;
  }

  get(id: string): AdapterContract | undefined {
    return this.adapters.get(id);
  }

  list(): AdapterContract[] {
    return [...this.adapters.values()];
  }
}

export function createRegistry(adapters: readonly AdapterContract[] = []): AdapterRegistry {
  const registry = new AdapterRegistry();
  for (const adapter of adapters) {
    registry.register(adapter);
  }
  return registry;
}

export function createDefaultRegistry(deps: Partial<AdapterDeps> = {}): AdapterRegistry {
  return createRegistry(createBuiltInAdapters(defaultAdapterDeps(deps)));
}
