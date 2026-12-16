import * as path from "node:path";
import type { AdapterContract, AdapterOptions, DetectOptions, Scope } from "../core/adapter.ts";
import { renderManagedBlock } from "../core/compose.ts";
import type { PresetDocument } from "../core/presets.ts";
import { ARTIFACT_HEADER, createOwnedArtifactAdapter, STRIP_EXISTING } from "./artifact.ts";
import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { pathExists } from "./shared.ts";

interface ScopeOptions {
  scope: Scope;
  directory: string | undefined;
}

function projectRoot(options: ScopeOptions): string {
  return options.directory ? path.resolve(options.directory) : process.cwd();
}

function opencodeConfigDir(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.directory && options.scope === "global") {
    return path.join(path.resolve(options.directory), ".config", "opencode");
  }
  const xdg = deps.env.XDG_CONFIG_HOME;
  if (options.directory === undefined && typeof xdg === "string" && xdg.trim()) {
    return path.join(path.resolve(xdg), "opencode");
  }
  return path.join(deps.home, ".config", "opencode");
}

function resolveArtifactPath(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.scope === "global") {
    return path.join(opencodeConfigDir(options, deps), "plugins", "be-like-neon.js");
  }
  return path.join(projectRoot(options), ".opencode", "plugins", "be-like-neon.js");
}

function detect(options: DetectOptions, deps: AdapterDeps): boolean {
  if (options.scope === "global") {
    return pathExists(opencodeConfigDir(options, deps));
  }
  const project = projectRoot(options);
  const globalConfig = opencodeConfigDir({ scope: "global", directory: undefined }, deps);
  return (
    pathExists(path.join(project, ".opencode")) ||
    pathExists(path.join(project, "opencode.json")) ||
    pathExists(path.join(project, "opencode.jsonc")) ||
    pathExists(globalConfig)
  );
}

export function renderOpenCodePlugin(preset: PresetDocument, scope: Scope): string {
  const blockLiteral = JSON.stringify(renderManagedBlock(preset, "\n"));
  return [
    ARTIFACT_HEADER,
    `// Mode: ${preset.mode}. Preset: ${preset.version}. Scope: ${scope}.`,
    `const BLOCK = ${blockLiteral};`,
    "",
    STRIP_EXISTING,
    "",
    "export default {",
    '  id: "be-like-neon",',
    "  async setup(ctx) {",
    '    await ctx.session.hook("context", (event) => {',
    "      if (!event || !Array.isArray(event.system)) return;",
    "      const parts = event.system.flatMap((part) => {",
    '        if (!part || typeof part.text !== "string") return [part];',
    "        const text = stripExisting(part.text);",
    "        if (text === part.text) return [part];",
    "        return text ? [{ ...part, text }] : [];",
    "      });",
    '      parts.unshift({ type: "text", text: BLOCK });',
    "      event.system.splice(0, event.system.length, ...parts);",
    "    });",
    "  },",
    "};",
    "",
  ].join("\n");
}

export function createOpenCodeAdapter(
  deps: AdapterDeps = defaultAdapterDeps(),
): AdapterContract {
  return createOwnedArtifactAdapter(
    {
      id: "opencode",
      displayName: "OpenCode",
      priorityTier: "T0",
      priorityVerification: "fixture-tested",
      detect: (options) => detect(options, deps),
      resolveArtifactPath: (options: AdapterOptions) => resolveArtifactPath(options, deps),
      render: (preset, scope) => renderOpenCodePlugin(preset, scope),
    },
    deps,
  );
}
