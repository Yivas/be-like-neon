import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { createRulesFileAdapter } from "./rules-file.ts";

export function createWindsurfAdapter(deps: AdapterDeps = defaultAdapterDeps()) {
  return createRulesFileAdapter("windsurf", "Windsurf", {
    global: { markers: [".codeium/windsurf"], target: ".codeium/windsurf/rules/be-like-neon.md" },
    project: { markers: [".windsurf"], target: ".windsurf/rules/be-like-neon.md" },
  }, deps);
}
