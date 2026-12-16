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

function geminiDirectory(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.directory && options.scope === "global") {
    return path.join(path.resolve(options.directory), ".gemini");
  }
  return path.join(deps.home, ".gemini");
}

function resolveTarget(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.scope === "global") {
    return path.join(geminiDirectory(options, deps), "GEMINI.md");
  }
  return path.join(projectRoot(options), "GEMINI.md");
}

function detect(options: DetectOptions, deps: AdapterDeps): boolean {
  if (options.scope === "global") {
    return pathExists(geminiDirectory(options, deps));
  }
  const project = projectRoot(options);
  const globalGemini = geminiDirectory({ scope: "global", directory: undefined }, deps);
  return (
    pathExists(path.join(project, ".gemini")) ||
    pathExists(path.join(project, ".agents")) ||
    pathExists(path.join(project, "GEMINI.md")) ||
    pathExists(globalGemini)
  );
}

export function createGeminiCliAdapter(
  deps: AdapterDeps = defaultAdapterDeps(),
): AdapterContract {
  return createManagedFileAdapter(
    {
      id: "gemini-cli",
      displayName: "Gemini CLI / Antigravity",
      priorityTier: "T1",
      priorityVerification: "fixture-tested",
      detect: (options) => detect(options, deps),
      resolveInstallTarget: (options: AdapterOptions) => resolveTarget(options, deps),
      targetNote: () => "GEMINI.md is shared by Gemini CLI and Antigravity",
    },
    deps,
  );
}
