# 02. Architecture

## 2.1 High-Level Architecture Diagram (Text Version)

```
User Request
     │
     ▼
┌─────────────────────────────────────────────────────────────┐
│                    Orchestration Layer                       │
│  (superwagui core – mandatory flow, triggers, gates, state machine) │
└────────────┬───────────────────────────────┬────────────────┘
             │                               │
             ▼                               ▼
┌────────────────────────┐       ┌────────────────────────────┐
│   Process Skills       │       │   Spec & Verification      │
│   (from superpowers)   │       │   (from wagui)             │
│                        │       │                            │
│ - brainstorming        │       │ - Spec Store (SQLite+MD)   │
│ - spwg-plan-with-specs   │       │ - tree-sitter extraction   │
│ - TDD                  │       │ - citation verification    │
│ - harness delegation   │       │ - drift detection          │
│ - code-review          │       │ - coverage                 │
│ - git-worktrees        │       │ - MCP tools (swg_*)         │
│ - finishing-branch     │       │ - review queue             │
└────────────────────────┘       └────────────────────────────┘
             │                               │
             └───────────────┬───────────────┘
                             ▼
                    Coding Agent Runtime
                 (Claude Code / pi / etc.)
```

## 2.2 Responsibility Boundaries of the Three Components

### A. Orchestration Layer (newly written core)
**Responsibilities**:
- Define and enforce the overall pipeline state machine.
- Decide "which skill / which MCP tool should run now".
- Set gates at key nodes (must not enter the next stage without passing).
- Maintain session-level development state (current stage, approved design, current plan, associated spec ids).
- Provide unified diagnostics and error reporting.

**Not responsible for**:
- Actually parsing source code (delegated to wagui).
- Writing specific TDD or review prompt details (reuse superpowers).

### B. Process Skills (mainly from superpowers)
**Responsibilities**:
- Clarify requirements (brainstorming)
- Produce an executable plan
- Enforce TDD
- Subagent execution and review
- git worktree management
- branch finishing workflow

**Integration approach**:
- Use as much as possible via "wrapping + strengthened trigger conditions", rather than substantially rewriting the original skill content.
- Insert interaction points with the Spec Store at skill start/end.

### C. Spec & Verification Layer (mainly from wagui)
**Responsibilities**:
- Storage, querying, and lifecycle management of Specs
- Extract facts from code and generate citations
- Verify citations and detect drift
- Provide MCP tools for the agent to call
- Review queue and audit

**Integration approach**:
- The Spec Store is elevated to the authoritative data source of the whole process.
- Every important task must be traceable back to a node id in the Spec Store.

## 2.3 Data Flow (Core Paths)

### Path 1: New Feature Development (Forward SDD)

1. User submits requirements
2. Orchestration triggers brainstorming
3. Produce a Design Document (human approval)
4. Orchestration invokes wagui capabilities, converting the Design into / linking to Spec Store nodes
5. spwg-plan-with-specs generates tasks; each task must carry `spec_ids[]`
6. Enter implementation: TDD + reverse/implement skill as needed
7. Run citation verify / drift check during or after implementation
8. code review
9. Enforce drift + coverage checks again before finishing branch
10. Merge / completion only allowed after passing

### Path 2: Reverse of Existing Code (Reverse SDD)

1. Specify the codebase / module
2. Use wagui's scan / reverse capabilities to extract facts and specs
3. Enter the review queue (manual or automatic confirmation)
4. Confirmed specs become the foundation for subsequent development
5. All later modifications follow Path 1's mandatory process

## 2.4 State Machine (Pipeline States)

Recommended main states (must be maintained by Orchestration):

```
IDLE
  → CLARIFYING          (brainstorming)
  → DESIGN_REVIEW       (waiting for human design approval)
  → SPEC_BINDING        (bind/write the design into the Spec Store)
  → PLANNING            (spwg-plan-with-specs)
  → READY_TO_IMPLEMENT  (plan approved, and all tasks have spec_ids)
  → IMPLEMENTING        (TDD + subagent)
  → VERIFYING           (citation / drift / tests)
  → REVIEWING           (code review)
  → FINISHING           (finishing-a-development-branch)
  → DONE
```

Any attempt to jump from the wrong state to the next state should be rejected by Orchestration, which should indicate the correct next step.

## 2.5 Relationship with Existing Projects

- **superpowers**: The main source of Process Skills. Introduced via vendoring (Phase 2.5 decision, see 07 §7.2): 15 skills copied into `packages/skills/` (9 superpowers-derived skills remain after v1.1 pruning, plus 6 `spwg-*` pipeline skills added by superwagui), with triggers and gates added by the integration layer.
- **wagui**: The main source of the Spec Store, MCP tools, extraction, and drift. Also vendoring: core → `packages/spec-core/`, mcp → `packages/spec-mcp/` (tools renamed `wg_*` → `swg_*`).
- **superwagui**: The new project for orchestration + integration + strengthened automation, not a simple fork.

## 2.6 Technology Selection Recommendations (Initial)

- Language: TypeScript (consistent with wagui, convenient for integrating MCP and packages)
- Package management: pnpm workspace (following the wagui style)
- Spec storage: follow wagui's SQLite + Markdown
- Agent integration priority:
  1. pi (already supported by wagui)
  2. Claude Code (strongest superpowers ecosystem)
- Skill format: support both superpowers-style SKILL.md and pi skills

## 2.7 Key Design Decisions (must be followed)

1. The Spec Store is not an optional plugin, but a required component of the pipeline.
2. Tasks without `spec_ids` must not enter the IMPLEMENTING state.
3. When a drift check fails, FINISHING is blocked by default, unless a human explicitly overrides and leaves a record.
4. The Orchestration layer must be able to answer "which state we are in now, and why we cannot enter the next stage".
