<!-- One feature per PR. How changes land: docs/WORKFLOW.md. Replace each hint like this one as you fill it in. -->

## What changed

<!-- What a user (or the engine) does differently now, in a few short lines. Link the issue (MIC-123). -->

## Why

<!-- The problem, in one or two lines. -->

## How I tested it

<!-- What you ran and what you looked at. Say what you could not check (for example: not run in the real app). -->

## tools/test-pr.sh

<!-- Paste the summary from `tools/test-pr.sh <this PR>` (or run it with --comment). Every suite must pass. -->

```
```

## Screenshots

<!-- Anything visible: before and after, light and dark. Delete this section if nothing on screen changed. -->

## Checklist

- [ ] One feature. Unrelated changes are in their own PR.
- [ ] Branched off the latest `main`, and the branch name follows docs/WORKFLOW.md.
- [ ] No `.env`, keys, `node_modules`, `out/` or `dist/` in the diff.
- [ ] A rename or removal in `shared/contracts/` is a `contract:` PR (adding fields is fine anywhere).
- [ ] UI change: the `run-ui-tests` label is on, or I said why it isn't needed.
