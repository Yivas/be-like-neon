import * as os from "node:os";
import { defaultStateFile } from "../core/state.ts";

export interface AdapterDeps {
  home: string;
  env: NodeJS.ProcessEnv;
  stateFile: string;
}

export function defaultAdapterDeps(overrides: Partial<AdapterDeps> = {}): AdapterDeps {
  const env = overrides.env ?? process.env;
  return {
    home: overrides.home ?? os.homedir(),
    env,
    stateFile: overrides.stateFile ?? defaultStateFile(env, overrides.home),
  };
}
