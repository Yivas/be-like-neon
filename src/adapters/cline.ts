import { statSync } from "node:fs";
import * as path from "node:path";
import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { createRulesFileAdapter } from "./rules-file.ts";
import { assertWithinRoot, pathExists } from "./shared.ts";

function rulesTarget(fallback: string) {
  return (root: string) => {
    const roo = path.join(root, ".roo", "rules");
    assertWithinRoot(root, roo);
    if (pathExists(roo)) return path.join(".roo/rules", "be-like-neon.md");
    const rules = path.join(root, fallback);
    assertWithinRoot(root, rules);
    if (statSync(rules, { throwIfNoEntry: false })?.isFile()) return fallback;
    return path.join(fallback, "be-like-neon.md");
  };
}

export function createClineAdapter(deps: AdapterDeps = defaultAdapterDeps()) {
  return createRulesFileAdapter("cline", "Cline / Roo Code", {
    global: { markers: [".cline", ".roo"], target: rulesTarget(".cline/rules") },
    project: { markers: [".clinerules", ".roo"], target: rulesTarget(".clinerules") },
  }, deps);
}
