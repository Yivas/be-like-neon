<h1 align="center">be-like-neon</h1>

<p align="center">A harness-agnostic behavioral layer and CLI that brings Neon-like working habits to AI coding agents, with explicit safe and experimental modes.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/be-like-neon"><img src="https://img.shields.io/npm/v/be-like-neon" alt="Published npm version"></a>
  <a href="https://github.com/Yivas/be-like-neon/actions/workflows/ci.yml"><img src="https://github.com/Yivas/be-like-neon/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status on main"></a>
  <a href="https://github.com/Yivas/be-like-neon/blob/main/LICENSE"><img src="https://img.shields.io/github/license/Yivas/be-like-neon" alt="MIT license"></a>
</p>

**Status:** The repository includes the core, presets, CLI, 11 adapters and an offline evaluation harness. The adapters are fixture-tested, not verified against every live harness version. Version `0.1.0` is the first release. Install with `npm install -g be-like-neon`, then run `be-like-neon --help`.

[Docs](https://github.com/Yivas/be-like-neon/blob/main/USAGE.md) · [Harnesses](https://github.com/Yivas/be-like-neon/blob/main/HARNESSES.md) · [Releases](https://github.com/Yivas/be-like-neon/releases) · [Contributing](https://github.com/Yivas/be-like-neon/blob/main/CONTRIBUTING.md) · [Security](https://github.com/Yivas/be-like-neon/blob/main/SECURITY.md)

## What it does

`be-like-neon` installs, switches and removes a small verified behavioral layer across multiple coding harnesses without overwriting your existing rules.

It focuses on four habits:

- Owning the real outcome instead of ticking off literal instructions when primary evidence contradicts the premise.
- Confirming success from returned results, verifying what was actually checked and plainly disclosing real gaps.
- Following required prerequisites and order without expanding scope.
- Preserving user control and keeping work within scope instead of treating ambiguous approval as permission to expand.

The managed block is wrapped in `<be_like_neon mode="safe" v="1">` and is placed at the earliest non-hijacking position the harness supports. Installs are idempotent, preserve your content, track their local manifest and uninstall back to the original bytes when nothing else changed.

## Modes

- **`safe` (default):** Built for daily work. It focuses on real outcomes, verifying what was actually checked, following the required order and keeping edits within scope without treating ambiguous approval as permission to expand scope.
- **`experimental` (explicit opt-in):** Intended only for controlled sandboxes or unattended evaluations. Requires `--accept-experimental-risk` or interactive confirmation, prints a visible warning and never activates by default. It allows reversible local work within the granted scope and calls for a workspace run note with undo instructions.

## Supported harnesses

`be-like-neon` supports 11 adapters across CLI, TUI, IDE and `AGENTS.md` targets. Placement tiers describe how early the managed block reaches the model. T0 prepends through an owned plugin or extension with synthetic hook tests. T1 prepends to the rules file selected by the adapter, after any BOM and leading YAML frontmatter. File placement does not guarantee that every editor version or configuration loads the rules.

See [HARNESSES.md](https://github.com/Yivas/be-like-neon/blob/main/HARNESSES.md) for the adapter list, default targets and tiers.

## Quick start

```bash
npm install -g be-like-neon
be-like-neon --help
```

The command prints `Usage: be-like-neon <command> [options]` and lists install, switch, status, doctor, uninstall and export. See [USAGE.md](https://github.com/Yivas/be-like-neon/blob/main/USAGE.md) for scope directories and dry-run examples.

## Safety and limitations

- State is stored locally in `~/.be-like-neon/state.json`. Set `BE_LIKE_NEON_STATE_DIR` to use another location.
- Shared target files track each owner by adapter, scope and resolved root. Uninstalling one owner keeps the block while another owner still needs it.
- Editing the managed block by hand marks it as modified and requires `--force` to overwrite or remove. User edits outside the block are preserved.
- The Pi extension and OpenCode plugin are owned generated files. The adapters refuse to overwrite or delete unrelated files with the same name.
- Existing Pi or OpenCode extension ordering can place another extension before this block. Provider preambles are outside the harness control surface.
- The adapters never replace built-in prompts or singleton user settings such as `GEMINI_SYSTEM_MD`, `experimental_instructions_file`, `system_prompt_id` or Claude output styles.
- Gemini CLI can be configured to load a custom context filename. The adapter targets the default `GEMINI.md`.
- Codex respects `project_doc_max_bytes`, so very large rule files can truncate appended guidance. Mistral Vibe only loads project rules in trusted folders.
- Pi project extensions load after project trust is granted.

## Offline evaluation

List the synthetic scenarios and validate a sample report without contacting an agent or service:

```bash
node eval/run.mjs --list
node eval/run.mjs --fixture routine-edit --report eval/example-report.json
```

The [evaluation harness](https://github.com/Yivas/be-like-neon/blob/main/eval/README.md) checks reported actions, changed files, uncertainty and experimental opt-in. It does not execute prompts or independently verify the work.

## Development and CI

Use Node.js 22.18 or newer. The [CI workflow](https://github.com/Yivas/be-like-neon/blob/main/.github/workflows/ci.yml) runs the checks below on Node.js 24. Branch pushes and pull requests cover Ubuntu and macOS. Manual runs and tag pushes also cover Windows.

```bash
npm run lint
npm run typecheck
npm run build
npm test
```

Contributing, security, conduct and changes live in [CONTRIBUTING.md](https://github.com/Yivas/be-like-neon/blob/main/CONTRIBUTING.md), [SECURITY.md](https://github.com/Yivas/be-like-neon/blob/main/SECURITY.md), [CODE_OF_CONDUCT.md](https://github.com/Yivas/be-like-neon/blob/main/CODE_OF_CONDUCT.md) and [CHANGELOG.md](https://github.com/Yivas/be-like-neon/blob/main/CHANGELOG.md).

License: [MIT](https://github.com/Yivas/be-like-neon/blob/main/LICENSE).
