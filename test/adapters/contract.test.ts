import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import type { AdapterContract, ModeOptions } from "../../src/core/adapter.ts";
import { blockFingerprint, removeManagedBlock, renderManagedBlock, sha256Text } from "../../src/core/compose.ts";
import { loadPreset, PresetError } from "../../src/core/presets.ts";
import { createStateStore, StateError } from "../../src/core/state.ts";
import { ARTIFACT_HEADER, parseManagedArtifact } from "../../src/adapters/artifact.ts";
import { createAgentsMdAdapter, createClineAdapter, createCopilotAdapter, createCursorAdapter, createWindsurfAdapter } from "../../src/index.ts";
import { createClaudeCodeAdapter } from "../../src/adapters/claude-code.ts";
import { createCodexAdapter } from "../../src/adapters/codex-cli.ts";
import { createGeminiCliAdapter } from "../../src/adapters/gemini-cli.ts";
import { createMistralVibeAdapter } from "../../src/adapters/mistral-vibe.ts";
import { createOpenCodeAdapter } from "../../src/adapters/opencode.ts";
import { createPiAdapter } from "../../src/adapters/pi.ts";
import { defaultAdapterDeps, type AdapterDeps } from "../../src/adapters/deps.ts";

interface HarnessCase {
  id: string;
  create: (deps: AdapterDeps) => AdapterContract;
  artifact: boolean;
}

const HARNESSES: HarnessCase[] = [
  { id: "mistral-vibe", create: createMistralVibeAdapter, artifact: false },
  { id: "claude-code", create: createClaudeCodeAdapter, artifact: false },
  { id: "codex", create: createCodexAdapter, artifact: false },
  { id: "opencode", create: createOpenCodeAdapter, artifact: true },
  { id: "gemini-cli", create: createGeminiCliAdapter, artifact: false },
  { id: "pi", create: createPiAdapter, artifact: true },
  { id: "cursor", create: createCursorAdapter, artifact: false },
  { id: "windsurf", create: createWindsurfAdapter, artifact: false },
  { id: "cline", create: createClineAdapter, artifact: false },
  { id: "copilot", create: createCopilotAdapter, artifact: false },
  { id: "agents-md", create: createAgentsMdAdapter, artifact: false },
];

function makeWorkspace(): {
  root: string;
  home: string;
  project: string;
  deps: AdapterDeps;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-contract-"));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  const deps = defaultAdapterDeps({
    home,
    env: {},
    stateFile: path.join(root, "state.json"),
    ancestorCeiling: root,
  });
  return { root, home, project, deps };
}

function options(directory: string, scope: "project" | "global"): ModeOptions {
  return {
    scope,
    directory,
    dryRun: false,
    force: false,
    mode: "safe",
    acceptExperimentalRisk: true,
  };
}

test("detection recognizes harness-specific markers and stays false on empty homes", () => {
  const { root, home, project } = makeWorkspace();
  try {
    const emptyDeps = defaultAdapterDeps({
      home,
      env: {},
      stateFile: path.join(root, "state.json"),
      ancestorCeiling: root,
    });
    for (const harness of HARNESSES) {
      const adapter = harness.create(emptyDeps);
      assert.equal(
        adapter.detect({ scope: "global", directory: home }),
        false,
        `${harness.id} global detection should be false on empty home`,
      );
      assert.equal(
        adapter.detect({ scope: "project", directory: project }),
        false,
        `${harness.id} project detection should be false on empty project`,
      );
    }

    const globalMarkers = [
      path.join(home, ".vibe"),
      path.join(home, ".claude"),
      path.join(home, ".codex"),
      path.join(home, ".config", "opencode"),
      path.join(home, ".gemini"),
      path.join(home, ".pi", "agent"),
      path.join(home, ".cursor"),
      path.join(home, ".codeium", "windsurf"),
      path.join(home, ".cline"),
      path.join(home, ".github"),
      path.join(home, ".agents"),
    ];
    for (const marker of globalMarkers) fs.mkdirSync(marker, { recursive: true });
    for (const harness of HARNESSES) {
      assert.equal(
        harness.create(emptyDeps).detect({ scope: "global", directory: home }),
        true,
        `${harness.id} global detection should be true`,
      );
    }

    const projectMarkers = [
      path.join(project, ".vibe"),
      path.join(project, ".claude"),
      path.join(project, "AGENTS.override.md"),
      path.join(project, ".opencode"),
      path.join(project, "GEMINI.md"),
      path.join(project, ".pi"),
      path.join(project, ".cursor"),
      path.join(project, ".windsurf"),
      path.join(project, ".clinerules"),
      path.join(project, ".github"),
      path.join(project, "AGENTS.md"),
    ];
    for (const marker of projectMarkers) {
      if (path.extname(marker)) fs.writeFileSync(marker, "# rules\n", "utf-8");
      else fs.mkdirSync(marker, { recursive: true });
    }
    for (const harness of HARNESSES) {
      assert.equal(
        harness.create(emptyDeps).detect({ scope: "project", directory: project }),
        true,
        `${harness.id} project detection should be true`,
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("owners on the same target are independent across scopes, including the same adapter", async t => {
  const { root, home, deps } = makeWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(home, ".codex");
  fs.mkdirSync(project);
  const target = path.join(project, "AGENTS.md");
  fs.writeFileSync(target, "User rules");
  const global = options(home, "global");
  const local = options(project, "project");
  const adapter = createCodexAdapter(deps);
  const store = createStateStore(deps.stateFile);
  await adapter.install(global);
  assert.equal((await adapter.status(local)).installed, false);
  assert.throws(() => adapter.switchMode(local), /owned by/);
  assert.equal((await adapter.install(local)).changed, true);
  assert.equal((await adapter.install(local)).changed, false);
  const owners = [
    { adapterId: "codex", scope: "global", root: home },
    { adapterId: "codex", scope: "project", root: project },
  ];
  assert.deepEqual(store.get(target)?.owners, owners);
  await adapter.uninstall(global);
  assert.deepEqual(store.get(target)?.owners, owners.slice(1));
  assert.equal((await adapter.status(global)).installed, false);
  assert.equal((await adapter.status(local)).installed, true);
  assert.ok(fs.readFileSync(target, "utf8").startsWith("<be_like_neon"));
  await adapter.uninstall(local);
  assert.equal(fs.readFileSync(target, "utf8"), "User rules");
  assert.deepEqual(store.list(), []);
});

test("Codex and Vibe share one physical target across home spellings until the last uninstall", async t => {
  const { root, home, deps } = makeWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const alias = path.join(root, "Home");
  const global = options(fs.existsSync(alias) ? alias : home, "global");
  const project = options(path.join(home, ".codex"), "project");
  const codex = createCodexAdapter(deps);
  const vibe = createMistralVibeAdapter(deps);
  const store = createStateStore(deps.stateFile);
  const { target } = await codex.install(global);
  assert.ok(target);
  const rules = fs.readFileSync(target, "utf8");
  assert.equal(fs.realpathSync.native(target), fs.realpathSync.native(path.join(home, ".codex", "AGENTS.md")));
  assert.equal((await codex.install(options(home, "global"))).changed, false);
  assert.throws(() => vibe.uninstall(project), /owned by/);
  await vibe.install(project);
  assert.equal((await vibe.status(project)).effective, true);
  assert.equal(store.list().length, 1);
  assert.deepEqual(store.get(target)?.owners.map(owner => owner.adapterId), ["codex", "mistral-vibe"]);
  await vibe.uninstall(project);
  assert.equal(fs.readFileSync(target, "utf8"), rules);
  assert.equal((await codex.status(global)).installed, true);
  assert.deepEqual(store.get(target)?.owners.map(owner => owner.adapterId), ["codex"]);
  await codex.uninstall(global);
  assert.equal(fs.existsSync(target), false);
  assert.deepEqual(store.list(), []);
});

test("invalid presetHash prevents Codex uninstall without changing rules or state", async t => {
  const { root, project, deps } = makeWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createCodexAdapter(deps);
  const opts = options(project, "project");
  const { target } = await adapter.install(opts);
  assert.ok(target);
  const rules = fs.readFileSync(target, "utf8");
  const store = createStateStore(deps.stateFile);
  const record = store.get(target);
  assert.ok(record);
  const bad = { ...record, presetHash: "oops" };
  assert.throws(() => store.set(bad), StateError);
  assert.deepEqual(store.get(target), record);
  const raw = JSON.stringify({ version: 2, records: { [target]: bad } });
  fs.writeFileSync(deps.stateFile, raw);
  assert.throws(() => store.get(target), StateError);
  assert.throws(() => adapter.uninstall(opts), StateError);
  assert.equal(fs.readFileSync(target, "utf8"), rules);
  assert.equal(fs.readFileSync(deps.stateFile, "utf8"), raw);
});

test("concurrent processes retain both owners of a shared target until the last uninstall", async t => {
  const { root, project, deps } = makeWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const target = path.join(project, "AGENTS.md");
  fs.writeFileSync(target, "Original rules");
  const opts = options(project, "project");
  const store = createStateStore(deps.stateFile);
  const script = `
    const { createBuiltInAdapters } = await import(process.argv[1]);
    const { existsSync, writeFileSync } = await import('node:fs');
    const adapter = createBuiltInAdapters(JSON.parse(process.argv[2])).find(a => a.id === process.argv[3]);
    const options = JSON.parse(process.argv[4]);
    // Both processes must finish module loading before either starts the install.
    writeFileSync(adapter.id + '.ready', '');
    const deadline = Date.now() + 10000;
    while (!existsSync('codex.ready') || !existsSync('mistral-vibe.ready')) {
      if (Date.now() > deadline) throw new Error('Second installer not ready');
      await new Promise(resolve => setImmediate(resolve));
    }
    const result = await adapter.install(options);
    console.log(result.changed);
  `;
  const moduleUrl = new URL("../../src/adapters/index.ts", import.meta.url).href;
  const ids = ["codex", "mistral-vibe"];
  const children = await Promise.all(ids.map(id => promisify(execFile)(process.execPath, [
    "--input-type=module", "-e", script, moduleUrl, JSON.stringify(deps), id, JSON.stringify(opts),
  ], { cwd: root })));
  for (const child of children) assert.equal(child.stdout.trim(), "true");
  assert.deepEqual(store.get(target)?.owners.map(owner => owner.adapterId).sort(), ids);
  const installed = renderManagedBlock(loadPreset("safe")) + "Original rules";
  assert.equal(fs.readFileSync(target, "utf8"), installed);
  await createCodexAdapter(deps).uninstall(opts);
  assert.equal(fs.readFileSync(target, "utf8"), installed);
  assert.deepEqual(store.get(target)?.owners, [{ adapterId: "mistral-vibe", scope: "project", root: project }]);
  await createMistralVibeAdapter(deps).uninstall(opts);
  assert.equal(fs.readFileSync(target, "utf8"), "Original rules");
  assert.deepEqual(store.list(), []);
});

test("v1 appended blocks migrate once and restore the original trailing newline exactly", async t => {
  const { root, project, deps } = makeWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const target = path.join(project, "AGENTS.md");
  const adapter = createCodexAdapter(deps);
  const opts = options(project, "project");
  const store = createStateStore(deps.stateFile);
  const preset = loadPreset("safe");
  for (const eol of ["\n", "\r\n"] as const) {
    const block = renderManagedBlock(preset, eol);
    for (const original of ["User rules", "User rules" + eol]) {
      const addedLead = original.endsWith(eol) ? eol : eol + eol;
      const legacy = original + addedLead + block;
      const record = {
        target, mode: preset.mode, presetVersion: preset.version, presetHash: preset.sha256,
        addedLead, eol, fileExisted: true, originalSha256: sha256Text(original), blockSha256: blockFingerprint(block),
      };
      const raw = JSON.stringify({ version: 1, records: { [target]: record } });
      fs.writeFileSync(target, legacy);
      fs.writeFileSync(deps.stateFile, raw);
      assert.equal(removeManagedBlock(legacy, store.get(target)).exact, true);
      await adapter.uninstall(opts);
      assert.equal(fs.readFileSync(target, "utf8"), original);
      fs.writeFileSync(target, legacy);
      fs.writeFileSync(deps.stateFile, raw);
      assert.equal((await adapter.install(opts)).changed, true);
      const migrated = fs.readFileSync(target, "utf8");
      const expectedEol = original.includes("\r\n") ? "\r\n" : "\n";
      assert.equal(migrated, renderManagedBlock(preset, expectedEol) + original);
      assert.equal(JSON.parse(fs.readFileSync(deps.stateFile, "utf8")).version, 2);
      assert.equal((await adapter.install(opts)).changed, false);
      assert.equal(fs.readFileSync(target, "utf8"), migrated);
      assert.equal(removeManagedBlock(migrated, store.get(target)).exact, true);
      assert.equal((await adapter.uninstall(opts)).message, null);
      assert.equal(fs.readFileSync(target, "utf8"), original);
    }
  }
});

test("security-regression: a project rule file symlink cannot write outside the root", t => {
  const { root, project, home, deps } = makeWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const external = path.join(home, "rules.md");
  const target = path.join(project, "AGENTS.md");
  fs.writeFileSync(external, "External rules");
  try {
    fs.symlinkSync(external, target, "file");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code && ["EPERM", "EACCES", "ENOSYS", "ENOTSUP"].includes(code)) {
      t.skip(`Cannot create a file link: ${code}`);
      return;
    }
    throw error;
  }
  const adapter = createCodexAdapter(deps);
  const opts = options(project, "project");
  assert.throws(() => adapter.install({ ...opts, force: true }), /outside authorized root/);
  assert.throws(() => adapter.uninstall({ ...opts, force: true }), /outside authorized root/);
  assert.equal(fs.readFileSync(external, "utf8"), "External rules");
  assert.equal(fs.lstatSync(target).isSymbolicLink(), true);
  assert.equal(fs.existsSync(deps.stateFile), false);
});

for (const harness of HARNESSES) {
  test(`${harness.id} isolates two project roots and two global home roots`, async t => {
    const { root, home, project, deps } = makeWorkspace();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const adapter = harness.create(deps);
    for (const scope of ["project", "global"] as const) {
      const a = options(scope === "project" ? project : home, scope);
      const b = options(path.join(root, `other-${scope}`), scope);
      const { target } = await adapter.install(a);
      assert.ok(target);
      const original = fs.readFileSync(target, "utf8");
      assert.equal((await adapter.status(b)).installed, false);
      assert.throws(() => adapter.switchMode({ ...b, mode: "experimental" }), /not installed/);
      assert.equal((await adapter.uninstall(b)).changed, false);
      assert.equal(fs.readFileSync(target, "utf8"), original);
      assert.notEqual((await adapter.install(b)).target, target);
      await adapter.switchMode({ ...b, mode: "experimental" });
      assert.equal((await adapter.status(a)).mode, "safe");
      await adapter.uninstall(b);
      assert.equal(fs.readFileSync(target, "utf8"), original);
      await adapter.uninstall(a);
    }
  });

  test(`security-regression: ${harness.id} rejects hard-linked targets across projects`, async t => {
    const { root, project, deps } = makeWorkspace();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const adapter = harness.create(deps);
    const a = options(project, "project");
    const b = options(path.join(root, "other"), "project");
    const { target } = await adapter.install(a);
    const { target: link } = await adapter.install({ ...b, dryRun: true });
    assert.ok(target && link);
    const original = fs.readFileSync(target, "utf8");
    const state = fs.readFileSync(deps.stateFile, "utf8");
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.linkSync(target, link);
    assert.equal(fs.statSync(target).nlink, 2);
    assert.throws(() => adapter.install({ ...b, mode: "experimental" }), /hard-linked/);
    assert.throws(() => adapter.switchMode({ ...a, mode: "experimental", force: true }), /hard-linked/);
    assert.throws(() => adapter.uninstall({ ...a, force: true }), /hard-linked/);
    assert.equal(fs.readFileSync(target, "utf8"), original);
    assert.equal(fs.readFileSync(link, "utf8"), original);
    assert.equal(fs.readFileSync(deps.stateFile, "utf8"), state);
  });

  test(`security-regression: ${harness.id} rejects a linked directory outside its home`, async t => {
    const { root, home, project, deps } = makeWorkspace();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const adapter = harness.create(deps);
    const opts = options(home, "global");
    const { target } = await adapter.install(opts);
    assert.ok(target);
    const prefix = path.relative(home, target).split(path.sep)[0];
    assert.ok(prefix);
    const linked = path.join(home, prefix);
    const outside = path.join(project, prefix);
    fs.renameSync(linked, outside);
    try {
      fs.symlinkSync(outside, linked, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code && ["EPERM", "EACCES", "ENOSYS", "ENOTSUP"].includes(code)) {
        t.skip(`Cannot create a directory link: ${code}`);
        return;
      }
      throw error;
    }
    const external = path.join(outside, path.relative(linked, target));
    const original = fs.readFileSync(external, "utf8");
    const state = fs.readFileSync(deps.stateFile, "utf8");
    assert.throws(() => adapter.switchMode({ ...opts, mode: "experimental" }), /outside authorized root/);
    assert.throws(() => adapter.uninstall({ ...opts, force: true }), /outside authorized root/);
    assert.equal(fs.readFileSync(external, "utf8"), original);
    fs.unlinkSync(external);
    assert.throws(() => adapter.install(opts), /outside authorized root/);
    assert.equal(fs.existsSync(external), false);
    if (harness.id === "pi") {
      assert.throws(() => adapter.install(options(home, "project")), /outside authorized root/);
      assert.equal(fs.existsSync(path.join(outside, "extensions")), false);
    }
    assert.equal(fs.readFileSync(deps.stateFile, "utf8"), state);
  });

  if (harness.artifact) {
    test(`security-regression: ${harness.id} never treats header examples as owned, even with force`, async t => {
      const { root, project, deps } = makeWorkspace();
      t.after(() => fs.rmSync(root, { recursive: true, force: true }));
      const adapter = harness.create(deps);
      const opts = { ...options(project, "project"), force: true };
      const { target } = await adapter.install(opts);
      assert.ok(target);
      const generated = fs.readFileSync(target, "utf8");
      const foreign = "export default function userCode() {}\n";
      for (const text of [
        `${ARTIFACT_HEADER} (example only)\n${foreign}`,
        `${ARTIFACT_HEADER}\n${foreign}`,
        generated.replace(ARTIFACT_HEADER, ARTIFACT_HEADER + " (example only)"),
        generated.replace("Mode: safe", "Mode: example"),
        generated.replace(/^const BLOCK = .*;$/m, 'const BLOCK = "invalid\\q";'),
      ]) {
        fs.writeFileSync(target, text);
        assert.equal(parseManagedArtifact(text).managed, false);
        assert.throws(() => adapter.install(opts), /unmanaged/);
        assert.throws(() => adapter.switchMode(opts), /unmanaged/);
        assert.throws(() => adapter.uninstall(opts), /Refusing to delete/);
        assert.equal(fs.readFileSync(target, "utf8"), text);
      }
      fs.unlinkSync(deps.stateFile);
      const example = `${ARTIFACT_HEADER} (example only)\n${foreign}`;
      fs.writeFileSync(target, example);
      assert.throws(() => adapter.install(opts), /unmanaged/);
      assert.equal((await adapter.uninstall(opts)).changed, false);
      assert.equal(fs.readFileSync(target, "utf8"), example);
    });
  }

  test(`contract: ${harness.id} installs, is idempotent, switches, dry-runs and uninstalls`, async () => {
    const { root, project, deps } = makeWorkspace();
    try {
      const adapter = harness.create(deps);
      const base = options(project, "project");
      const store = createStateStore(deps.stateFile);

      const preview = await adapter.install({ ...base, dryRun: true });
      assert.ok(preview.target);
      assert.equal(fs.existsSync(preview.target), false);
      assert.equal(fs.existsSync(deps.stateFile), false);
      const target = preview.target;

      const original = "# User rules\n\nKeep this.\n";
      if (!harness.artifact) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, original, "utf-8");
      } else {
        const sibling = path.join(path.dirname(target), "other-extension.js");
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(sibling, "export const other = true;\n", "utf-8");
      }

      const installed = await adapter.install(base);
      assert.equal(installed.changed, true);
      assert.equal(installed.target, target);
      const safeContent = fs.readFileSync(target, "utf-8");
      assert.ok(safeContent.includes("<be_like_neon"));
      if (!harness.artifact) {
        assert.ok(safeContent.startsWith(`<be_like_neon mode="safe" v="1">`));
        assert.ok(safeContent.endsWith(original));
      } else {
        assert.ok(safeContent.startsWith(ARTIFACT_HEADER));
      }

      const statusSafe = await adapter.status(base);
      assert.equal(statusSafe.installed, true);
      assert.equal(statusSafe.mode, "safe");
      assert.equal(statusSafe.presetVersion, "1.0.0");
      assert.equal(statusSafe.modified, false);
      assert.equal(statusSafe.effective, true);
      assert.match(statusSafe.blockSha256 ?? "", /^[0-9a-f]{64}$/);
      assert.equal(statusSafe.priorityTier, adapter.priorityTier);
      assert.equal(statusSafe.priorityVerification, adapter.priorityVerification);
      assert.ok(adapter.priorityTier === "T0" || adapter.priorityTier === "T1");

      const stateBefore = fs.readFileSync(deps.stateFile, "utf-8");
      const again = await adapter.install(base);
      assert.equal(again.changed, false);
      assert.equal(fs.readFileSync(target, "utf-8"), safeContent);
      assert.equal(fs.readFileSync(deps.stateFile, "utf-8"), stateBefore);

      assert.throws(
        () => adapter.install({ ...base, mode: "experimental", acceptExperimentalRisk: false }),
        PresetError,
      );

      const switched = await adapter.switchMode({ ...base, mode: "experimental" });
      assert.equal(switched.changed, true);
      const experimentalStatus = await adapter.status(base);
      assert.equal(experimentalStatus.mode, "experimental");
      assert.equal(experimentalStatus.modified, false);
      assert.ok(fs.readFileSync(target, "utf-8").includes("experimental"));

      const switchedBack = await adapter.switchMode(base);
      assert.equal(switchedBack.changed, true);
      assert.equal(fs.readFileSync(target, "utf-8"), safeContent);
      const statusBack = await adapter.status(base);
      assert.equal(statusBack.mode, "safe");
      assert.equal(statusBack.blockSha256, statusSafe.blockSha256);

      const contentBeforeDryRun = fs.readFileSync(target, "utf-8");
      const stateBeforeDryRun = fs.readFileSync(deps.stateFile, "utf-8");
      await adapter.switchMode({ ...base, mode: "experimental", dryRun: true });
      await adapter.uninstall({ ...base, dryRun: true });
      assert.equal(fs.readFileSync(target, "utf-8"), contentBeforeDryRun);
      assert.equal(fs.readFileSync(deps.stateFile, "utf-8"), stateBeforeDryRun);

      const edited = contentBeforeDryRun.replace(
        "A passing check proves only what it tested",
        "A passing check proves everything",
      );
      assert.notEqual(edited, contentBeforeDryRun);
      fs.writeFileSync(target, edited, "utf-8");
      assert.equal((await adapter.status(base)).modified, true);
      assert.throws(() => adapter.uninstall(base), /edited manually/);
      assert.throws(() => adapter.switchMode({ ...base, mode: "experimental" }), /edited manually/);

      const removed = await adapter.uninstall({ ...base, force: true });
      assert.equal(removed.changed, true);
      const afterRemoval = await adapter.status(base);
      assert.equal(afterRemoval.installed, false);
      if (!harness.artifact) {
        assert.equal(fs.readFileSync(target, "utf-8"), original);
      } else {
        assert.equal(fs.existsSync(target), false);
        assert.equal(
          fs.readFileSync(path.join(path.dirname(target), "other-extension.js"), "utf-8"),
          "export const other = true;\n",
        );
      }

      const uninstalledAgain = await adapter.uninstall(base);
      assert.equal(uninstalledAgain.changed, false);
      assert.equal(store.list().length, 0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}

test("unrelated inaccessible records do not break other projects", async () => {
  const { root, deps } = makeWorkspace();
  try {
    const realA = path.join(root, "real-a");
    const projectA = path.join(root, "project-a");
    const projectB = path.join(root, "project-b");
    fs.mkdirSync(realA, { recursive: true });
    fs.symlinkSync(
      realA,
      projectA,
      process.platform === "win32" ? "junction" : "dir",
    );
    fs.mkdirSync(projectB, { recursive: true });
    const codex = createCodexAdapter(deps);
    const vibe = createMistralVibeAdapter(deps);
    const optionsA = options(projectA, "project");
    const optionsB = options(projectB, "project");
    const installedA = await codex.install(optionsA);
    assert.ok(installedA.target);
    await vibe.install(optionsB);
    fs.rmSync(realA, { recursive: true, force: true });

    const statusB = await vibe.status(optionsB);
    assert.equal(statusB.installed, true);
    assert.equal(statusB.mode, "safe");
    const removedB = await vibe.uninstall(optionsB);
    assert.equal(removedB.changed, true);
    const statusAfter = await vibe.status(optionsB);
    assert.equal(statusAfter.installed, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
