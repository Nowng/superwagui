# 03. Core Workflow (Mandatory Development Pipeline)

This document defines the **single official development process** of superwagui.  
Both the coding agent and the Orchestration layer must follow this process and must not simplify it on their own or skip mandatory nodes.

## 3.1 Process Overview

```
User Request
    │
    ▼
[1] CLARIFYING          ← brainstorming skill (mandatory)
    │
    ▼
[2] DESIGN_REVIEW       ← Human approves the Design Doc
    │
    ▼
[3] SPEC_BINDING        ← Write into / link to the Spec Store (mandatory)
    │
    ▼
[4] PLANNING            ← spwg-plan-with-specs skill (mandatory)
    │                     every task must have spec_ids
    ▼
[5] READY_TO_IMPLEMENT  ← plan approved + all tasks have a verified spec
    │
    ▼
[6] IMPLEMENTING        ← TDD + harness delegation
    │                     during implementation, wg-implement / reverse capabilities may be invoked
    ▼
[7] VERIFYING           ← tests + citation verify + drift check (mandatory)
    │
    ▼
[8] REVIEWING           ← requesting-code-review
    │
    ▼
[9] FINISHING           ← finishing-a-development-branch
    │                     enforce drift / coverage checks again
    ▼
[10] DONE
```

## 3.2 Detailed Specifications for Each Stage

### Stage 1: CLARIFYING

**Trigger conditions**:
- The user makes any request to "build a new feature / change behavior / refactor with behavioral impact".
- Or Orchestration determines that there is currently no approved Design.

**Must execute**:
- Use the brainstorming skill (or the version wrapped by superwagui).
- Produce a brief or complete Design Document (depending on the size of the change).
- Replay the understanding back to the user for confirmation.

**Prohibited**:
- Directly starting to write production code.
- Directly entering PLANNING without a Design.

**Completion criteria**:
- There is a Design Document.
- The user explicitly indicates approval (or fast confirmation for small changes).

**Output**:
- `design.md` (or equivalent content)
- Enter DESIGN_REVIEW → after approval, enter SPEC_BINDING

---

### Stage 2: DESIGN_REVIEW

**Responsibility**: Human (or authorized reviewer)

**Completion criteria**:
- The Design is explicitly approved.

**If rejected**:
- Return to CLARIFYING, revise based on feedback.

---

### Stage 3: SPEC_BINDING (Key Integration Point)

**Purpose**: Convert the Design into traceable, verifiable nodes in the Spec Store.

**Actions that must be executed**:
1. Open or create the corresponding Spec Store.
2. Create or update Spec nodes for the main behaviors / components in the Design.
3. Add citations where possible (for new features, may first mark as `proposed`, and fill in during later implementation).
4. Record the design → spec link relationships.

**Recommended capabilities to invoke**:
- `swg_store_open`
- `swg_spec_upsert`
- `swg_spec_link`
- `swg_scan` when necessary (if there is existing code to reference)

**Review-history semantics (upsert)**:
- Review history is store-owned: `swg_spec_upsert` appends only store-generated review events.
- On update, an incoming `node.review` array is ignored — it cannot rewrite or duplicate history.
- Manual review events are appended through the note interface (`swg_spec_note`).

**Completion criteria**:
- Spec nodes corresponding to this Design exist in the Spec Store, with a stable `spec_id` list available for subsequent tasks to reference.

**Output**:
- `spec_ids[]` (list of spec IDs relevant to this change)
- Enter PLANNING

---

### Stage 4: PLANNING

**Must execute**:
- spwg-plan-with-specs skill.
- Break the work into small tasks.
- **Every task must include a `spec_ids` field** (at least one).

**Task data structure requirements** (minimum):

```yaml
task_id: "T001"
title: "Implement XXX behavior"
files:
  - "src/foo.ts"
spec_ids:
  - "module.behavior.xxx"
verification:
  - "Unit tests pass"
  - "Related citations still valid"
```

**Prohibited**:
- Generating tasks without `spec_ids`.
- Generating tasks that are too large to be verified in a single pass.

**Completion criteria**:
- The Plan is approved by a human (or by rules).
- All tasks have valid `spec_ids`.
- Enter READY_TO_IMPLEMENT.

---

### Stage 5: READY_TO_IMPLEMENT

**Checklist (Gate)**:
- [ ] Design approved
- [ ] Spec nodes created/bound
- [ ] Plan approved
- [ ] Every task has `spec_ids`
- [ ] (recommended) git worktree / new branch created

Only after all pass is entering IMPLEMENTING allowed.

---

### Stage 6: IMPLEMENTING

**Must follow**:
- Use the test-driven-development skill (RED → GREEN → REFACTOR).
- Prefer harness delegation for independent, parallelizable tasks.
- During implementation, refer to the content and citations of the corresponding specs.

**Allowed wagui capabilities**:
- `swg_spec_get` / `swg_spec_query` to query specs
- `wg-implement` related skills (if integrated)
- reverse capabilities when necessary to align with existing behavior

**Recommended checks during the process**:
- After finishing a task, optionally run related citation verification.
- After major changes, a drift check may be run early.

**Completion criteria**:
- All tasks in the Plan completed.
- Tests pass.
- Enter VERIFYING.

---

### Stage 7: VERIFYING (Mandatory)

**Must execute**:
1. Run the full test suite (or the tests relevant to this change).
2. Perform citation verification on the relevant specs.
3. Perform drift detection.
4. (recommended) Run coverage checks, confirming that important facts are all covered by specs.

**Failure handling**:
- If citations are invalid or drift exists → must not enter FINISHING.
- Must first fix the code or update the spec (and leave an audit record), or have a human explicitly override.

**Completion criteria**:
- Tests pass.
- citation and drift checks pass (or a recorded legitimate override).
- Enter REVIEWING.

---

### Stage 8: REVIEWING

**Must execute**:
- requesting-code-review skill (against the plan and specs).

**Completion criteria**:
- Critical issues resolved or explicitly accepted.
- Enter FINISHING.

---

### Stage 9: FINISHING

**Must execute**:
- finishing-a-development-branch skill.
- Run drift detection **again** (and necessary citation checks).
- Confirm tests still pass.

**Gate**:
- If the final drift check fails → block completion, return to VERIFYING or IMPLEMENTING.

**Completion criteria**:
- The chosen merge / open PR / keep branch etc. action completed.
- State enters DONE.

---

### Stage 10: DONE

- Record the spec_ids, plan, and final drift result of this change.
- The session may return to IDLE, waiting for the next request.

## 3.3 Small-Change Fast Path (removed in v1.1)

The fast path was removed in v1.1 (WS0): there is no shortcut command, skill,
or context field for skipping pipeline stages. Every change goes through the
normal flow; very small changes still run the final tests and (if there are
related specs) drift/citation checks like everything else. Historical records
of the former `sw fastpath` command live in docs/superwagui/plans/ and docs/specs/08.

## 3.4 Error and Rollback Rules

- Any stage failure should return to the nearest reasonable previous state, rather than jumping directly to DONE.
- Humans may forcibly override certain gates, but must write an audit record (who, when, why).
- The agent must not declare on its own that "this time we don't need to run drift".

## 3.5 Hard Constraints for the Coding Agent

1. When seeing a new user request, first determine the current pipeline state, then decide the next step.
2. Without passing the SPEC_BINDING and PLANNING gates, writing large amounts of production code is prohibited.
3. During implementation, must be able to point out "which spec_ids the task I am currently doing corresponds to".
4. Before finishing, must proactively perform the mandatory checks of VERIFYING and FINISHING.
