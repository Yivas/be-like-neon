import type { AdapterContract } from "../core/adapter.ts";
import { createClaudeCodeAdapter } from "./claude-code.ts";
import { createCodexAdapter } from "./codex-cli.ts";
import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { createGeminiCliAdapter } from "./gemini-cli.ts";
import { createMistralVibeAdapter } from "./mistral-vibe.ts";
import { createOpenCodeAdapter } from "./opencode.ts";
import { createPiAdapter } from "./pi.ts";

export function createBuiltInAdapters(
  deps: AdapterDeps = defaultAdapterDeps(),
): AdapterContract[] {
  return [
    createMistralVibeAdapter(deps),
    createClaudeCodeAdapter(deps),
    createCodexAdapter(deps),
    createOpenCodeAdapter(deps),
    createGeminiCliAdapter(deps),
    createPiAdapter(deps),
  ];
}

export { createClaudeCodeAdapter } from "./claude-code.ts";
export { createCodexAdapter } from "./codex-cli.ts";
export { createGeminiCliAdapter } from "./gemini-cli.ts";
export { createMistralVibeAdapter } from "./mistral-vibe.ts";
export { createOpenCodeAdapter, renderOpenCodePlugin } from "./opencode.ts";
export { createPiAdapter, renderPiExtension } from "./pi.ts";
export { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
export { parseManagedArtifact, ARTIFACT_HEADER } from "./artifact.ts";
export { createManagedFileAdapter, type ManagedFileAdapterConfig } from "./managed-file.ts";
