# Herdr Create

Run `/reload`, then `/herdr-create`.

A centered, bordered and padded floating panel contains:

- **Branch:** the new branch name.
- **Pi session: [New] Fork** — **Shift+Tab** toggles the mode without changing the branch text. New is the default each time the panel opens. The toggle also accepts a mouse click in fullscreen mode.
- **Enter** creates and opens; **Escape/Ctrl+C** cancel without creating anything.

## Creation and session policy

Resolves the repository from the calling Herdr workspace, then **fetches origin/main before creating the worktree**, using the same main-base policy as `/mover`. This is a fetch—not a pull/merge into the current checkout—so the source branch, working files, and untracked work stay untouched. A network/fetch error stops creation rather than using a stale ref. If origin is absent or has no main branch, local main is the fallback; if neither exists, nothing is created.

After refresh, uses `herdr worktree create --workspace <calling-workspace> --branch <branch> --base refs/remotes/origin/main --no-focus` (or `refs/heads/main` for that fallback). Herdr owns checkout location, repository grouping and branch validation. It respects repository trust checks and never passes `--trust-repository`.

After Herdr returns the created workspace's checkout and root pane:

- **New:** start Pi normally in that pane with no resume arguments, creating a fresh conversation. Uses Pi's normal default configuration.
- **Fork:** prepare an independent session with a new ID, destination cwd and the current selected conversation branch, then launch Pi with `--session <fork-path>`. Uses Mover's session preparation so unsaved setup-only sessions also work.

Focus changes only after Herdr reports successful agent startup. The original Pi instance remains running, and its source session is never archived or modified.

Requires an idle interactive Pi instance in a Herdr-managed pane, with no queued prompts. Idleness is rechecked after worktree creation and fork preparation. Failures retain created workspaces and staged forks for recovery rather than closing potentially live agents. Inspect retained workspaces before retrying; no automatic retries or force removals are performed. If the branch already exists locally or on origin (checked after the fetch), a random 8-character suffix is appended (`feat/topic` → `feat/topic-a1b2c3d4`) and the notification names the branch actually created.

## Shared implementation and verification

Shares main refresh/base selection with `../pi-mover/mover-main-base.ts`. Imports the shared floating-panel renderer from `../herdfast/herdr-panel.ts` and the session preparation API from `../pi-mover/mover-sessions.ts`. Keep these sibling extensions installed together.

Run `npm test` and `npm run typecheck` with dependencies installed. Tests cover real Pi fork files and source preservation, recorded native Herdr command sequencing, startup/preparation/busy failures, cancellation, toggle defaults, frame rendering, Unicode widths and mouse offsets. They never create live user worktrees or start agents.
