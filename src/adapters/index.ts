import type { AdapterContract } from "../core/adapter.ts";
import { createAgentsMdAdapter } from "./agents-md.ts";
import { createClaudeCodeAdapter } from "./claude-code.ts";
import { createClineAdapter } from "./cline.ts";
import { createCopilotAdapter } from "./copilot.ts";
import { createCursorAdapter } from "./cursor.ts";
import { createCodexAdapter } from "./codex-cli.ts";
import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { createGeminiCliAdapter } from "./gemini-cli.ts";
import { createMistralVibeAdapter } from "./mistral-vibe.ts";
import { createOpenCodeAdapter } from "./opencode.ts";
import { createPiAdapter } from "./pi.ts";
import { createWindsurfAdapter } from "./windsurf.ts";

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
    createCursorAdapter(deps),
    createWindsurfAdapter(deps),
    createClineAdapter(deps),
    createCopilotAdapter(deps),
    createAgentsMdAdapter(deps),
  ];
}

export { createAgentsMdAdapter, createClineAdapter, createCopilotAdapter, createCursorAdapter, createWindsurfAdapter };
export { createClaudeCodeAdapter } from "./claude-code.ts";
export { createCodexAdapter } from "./codex-cli.ts";
export { createGeminiCliAdapter } from "./gemini-cli.ts";
export { createMistralVibeAdapter } from "./mistral-vibe.ts";
export { createOpenCodeAdapter, renderOpenCodePlugin } from "./opencode.ts";
export { createPiAdapter, renderPiExtension } from "./pi.ts";
export { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
export { parseManagedArtifact, ARTIFACT_HEADER } from "./artifact.ts";
export { createManagedFileAdapter, type ManagedFileAdapterConfig } from "./managed-file.ts";
