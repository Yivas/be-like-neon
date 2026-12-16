import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import type { ModeOptions } from "../../src/core/adapter.ts";
import { createCodexAdapter } from "../../src/adapters/codex-cli.ts";
import { defaultAdapterDeps } from "../../src/adapters/deps.ts";

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-codex-"));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  const deps = defaultAdapterDeps({ home, env: {}, stateFile: path.join(root, "state.json") });
  return { root, home, project, deps };
}

function options(directory: string | undefined, scope: "global" | "project"): ModeOptions {
  return {
    scope,
    directory,
    dryRun: false,
    force: false,
    mode: "safe",
    acceptExperimentalRisk: true,
  };
}

test("codex targets AGENTS.md when no override exists and never creates an override", async (t) => {
  const { root, home, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createCodexAdapter(deps);
  assert.equal(adapter.priorityTier, "T1");

  const globalOptions = options(home, "global");
  const globalTarget = path.join(home, ".codex", "AGENTS.md");
  fs.mkdirSync(path.dirname(globalTarget), { recursive: true });
  fs.writeFileSync(globalTarget, "# Codex user rules\n", "utf-8");
  const globalResult = await adapter.install(globalOptions);
  assert.equal(globalResult.target, globalTarget);
  assert.equal(fs.existsSync(path.join(home, ".codex", "AGENTS.override.md")), false);
  assert.ok(fs.readFileSync(globalTarget, "utf-8").startsWith(`<be_like_neon mode="safe" v="1">`));

  const projectOptions = options(project, "project");
  const projectResult = await adapter.install(projectOptions);
  assert.equal(projectResult.target, path.join(project, "AGENTS.md"));
  assert.equal(fs.existsSync(path.join(project, "AGENTS.override.md")), false);
  await adapter.uninstall(projectOptions);
  assert.equal(fs.existsSync(path.join(project, "AGENTS.md")), false);
});

test("codex prefers an existing AGENTS.override.md", async (t) => {
  const { root, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createCodexAdapter(deps);
  const overrideFile = path.join(project, "AGENTS.override.md");
  fs.writeFileSync(overrideFile, "# Override rules\n", "utf-8");
  const projectOptions = options(project, "project");
  const result = await adapter.install(projectOptions);
  assert.equal(result.target, overrideFile);
  const content = fs.readFileSync(overrideFile, "utf-8");
  assert.ok(content.startsWith(`<be_like_neon mode="safe" v="1">`));
  assert.ok(content.endsWith("# Override rules\n"));
  const removed = await adapter.uninstall(projectOptions);
  assert.equal(removed.changed, true);
  assert.equal(fs.readFileSync(overrideFile, "utf-8"), "# Override rules\n");
  assert.equal(fs.existsSync(path.join(project, "AGENTS.md")), false);
});

test("codex ignores empty and whitespace-only overrides globally and in projects", async (t) => {
  const { root, project, home, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createCodexAdapter(deps);
  for (const opts of [options(home, "global"), options(project, "project")]) {
    const dir = opts.scope === "global" ? path.join(home, ".codex") : project;
    fs.mkdirSync(dir, { recursive: true });
    const override = path.join(dir, "AGENTS.override.md");
    const agents = path.join(dir, "AGENTS.md");
    for (const text of ["", " \t\r\n", "Override rules"]) {
      fs.writeFileSync(override, text);
      fs.writeFileSync(agents, "Active rules");
      const target = text.trim() ? override : agents;
      assert.equal((await adapter.install(opts)).target, target);
      assert.ok(fs.readFileSync(target, "utf8").startsWith("<be_like_neon"));
      await adapter.uninstall(opts);
      assert.equal(fs.readFileSync(agents, "utf8"), "Active rules");
      assert.equal(fs.readFileSync(override, "utf8"), text);
    }
    fs.unlinkSync(agents);
    fs.writeFileSync(override, " ");
    assert.equal((await adapter.install(opts)).target, agents);
    fs.writeFileSync(override, "New override");
    assert.equal((await adapter.status(opts)).effective, false);
    assert.equal((await adapter.switchMode({ ...opts, mode: "experimental" })).target, agents);
    await adapter.uninstall(opts);
    assert.equal(fs.existsSync(agents), false);
    assert.equal(fs.readFileSync(override, "utf8"), "New override");
  }
});

test("codex honours CODEX_HOME and detects config directories", async (t) => {
  const { root, home } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const customHome = path.join(root, "codex-home");
  const envDeps = defaultAdapterDeps({
    home,
    env: { CODEX_HOME: customHome },
    stateFile: path.join(root, "env-state.json"),
  });
  const adapter = createCodexAdapter(envDeps);
  assert.equal(adapter.detect({ scope: "global", directory: undefined }), false);
  fs.mkdirSync(customHome, { recursive: true });
  assert.equal(adapter.detect({ scope: "global", directory: undefined }), true);
  const result = await adapter.install(options(undefined, "global"));
  assert.equal(result.target, path.join(customHome, "AGENTS.md"));
});
