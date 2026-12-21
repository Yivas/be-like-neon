import * as path from "node:path";
import type { AdapterContract, Scope } from "../core/adapter.ts";
import type { AdapterDeps } from "./deps.ts";
import { createManagedFileAdapter } from "./managed-file.ts";
import { pathExists, scopeRoot } from "./shared.ts";

interface RulesLocation {
  markers: string[];
  target: string | ((root: string) => string);
}

export function createRulesFileAdapter(
  id: string,
  displayName: string,
  locations: Record<Scope, RulesLocation>,
  deps: AdapterDeps,
): AdapterContract {
  return createManagedFileAdapter({
    id,
    displayName,
    priorityTier: "T1",
    priorityVerification: "fixture-tested",
    detect(options) {
      const root = scopeRoot(id, options, deps);
      return locations[options.scope].markers.some(marker => pathExists(path.join(root, marker)));
    },
    resolveInstallTarget(options) {
      const root = scopeRoot(id, options, deps);
      const { target } = locations[options.scope];
      return path.join(root, typeof target === "string" ? target : target(root));
    },
  }, deps);
}
