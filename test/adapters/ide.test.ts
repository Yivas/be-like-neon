import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { createDefaultRegistry, type ModeOptions } from "../../src/index.ts";

const cases = [
  { id: "cursor", name: "Cursor",
    global: [".cursor", ".cursor/rules/be-like-neon.mdc"],
    project: [".cursor", ".cursor/rules/be-like-neon.mdc"] },
  { id: "windsurf", name: "Windsurf",
    global: [".codeium/windsurf", ".codeium/windsurf/rules/be-like-neon.md"],
    project: [".windsurf", ".windsurf/rules/be-like-neon.md"] },
  { id: "cline", name: "Cline / Roo Code",
    global: [".cline", ".cline/rules/be-like-neon.md"],
    project: [".clinerules", ".clinerules/be-like-neon.md"] },
  { id: "copilot", name: "GitHub Copilot",
    global: [".github", ".github/instructions/be-like-neon.instructions.md"],
    project: [".github", ".github/instructions/be-like-neon.instructions.md"] },
  { id: "agents-md", name: "AGENTS.md standard",
    global: [".agents", ".agents/AGENTS.md"],
    project: [".agents", "AGENTS.md"] },
] as const;

for (const fixture of cases) {
  test(`${fixture.id} uses only the selected root and preserves user rules in both scopes`, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-ide-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const home = path.join(root, "home");
    const project = path.join(home, "project");
    fs.mkdirSync(project, { recursive: true });
    const registry = createDefaultRegistry({ home, env: {}, stateFile: path.join(root, "state.json") });
    assert.equal(registry.list().length, 11);
    const adapter = registry.get(fixture.id);
    assert.ok(adapter);
    assert.equal(adapter.displayName, fixture.name);
    assert.equal(adapter.priorityTier, "T1");
    assert.equal(adapter.priorityVerification, "fixture-tested");

    for (const scope of ["global", "project"] as const) {
      const directory = scope === "global" ? home : project;
      const options: ModeOptions = {
        scope, directory: scope === "global" ? undefined : project, dryRun: false,
        force: false, mode: "safe", acceptExperimentalRisk: true,
      };
      const [marker, relative] = fixture[scope];
      const target = path.join(directory, relative);
      fs.mkdirSync(path.join(root, marker), { recursive: true });
      assert.equal(await adapter.detect(options), false);
      fs.mkdirSync(path.join(directory, marker), { recursive: true });
      assert.equal(await adapter.detect(options), true);
      assert.equal((await adapter.install({ ...options, dryRun: true })).target, target);
      assert.equal(fs.existsSync(target), false);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const header = "\uFEFF---\r\ndescription: Local rules\r\n---\r\n";
      const original = header + "Keep my rules.";
      fs.writeFileSync(target, original);
      assert.equal((await adapter.install(options)).target, target);
      assert.ok(fs.readFileSync(target, "utf8").startsWith(header + '<be_like_neon mode="safe"'));
      assert.equal((await adapter.install(options)).changed, false);
      await adapter.switchMode({ ...options, mode: "experimental" });
      assert.equal((await adapter.status(options)).mode, "experimental");
      assert.equal((await adapter.uninstall(options)).changed, true);
      assert.equal(fs.readFileSync(target, "utf8"), original);
      if (fixture.id === "agents-md" && scope === "project") {
        fs.rmdirSync(path.join(project, marker));
        assert.equal(await adapter.detect(options), true);
      }
    }
  });
}

test("Cline uses existing rules files directly and restores their exact bytes", async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-cline-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const adapter = createDefaultRegistry({ home, env: {} }).get("cline");
  assert.ok(adapter);
  for (const scope of ["project", "global"] as const) {
    const directory = scope === "project" ? path.join(home, "project") : home;
    const target = path.join(directory, scope === "project" ? ".clinerules" : ".cline/rules");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const original = Buffer.from("\uFEFFLocal rules\r\nKeep this text.");
    fs.writeFileSync(target, original);
    const options: ModeOptions = {
      scope, directory, dryRun: false, force: false, mode: "safe", acceptExperimentalRisk: true,
    };
    assert.equal(await adapter.detect(options), true);
    assert.equal((await adapter.install({ ...options, dryRun: true })).target, target);
    assert.deepEqual(fs.readFileSync(target), original);
    assert.equal((await adapter.install(options)).target, target);
    const installed = fs.readFileSync(target, "utf8");
    assert.match(installed, /mode="safe"/);
    assert.ok(installed.endsWith("Local rules\r\nKeep this text."));
    assert.equal((await adapter.install(options)).changed, false);
    assert.equal(fs.readFileSync(target, "utf8"), installed);
    await adapter.switchMode({ ...options, mode: "experimental" });
    assert.equal((await adapter.status(options)).mode, "experimental");
    assert.equal((await adapter.uninstall(options)).target, target);
    assert.deepEqual(fs.readFileSync(target), original);
  }
});

test("Cline detects Roo and prefers its rules directory without abandoning an existing owner", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-roo-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createDefaultRegistry({ env: {}, stateFile: path.join(root, "state.json") }).get("cline");
  assert.ok(adapter);
  for (const scope of ["global", "project"] as const) {
    const directory = path.join(root, scope);
    const options: ModeOptions = {
      scope, directory, dryRun: false, force: false, mode: "safe", acceptExperimentalRisk: false,
    };
    const roo = path.join(directory, ".roo");
    fs.mkdirSync(roo, { recursive: true });
    assert.equal(await adapter.detect(options), true);
    const first = await adapter.install(options);
    fs.mkdirSync(path.join(roo, "rules"));
    assert.equal((await adapter.status(options)).effective, false);
    assert.equal((await adapter.uninstall(options)).target, first.target);
    const target = path.join(roo, "rules", "be-like-neon.md");
    assert.equal((await adapter.install(options)).target, target);
    await adapter.uninstall(options);
    assert.equal(fs.existsSync(target), false);
  }
});
