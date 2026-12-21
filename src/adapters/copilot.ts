import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { createRulesFileAdapter } from "./rules-file.ts";

export function createCopilotAdapter(deps: AdapterDeps = defaultAdapterDeps()) {
  const location = { markers: [".github"], target: ".github/instructions/be-like-neon.instructions.md" };
  return createRulesFileAdapter("copilot", "GitHub Copilot", { global: location, project: location }, deps);
}
