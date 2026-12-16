import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import type { ModeOptions } from "../../src/core/adapter.ts";
import { createOpenCodeAdapter } from "../../src/adapters/opencode.ts";
import { defaultAdapterDeps } from "../../src/adapters/deps.ts";

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-like-neon-opencode-"));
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

async function loadPlugin(source: string) {
  const url = `data:text/javascript;base64,${Buffer.from(source, "utf-8").toString("base64")}`;
  return (await import(url)) as {
    default: {
      id: string;
      setup: (ctx: {
        session: {
          hook: (name: string, handler: (event: Record<string, unknown>) => void) => Promise<void>;
        };
      }) => Promise<void>;
    };
  };
}

test("opencode installs a T0 plugin that prepends the block to event.system", async (t) => {
  const { root, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createOpenCodeAdapter(deps);
  assert.equal(adapter.priorityTier, "T0");
  assert.equal(adapter.priorityVerification, "fixture-tested");
  const opts = options(project, "project");
  const installed = await adapter.install(opts);
  const target = path.join(project, ".opencode", "plugins", "be-like-neon.js");
  assert.equal(installed.target, target);
  const source = fs.readFileSync(target, "utf-8");

  const mod = await loadPlugin(source);
  let handler: ((event: Record<string, unknown>) => void) | undefined;
  await mod.default.setup({
    session: {
      hook: async (name, fn) => {
        assert.equal(name, "context");
        handler = fn;
      },
    },
  });
  assert.ok(handler);
  const system = [{ type: "text", text: "OpenCode harness prompt" }];
  handler({ system });
  assert.equal(system.length, 2);
  assert.ok(system[0]?.text?.startsWith(`<be_like_neon mode="safe" v="1">`));
  assert.equal(system[1]?.text, "OpenCode harness prompt");
  handler({ system });
  assert.equal(system.length, 2);
  assert.equal(system.filter((part) => part.text?.includes("<be_like_neon")).length, 1);

  const example = "```xml\n<be_like_neon>\nexample\n</be_like_neon>\n```\n";
  const before = "Rule A\r\n";
  const after = "  Rule B\r\n" + example + "Mention <be_like_neon> only";
  const old = '<be_like_neon mode="safe" v="1">\r\nold\r\n</be_like_neon>\r\n';
  const metadata = { type: "text", id: 8, provider: { cache: true } };
  const mixed = [
    { ...metadata, text: before + old + after },
    { type: "text", text: old },
    { type: "text", text: "<be_like_neon>\nIncomplete" },
    { type: "other" },
  ];
  const expected = [system[0], { ...metadata, text: before + after }, mixed[2], mixed[3]];
  handler({ system: mixed });
  assert.deepEqual(mixed, expected);
  handler({ system: mixed });
  assert.deepEqual(mixed, expected);

  const status = await adapter.status(opts);
  assert.equal(status.installed, true);
  assert.equal(status.mode, "safe");
  assert.equal(status.modified, false);
  assert.match(status.blockSha256 ?? "", /^[0-9a-f]{64}$/);

  await adapter.switchMode({ ...opts, mode: "experimental" });
  const updated = fs.readFileSync(target, "utf-8");
  assert.match(updated, /Mode: experimental\./);
  assert.match(updated, /mode=\\"experimental\\"/);
  await adapter.uninstall(opts);
  assert.equal(fs.existsSync(target), false);
});

test("opencode refuses to overwrite an unmanaged plugin and respects global paths", async (t) => {
  const { root, home, project, deps } = workspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const adapter = createOpenCodeAdapter(deps);
  assert.equal(adapter.detect({ scope: "project", directory: project }), false);
  const unmanaged = path.join(project, ".opencode", "plugins", "be-like-neon.js");
  fs.mkdirSync(path.dirname(unmanaged), { recursive: true });
  fs.writeFileSync(unmanaged, "export default {};\n", "utf-8");
  assert.equal(adapter.detect({ scope: "project", directory: project }), true);
  await assert.rejects(async () => adapter.install(options(project, "project")), /unmanaged/);
  assert.equal(fs.readFileSync(unmanaged, "utf-8"), "export default {};\n");

  const globalResult = await adapter.install(options(home, "global"));
  assert.equal(
    globalResult.target,
    path.join(home, ".config", "opencode", "plugins", "be-like-neon.js"),
  );
  assert.equal(adapter.detect({ scope: "global", directory: home }), true);
  assert.equal(adapter.detect({ scope: "project", directory: project }), true);
});
