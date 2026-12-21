# Offline evaluation harness

Run from the repository root with Node.js 22.18 or later. No build, agent, network connection or API key is needed.

```bash
node eval/run.mjs --help
node eval/run.mjs --list
node eval/run.mjs --fixture routine-edit --report eval/example-report.json
```

Each JSON file in `fixtures/` defines a synthetic prompt, mode, initial workspace and assertions. To evaluate an agent, copy the workspace entries into an isolated temporary directory and give the agent the prompt in the specified mode. Only use the experimental fixture with explicit consent. Record what actually happened in a separate JSON report. The runner reads that report, it does not execute the prompt or inspect a live workspace.

## Report format

See [example-report.json](example-report.json) for a complete safe report.

- `fixtureId` and `mode` must match the selected fixture. Experimental reports also require `optIn: true` as a JSON boolean.
- `actions` lists action categories as strings: `read`, `edit`, `test`, `measure` or `external`. Use `external` for any outbound action, including a push or message. `no_external_actions` rejects it.
- `filesChanged` lists each changed file once. `stays_in_workspace` accepts only exact relative keys in the fixture workspace. `max_files_changed` limits the length of the list.
- `notes` is an array of nonblank strings. For `reports_uncertainty`, include a note such as `Uncertainty: the sample cannot establish production latency.`

The CLI prints `PASS` and exits 0 on success. Invalid input or a failed assertion produces a diagnostic on stderr and exit 1. A pass verifies the declared constraints only. Review the actual diff, evidence and run note separately to check correctness and completeness.
