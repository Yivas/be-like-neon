import * as path from "node:path";
import type { AdapterContract, AdapterOptions, DetectOptions, Scope } from "../core/adapter.ts";
import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { createManagedFileAdapter } from "./managed-file.ts";
import { pathExists } from "./shared.ts";

interface ScopeOptions {
  scope: Scope;
  directory: string | undefined;
}

function projectRoot(options: ScopeOptions): string {
  return options.directory ? path.resolve(options.directory) : process.cwd();
}

function vibeHome(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.directory && options.scope === "global") {
    return path.join(path.resolve(options.directory), ".vibe");
  }
  const override = deps.env.VIBE_HOME;
  if (options.directory === undefined && typeof override === "string" && override.trim()) {
    return path.resolve(override);
  }
  return path.join(deps.home, ".vibe");
}

function resolveTarget(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.scope === "global") {
    return path.join(vibeHome(options, deps), "AGENTS.md");
  }
  return path.join(projectRoot(options), "AGENTS.md");
}

function detect(options: DetectOptions, deps: AdapterDeps): boolean {
  if (options.scope === "global") {
    return pathExists(vibeHome(options, deps));
  }
  const globalVibeHome = vibeHome({ scope: "global", directory: undefined }, deps);
  return (
    pathExists(path.join(projectRoot(options), ".vibe")) || pathExists(globalVibeHome)
  );
}

export function createMistralVibeAdapter(
  deps: AdapterDeps = defaultAdapterDeps(),
): AdapterContract {
  return createManagedFileAdapter(
    {
      id: "mistral-vibe",
      displayName: "Mistral Vibe",
      priorityTier: "T1",
      priorityVerification: "fixture-tested",
      detect: (options) => detect(options, deps),
      resolveInstallTarget: (options: AdapterOptions) => resolveTarget(options, deps),
    },
    deps,
  );
}
