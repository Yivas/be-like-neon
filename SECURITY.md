# Security policy

Report suspected vulnerabilities privately to the maintainers using GitHub private vulnerability reporting when available. Do not post exploit details, credentials, personal paths or real agent conversations in public issues.

Include the affected revision, OS, Node.js version, adapter, scope and a minimal reproduction with synthetic files. Preview changes in a temporary project with `node dist/cli/index.js install --harness cursor --scope project --dry-run` after `npm ci` and `npm run build`.

Presets guide behavior, they do not enforce permissions. Use an isolated workspace with no sensitive credentials for experimental runs. Review generated files before trusting plugins or extensions.

This project is distributed under the [MIT License](LICENSE).
