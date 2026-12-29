# 10. Coding Agent Instructions

This document is the execution manual for the **downstream coding agent** (possibly a smaller model).  
Please follow it strictly.

## 10.1 Before starting any work

1. **Read completely** all markdown files numbered `00`–`12` in the `docs/specs/` directory (or after extracting this zip).
2. Confirm that you understand:
   - The final goal is a fully automated superpowers + wagui integration pipeline
   - The Spec Store is the single source of truth
   - Mandatory gates cannot be casually disabled
3. Check the current implementation progress (root README or progress file), and only work on the **next incomplete Phase**.

## 10.2 Working method

- Implement only one Phase at a time.
- Write tests first (or a minimal verifiable method), then write the implementation.
- Keep changes small and reviewable.
- Commit at each completed runnable milestone (if in a git environment).

## 10.3 Absolutely prohibited

1. **Prohibited** from skipping the implementation of mandatory gates (e.g., allowing tasks without `spec_ids` to enter implementation).
2. **Prohibited** from starting large-scale refactoring without having read the specs completely.
3. **Prohibited** from writing core state machine logic only in prompt strings without making it testable code.
4. **Prohibited** from claiming a Phase is complete without checking against `09-ACCEPTANCE-CRITERIA.md`.
5. **Prohibited** from introducing dependency licenses incompatible with MIT.

## 10.4 When specs are unclear or contradictory

1. Record the issue in `docs/specs/` or an issue.
2. Propose what you consider a reasonable interpretation and suggested changes.
3. Before getting confirmation, choose the **stricter** interpretation (leaning toward enforcement, leaning toward verifiability).

## 10.5 Relationship with upstream projects

- superpowers: https://github.com/obra/superpowers
- wagui: https://github.com/Nowng/wagui

Prefer **integration and wrapping** over copying the whole thing and making major changes.  
If you must modify upstream skill content, note the differences and reasons in the documentation.

## 10.6 Suggested first implementation task (Phase 0)

1. Create the repo skeleton (pnpm workspace + TypeScript).
2. Create empty `packages/orchestration`, `packages/skills`, `packages/core`.
3. Add LICENSE and root README.
4. Copy this spec document to `docs/specs/`.
5. Write down the chosen integration strategy. (Superseded: the project adopted **Option B vendoring** — wagui core → `packages/spec-core`, wagui mcp → `packages/spec-mcp`, skills → `packages/skills/`; see `07-DIRECTORY-STRUCTURE.md` §7.2. The dependency/submodule suggestion below is kept only as the original Phase 0 proposal.)
6. Check against the Phase 0 acceptance checklist, and only proceed to Phase 1 after everything is checked.

## 10.7 Output and reporting format

When completing a Phase, report in the following format:

```
## Phase X Completion Report

### What was done
- ...

### Acceptance check
- [x] Item 1
- [x] Item 2
- ...

### Known limitations
- ...

### Next steps
- The first task of Phase X+1 is...
```

## 10.8 What success looks like (reminder)

When the whole system is complete, the user should experience:

1. After stating requirements, the agent automatically enters clarification and design instead of writing code directly.
2. After Design approval, specs are created and `spec_ids` are generated.
3. Every task in the Plan is bound to specs.
4. Implementation follows TDD.
5. Before finishing, citation + drift checks run automatically, and failures block.
6. The whole process requires almost no repeated user reminders like "you should use such-and-such skill".

Always use this final vision as the direction for decisions.