import { defaultAdapterDeps, type AdapterDeps } from "./deps.ts";
import { createRulesFileAdapter } from "./rules-file.ts";

export function createCursorAdapter(deps: AdapterDeps = defaultAdapterDeps()) {
  const location = { markers: [".cursor"], target: ".cursor/rules/be-like-neon.mdc" };
  return createRulesFileAdapter("cursor", "Cursor", { global: location, project: location }, deps);
}
