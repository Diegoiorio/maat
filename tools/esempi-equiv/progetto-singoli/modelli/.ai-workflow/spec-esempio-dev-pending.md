# Example: DEV pending, without --no-dev (row 12d: the promotion with the DEV verification)

## Context
Signed DEV_PENDING by finalize.sh --no-dev: every local evidence, the DEV item missing.

## Functional requirements
1. FR1 — a() returns 20.

## Implementation plan
Plan status: APPROVED
Test level: std
Risk surfaces: none
Approved basis: {{basis}}

### Steps
1. Change `src/a.py`.

### Plan review changelog
- round 1: ok

## Implementation review
Review status: APPROVED
Feature status: DEV_PENDING
Finalize: DEV_PENDING — snapshot {{finalize}} — signed · dev: dev:FR1 · 2026-01-01T12:00:00Z
Reviewed snapshot: {{snapshot:2}}
Reviewed contract: spec {{basis-spec}} · plan {{basis-plan}}
Verification: PARTIAL (finalize.sh: signed — DEV pendente: dev:FR1)
Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1

<details><summary>Manifest (1 paths)</summary>

Scope:
src/a.py

Excluded:
src/b.py

</details>
