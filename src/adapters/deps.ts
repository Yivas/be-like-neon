import * as os from "node:os";
import { defaultStateFile } from "../core/state.ts";

export interface AdapterDeps {
  home: string;
  env: NodeJS.ProcessEnv;
  stateFile: string;
  ancestorCeiling: string | null;
}

export function defaultAdapterDeps(overrides: Partial<AdapterDeps> = {}): AdapterDeps {
  const env = overrides.env ?? process.env;
  return {
    home: overrides.home ?? os.homedir(),
    env,
    stateFile: overrides.stateFile ?? defaultStateFile(env, overrides.home),
    ancestorCeiling: overrides.ancestorCeiling ?? null,
  };
}
