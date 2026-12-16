#!/usr/bin/env node
import { realpathSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import type {
  AdapterContract,
  AdapterOperationResult,
  AdapterOptions,
  ModeOptions,
  Scope,
} from "../core/adapter.ts";
import {
  assertModeAllowed,
  EXPERIMENTAL_WARNING,
  isMode,
  loadPreset,
  type Mode,
} from "../core/presets.ts";
import { createDefaultRegistry, type AdapterRegistry } from "../core/registry.ts";
import { defaultStateFile } from "../core/state.ts";

export interface CliRuntime {
  writeStdout?: (text: string) => void;
  writeStderr?: (text: string) => void;
  cwd?: string;
  interactive?: boolean;
  confirmExperimental?: () => Promise<boolean> | boolean;
  registry?: AdapterRegistry;
  nodeVersion?: string;
  platform?: string;
  stateFile?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}

interface ParsedArguments {
  command: string | undefined;
  mode: Mode | undefined;
  scope: Scope;
  harness: string | undefined;
  directory: string | undefined;
  dryRun: boolean;
  acceptExperimentalRisk: boolean;
  force: boolean;
  help: boolean;
}

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

const COMMANDS = new Set(["install", "switch", "status", "doctor", "uninstall", "export"]);

const USAGE = `Usage: be-like-neon <command> [options]

Commands:
  install      Install or update the managed block for a harness
  switch       Switch an installed harness between modes
  status       Show installed mode and status per harness
  doctor       Diagnose the environment and harness detection
  uninstall    Remove the managed block and restore the target file
  export       Print a clean preset to stdout without writing files

Options:
  --mode <safe|experimental>   Mode to apply (install defaults to safe)
  --harness <id>               Target a specific harness adapter
  --scope <global|project>     Configuration scope (default: global)
  --directory <path>           Base directory for the scope (project root or home root for global)
  --dry-run                    Preview changes without writing
  --accept-experimental-risk   Required opt-in flag for experimental mode
  --force                      Overwrite or remove manually edited blocks
  -h, --help                   Show this help
`;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseArguments(argv: readonly string[]): ParsedArguments {
  const parsed: ParsedArguments = {
    command: undefined,
    mode: undefined,
    scope: "global",
    harness: undefined,
    directory: undefined,
    dryRun: false,
    acceptExperimentalRisk: false,
    force: false,
    help: false,
  };

  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    index += 1;

    if (token === "--help" || token === "-h") {
      parsed.help = true;
      continue;
    }
    if (token === "--dry-run") {
      parsed.dryRun = true;
      continue;
    }
    if (token === "--accept-experimental-risk") {
      parsed.acceptExperimentalRisk = true;
      continue;
    }
    if (token === "--force") {
      parsed.force = true;
      continue;
    }

    if (token.startsWith("--")) {
      const equalsIndex = token.indexOf("=");
      const flag = equalsIndex === -1 ? token : token.slice(0, equalsIndex);
      const value = equalsIndex === -1 ? argv[index] : token.slice(equalsIndex + 1);
      if (!value || (equalsIndex === -1 && value.startsWith("-"))) {
        throw new CliUsageError(`Missing value for ${flag}.`);
      }
      if (equalsIndex === -1) index += 1;

      switch (flag) {
        case "--mode": {
          if (!isMode(value)) {
            throw new CliUsageError(`Invalid mode "${value}". Expected "safe" or "experimental".`);
          }
          parsed.mode = value;
          break;
        }
        case "--scope": {
          if (value !== "global" && value !== "project") {
            throw new CliUsageError(`Invalid scope "${value}". Expected "global" or "project".`);
          }
          parsed.scope = value;
          break;
        }
        case "--harness": {
          parsed.harness = value;
          break;
        }
        case "--directory": {
          parsed.directory = value;
          break;
        }
        default: {
          throw new CliUsageError(`Unknown option ${flag}.`);
        }
      }
      continue;
    }

    if (token.startsWith("-")) {
      throw new CliUsageError(`Unknown option ${token}.`);
    }

    if (parsed.command === undefined) {
      parsed.command = token;
    } else {
      throw new CliUsageError(`Unexpected argument "${token}".`);
    }
  }

  return parsed;
}

async function defaultConfirmExperimental(): Promise<boolean> {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await readline.question(
      'Experimental mode relaxes approval boundaries. Type "yes" to continue: ',
    );
    return answer.trim().toLowerCase() === "yes";
  } finally {
    readline.close();
  }
}

interface RunContext {
  runtime: CliRuntime;
  parsed: ParsedArguments;
  registry: AdapterRegistry;
  writeStdout: (text: string) => void;
  writeStderr: (text: string) => void;
  cwd: string;
}

function createContext(
  parsed: ParsedArguments,
  runtime: CliRuntime,
  writeStdout: (text: string) => void,
  writeStderr: (text: string) => void,
): RunContext {
  const env = runtime.env ?? process.env;
  return {
    runtime,
    parsed,
    registry:
      runtime.registry ??
      createDefaultRegistry({
        home: runtime.homeDir ?? os.homedir(),
        env,
        stateFile: runtime.stateFile ?? defaultStateFile(env, runtime.homeDir),
      }),
    writeStdout,
    writeStderr,
    cwd: runtime.cwd ?? process.cwd(),
  };
}

function scopeDirectory(context: RunContext): string | undefined {
  if (context.parsed.directory) {
    return path.resolve(context.cwd, context.parsed.directory);
  }
  return context.parsed.scope === "project" ? context.cwd : undefined;
}

function availableIds(registry: AdapterRegistry): string {
  const ids = registry.list().map((adapter) => adapter.id);
  return ids.length === 0 ? "none" : ids.join(", ");
}

async function gateExperimentalMode(context: RunContext, mode: Mode): Promise<boolean> {
  const interactive =
    context.runtime.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  let accepted = context.parsed.acceptExperimentalRisk;
  if (mode === "experimental" && !accepted && interactive) {
    const confirm = context.runtime.confirmExperimental ?? defaultConfirmExperimental;
    accepted = await confirm();
  }
  assertModeAllowed(mode, { acceptExperimentalRisk: accepted });
  if (mode === "experimental") context.writeStderr(`${EXPERIMENTAL_WARNING}\n`);
  return accepted;
}

async function selectAdapters(context: RunContext): Promise<AdapterContract[]> {
  if (context.parsed.harness !== undefined) {
    const adapter = context.registry.get(context.parsed.harness);
    if (!adapter) {
      throw new CliUsageError(
        `Unknown harness "${context.parsed.harness}". Available: ${availableIds(context.registry)}.`,
      );
    }
    return [adapter];
  }

  const all = context.registry.list();
  if (all.length === 0) {
    throw new CliUsageError("No harness adapters are registered in this build.");
  }

  const detected: AdapterContract[] = [];
  for (const adapter of all) {
    const isDetected = await adapter.detect({
      scope: context.parsed.scope,
      directory: scopeDirectory(context),
    });
    if (isDetected) detected.push(adapter);
  }

  if (detected.length === 0) {
    throw new CliUsageError(
      `No supported harnesses detected. Pass --harness <id> (available: ${availableIds(context.registry)}).`,
    );
  }
  return detected;
}

function adapterOptions(context: RunContext): AdapterOptions {
  return {
    scope: context.parsed.scope,
    directory: scopeDirectory(context),
    dryRun: context.parsed.dryRun,
    force: context.parsed.force,
  };
}

async function modeOptions(context: RunContext, mode: Mode): Promise<ModeOptions> {
  return {
    ...adapterOptions(context),
    mode,
    acceptExperimentalRisk: await gateExperimentalMode(context, mode),
  };
}

function formatOperation(
  action: string,
  adapter: AdapterContract,
  result: AdapterOperationResult,
): string {
  const prefix = result.dryRun ? "[dry-run] " : "";
  const state = result.changed ? "changed" : "unchanged";
  const target = result.target ? ` (${result.target})` : "";
  const message = result.message ? ` - ${result.message}` : "";
  return `${prefix}${action} ${adapter.id}: ${state}${target}${message}\n`;
}

async function runAdapterAction(
  context: RunContext,
  action: "install" | "switch" | "uninstall",
  adapters: readonly AdapterContract[],
  invoke: (adapter: AdapterContract) => Promise<AdapterOperationResult> | AdapterOperationResult,
): Promise<number> {
  let hasError = false;
  for (const adapter of adapters) {
    try {
      const result = await invoke(adapter);
      context.writeStdout(formatOperation(action, adapter, result));
    } catch (error) {
      hasError = true;
      context.writeStderr(`Error: ${adapter.id}: ${errorMessage(error)}\n`);
    }
  }
  return hasError ? 1 : 0;
}

async function handleInstall(context: RunContext): Promise<number> {
  const mode = context.parsed.mode ?? "safe";
  const options = await modeOptions(context, mode);
  const adapters = await selectAdapters(context);
  return runAdapterAction(context, "install", adapters, (adapter) => adapter.install(options));
}

async function handleSwitch(context: RunContext): Promise<number> {
  const mode = context.parsed.mode;
  if (mode === undefined) {
    throw new CliUsageError("switch requires --mode <safe|experimental>.");
  }
  const options = await modeOptions(context, mode);
  const adapters = await selectAdapters(context);
  return runAdapterAction(context, "switch", adapters, (adapter) => adapter.switchMode(options));
}

async function handleStatus(context: RunContext): Promise<number> {
  let adapters: AdapterContract[];
  if (context.parsed.harness !== undefined) {
    const adapter = context.registry.get(context.parsed.harness);
    if (!adapter) {
      throw new CliUsageError(
        `Unknown harness "${context.parsed.harness}". Available: ${availableIds(context.registry)}.`,
      );
    }
    adapters = [adapter];
  } else {
    adapters = context.registry.list();
  }

  if (adapters.length === 0) {
    context.writeStdout("No adapters registered.\n");
    return 0;
  }

  const options = adapterOptions(context);
  for (const adapter of adapters) {
    const status = await adapter.status(options);
    const target = status.target ? ` target=${status.target}` : "";
    const tier = `tier=${status.priorityTier} priority=${status.priorityVerification}`;
    if (!status.installed) {
      context.writeStdout(`${status.id}: not installed ${tier}${target}\n`);
      continue;
    }
    context.writeStdout(
      `${status.id}: installed mode=${status.mode ?? "unknown"} preset=${status.presetVersion ?? "unknown"} modified=${status.modified} hash=${status.blockSha256 ?? "none"} effective=${status.effective} ${tier}${target}\n`,
    );
  }
  return 0;
}

async function handleDoctor(context: RunContext): Promise<number> {
  const nodeVersion = context.runtime.nodeVersion ?? process.version;
  const platform = context.runtime.platform ?? process.platform;
  const stateFile =
    context.runtime.stateFile ?? defaultStateFile(context.runtime.env, context.runtime.homeDir);
  const adapters = context.registry.list();

  context.writeStdout("be-like-neon doctor\n");
  context.writeStdout(`node: ${nodeVersion}\n`);
  context.writeStdout(`platform: ${platform}\n`);
  context.writeStdout(`cwd: ${context.cwd}\n`);
  context.writeStdout(`scope: ${context.parsed.scope}\n`);
  context.writeStdout(`state: ${stateFile}\n`);
  context.writeStdout(`adapters: ${availableIds(context.registry)}\n`);

  for (const adapter of adapters) {
    const isDetected = await adapter.detect({
      scope: context.parsed.scope,
      directory: scopeDirectory(context),
    });
    context.writeStdout(
      `  ${adapter.id}: ${isDetected ? "detected" : "not detected"} tier=${adapter.priorityTier} priority=${adapter.priorityVerification}\n`,
    );
  }
  return 0;
}

async function handleUninstall(context: RunContext): Promise<number> {
  let adapters: AdapterContract[];
  if (context.parsed.harness !== undefined) {
    const adapter = context.registry.get(context.parsed.harness);
    if (!adapter) {
      throw new CliUsageError(
        `Unknown harness "${context.parsed.harness}". Available: ${availableIds(context.registry)}.`,
      );
    }
    adapters = [adapter];
  } else {
    const options = adapterOptions(context);
    adapters = [];
    for (const adapter of context.registry.list()) {
      const status = await adapter.status(options);
      if (status.installed) adapters.push(adapter);
    }
    if (adapters.length === 0) {
      context.writeStdout("Nothing to uninstall.\n");
      return 0;
    }
  }

  const options = adapterOptions(context);
  return runAdapterAction(context, "uninstall", adapters, (adapter) => adapter.uninstall(options));
}

function handleExport(context: RunContext): number {
  const mode = context.parsed.mode ?? "safe";
  const preset = loadPreset(mode);
  context.writeStdout(preset.text);
  return 0;
}

export async function runCli(
  argv: readonly string[],
  runtime: CliRuntime = {},
): Promise<number> {
  const writeStdout = runtime.writeStdout ?? ((text: string) => {
    process.stdout.write(text);
  });
  const writeStderr = runtime.writeStderr ?? ((text: string) => {
    process.stderr.write(text);
  });

  let parsed: ParsedArguments;
  try {
    parsed = parseArguments(argv);
  } catch (error) {
    writeStderr(`Error: ${errorMessage(error)}\n`);
    return 1;
  }

  if (parsed.help) {
    writeStdout(USAGE);
    return 0;
  }
  if (parsed.command === undefined) {
    writeStderr(USAGE);
    return 1;
  }
  if (!COMMANDS.has(parsed.command)) {
    writeStderr(`Error: Unknown command "${parsed.command}".\n${USAGE}`);
    return 1;
  }

  const context = createContext(parsed, runtime, writeStdout, writeStderr);
  try {
    switch (parsed.command) {
      case "install":
        return await handleInstall(context);
      case "switch":
        return await handleSwitch(context);
      case "status":
        return await handleStatus(context);
      case "doctor":
        return await handleDoctor(context);
      case "uninstall":
        return await handleUninstall(context);
      case "export":
        return handleExport(context);
      default:
        throw new CliUsageError(`Unknown command "${parsed.command}".`);
    }
  } catch (error) {
    writeStderr(`Error: ${errorMessage(error)}\n`);
    return 1;
  }
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const modulePath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(modulePath);
  } catch {
    return path.resolve(entry) === path.resolve(modulePath);
  }
}

if (isDirectExecution()) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      process.stderr.write(`Error: ${errorMessage(error)}\n`);
      process.exitCode = 1;
    });
}
