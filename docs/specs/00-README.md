# superwagui

**A spec-driven + mandatory-workflow AI software development system**

This project aims to integrate the mandatory development methodology of `obra/superpowers` with the spec fidelity, citation verification, and drift detection capabilities of `Nowng/wagui` into a development workflow that is **as fully automated as possible**.

## Core Commitments

1. Agents **must** trigger the corresponding skill at key nodes; skipping is not allowed.
2. The Spec Store is the **Single Source of Truth** for the entire development process.
3. Every implementation task must be associated with at least one verified spec.
4. After code changes, drift against specs is automatically detected, and unsafe completion is blocked.
5. The workflow is led by superpowers; spec details are handled by the wagui mechanism.

## Document Guide (coding agents should read in order)

| File | Purpose |
|------|---------|
| `00-README.md` | This file: project overview and guide |
| `01-VISION-AND-GOALS.md` | Vision, goals, definition of success, non-goals |
| `02-ARCHITECTURE.md` | Overall architecture, components, data flow, responsibility boundaries |
| `03-CORE-WORKFLOW.md` | Detailed steps and trigger points of the mandatory development pipeline |
| `04-SKILLS-AND-TRIGGERS.md` | Skill list, trigger conditions, mandatory rules |
| `05-SPEC-STORE-INTEGRATION.md` | Spec Store data model, lifecycle, and binding to the workflow |
| `06-AUTOMATION-AND-HOOKS.md` | Full automation mechanisms, SessionStart, mandatory checkpoints |
| `07-DIRECTORY-STRUCTURE.md` | Recommended repo structure and file responsibilities |
| `08-IMPLEMENTATION-PHASES.md` | Phased implementation plan and priorities |
| `09-ACCEPTANCE-CRITERIA.md` | Acceptance criteria for each phase |
| `10-CODING-AGENT-INSTRUCTIONS.md` | Execution instructions and constraints for downstream coding agents |
| `11-REVERSE-PATH.md` | The full reverse path (code → specs) and unknown discipline |
| `12-MULTI-HARNESS.md` | Multi-harness support matrix (pi / Claude Code / Cursor / generic) and limitations |

## License

This project is built on the MIT-licensed superpowers and wagui, with integration and extension. The new project likewise adopts the MIT License.

## Naming

- Project name: `superwagui`
- Recommended skill prefix: `spwg-` (superwagui), or keep the original `wg-` / superpowers skill names and add an integration layer
- Recommended MCP server name: `superwagui`

---

**First instruction for coding agents**: Read all `.md` files in this directory in full before starting any implementation. Do not skip any spec file.