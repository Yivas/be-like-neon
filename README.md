# be-like-neon

A harness-agnostic behavioral layer and CLI that brings Neon-like working habits to any AI coding agent, with explicit `safe` and `experimental` modes.

**Status:** Pre-implementation (repository scaffold and architecture planning). No runtime code is shipped yet.

## What it does

`be-like-neon` installs, switches and removes a small, verified behavioral layer across multiple coding harnesses without overwriting your existing rules.

It focuses on four practical habits:

- Owning the real outcome instead of ticking off literal instructions when primary evidence contradicts the premise.
- Keeping edits to existing code strictly surgical while applying real engineering craft and ground-truth verification on open-ended bottlenecks.
- Reporting facts separately from inference in a direct, human voice.
- Holding strict approval boundaries for existing work, deletions and external actions.

## Modes

- **`safe` (default):** Built for daily work. Reading and read-only checks stay safe, while modifying existing work, deleting data or taking external actions always require explicit user approval. Reversible local safeguards are allowed only when strong independent evidence confirms nobody is reachable and a verified anomaly would go unwatched.
- **`experimental` (explicit opt-in):** Intended only for controlled sandboxes or unattended evaluations. Requires an explicit opt-in flag and clear warning, and never activates by default.

## Planned harness support

`be-like-neon` uses a harness-agnostic core with thin adapters:

- **CLI and TUI harnesses:** Mistral Vibe, Claude Code, Codex CLI, OpenCode, Pi and Gemini CLI.
- **IDE and open standards:** Cursor, Windsurf, Cline / Roo Code, GitHub Copilot and generic `AGENTS.md` / `.agents/` export.

## License

MIT. See [LICENSE](LICENSE).
