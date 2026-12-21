# Security policy

## Supported versions

| Version | Supported |
| :--- | :--- |
| 0.1.x | Yes |

## Scope and limitations

Presets guide model behavior. They do not enforce permissions, sandbox commands or verify their own output. Adapters modify rules files and generated extension or plugin files inside the selected root. Review those files before trusting them and use an isolated workspace without sensitive credentials for experimental runs.

The project has no telemetry and needs no network connection or API key for normal CLI operation or the offline evaluation harness.

## Reporting a vulnerability

Report suspected vulnerabilities privately through [GitHub private vulnerability reporting](https://github.com/Yivas/be-like-neon/security/advisories/new). Do not post exploit details, credentials, personal paths or real agent conversations in public issues.

Include the affected revision, operating system, Node.js version, adapter, scope, expected and observed behavior, a minimal reproduction with synthetic files and any known impact or workaround.

Remove credentials, tokens, personal paths, private logs, prompts, real configuration files and real agent conversations before sending. Redact sensitive values.

Maintainers review reports as availability permits. No service level agreement, bounty, CVE assignment or embargo is promised.
