import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { RestoreInfo } from "./compose.ts";
import { isMode, type Mode } from "./presets.ts";

export interface InstallRecord extends RestoreInfo {
  target: string;
  mode: Mode;
  presetVersion: string;
  presetHash: string;
}

export interface StateStore {
  readonly filePath: string;
  get(target: string): InstallRecord | undefined;
  list(): InstallRecord[];
  set(record: InstallRecord): void;
  delete(target: string): void;
}

export class StateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StateError";
  }
}

interface StateFile {
  version: number;
  records: Record<string, InstallRecord>;
}

const STATE_FILE_VERSION = 1;

function isEol(value: unknown): value is "\n" | "\r\n" {
  return value === "\n" || value === "\r\n";
}

function isInstallRecord(value: unknown): value is InstallRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.target === "string" &&
    isMode(record.mode) &&
    typeof record.presetVersion === "string" &&
    typeof record.presetHash === "string" &&
    isEol(record.eol) &&
    typeof record.fileExisted === "boolean" &&
    (record.originalSha256 === null || typeof record.originalSha256 === "string") &&
    typeof record.addedLead === "string" &&
    typeof record.blockSha256 === "string"
  );
}

function parseStateFile(raw: string, filePath: string): StateFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new StateError(`State file ${filePath} is not valid JSON: ${reason}`);
  }

  if (!parsed || typeof parsed !== "object") {
    throw new StateError(`State file ${filePath} must contain a JSON object.`);
  }

  const file = parsed as Record<string, unknown>;
  if (file.version !== STATE_FILE_VERSION) {
    throw new StateError(
      `State file ${filePath} has unsupported version ${String(file.version)}.`,
    );
  }

  if (!file.records || typeof file.records !== "object" || Array.isArray(file.records)) {
    throw new StateError(`State file ${filePath} is missing a records object.`);
  }

  const records: Record<string, InstallRecord> = {};
  for (const [key, value] of Object.entries(file.records as Record<string, unknown>)) {
    if (!isInstallRecord(value)) {
      throw new StateError(`State file ${filePath} has an invalid record for ${key}.`);
    }
    records[key] = value;
  }

  return { version: STATE_FILE_VERSION, records };
}

export function createStateStore(filePath: string): StateStore {
  const resolvedPath = path.resolve(filePath);

  const read = (): StateFile => {
    let raw: string;
    try {
      raw = fs.readFileSync(resolvedPath, "utf-8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { version: STATE_FILE_VERSION, records: {} };
      }
      throw error;
    }
    return parseStateFile(raw, resolvedPath);
  };

  const write = (state: StateFile): void => {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    const temporaryPath = `${resolvedPath}.tmp-${process.pid}`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, "utf-8");
    fs.renameSync(temporaryPath, resolvedPath);
  };

  return {
    filePath: resolvedPath,
    get(target) {
      const record = read().records[path.resolve(target)];
      return record ? { ...record } : undefined;
    },
    list() {
      return Object.values(read().records).map((record) => ({ ...record }));
    },
    set(record) {
      const state = read();
      state.records[path.resolve(record.target)] = { ...record, target: path.resolve(record.target) };
      write(state);
    },
    delete(target) {
      const state = read();
      const key = path.resolve(target);
      if (!(key in state.records)) return;
      delete state.records[key];
      write(state);
    },
  };
}

export function defaultStateDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.BE_LIKE_NEON_STATE_DIR;
  if (typeof override === "string" && override.trim().length > 0) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), ".be-like-neon");
}

export function defaultStateFile(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(defaultStateDir(env), "state.json");
}
