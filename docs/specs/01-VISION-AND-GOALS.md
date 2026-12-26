# 01. Vision and Goals

## 1.1 Vision (Vision)

Build an AI software development system that is **mandatory-enforced, spec-faithful, and auditable**.  
Agents are no longer tools that "only use the correct process when reminded," but are **forcibly guided** by the system through the complete spec-driven development loop.

The end-user experience should be close to:

> I tell the agent what I want to do → the agent automatically goes through the entire process (clarify → spec → plan → TDD implementation → verify → review → finish), and I barely need to manually remind it to use a skill or run a drift check along the way.

## 1.2 Core Goals (Goals)

### G1. Process Enforcement (Process Enforcement)
- At key nodes, the agent **must** execute the designated skill; it cannot jump straight to writing code.
- Achieved via SessionStart hook, skill-priority check, and explicit gates.

### G2. Spec Fidelity (Spec Fidelity)
- All important behaviors have a corresponding spec, and specs carry verifiable citations (source location + digest).
- Drift is automatically detected after code changes.
- The alignment state between spec and code is visible, queryable, and able to block completion.

### G3. Single Source of Truth (Single Source of Truth)
- The Spec Store is the authoritative source for specs during development.
- Plans, tasks, and review results should all be linkable back to nodes in the Spec Store.

### G4. High Automation (High Automation)
- Reduce the number of times "a human reminds the agent to use a certain tool."
- Automatically trigger necessary checks at nodes such as design completion, task start, during implementation, and branch end.

### G5. Composable and Extensible
- Preserve the existing skills and MCP tools capabilities of superpowers and wagui.
- The new system connects both sides via an orchestration layer, rather than rewriting everything.

## 1.3 Definition of Success (Definition of Success)

A successful superwagui implementation should exhibit the following observable outcomes:

1. After the user says "help me build an XXX feature," the agent first enters brainstorming / spec clarification, instead of writing code directly.
2. After the design is approved, the system automatically or semi-automatically creates corresponding nodes in the Spec Store.
3. Every implementation task is associated with at least one verified spec.
4. The implementation process enforces TDD (red → green → refactor).
5. Before wrapping up a branch or merging, the system automatically runs drift detection and the necessary coverage/citation checks.
6. If drift exists or citations are invalid, the agent cannot claim "done"; it must first handle it or explicitly record an exception.
7. Key decisions throughout the process have an audit trail.

## 1.4 Non-Goals (Non-Goals)

- Not pursuing support for every coding harness in the world (initially targeting 1–2 major ones is enough).
- Not requiring a complete fork of the original superpowers or wagui repos with all history rewritten.
- Not pursuing a perfect one-shot UI / web interface (CLI + MCP + skill-first).
- Not replacing human final decision-making (design approval and major architecture choices still require human confirmation).

## 1.5 Design Principles

1. **Enforcement over suggestion**: Use gates and hooks for key process steps, rather than "reminding the agent to remember to do it."
2. **Specs over implementation**: A task without an associated verified spec should not enter the implementation phase.
3. **Verifiability over describability**: Specs must be traceable back to source code locations and content digests.
4. **Minimal necessary state**: Only put information that truly needs to persist across sessions into the Spec Store.
5. **Failures must be obvious**: When a check fails, block clearly and provide an actionable next step.

## 1.6 Target Users

- Developers already using AI coding agents (Claude Code, pi, Cursor, etc.).
- People who need to work with existing large codebases while wanting disciplined feature development.
- Teams or individuals who want to reduce "the agent writing random code, specs and code drifting apart."