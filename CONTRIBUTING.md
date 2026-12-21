# Contributing

Use Node.js 24 to match CI. Install the locked dependencies and run the checks from the repository root:

```bash
npm ci
npm run lint
npm run typecheck
npm run build
npm test
```

Keep changes focused. Add regression tests using temporary homes and projects, not your personal configuration. For new adapters, cover detection, dry runs, both modes, repeated installation and clean removal in both scopes. Use only synthetic data in [offline evaluations](eval/README.md).

Describe the change and the checks you ran in your pull request. Contributions are licensed under the [MIT License](LICENSE).
