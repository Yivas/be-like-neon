import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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
import { assertModeAllowed, EXPERIMENTAL_WARNING, loadPreset } from "../../src/core/presets.ts";
import { createDefaultRegistry, createRegistry, type AdapterRegistry } from "../../src/core/registry.ts";
import { createStateStore } from "../../src/core/state.ts";

interface FakeCall {
  method: string;
  options: unknown;
}

function createFakeAdapter(baseDir = process.cwd()): { adapter: AdapterContract; calls: FakeCall[] } {
  const calls: FakeCall[] = [];

  const targetFile = (options: AdapterOptions): string =>
    path.resolve(baseDir, options.directory ?? ".", "FAKE.md");
  const stateFile = (options: AdapterOptions): string =>
    path.resolve(baseDir, options.directory ?? ".", ".fake-be-like-neon-state.json");

  const adapter: AdapterContract = {
    id: "fake",
    displayName: "Fake Harness",
    priorityTier: "T1",
    priorityVerification: "fixture-tested",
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
          owners: [{ adapterId: "fake", scope: options.scope, root: path.dirname(target) }],
          fileSha256: blockFingerprint(outcome.document),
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
          owners: [{ adapterId: "fake", scope: options.scope, root: path.dirname(target) }],
          fileSha256: blockFingerprint(outcome.document),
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
          blockSha256: null,
          effective: false,
          priorityTier: "T1",
          priorityVerification: "fixture-tested",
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
        blockSha256: block ? blockFingerprint(document.slice(block.start, block.end)) : null,
        effective: Boolean(block),
        priorityTier: "T1",
        priorityVerification: "fixture-tested",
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

test("experimental gate runs before detection even with an empty home", withTempDir(async dir => {
  for (const action of ["install", "switch"]) {
    let error = "";
    const code = await runCli([action, "--mode", "experimental"], {
      homeDir: dir, env: {}, interactive: false, writeStderr: text => { error += text; },
    });
    assert.equal(code, 1);
    assert.match(error, /Refusing experimental mode/);
    assert.deepEqual(fs.readdirSync(dir), []);
  }
}));

test("doctor, CLI and default registry use the injected home for state", withTempDir(async home => {
  assert.notEqual(home, os.homedir());
  const state = path.join(home, ".be-like-neon", "state.json");
  let output = "";
  const runtime = { homeDir: home, env: {}, writeStdout: (text: string) => { output += text; } };
  assert.equal(await runCli(["doctor"], runtime), 0);
  assert.ok(output.includes(`state: ${state}\n`));
  assert.equal(await runCli(["install", "--harness", "codex", "--dry-run"], runtime), 0);
  assert.deepEqual(fs.readdirSync(home), []);
  assert.equal(await runCli(["install", "--harness", "codex"], runtime), 0);
  const target = path.join(home, ".codex", "AGENTS.md");
  assert.equal(createStateStore(state).get(target)?.owners[0]?.root, home);
  const codex = createDefaultRegistry({ home, env: {} }).get("codex");
  assert.ok(codex);
  const status = await codex.status({ scope: "global", directory: undefined, dryRun: false, force: false });
  assert.equal(status.installed, true);
  assert.equal(status.target, target);
}));

test("automatic project switches and uninstall use only the owner of a new AGENTS.md", withTempDir(async home => {
  const project = path.join(home, "project");
  fs.mkdirSync(project);
  fs.mkdirSync(path.join(home, ".codex"));
  const target = path.join(project, "AGENTS.md");
  const run = async (action: string, ...args: string[]) => {
    const registry = createDefaultRegistry({ home, env: {}, ancestorCeiling: home });
    const capture = createRuntime(registry, project);
    const code = await runCli([action, "--scope", "project", ...args], capture.runtime);
    assert.equal(code, 0, capture.stderr());
    assert.ok(capture.stdout().startsWith(`${action} codex: changed`));
    assert.doesNotMatch(capture.stdout(), /agents-md/);
  };
  await run("install");
  const mode = () => findManagedBlock(fs.readFileSync(target, "utf8"))?.mode;
  assert.equal(mode(), "safe");
  await run("switch", "--mode", "experimental", "--accept-experimental-risk");
  assert.equal(mode(), "experimental");
  await run("switch", "--mode", "safe");
  assert.equal(mode(), "safe");
  await run("uninstall");
  assert.equal(fs.existsSync(target), false);
}));

test("shared AGENTS status and bulk uninstall select only current owners", withTempDir(async dir => {
  const target = path.join(dir, "AGENTS.md");
  fs.writeFileSync(target, "Original rules");
  const run = async (...args: string[]) => {
    const registry = createDefaultRegistry({ home: dir, env: {} });
    const capture = createRuntime(registry, dir);
    assert.equal(await runCli([...args, "--scope", "project"], capture.runtime), 0, capture.stderr());
    return capture.stdout();
  };
  await run("install", "--harness", "codex");
  assert.match(await run("status"), /mistral-vibe: not installed/);
  assert.match(await run("install", "--harness", "mistral-vibe"), /mistral-vibe: changed/);
  assert.match(await run("status"), /mistral-vibe: installed/);
  await run("uninstall", "--harness", "codex");
  assert.match(await run("status"), /codex: not installed/);
  assert.ok(findManagedBlock(fs.readFileSync(target, "utf8")));
  const output = await run("uninstall");
  assert.match(output, /uninstall mistral-vibe: changed/);
  assert.doesNotMatch(output, /uninstall codex/);
  assert.equal(fs.readFileSync(target, "utf8"), "Original rules");
  assert.match(await run("uninstall"), /Nothing to uninstall/);
}));

test("symlinked CLI runs help, export and experimental refusal", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-link-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const link = path.join(dir, "cli.ts");
  const entry = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));
  try {
    fs.symlinkSync(entry, link, "file");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES" || code === "ENOSYS" || code === "ENOTSUP") {
      t.skip(`Cannot create a file symlink: ${code}`);
      return;
    }
    throw error;
  }
  const run = (...args: string[]) => spawnSync(process.execPath, [link, ...args], {
    cwd: dir, encoding: "utf8",
  });
  const help = run("--help");
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Usage: be-like-neon/);
  const exported = run("export", "--mode", "safe");
  assert.equal(exported.status, 0, exported.stderr);
  assert.equal(exported.stdout, loadPreset("safe").text);
  const refused = run("install", "--mode", "experimental");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Refusing experimental mode/);
});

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
    assert.equal(experimentalCapture.stderr(), "");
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
    assert.ok(content.startsWith(`<be_like_neon mode="safe" v="1">`));
    assert.ok(content.endsWith(original));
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
  "install and switch warn before adapter execution and forward effective consent",
  withTempDir(async (dir) => {
    for (const action of ["install", "switch"]) {
      for (const consent of ["flag", "confirmed", "denied"]) {
        const events: string[] = [];
        const apply = (options: ModeOptions): AdapterOperationResult => {
          events.push("adapter");
          assertModeAllowed(options.mode, options);
          assert.equal(options.acceptExperimentalRisk, true);
          return { adapterId: "fake", changed: true, dryRun: false, target: null, message: null };
        };
        const adapter = { ...createFakeAdapter().adapter, install: apply, switchMode: apply };
        const capture = createRuntime(createRegistry([adapter]), dir, {
          interactive: consent !== "flag",
          confirmExperimental: async () => consent === "confirmed",
          writeStderr: (text) => events.push(`stderr: ${text}`),
          writeStdout: (text) => events.push(`stdout: ${text}`),
        });
        const args = [action, "--harness", "fake", "--mode", "experimental"];
        if (consent === "flag") args.push("--accept-experimental-risk");
        const code = await runCli(args, capture.runtime);
        if (consent === "denied") {
          assert.equal(code, 1);
          assert.equal(events.includes("adapter"), false);
        } else {
          assert.equal(code, 0);
          assert.deepEqual(events, [
            `stderr: ${EXPERIMENTAL_WARNING}\n`, "adapter", `stdout: ${action} fake: changed\n`,
          ]);
        }
      }
    }
  }),
);

test(
  "security-regression: value options reject missing values without swallowing dry-run",
  withTempDir(async (dir) => {
    const { adapter, calls } = createFakeAdapter(dir);
    const registry = createRegistry([adapter]);
    const subdir = path.join(dir, "--dry-run");
    fs.mkdirSync(subdir);
    for (const action of ["install", "uninstall"]) {
      for (const flag of ["--directory", "--mode", "--scope", "--harness"]) {
        for (const args of [[flag, "--dry-run"], [flag, "-h"], [flag], [flag, ""], [`${flag}=`]]) {
          const capture = createRuntime(registry, dir);
          assert.equal(await runCli([action, ...args], capture.runtime), 1);
          assert.match(capture.stderr(), /Missing value/);
        }
      }
    }
    assert.deepEqual([...calls], []);
    const capture = createRuntime(registry, dir);
    assert.equal(await runCli(["install", "--directory=--dry-run", "--dry-run"], capture.runtime), 0);
    const options = calls.find((call) => call.method === "install")?.options as ModeOptions;
    assert.equal(options.directory, path.resolve(dir, "--dry-run"));
    assert.equal(options.dryRun, true);
    assert.match(capture.stdout(), /\[dry-run\] install fake/);
    assert.deepEqual(fs.readdirSync(subdir), []);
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
    const store = createStateStore(path.join(dir, ".fake-be-like-neon-state.json"));
    const assertStoredPreset = (mode: "safe" | "experimental") => {
      const record = store.get(path.join(dir, "FAKE.md"));
      const preset = loadPreset(mode);
      assert.equal(record?.mode, mode);
      assert.equal(record?.presetVersion, preset.version);
      assert.equal(record?.presetHash, preset.sha256);
    };

    assert.equal(
      await runCli(["install", ...base], createRuntime(registry, dir).runtime),
      0,
    );
    assertStoredPreset("safe");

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

    assertStoredPreset("experimental");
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
    assertStoredPreset("safe");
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
