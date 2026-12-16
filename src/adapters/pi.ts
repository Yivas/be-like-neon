import * as path from "node:path";
import type { AdapterContract, AdapterOptions, DetectOptions, Scope } from "../core/adapter.ts";
import { renderManagedBlock } from "../core/compose.ts";
import type { PresetDocument } from "../core/presets.ts";
import { ARTIFACT_HEADER, createOwnedArtifactAdapter } from "./artifact.ts";
import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { pathExists } from "./shared.ts";

interface ScopeOptions {
  scope: Scope;
  directory: string | undefined;
}

function projectRoot(options: ScopeOptions): string {
  return options.directory ? path.resolve(options.directory) : process.cwd();
}

function piAgentDirectory(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.directory && options.scope === "global") {
    return path.join(path.resolve(options.directory), ".pi", "agent");
  }
  const override = deps.env.PI_CODING_AGENT_DIR;
  if (options.directory === undefined && typeof override === "string" && override.trim()) {
    return path.resolve(override);
  }
  return path.join(deps.home, ".pi", "agent");
}

function resolveArtifactPath(options: ScopeOptions, deps: AdapterDeps): string {
  if (options.scope === "global") {
    return path.join(piAgentDirectory(options, deps), "extensions", "be-like-neon.js");
  }
  return path.join(projectRoot(options), ".pi", "extensions", "be-like-neon.js");
}

function detect(options: DetectOptions, deps: AdapterDeps): boolean {
  if (options.scope === "global") {
    return pathExists(piAgentDirectory(options, deps));
  }
  const project = projectRoot(options);
  const globalAgentDir = piAgentDirectory({ scope: "global", directory: undefined }, deps);
  return pathExists(path.join(project, ".pi")) || pathExists(globalAgentDir);
}

export function renderPiExtension(preset: PresetDocument, scope: Scope): string {
  const blockLiteral = JSON.stringify(renderManagedBlock(preset, "\n"));
  return [
    ARTIFACT_HEADER,
    `// Mode: ${preset.mode}. Preset: ${preset.version}. Scope: ${scope}.`,
    `const BLOCK = ${blockLiteral};`,
    "",
    "function stripExisting(text) {",
    '  return text.replace(/<be_like_neon\\b[\\s\\S]*?<\\/be_like_neon>\\s*/g, "");',
    "}",
    "",
    "export default function beLikeNeon(pi) {",
    '  pi.on("before_agent_start", (event) => {',
    '    const upstream = event && typeof event.systemPrompt === "string" ? event.systemPrompt : "";',
    "    const rest = stripExisting(upstream);",
    '    return { systemPrompt: rest ? BLOCK + "\\n" + rest : BLOCK };',
    "  });",
    "}",
    "",
  ].join("\n");
}

export function createPiAdapter(deps: AdapterDeps = defaultAdapterDeps()): AdapterContract {
  return createOwnedArtifactAdapter(
    {
      id: "pi",
      displayName: "Pi",
      priorityTier: "T0",
      priorityVerification: "fixture-tested",
      detect: (options) => detect(options, deps),
      resolveArtifactPath: (options: AdapterOptions) => resolveArtifactPath(options, deps),
      render: (preset, scope) => renderPiExtension(preset, scope),
    },
    deps,
  );
}
