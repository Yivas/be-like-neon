import * as path from "node:path";
import type { AdapterContract, AdapterOptions, DetectOptions, Scope } from "../core/adapter.ts";
import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { createManagedFileAdapter } from "./managed-file.ts";
import { assertWithinRoot, pathExists, readTextIfExists, scopeRoot } from "./shared.ts";

interface ScopeOptions {
  scope: Scope;
  directory: string | undefined;
}

function projectRoot(options: ScopeOptions): string {
  return options.directory ? path.resolve(options.directory) : process.cwd();
}

function codexHome(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.directory && options.scope === "global") {
    return path.join(path.resolve(options.directory), ".codex");
  }
  const override = deps.env.CODEX_HOME;
  if (options.directory === undefined && typeof override === "string" && override.trim()) {
    return path.resolve(override);
  }
  return path.join(deps.home, ".codex");
}

function resolveTarget(options: ScopeOptions, deps: AdapterDeps): string {
  const directory = options.scope === "global" ? codexHome(options, deps) : projectRoot(options);
  const overrideFile = path.join(directory, "AGENTS.override.md");
  assertWithinRoot(scopeRoot("codex", options, deps), overrideFile);
  if (readTextIfExists(overrideFile)?.trim()) return overrideFile;
  return path.join(directory, "AGENTS.md");
}

function detect(options: DetectOptions, deps: AdapterDeps): boolean {
  if (options.scope === "global") {
    return pathExists(codexHome(options, deps));
  }
  const project = projectRoot(options);
  const globalCodexHome = codexHome({ scope: "global", directory: undefined }, deps);
  return (
    pathExists(path.join(project, "AGENTS.override.md")) || pathExists(globalCodexHome)
  );
}

export function createCodexAdapter(
  deps: AdapterDeps = defaultAdapterDeps(),
): AdapterContract {
  return createManagedFileAdapter(
    {
      id: "codex",
      displayName: "Codex CLI",
      priorityTier: "T1",
      priorityVerification: "fixture-tested",
      detect: (options) => detect(options, deps),
      resolveInstallTarget: (options: AdapterOptions) => resolveTarget(options, deps),
    },
    deps,
  );
}
