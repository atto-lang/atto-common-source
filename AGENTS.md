# Repository AI agent instructions

**Atto agent references** · [atto-root-prompt.md](https://gist.github.com/ORESoftware/5651b3aa82d77a4c41c7842771c267d0) · [atto-lang.md](https://gist.github.com/ORESoftware/cc7f76c0b74192c8101853693ad08cf5)


<!-- org-merge-review-policy:begin -->
> **Agent/PR governance:** Follow the current [atto-lang canonical AGENTS.md](https://github.com/atto-lang/.github/blob/main/AGENTS.md) and GitHub-enforced protections; the central policy governs review slots, Ready-cycle boundaries, draft promotion, hold labels, overlap audits and evidence freshness. Do not use copied historical reviewer counts or time windows to override it. Independently verify the effective policy, exact current head, review provenance, lifecycle events, material CI and applicable security controls before any promotion or merge. Preserve local project-specific obligations and reconcile mapped legacy Oreslang work before duplication. Fail closed on ambiguity; never bypass protections, falsify reviews or manipulate draft state. Follow the [canonical zero-step CI recovery runbook](https://github.com/atto-lang/.github/blob/main/governance/ci-zero-step-recovery.md) and require separately authenticated authorization for any private source export.
<!-- org-merge-review-policy:end -->


## AOT and zero-GC review checklist

Follow [the shared review checklist](docs/AOT_ZERO_GC_CONTROLLED_DYNAMISM_V1.md) and [current AttoSpec chapter 24](https://github.com/atto-lang/atto-spec/blob/main/spec/24-aot-zero-gc-controlled-dynamism.md). Distinguish guest from host AOT, and guest from process GC. Require exact-head positive and negative guest evidence before claiming implementation parity. Preserve the governance block above and backend ownership of integration, target-specific implementations, and adapters. Maintain portable implementations shared by compiler repositories under `stdlib/` and follow the [source pinning contract](docs/SHARED_STDLIB.md) and the [sharing plan](docs/STDLIB_SHARING_PLAN_V1.md): portable Atto library code goes here, not into a compiler repository.

## Naming the commit that introduced a bug

When a commit fixes a bug and you know which earlier commit introduced it, add this line to the commit message, in the same block as the other trailers:

```text
Fixes: <commit id, at least 12 characters>
```

- Name the commit that made the faulty change, not the merge that landed it. Use one line per commit if there are several.
- Check it first, for example with `git blame`, `git log -S` or `git bisect`. **Leave the line out if you are guessing**: a wrong commit is worse than none.
- Skip it for typos, formatting and comments. Issue numbers and links do not belong on this line.
- Keep the line when squashing or rebasing.

`atto-index hist labels` collects these lines, and `atto-index hist eval` uses them to measure how well `hist suspects` finds the commit behind a bug.

## AI authorship and model provenance

Follow the [canonical AttoLang policy](https://github.com/atto-lang/.github/blob/main/AGENTS.md#ai-authorship-and-model-provenance) on every AI-created or AI-assisted change.

- End each AI-assisted commit message with a blank line and these Git trailers, one per line. Replace placeholders with runtime-reported values. Use `unknown` for unavailable fields. Never infer a model from an account, tool, writing style or requested alias.

```text
AI-Participation: <assisted|generated>
AI-Assisted: true
AI-Provider: <provider>
AI-Model: <exact-model-id>
AI-Agent: <agent-or-harness>
AI-Role: <contribution>
AI-Attribution: self-reported
```

- Use `generated` for agent-authored changes and `assisted` for human-authored changes with material AI help. Human-only work may declare `none` without model fields. Missing evidence means unknown. Prefer trusted launcher or provider records to self-identification.
- In every PR you open or update, maintain an **AI provenance** section listing each contributor's provider, model, agent, role and evidence level. Distinguish who opened the PR from who wrote, tested, reviewed or integrated the change. Include a JSON object between `<!-- ai-provenance:start -->` and `<!-- ai-provenance:end -->` with `schema_version: 1`, `participation` and an `agents` array of provider, model, agent, role and attribution records. Include subagents. Identify your model in AI reviews separately.
- Apply the corresponding lowercase PR labels `ai:<participation>`, `ai-provider:<provider>`, `model:<model>`, `agent:<agent>`, `ai-role:<role>` and `provenance:self-reported`. Use `authorship:multi-model` for multiple contributing models. Never use review or approval labels for authorship. Preserve other contributors' labels and all governance holds. If labels are unavailable or unauthorized, record the missing labels in the PR and report the gap.
- Preserve attribution through amendments, rebases, cherry-picks, conflict resolution and squash merges. Retain each contributor's role and add your own. Never claim verified identity without independent evidence. Keep human Git identities intact and omit secrets, private prompts and sensitive identifiers. Attribution never substitutes for tests or approvals.
