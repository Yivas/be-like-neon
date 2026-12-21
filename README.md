<h1 align="center">be-like-neon</h1>

<p align="center">A harness-agnostic behavioral layer and CLI that brings Neon-like working habits to developers using AI coding agents.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/be-like-neon"><img src="https://img.shields.io/npm/v/be-like-neon" alt="Published npm version"></a>
  <a href="https://github.com/Yivas/be-like-neon/actions/workflows/ci.yml"><img src="https://github.com/Yivas/be-like-neon/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI workflow status on main"></a>
  <a href="https://github.com/Yivas/be-like-neon/blob/main/LICENSE"><img src="https://img.shields.io/github/license/Yivas/be-like-neon" alt="License from GitHub repository"></a>
</p>

**Status:** Open source collaborative. Issues and pull requests are accepted, and vulnerabilities are reported privately rather than in public issues. The 11 adapters are fixture-tested, not verified against every live harness version.

> [!WARNING]
> Presets guide model behavior but do not enforce permissions, sandbox commands or verify output. The CLI edits rule files and generated plugin or extension files inside the selected root. Review [SECURITY.md](https://github.com/Yivas/be-like-neon/blob/main/SECURITY.md) before using experimental mode.

[Install](https://www.npmjs.com/package/be-like-neon) · [Docs](https://github.com/Yivas/be-like-neon/blob/main/USAGE.md) · [Harnesses](https://github.com/Yivas/be-like-neon/blob/main/HARNESSES.md) · [Releases](https://github.com/Yivas/be-like-neon/releases) · [Contributing](https://github.com/Yivas/be-like-neon/blob/main/CONTRIBUTING.md) · [Security](https://github.com/Yivas/be-like-neon/blob/main/SECURITY.md) · [Code of Conduct](https://github.com/Yivas/be-like-neon/blob/main/CODE_OF_CONDUCT.md) · [Changelog](https://github.com/Yivas/be-like-neon/blob/main/CHANGELOG.md)

## Quick start

Requires Node.js 22.18 or newer.

```bash
npm install -g be-like-neon
be-like-neon --help
```

Output starts with:

```text
Usage: be-like-neon <command> [options]

Commands:
  install      Install or update the managed block for a harness
  switch       Switch an installed harness between modes
  status       Show installed mode and status per harness
```

Pass `--harness` with an adapter id from [HARNESSES.md](https://github.com/Yivas/be-like-neon/blob/main/HARNESSES.md) and `--scope project` or `--scope global`. See [USAGE.md](https://github.com/Yivas/be-like-neon/blob/main/USAGE.md) for dry-run previews, mode switching, manual edit recovery and removal.

## What it does

`be-like-neon` installs, switches and removes a small verified behavioral layer across coding harnesses without overwriting your existing rules. Installs are idempotent, keep a local manifest and uninstall back to the original bytes when nothing else changed.

It focuses on four habits:

- Owning the real outcome when primary evidence contradicts the premise.
- Confirming success from returned results and disclosing what was not checked.
- Following required prerequisites and order without expanding scope.
- Preserving user control and never treating ambiguous approval as permission to expand.

Modes:

- **`safe` (default):** built for daily work, with clear scope and explicit verification.
- **`experimental` (explicit opt-in):** for controlled sandboxes or unattended evaluations. Requires `--accept-experimental-risk` or interactive confirmation, prints a visible warning and never activates by default. It permits reversible local work within the granted scope and calls for a workspace run note with undo instructions.

## Documentation

- [USAGE.md](https://github.com/Yivas/be-like-neon/blob/main/USAGE.md) covers commands, scopes, the managed block, state ownership, manual edit recovery and uninstall behavior.
- [HARNESSES.md](https://github.com/Yivas/be-like-neon/blob/main/HARNESSES.md) lists the 11 adapters, default targets, placement tiers and harness-specific limits.
- [eval/README.md](https://github.com/Yivas/be-like-neon/blob/main/eval/README.md) explains the offline evaluation harness, synthetic fixtures and report format.

## License

MIT. See [LICENSE](https://github.com/Yivas/be-like-neon/blob/main/LICENSE).
