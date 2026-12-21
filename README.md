# be-like-neon

A harness-agnostic behavioral layer and CLI that brings Neon-like working habits to AI coding agents, with explicit `safe` and `experimental` modes.

**Status:** The repository includes the core, presets, CLI, 11 adapters and an offline evaluation harness. The adapters are fixture-tested, not verified against every live harness version. Version `0.1.0` is the first release.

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

Placement tiers describe how early the block reaches the model:

- **T0:** prepended to the harness system prompt by an owned plugin or extension, with synthetic hook tests in this repository. Live payload capture is not yet verified for each harness release.
- **T1:** prepended to the selected rules file, after a BOM and leading YAML frontmatter when present. File placement does not guarantee that a given editor version or configuration will load the rules.

| Adapter id | Harness | Default targets | Tier |
| :--- | :--- | :--- | :--- |
| `mistral-vibe` | Mistral Vibe | `~/.vibe/AGENTS.md` or `$VIBE_HOME/AGENTS.md`, project `AGENTS.md` | T1 |
| `claude-code` | Claude Code | `~/.claude/CLAUDE.md` or `$CLAUDE_CONFIG_DIR/CLAUDE.md`, project `CLAUDE.md` or `.claude/CLAUDE.md`, `.claude/AGENTS.md` or project `AGENTS.md` for local or inherited AGENTS rules without Claude memory | T1 |
| `codex` | Codex CLI | `$CODEX_HOME/AGENTS.override.md` when it contains non-whitespace text, otherwise `$CODEX_HOME/AGENTS.md`, same rule at project root | T1 |
| `opencode` | OpenCode | generated plugin at `~/.config/opencode/plugins/be-like-neon.js` or project `.opencode/plugins/be-like-neon.js` | T0 |
| `gemini-cli` | Gemini CLI and Antigravity | `~/.gemini/GEMINI.md` and project `GEMINI.md` | T1 |
| `pi` | Pi | generated extension at `<agent-dir>/extensions/be-like-neon.js` or project `.pi/extensions/be-like-neon.js` | T0 |
| `cursor` | Cursor | `.cursor/rules/be-like-neon.mdc` under home or project | T1 |
| `windsurf` | Windsurf | `~/.codeium/windsurf/rules/be-like-neon.md` or project `.windsurf/rules/be-like-neon.md` | T1 |
| `cline` | Cline / Roo Code | `~/.cline/rules/be-like-neon.md` or project `.clinerules/be-like-neon.md`. Existing `~/.cline/rules` or `.clinerules` files are used directly. `.roo/rules/be-like-neon.md` takes precedence when `.roo/rules` exists in the selected root | T1 |
| `copilot` | GitHub Copilot | `.github/instructions/be-like-neon.instructions.md` under home or project | T1 |
| `agents-md` | AGENTS.md standard | `~/.agents/AGENTS.md` or project `AGENTS.md` | T1 |

`GEMINI.md` is shared by Gemini CLI and Antigravity, so the `gemini-cli` adapter covers both without a duplicate block.

## Usage

Build the CLI in the repository:

```bash
npm ci
npm run build
node dist/cli/index.js --help
```

Typical commands:

```bash
# Install the safe preset into a global harness configuration
node dist/cli/index.js install --harness codex --scope global

# Install into one project instead
node dist/cli/index.js install --harness claude-code --scope project --directory /path/to/project

# Preview without writing anything
node dist/cli/index.js install --harness pi --scope project --dry-run

# Switch to experimental mode with explicit consent
node dist/cli/index.js switch --harness opencode --scope global --mode experimental --accept-experimental-risk

# Inspect mode, block hash, placement tier, manual edits and target effectiveness
node dist/cli/index.js status --harness gemini-cli

# Diagnose the environment and harness detection
node dist/cli/index.js doctor

# Remove the managed block and restore the original file when possible
node dist/cli/index.js uninstall --harness mistral-vibe --scope project

# Print a clean preset to stdout without writing files
node dist/cli/index.js export --mode safe
```

For `--scope global`, `--directory` overrides the home root used for path resolution. For `--scope project`, it gives the project root and defaults to the current directory.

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

The [evaluation harness](eval/README.md) checks reported actions, changed files, uncertainty and experimental opt-in. It does not execute prompts or independently verify the work.

## Development and CI

Use Node.js 22.18 or newer. [CI](.github/workflows/ci.yml) runs `npm ci` and the checks below on Node.js 24. Branch pushes and pull requests cover Ubuntu and macOS. Manual runs and tag pushes also cover Windows.

```bash
npm run lint
npm run typecheck
npm run build
npm test
```

## License

MIT. See [LICENSE](LICENSE).
