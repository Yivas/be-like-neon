import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { runCli, type CliRuntime } from "../../src/cli/index.ts";
import type {
  AdapterContract,
  AdapterOperationResult,
  AdapterOptions,
  AdapterStatus,
  DetectOptions,
  ModeOptions,
} from "../../src/core/adapter.ts";
import {
  applyPreset,
  blockFingerprint,
  findManagedBlock,
  removeManagedBlock,
} from "../../src/core/compose.ts";
import { loadPreset } from "../../src/core/presets.ts";
import { createRegistry, type AdapterRegistry } from "../../src/core/registry.ts";
import { createStateStore } from "../../src/core/state.ts";

interface FakeCall {
  method: string;
  options: unknown;
}

function createFakeAdapter(): { adapter: AdapterContract; calls: FakeCall[] } {
  const calls: FakeCall[] = [];

  const targetFile = (options: AdapterOptions): string =>
    path.resolve(options.directory ?? process.cwd(), "FAKE.md");
  const stateFile = (options: AdapterOptions): string =>
    path.resolve(options.directory ?? process.cwd(), ".fake-be-like-neon-state.json");

  const adapter: AdapterContract = {
    id: "fake",
    displayName: "Fake Harness",
    detect(options: DetectOptions): boolean {
      calls.push({ method: "detect", options });
      return true;
    },
    install(options: ModeOptions): AdapterOperationResult {
      calls.push({ method: "install", options });
      const target = targetFile(options);
      const existing = fs.existsSync(target) ? fs.readFileSync(target, "utf-8") : undefined;
      const store = createStateStore(stateFile(options));
      const previous = store.get(target);
      const preset = loadPreset(options.mode);
      const outcome = applyPreset(existing, preset, previous ? { previousState: previous } : {});
      if (!options.dryRun) {
        fs.writeFileSync(target, outcome.document, "utf-8");
        store.set({
          target,
          mode: preset.mode,
          presetVersion: preset.version,
          presetHash: preset.sha256,
          ...outcome.restore,
        });
      }
      return {
        adapterId: "fake",
        changed: outcome.changed,
        dryRun: options.dryRun,
        target,
        message: null,
      };
    },
    switchMode(options: ModeOptions): AdapterOperationResult {
      calls.push({ method: "switchMode", options });
      const target = targetFile(options);
      if (!fs.existsSync(target)) throw new Error("fake harness is not installed");
      const store = createStateStore(stateFile(options));
      const previous = store.get(target);
      const preset = loadPreset(options.mode);
      const outcome = applyPreset(fs.readFileSync(target, "utf-8"), preset, previous ? { previousState: previous } : {});
      if (!options.dryRun) {
        fs.writeFileSync(target, outcome.document, "utf-8");
        store.set({
          target,
          mode: preset.mode,
          presetVersion: preset.version,
          presetHash: preset.sha256,
          ...outcome.restore,
        });
      }
      return {
        adapterId: "fake",
        changed: outcome.changed,
        dryRun: options.dryRun,
        target,
        message: null,
      };
    },
    status(options: AdapterOptions): AdapterStatus {
      calls.push({ method: "status", options });
      const target = targetFile(options);
      if (!fs.existsSync(target)) {
        return {
          id: "fake",
          displayName: "Fake Harness",
          installed: false,
          mode: null,
          presetVersion: null,
          modified: false,
          target: null,
        };
      }
      const document = fs.readFileSync(target, "utf-8");
      const block = findManagedBlock(document);
      const record = createStateStore(stateFile(options)).get(target);
      const modified = block && record
        ? blockFingerprint(document.slice(block.start, block.end)) !== record.blockSha256
        : false;
      return {
        id: "fake",
        displayName: "Fake Harness",
        installed: Boolean(block),
        mode: block?.mode ?? null,
        presetVersion: record?.presetVersion ?? null,
        modified,
        target: block ? target : null,
      };
    },
    uninstall(options: AdapterOptions): AdapterOperationResult {
      calls.push({ method: "uninstall", options });
      const target = targetFile(options);
      if (!fs.existsSync(target)) {
        return { adapterId: "fake", changed: false, dryRun: options.dryRun, target, message: null };
      }
      const store = createStateStore(stateFile(options));
      const record = store.get(target);
      const outcome = removeManagedBlock(fs.readFileSync(target, "utf-8"), record, { force: options.force });
      if (!options.dryRun && outcome.removed) {
        fs.writeFileSync(target, outcome.document, "utf-8");
        store.delete(target);
      }
      return {
        adapterId: "fake",
        changed: outcome.removed,
        dryRun: options.dryRun,
        target,
        message: null,
      };
    },
  };

  return { adapter, calls };
}

interface Capture {
  runtime: CliRuntime;
  stdout: () => string;
  stderr: () => string;
}

function createRuntime(
  registry: AdapterRegistry,
  cwd: string,
  overrides: Partial<CliRuntime> = {},
): Capture {
  let out = "";
  let err = "";
  const runtime: CliRuntime = {
    writeStdout: (text) => {
      out += text;
    },
    writeStderr: (text) => {
      err += text;
    },
    cwd,
    interactive: false,
    registry,
    nodeVersion: "v22.0.0-test",
    platform: "test-platform",
    stateFile: path.join(cwd, "state.json"),
    ...overrides,
  };
  return { runtime, stdout: () => out, stderr: () => err };
}

function withTempDir(run: (dir: string) => Promise<void>): () => Promise<void> {
  return async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-cli-"));
    try {
      await run(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

test(
  "export prints clean presets to stdout without writing files",
  withTempDir(async (dir) => {
    const safeCapture = createRuntime(createRegistry([]), dir);
    const safeCode = await runCli(["export", "--mode", "safe"], safeCapture.runtime);
    assert.equal(safeCode, 0);
    assert.equal(safeCapture.stdout(), loadPreset("safe").text);
    assert.equal(safeCapture.stderr(), "");

    const experimentalCapture = createRuntime(createRegistry([]), dir);
    const experimentalCode = await runCli(
      ["export", "--mode", "experimental"],
      experimentalCapture.runtime,
    );
    assert.equal(experimentalCode, 0);
    assert.equal(experimentalCapture.stdout(), loadPreset("experimental").text);
    assert.equal(fs.readdirSync(dir).length, 0);
  }),
);

test(
  "install defaults to safe mode and is idempotent",
  withTempDir(async (dir) => {
    const { adapter, calls } = createFakeAdapter();
    const registry = createRegistry([adapter]);
    const userFile = path.join(dir, "FAKE.md");
    const original = "# Existing user rules\n";
    fs.writeFileSync(userFile, original, "utf-8");

    const args = ["install", "--harness", "fake", "--scope", "project", "--directory", dir];
    const firstCapture = createRuntime(registry, dir);
    assert.equal(await runCli(args, firstCapture.runtime), 0);

    const content = fs.readFileSync(userFile, "utf-8");
    assert.ok(content.startsWith(original));
    assert.ok(content.includes(`<be_like_neon mode="safe" v="1">`));
    assert.equal(content.split("<be_like_neon").length - 1, 1);

    const installCall = calls.find((call) => call.method === "install")?.options as ModeOptions;
    assert.equal(installCall.mode, "safe");
    assert.equal(installCall.dryRun, false);
    assert.equal(installCall.scope, "project");

    const secondCapture = createRuntime(registry, dir);
    assert.equal(await runCli(args, secondCapture.runtime), 0);
    assert.equal(fs.readFileSync(userFile, "utf-8"), content);
  }),
);

test(
  "non-interactive install rejects experimental mode without the opt-in flag",
  withTempDir(async (dir) => {
    const { adapter, calls } = createFakeAdapter();
    const registry = createRegistry([adapter]);
    const capture = createRuntime(registry, dir);
    const code = await runCli(
      [
        "install",
        "--harness",
        "fake",
        "--mode",
        "experimental",
        "--scope",
        "project",
        "--directory",
        dir,
      ],
      capture.runtime,
    );

    assert.equal(code, 1);
    assert.match(capture.stderr(), /--accept-experimental-risk/);
    assert.match(capture.stderr(), /Refusing experimental mode/i);
    assert.equal(calls.some((call) => call.method === "install"), false);
    assert.equal(fs.existsSync(path.join(dir, "FAKE.md")), false);
  }),
);

test(
  "install accepts experimental mode with the explicit opt-in flag",
  withTempDir(async (dir) => {
    const { adapter } = createFakeAdapter();
    const registry = createRegistry([adapter]);
    const capture = createRuntime(registry, dir);
    const code = await runCli(
      [
        "install",
        "--harness",
        "fake",
        "--mode",
        "experimental",
        "--accept-experimental-risk",
        "--scope",
        "project",
        "--directory",
        dir,
      ],
      capture.runtime,
    );

    assert.equal(code, 0);
    const content = fs.readFileSync(path.join(dir, "FAKE.md"), "utf-8");
    assert.ok(content.includes(`mode="experimental"`));
    assert.ok(!content.includes(`mode="safe"`));
  }),
);

test(
  "interactive confirmation is required for experimental mode without the flag",
  withTempDir(async (dir) => {
    const rejected = createFakeAdapter();
    const rejectedCapture = createRuntime(createRegistry([rejected.adapter]), dir, {
      interactive: true,
      confirmExperimental: () => false,
    });
    const rejectedCode = await runCli(
      [
        "install",
        "--harness",
        "fake",
        "--mode",
        "experimental",
        "--scope",
        "project",
        "--directory",
        dir,
      ],
      rejectedCapture.runtime,
    );
    assert.equal(rejectedCode, 1);
    assert.equal(rejected.calls.some((call) => call.method === "install"), false);

    const accepted = createFakeAdapter();
    const acceptedCapture = createRuntime(createRegistry([accepted.adapter]), dir, {
      interactive: true,
      confirmExperimental: () => true,
    });
    const acceptedCode = await runCli(
      [
        "install",
        "--harness",
        "fake",
        "--mode",
        "experimental",
        "--scope",
        "project",
        "--directory",
        dir,
      ],
      acceptedCapture.runtime,
    );
    assert.equal(acceptedCode, 0);
    assert.ok(
      fs.readFileSync(path.join(dir, "FAKE.md"), "utf-8").includes(`mode="experimental"`),
    );
  }),
);

test(
  "dry-run previews install without writing files",
  withTempDir(async (dir) => {
    const { adapter, calls } = createFakeAdapter();
    const registry = createRegistry([adapter]);
    const args = [
      "install",
      "--harness",
      "fake",
      "--scope",
      "project",
      "--directory",
      dir,
      "--dry-run",
    ];

    const dryCapture = createRuntime(registry, dir);
    assert.equal(await runCli(args, dryCapture.runtime), 0);
    assert.match(dryCapture.stdout(), /\[dry-run\] install fake/);
    assert.equal(fs.existsSync(path.join(dir, "FAKE.md")), false);

    const dryCall = calls.find((call) => call.method === "install")?.options as ModeOptions;
    assert.equal(dryCall.dryRun, true);

    const realCapture = createRuntime(registry, dir);
    assert.equal(
      await runCli(
        ["install", "--harness", "fake", "--scope", "project", "--directory", dir],
        realCapture.runtime,
      ),
      0,
    );
    assert.equal(fs.existsSync(path.join(dir, "FAKE.md")), true);
    assert.doesNotMatch(realCapture.stdout(), /\[dry-run\]/);
  }),
);

test(
  "switch changes the installed mode and status reports it",
  withTempDir(async (dir) => {
    const { adapter } = createFakeAdapter();
    const registry = createRegistry([adapter]);
    const base = ["--harness", "fake", "--scope", "project", "--directory", dir];

    assert.equal(
      await runCli(["install", ...base], createRuntime(registry, dir).runtime),
      0,
    );

    const switchNoMode = createRuntime(registry, dir);
    assert.equal(await runCli(["switch", ...base], switchNoMode.runtime), 1);
    assert.match(switchNoMode.stderr(), /switch requires --mode/);

    const switchCapture = createRuntime(registry, dir);
    assert.equal(
      await runCli(
        ["switch", ...base, "--mode", "experimental", "--accept-experimental-risk"],
        switchCapture.runtime,
      ),
      0,
    );
    const content = fs.readFileSync(path.join(dir, "FAKE.md"), "utf-8");
    assert.ok(content.includes(`mode="experimental"`));

    const statusCapture = createRuntime(registry, dir);
    assert.equal(await runCli(["status", ...base], statusCapture.runtime), 0);
    assert.match(statusCapture.stdout(), /status|installed/);
    assert.match(statusCapture.stdout(), /mode=experimental/);
    assert.match(statusCapture.stdout(), /preset=1\.0\.0/);
    assert.match(statusCapture.stdout(), /modified=false/);

    const backCapture = createRuntime(registry, dir);
    assert.equal(
      await runCli(["switch", ...base, "--mode", "safe"], backCapture.runtime),
      0,
    );
    assert.ok(
      fs.readFileSync(path.join(dir, "FAKE.md"), "utf-8").includes(`mode="safe"`),
    );
  }),
);

test(
  "uninstall restores the original user file",
  withTempDir(async (dir) => {
    const { adapter } = createFakeAdapter();
    const registry = createRegistry([adapter]);
    const userFile = path.join(dir, "FAKE.md");
    const original = "# My rules\n\nKeep everything.\n";
    fs.writeFileSync(userFile, original, "utf-8");

    const base = ["--harness", "fake", "--scope", "project", "--directory", dir];
    assert.equal(
      await runCli(["install", ...base], createRuntime(registry, dir).runtime),
      0,
    );
    assert.notEqual(fs.readFileSync(userFile, "utf-8"), original);

    const uninstallCapture = createRuntime(registry, dir);
    assert.equal(await runCli(["uninstall", ...base], uninstallCapture.runtime), 0);
    assert.match(uninstallCapture.stdout(), /uninstall fake: changed/);
    assert.equal(fs.readFileSync(userFile, "utf-8"), original);
    assert.equal(fs.readFileSync(userFile, "utf-8").split("<be_like_neon").length - 1, 0);

    const secondCapture = createRuntime(registry, dir);
    assert.equal(await runCli(["uninstall", ...base], secondCapture.runtime), 0);
    assert.equal(fs.readFileSync(userFile, "utf-8"), original);
  }),
);

test(
  "reports usage errors with non-zero exit codes",
  withTempDir(async (dir) => {
    const registry = createRegistry([createFakeAdapter().adapter]);

    const unknownCommand = createRuntime(registry, dir);
    assert.equal(await runCli(["nope"], unknownCommand.runtime), 1);
    assert.match(unknownCommand.stderr(), /Unknown command/);

    const badMode = createRuntime(registry, dir);
    assert.equal(await runCli(["install", "--mode", "turbo"], badMode.runtime), 1);
    assert.match(badMode.stderr(), /Invalid mode/);

    const unknownHarness = createRuntime(registry, dir);
    assert.equal(
      await runCli(
        ["install", "--harness", "ghost", "--scope", "project", "--directory", dir],
        unknownHarness.runtime,
      ),
      1,
    );
    assert.match(unknownHarness.stderr(), /Unknown harness "ghost"/);

    const emptyRegistry = createRuntime(createRegistry([]), dir);
    assert.equal(
      await runCli(
        ["install", "--scope", "project", "--directory", dir],
        emptyRegistry.runtime,
      ),
      1,
    );
    assert.match(emptyRegistry.stderr(), /No harness adapters/);

    const helpCapture = createRuntime(registry, dir);
    assert.equal(await runCli(["--help"], helpCapture.runtime), 0);
    assert.match(helpCapture.stdout(), /Usage: be-like-neon/);
  }),
);

test(
  "doctor reports environment and adapter detection",
  withTempDir(async (dir) => {
    const { adapter } = createFakeAdapter();
    const capture = createRuntime(createRegistry([adapter]), dir);
    const code = await runCli(
      ["doctor", "--scope", "project", "--directory", dir],
      capture.runtime,
    );

    assert.equal(code, 0);
    assert.match(capture.stdout(), /be-like-neon doctor/);
    assert.match(capture.stdout(), /node: v22\.0\.0-test/);
    assert.match(capture.stdout(), /platform: test-platform/);
    assert.match(capture.stdout(), /adapters: fake/);
    assert.match(capture.stdout(), /fake: detected/);
  }),
);
