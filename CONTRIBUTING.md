# Contributing

be-like-neon accepts bug reports and pull requests through GitHub Issues and Pull Requests. Report security vulnerabilities through the private channel in [SECURITY.md](SECURITY.md), not in a public issue.

Use Node.js 22.18 or newer to match the package engine. CI runs the checks on Node.js 24. Install the locked dependencies and run the checks from the repository root:

```bash
npm ci
npm run lint
npm run typecheck
npm run build
npm test
```

Keep changes focused. Add regression tests for behavior changes using temporary homes and projects, not your personal configuration. For new adapters, cover detection, dry runs, both modes, repeated installation and clean removal in both scopes. Use only synthetic data in [offline evaluations](eval/README.md).

Remove credentials, API keys, tokens, personal paths, private logs, prompts, real agent conversations and real configuration files before posting. Use synthetic inputs and redact sensitive values.

Pull requests should pass all checks, include tests for behavior changes and update the README or linked docs when a public contract changes. Maintainers may ask for a smaller diff or a focused regression test. Report bugs through the issue forms with version, host, operating system and minimal reproduction steps.

By participating, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Contributions are licensed under the [MIT License](LICENSE).
