# superwagui skills package

- `sw-using-superwagui` — bootstrap: the mandatory workflow declaration for new sessions / new development requests (check status first; if IDLE, `sw advance CLARIFYING` first).
- `sw-pipeline-status` — reports pipeline status, legal next steps, and _blocked_ reasons.
- `sw-bind-design-to-specs` — creates spec nodes from an approved Design and produces `spec_ids[]` (SPEC_BINDING).
- `sw-plan-with-specs` — planning that forces every task to bind `spec_ids` (PLANNING).
- `sw-verify-before-finish` — "no claim of completion without a passing report": tests + citation verification + drift check (VERIFYING).
- `sw-reverse` — the Reverse path (code → specs): scan → mine → seed → review → confirm → hand off to the forward lifecycle; unknown discipline.

## Vendored process skills (superpowers, MIT © 2025 Jesse Vincent — see /NOTICE.md)

Vendored in under their original names; `superpowers:` prefix references have been removed (skills within the same package cross-reference each other by name directly):

- `brainstorming`, `test-driven-development`, `systematic-debugging`
- `requesting-code-review`, `receiving-code-review`
- `finishing-a-development-branch`, `using-git-worktrees`
- `writing-skills`, `diagnosing-superpowers`

v1.1 pruning removed six overlapping inherited skills: `writing-plans`,
`executing-plans`, `subagent-driven-development` (covered by
`sw-plan-with-specs` + harness delegation), `verification-before-completion`
(covered by `sw-verify-before-finish`), `using-superpowers` (the bootstrap
injects `sw-using-superwagui`), and `dispatching-parallel-agents` (covered by
harness delegation).