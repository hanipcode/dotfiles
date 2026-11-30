---
name: orchestrator-merge-worktree
description: "Merge a completed frontend or backend phase from a Herdr worktree into main. Use when a phase worker reports DONE, the user wants to review a phase against main, the user approves a phase, or another phase must rebase after main advances. Rebase before review and merge only after explicit approval. Requires HERDR_ENV=1."
metadata:
  version: "0.2.0"
---

# Orchestrator merge worktree

A **phase** is one reviewable frontend or backend outcome. A worker `DONE` report starts the phase gate;
it does not complete or merge the phase.

The user reviews every phase from its worktree with `diffdash diff main`. Treat approval as applying to
one exact pair of local `main` and phase-head SHAs.

Load `herdr-agent-orchestrator` for worker and worktree rules. Load
`resolving-merge-conflicts` if any rebase conflict occurs.

## 1. Establish The Gate

Identify the worker, phase branch, linked worktree, current local `main` SHA, phase head SHA, and the
verification commands from its brief. Confirm:

- the worker is idle;
- every exit criterion and required behavior in the phase brief is implemented;
- the phase worktree is clean, including no staged or untracked files;
- every phase change is committed and the phase head differs from `main`;
- the main worktree has no tracked or untracked change that the merge could overwrite;
- the branch is not already merged into `main`.

Verify cleanliness with a status form that includes untracked files:

```bash
git -C <phase-worktree> status --porcelain=v1 --untracked-files=all
```

A report describing a proposal, partial scope, focused subset, dirty worktree, untracked implementation,
or no commit is not `DONE`, even when its reported checks pass. Return the exact missing exit criteria to
the worker and keep the phase in implementation. Do not present a partial worktree for user review.

Preserve user-owned main-worktree changes. If they prevent a safe merge, report the exact paths and
wait for the user; never stash, reset, clean, or revert them.

**Complete when:** the complete assigned scope, two distinct SHAs, clean worktrees, branch, checks, and
merge safety are known.

## 2. Rebase Before Review

Rebase the phase branch onto the current local `main` in its linked worktree:

```bash
git -C <phase-worktree> rebase main
```

The orchestrator may complete a conflict-free rebase. If conflicts occur, stop changing files and
route the in-progress rebase to that phase's worker with the original intent of both sides. The worker
resolves every conflict, continues the rebase non-interactively, reruns the affected checks, commits
the resulting branch state, and reports back. Never abort the rebase or resolve a worker-owned source
conflict in the orchestrator's session.

After rebase, confirm the worktree is clean and `main` is an ancestor of the phase head:

```bash
git -C <phase-worktree> status --short
git -C <phase-worktree> merge-base --is-ancestor main HEAD
```

**Complete when:** the clean phase branch is based directly on the current local `main`.

## 3. Verify The Rebased Phase

Rerun the phase's affected-package typechecks and focused tests from the rebased worktree. Regenerate a
shared lockfile only when the rebase combined dependency changes and the repository requires it; that
work belongs to the phase worker, followed by another commit and verification.

Follow repository gates for heavier checks. A phase does not gain permission for lint, build, broad
tests, integration checks, deployment, or live verification merely because it is ready to merge.

**Complete when:** every authorized focused check passes, or the exact known unrelated failure is
recorded and no phase-owned failure remains.

## 4. Present The Main Diff

Confirm the full committed scope matches the phase brief before asking the user to review. Give the user
the rebased phase coordinates and review evidence:

```bash
git -C <phase-worktree> diff --stat main...HEAD
git -C <phase-worktree> diff --check main...HEAD
herdr workspace focus <phase-workspace-id>
```

State the branch, rebased head SHA, current main SHA, changed scope, passing checks, and residual risks.
Tell the user the phase is **ready for review**, not merged, and instruct them to run this from the phase
worktree:

```bash
diffdash diff main
```

Wait for explicit approval such as “merge”, “approved”, or an equally clear instruction for the
presented `main` SHA and phase-head SHA. Silence, a worker `DONE`, review of a dirty worktree, or approval
of a different phase is not merge approval.

**Complete when:** the user has reviewed `diffdash diff main` from the clean phase worktree and explicitly
approved the presented SHA pair for merge.

## 5. Revalidate Approval

Immediately before merging, compare local `main` and phase head with the SHAs presented for review.

- If neither changed, continue.
- If the phase head changed, rerun the gate and ask the user to review `diffdash diff main` again.
- If `main` advanced, rebase the phase onto the new `main`, rerun focused verification, rerun the gate,
  and ask the user to review `diffdash diff main` again.

Approval never carries across a changed SHA, including a mechanically identical rebase. Pinning approval
to both SHAs makes the reviewed input unambiguous.

**Complete when:** approval applies to a verified phase based on the current local `main`.

## 6. Fast-Forward Main

Merge from the main worktree with a linear fast-forward:

```bash
git -C <main-worktree> merge --ff-only <phase-branch>
```

Do not create an integration merge commit. If fast-forward fails, `main` moved or the rebase invariant
is false; return to revalidation rather than forcing the merge.

Confirm the phase head is now contained in `main`, the main worktree has only changes that existed
before the merge, and record the new main SHA:

```bash
git -C <main-worktree> merge-base --is-ancestor <approved-phase-sha> main
git -C <main-worktree> rev-parse main
git -C <main-worktree> status --short
```

Report the merged phase, approved phase SHA, and new main SHA. Push only when the user separately asks
or the active workflow explicitly requires it.

**Complete when:** local `main` contains the approved phase and the user has the resulting SHA.

## 7. Start The Next Phase From Main

Treat the merge as a phase boundary:

- every sibling worktree must rebase onto the newly advanced `main` before its own review;
- sibling phase branches never merge into each other and are not periodically synchronized;
- new phase work starts on a fresh branch/worktree based on the new `main`;
- do not continue accumulating the next phase on the merged phase branch;
- remove a completed worktree only after its merge is confirmed and it is no longer needed for review.

**Complete when:** no active or newly spawned phase assumes the pre-merge main base.
