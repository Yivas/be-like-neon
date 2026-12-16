import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import type { ModeOptions } from "../../src/core/adapter.ts";
import { createMistralVibeAdapter } from "../../src/adapters/mistral-vibe.ts";
import { defaultAdapterDeps } from "../../src/adapters/deps.ts";

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-vibe-"));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  const deps = defaultAdapterDeps({ home, env: {}, stateFile: path.join(root, "state.json") });
  return { root, home, project, deps };
}

function options(
  directory: string | undefined,
  scope: "global" | "project",
): ModeOptions {
  return {
    scope,
    directory,
    dryRun: false,
    force: false,
    mode: "safe",
    acceptExperimentalRisk: true,
  };
}

test("mistral-vibe global and project targets prepend the block", async (t) => {
  const { root, home, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createMistralVibeAdapter(deps);
  assert.equal(adapter.priorityTier, "T1");
  assert.equal(adapter.priorityVerification, "fixture-tested");

  const globalOptions = options(home, "global");
  const globalResult = await adapter.install(globalOptions);
  assert.equal(globalResult.target, path.join(home, ".vibe", "AGENTS.md"));
  assert.ok(
    fs.readFileSync(globalResult.target ?? "", "utf-8").startsWith(`<be_like_neon mode="safe" v="1">`),
  );

  const agentsFile = path.join(project, "AGENTS.md");
  fs.writeFileSync(agentsFile, "# Vibe project rules\n", "utf-8");
  const projectOptions = options(project, "project");
  const projectResult = await adapter.install(projectOptions);
  assert.equal(projectResult.target, agentsFile);
  const content = fs.readFileSync(agentsFile, "utf-8");
  assert.ok(content.startsWith(`<be_like_neon mode="safe" v="1">`));
  assert.ok(content.endsWith("# Vibe project rules\n"));

  const removed = await adapter.uninstall(projectOptions);
  assert.equal(removed.changed, true);
  assert.equal(fs.readFileSync(agentsFile, "utf-8"), "# Vibe project rules\n");
});

test("mistral-vibe honours VIBE_HOME and detects .vibe markers", async (t) => {
  const { root, home, project } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const customHome = path.join(root, "custom-vibe");
  const envDeps = defaultAdapterDeps({
    home,
    env: { VIBE_HOME: customHome },
    stateFile: path.join(root, "env-state.json"),
  });
  const adapter = createMistralVibeAdapter(envDeps);
  const globalOptions = options(undefined, "global");
  assert.equal(adapter.detect({ scope: "global", directory: undefined }), false);
  fs.mkdirSync(customHome, { recursive: true });
  assert.equal(adapter.detect({ scope: "global", directory: undefined }), true);
  const result = await adapter.install(globalOptions);
  assert.equal(result.target, path.join(customHome, "AGENTS.md"));

  assert.equal(adapter.detect({ scope: "project", directory: project }), true);
  fs.mkdirSync(path.join(project, ".vibe"), { recursive: true });
  assert.equal(adapter.detect({ scope: "project", directory: project }), true);
});
