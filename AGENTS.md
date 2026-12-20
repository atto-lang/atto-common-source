# Repository AI agent instructions

<!-- org-merge-review-policy:begin -->
> **Agent/PR governance:** Follow the current [atto-lang canonical AGENTS.md](https://github.com/atto-lang/.github/blob/main/AGENTS.md) and GitHub-enforced protections; the central policy governs review slots, Ready-cycle boundaries, draft promotion, hold labels, overlap audits and evidence freshness. Do not use copied historical reviewer counts or time windows to override it. Independently verify the effective policy, exact current head, review provenance, lifecycle events, material CI and applicable security controls before any promotion or merge. Preserve local project-specific obligations and reconcile mapped legacy Oreslang work before duplication. Fail closed on ambiguity; never bypass protections, falsify reviews or manipulate draft state. Follow the [canonical zero-step CI recovery runbook](https://github.com/atto-lang/.github/blob/main/governance/ci-zero-step-recovery.md) and require separately authenticated authorization for any private source export.
<!-- org-merge-review-policy:end -->


## AOT and zero-GC review checklist

Follow [the shared review checklist](docs/AOT_ZERO_GC_CONTROLLED_DYNAMISM_V1.md) and [current AttoSpec chapter 24](https://github.com/atto-lang/atto-spec/blob/main/spec/24-aot-zero-gc-controlled-dynamism.md). Distinguish guest from host AOT, and guest from process GC. Require exact-head positive and negative guest evidence before claiming implementation parity. Preserve the governance block above and backend ownership of integration, target-specific implementations, and adapters. Maintain portable implementations shared by compiler repositories under `stdlib/` and follow the [source pinning contract](docs/SHARED_STDLIB.md) and the [sharing plan](docs/STDLIB_SHARING_PLAN_V1.md): portable Atto library code goes here, not into a compiler repository.
