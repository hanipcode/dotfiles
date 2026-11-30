# Herdfast — Herdr Focus

Run `/reload`, then `/hf`.

The picker matches Mover’s centered compact modal: square border, search input at the top, path-first rows with right-aligned recency, and key hints at the bottom. Long paths retain the checkout name when space is limited. Mouse coordinates account for the frame.

Search the **open worktrees in the calling Herdr workspace's repository group**, including the primary checkout when it has an open workspace. The current workspace is marked **(active)**. Selecting a row focuses its Herdr workspace; it never moves/forks the Pi conversation, creates a checkout, or starts/replaces an agent.

- Type to search by branch, label, checkout path, or workspace ID (case-insensitive substring).
- Up/Down select; Enter focuses; **Ctrl+D** requests deletion of the selected worktree; Escape/Ctrl+C cancel. Plain `d` remains search text. Mouse selection is supported in fullscreen mode.
- Lists are always ordered by recorded recency, including while searching. Equal/unvisited entries use path order.
- Herdr's CLI does not expose global focus timestamps. Recency records the caller whenever `/hf` is opened, and the target after successful focus. Visits through unrelated sidebar/CLI navigation are not tracked automatically.
- History is shared across Pi instances in append-only repository-scoped JSONL files under `~/.pi/agent/herdfast/visits/`. Checkout paths, rather than workspace IDs, preserve history when workspaces reopen.
- A target is rechecked before focus; closed targets return an error, never reopen automatically.
- Requires interactive Pi inside Herdr with `HERDR_ENV=1` and `HERDR_WORKSPACE_ID`.

Use `/mover` instead to open unopened worktrees or create new Git checkouts and start a session there.

## Confirmed deletion

Ctrl+D opens a confirmation warning that **all tabs, panes, and running agents in the selected workspace will close**. Cancelling returns to the picker without deleting anything. After removal (or a refusal), the picker reloads its inventory.

The current workspace, a checkout used by the calling process, and the primary checkout cannot be deleted. The target is revalidated after confirmation. Deletion uses `herdr worktree remove --workspace <target>` with **no `--force`**: Herdr runs Git removal first and closes the workspace only on success. Git refuses dirty/untracked or locked checkouts, and the local branch is retained.

## Verification

`npm test` and `npm run typecheck` with dependencies installed. Tests use recording CLI responses, real temporary Git repositories and history files, and the actual Pi TUI picker components. Removal tests mirror the native Git-before-workspace-close sequence and cover clean removal, branch retention, dirty/locked refusal, stale targets, and current-checkout guards. No live user workspaces are focused or deleted during tests.
