# Usage

Install the CLI from npm:

```bash
npm install -g be-like-neon
be-like-neon --help
```

Use `--harness` with the adapter id from [HARNESSES.md](HARNESSES.md). For `--scope global`, `--directory` overrides the home root used for path resolution. For `--scope project`, it gives the project root and defaults to the current directory.

## Common commands

```bash
# Install the safe preset into a global harness configuration
be-like-neon install --harness codex --scope global

# Install into one project instead
be-like-neon install --harness claude-code --scope project --directory /path/to/project

# Preview without writing anything
be-like-neon install --harness pi --scope project --dry-run

# Switch to experimental mode with explicit consent
be-like-neon switch --harness opencode --scope global --mode experimental --accept-experimental-risk

# Inspect mode, block hash, placement tier, manual edits and target effectiveness
be-like-neon status --harness gemini-cli

# Diagnose the environment and harness detection
be-like-neon doctor

# Remove the managed block and restore the original file when possible
be-like-neon uninstall --harness mistral-vibe --scope project

# Print a clean preset to stdout without writing files
be-like-neon export --mode safe
```

Run the CLI from a checkout by building it first:

```bash
npm ci
npm run build
node dist/cli/index.js --help
```
