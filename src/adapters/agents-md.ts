import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { createRulesFileAdapter } from "./rules-file.ts";

export function createAgentsMdAdapter(deps: AdapterDeps = defaultAdapterDeps()) {
  return createRulesFileAdapter("agents-md", "AGENTS.md standard", {
    global: { markers: [".agents"], target: ".agents/AGENTS.md" },
    project: { markers: [".agents", "AGENTS.md"], target: "AGENTS.md" },
  }, deps);
}
