import * as os from "node:os";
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

function claudeConfigDir(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.directory && options.scope === "global") {
    return path.join(path.resolve(options.directory), ".claude");
  }
  const override = deps.env.CLAUDE_CONFIG_DIR;
  if (options.directory === undefined && typeof override === "string" && override.trim()) {
    return path.resolve(override);
  }
  return path.join(deps.home, ".claude");
}

function safeOsHomedir(): string | undefined {
  try {
    return os.homedir();
  } catch {
    return undefined;
  }
}

function hasClaudeMemory(directory: string, deps: AdapterDeps): boolean {
  if (pathExists(path.join(directory, "CLAUDE.md")) || pathExists(path.join(directory, "CLAUDE.local.md"))) {
    return true;
  }
  const dotClaude = path.join(directory, ".claude");
  if (!pathExists(path.join(dotClaude, "CLAUDE.md"))) return false;
  const config = claudeConfigDir({ scope: "global", directory: undefined }, deps);
  const envHome = safeOsHomedir();
  if (!path.relative(config, dotClaude) || (envHome !== undefined && !path.relative(envHome, directory))) return false;
  // TEMP can still be under the OS profile when HOME/USERPROFILE is overridden.
  try {
    return path.relative(os.userInfo().homedir, directory) !== "";
  } catch {
    // Accounts without an OS profile may only have an environment-provided home.
    return true;
  }
}

function reachedCeiling(current: string, ceiling: string | undefined): boolean {
  return ceiling !== undefined && path.resolve(current) === ceiling;
}

function hasClaudeMemoryInAncestors(directory: string, deps: AdapterDeps): boolean {
  const ceiling = deps.ancestorCeiling ? path.resolve(deps.ancestorCeiling) : undefined;
  let current = path.dirname(directory);
  for (;;) {
    if (hasClaudeMemory(current, deps)) return true;
    if (reachedCeiling(current, ceiling)) return false;
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function resolveProjectTarget(options: ScopeOptions, deps: AdapterDeps): string {
  const project = projectRoot(options);
  const rootClaude = path.join(project, "CLAUDE.md");
  if (pathExists(rootClaude)) return rootClaude;
  const dotClaude = path.join(project, ".claude", "CLAUDE.md");
  if (pathExists(dotClaude)) return dotClaude;
  const localClaude = path.join(project, "CLAUDE.local.md");
  if (pathExists(localClaude) || hasClaudeMemoryInAncestors(project, deps)) return rootClaude;
  const dotAgents = path.join(project, ".claude", "AGENTS.md");
  if (pathExists(dotAgents)) return dotAgents;
  const agentsFile = path.join(project, "AGENTS.md");
  const ceiling = deps.ancestorCeiling ? path.resolve(deps.ancestorCeiling) : undefined;
  let current = project;
  for (;;) {
    if (pathExists(path.join(current, "AGENTS.md")) ||
        pathExists(path.join(current, ".claude", "AGENTS.md"))) return agentsFile;
    if (reachedCeiling(current, ceiling)) return rootClaude;
    const parent = path.dirname(current);
    if (parent === current) return rootClaude;
    current = parent;
  }
}

function resolveTarget(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.scope === "global") {
    return path.join(claudeConfigDir(options, deps), "CLAUDE.md");
  }
  return resolveProjectTarget(options, deps);
}

function detect(options: DetectOptions, deps: AdapterDeps): boolean {
  if (options.scope === "global") {
    return pathExists(claudeConfigDir(options, deps));
  }
  const project = projectRoot(options);
  const globalConfigDir = claudeConfigDir({ scope: "global", directory: undefined }, deps);
  return (
    hasClaudeMemory(project, deps) ||
    hasClaudeMemoryInAncestors(project, deps) ||
    pathExists(globalConfigDir)
  );
}

export function createClaudeCodeAdapter(
  deps: AdapterDeps = defaultAdapterDeps(),
): AdapterContract {
  return createManagedFileAdapter(
    {
      id: "claude-code",
      displayName: "Claude Code",
      priorityTier: "T1",
      priorityVerification: "fixture-tested",
      detect: (options) => detect(options, deps),
      resolveInstallTarget: (options: AdapterOptions) => resolveTarget(options, deps),
      targetNote: (target, options) =>
        options.scope === "project" && path.basename(target) === "AGENTS.md"
          ? "targets AGENTS.md because Claude Code reads it when no CLAUDE.md memory is present"
          : null,
    },
    deps,
  );
}
