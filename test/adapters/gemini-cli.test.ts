import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import type { ModeOptions } from "../../src/core/adapter.ts";
import { createGeminiCliAdapter } from "../../src/adapters/gemini-cli.ts";
import { defaultAdapterDeps } from "../../src/adapters/deps.ts";

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-gemini-"));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  const deps = defaultAdapterDeps({ home, env: {}, stateFile: path.join(root, "state.json") });
  return { root, home, project, deps };
}

function options(directory: string, scope: "global" | "project"): ModeOptions {
  return {
    scope,
    directory,
    dryRun: false,
    force: false,
    mode: "safe",
    acceptExperimentalRisk: true,
  };
}

test("gemini-cli prepends GEMINI.md globally and per project for Gemini CLI and Antigravity", async (t) => {
  const { root, home, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createGeminiCliAdapter(deps);
  assert.equal(adapter.priorityTier, "T1");

  const globalOptions = options(home, "global");
  const globalTarget = path.join(home, ".gemini", "GEMINI.md");
  fs.mkdirSync(path.dirname(globalTarget), { recursive: true });
  fs.writeFileSync(globalTarget, "# Gemini user rules\n", "utf-8");
  const globalResult = await adapter.install(globalOptions);
  assert.equal(globalResult.target, globalTarget);
  assert.match(globalResult.message ?? "", /Gemini CLI and Antigravity/);
  const globalContent = fs.readFileSync(globalTarget, "utf-8");
  assert.ok(globalContent.startsWith(`<be_like_neon mode="safe" v="1">`));
  assert.ok(globalContent.endsWith("# Gemini user rules\n"));

  const projectOptions = options(project, "project");
  const projectTarget = path.join(project, "GEMINI.md");
  fs.writeFileSync(projectTarget, "# Gemini project rules\n", "utf-8");
  const projectResult = await adapter.install(projectOptions);
  assert.equal(projectResult.target, projectTarget);
  const status = await adapter.status(projectOptions);
  assert.equal(status.installed, true);
  assert.equal(status.mode, "safe");
  assert.equal(status.modified, false);
  assert.match(status.blockSha256 ?? "", /^[0-9a-f]{64}$/);

  const removed = await adapter.uninstall(projectOptions);
  assert.equal(removed.changed, true);
  assert.equal(fs.readFileSync(projectTarget, "utf-8"), "# Gemini project rules\n");
  await adapter.uninstall(globalOptions);
  assert.equal(fs.readFileSync(globalTarget, "utf-8"), "# Gemini user rules\n");
});

test("gemini-cli detection covers Antigravity workspace markers", async (t) => {
  const { root, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createGeminiCliAdapter(deps);
  assert.equal(adapter.detect({ scope: "project", directory: project }), false);
  fs.mkdirSync(path.join(project, ".agents"), { recursive: true });
  assert.equal(adapter.detect({ scope: "project", directory: project }), true);
});
