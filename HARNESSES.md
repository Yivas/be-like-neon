# Supported harnesses

`be-like-neon` supports 11 adapters. Placement tiers describe how early the managed block reaches the model:

- **T0:** prepended to the harness system prompt by an owned plugin or extension. Hook behavior is covered by synthetic tests in this repository. Live payload capture is not yet verified for each harness release.
- **T1:** prepended to the rules file selected by the adapter, after a BOM and leading YAML frontmatter when present. File placement does not guarantee that every editor version or configuration loads the rules, and an existing installation keeps its recorded target if a higher-priority file appears later.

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
