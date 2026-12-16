import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import type { ModeOptions } from "../../src/core/adapter.ts";
import { createClaudeCodeAdapter } from "../../src/adapters/claude-code.ts";
import { defaultAdapterDeps } from "../../src/adapters/deps.ts";

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-claude-"));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  const deps = defaultAdapterDeps({ home, env: {}, stateFile: path.join(root, "state.json"), ancestorCeiling: root });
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

test("claude-code global target is ~/.claude/CLAUDE.md with the block first", async (t) => {
  const { root, home, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createClaudeCodeAdapter(deps);
  assert.equal(adapter.priorityTier, "T1");
  const target = path.join(home, ".claude", "CLAUDE.md");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, "# My Claude rules\n", "utf-8");
  const globalOptions = options(home, "global");
  const result = await adapter.install(globalOptions);
  assert.equal(result.target, target);
  const content = fs.readFileSync(target, "utf-8");
  assert.ok(content.startsWith(`<be_like_neon mode="safe" v="1">`));
  assert.ok(content.endsWith("# My Claude rules\n"));
  const removed = await adapter.uninstall(globalOptions);
  assert.equal(removed.changed, true);
  assert.equal(fs.readFileSync(target, "utf-8"), "# My Claude rules\n");
});

test("claude-code project target respects CLAUDE.md, .claude/CLAUDE.md and AGENTS.md fallback", async (t) => {
  const { root, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createClaudeCodeAdapter(deps);
  const projectOptions = options(project, "project");

  const agentsFile = path.join(project, "AGENTS.md");
  fs.writeFileSync(agentsFile, "# Agents rules\n", "utf-8");
  const agentsResult = await adapter.install(projectOptions);
  assert.equal(agentsResult.target, agentsFile);
  await adapter.uninstall(projectOptions);

  const localFile = path.join(project, "CLAUDE.local.md");
  fs.writeFileSync(localFile, "local\n", "utf-8");
  const localResult = await adapter.install(projectOptions);
  assert.equal(localResult.target, path.join(project, "CLAUDE.md"));
  await adapter.uninstall(projectOptions);
  fs.unlinkSync(localFile);

  const dotClaude = path.join(project, ".claude", "CLAUDE.md");
  fs.mkdirSync(path.dirname(dotClaude), { recursive: true });
  fs.writeFileSync(dotClaude, "# dot claude\n", "utf-8");
  const dotResult = await adapter.install(projectOptions);
  assert.equal(dotResult.target, dotClaude);
  await adapter.uninstall(projectOptions);

  const rootClaude = path.join(project, "CLAUDE.md");
  fs.writeFileSync(rootClaude, "# root claude\n", "utf-8");
  const rootResult = await adapter.install(projectOptions);
  assert.equal(rootResult.target, rootClaude);
});

test("claude-code prefers .claude/AGENTS.md and keeps inherited AGENTS rules active", async (t) => {
  const { root, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createClaudeCodeAdapter(deps);
  const opts = options(project, "project");
  const agents = path.join(project, "AGENTS.md");
  const dotAgents = path.join(project, ".claude", "AGENTS.md");
  const inherited = path.join(root, "AGENTS.md");
  fs.mkdirSync(path.dirname(dotAgents));
  fs.writeFileSync(dotAgents, "Dot rules");
  fs.writeFileSync(agents, "Local rules");
  fs.writeFileSync(inherited, "Parent rules");
  assert.equal((await adapter.install({ ...opts, dryRun: true })).target, dotAgents);
  assert.equal((await adapter.install(opts)).target, dotAgents);
  assert.equal(fs.readFileSync(agents, "utf8"), "Local rules");
  await adapter.uninstall(opts);
  assert.equal(fs.readFileSync(dotAgents, "utf8"), "Dot rules");
  fs.unlinkSync(dotAgents);
  fs.unlinkSync(agents);
  assert.equal((await adapter.install({ ...opts, dryRun: true })).target, agents);
  assert.equal(fs.existsSync(agents), false);
  assert.equal((await adapter.install(opts)).target, agents);
  assert.equal(fs.existsSync(path.join(project, "CLAUDE.md")), false);
  await adapter.uninstall(opts);
  assert.equal(fs.existsSync(agents), false);
  assert.equal(fs.readFileSync(inherited, "utf8"), "Parent rules");
  fs.writeFileSync(path.join(root, "CLAUDE.local.md"), "Parent memory");
  assert.equal((await adapter.install({ ...opts, dryRun: true })).target, path.join(project, "CLAUDE.md"));
});

test("claude-code distinguishes global memory from inherited project .claude rules", async t => {
  const { root, home, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const parent = path.join(home, "workspace");
  const project = path.join(parent, "child");
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(path.join(home, ".claude"));
  fs.writeFileSync(path.join(home, ".claude", "CLAUDE.md"), "Global memory");
  fs.mkdirSync(path.join(parent, ".claude"));
  fs.writeFileSync(path.join(parent, ".claude", "AGENTS.md"), "Inherited rules");
  const adapter = createClaudeCodeAdapter(deps);
  const preview = { ...options(project, "project"), dryRun: true };
  assert.equal((await adapter.install(preview)).target, path.join(project, "AGENTS.md"));
  fs.writeFileSync(path.join(parent, ".claude", "CLAUDE.md"), "Project memory");
  assert.equal((await adapter.install(preview)).target, path.join(project, "CLAUDE.md"));
});

test("claude-code keeps the recorded target when a higher-priority file appears", async (t) => {
  const { root, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createClaudeCodeAdapter(deps);
  const projectOptions = options(project, "project");
  const agentsFile = path.join(project, "AGENTS.md");
  fs.writeFileSync(agentsFile, "agents\n", "utf-8");
  const installed = await adapter.install(projectOptions);
  assert.equal(installed.target, agentsFile);

  fs.writeFileSync(path.join(project, "CLAUDE.md"), "claude\n", "utf-8");
  const status = await adapter.status(projectOptions);
  assert.equal(status.installed, true);
  assert.equal(status.target, agentsFile);
  assert.equal(status.effective, false);

  const switched = await adapter.switchMode({ ...projectOptions, mode: "experimental" });
  assert.equal(switched.target, agentsFile);
  assert.ok(fs.readFileSync(agentsFile, "utf-8").startsWith(`<be_like_neon mode="experimental" v="1">`));

  await adapter.uninstall(projectOptions);
  assert.equal(fs.readFileSync(agentsFile, "utf-8"), "agents\n");
});
