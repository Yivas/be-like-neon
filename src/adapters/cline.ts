import * as path from "node:path";
import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { createRulesFileAdapter } from "./rules-file.ts";
import { assertWithinRoot, pathExists } from "./shared.ts";

function rulesTarget(fallback: string) {
  return (root: string) => {
    const roo = path.join(root, ".roo", "rules");
    assertWithinRoot(root, roo);
    return path.join(pathExists(roo) ? ".roo/rules" : fallback, "be-like-neon.md");
  };
}

export function createClineAdapter(deps: AdapterDeps = defaultAdapterDeps()) {
  return createRulesFileAdapter("cline", "Cline / Roo Code", {
    global: { markers: [".cline", ".roo"], target: rulesTarget(".cline/rules") },
    project: { markers: [".clinerules", ".roo"], target: rulesTarget(".clinerules") },
  }, deps);
}
