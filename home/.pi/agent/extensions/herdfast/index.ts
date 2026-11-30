import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HerdfastPicker, type HerdfastPickerAction } from "./herdfast-picker.ts";
import { HerdfastWorktrees } from "./herdfast-worktrees.ts";

/** Register /hf for open-worktree focus and explicitly confirmed non-force removal. */
export default function herdfastExtension(pi: ExtensionAPI): void {
  const enabled = process.env.HERDR_ENV === "1";
  const workspaceId = process.env.HERDR_WORKSPACE_ID;
  const worktrees = new HerdfastWorktrees(
    { run: (args, cwd) => pi.exec("herdr", args, { cwd }) },
    join(homedir(), ".pi", "agent", "herdfast", "visits"),
    () => Date.now(),
  );
  pi.registerCommand("hf", {
    description: "Herdr focus: search open worktrees by recency; Ctrl+D to confirm deletion",
    handler: async (_args, ctx) => {
      if (!enabled || !workspaceId) { ctx.ui.notify("Herdfast requires a Herdr-managed pane and workspace.", "warning"); return; }
      if (ctx.mode !== "tui") { ctx.ui.notify("Herdfast requires interactive mode.", "warning"); return; }
      while (true) {
        const inventory = await worktrees.list(ctx.cwd, workspaceId);
        if (!inventory.ok) { ctx.ui.notify(inventory.error.message, "error"); return; }
        if (!inventory.value.worktrees.length) { ctx.ui.notify("Herdfast: no open worktrees in this workspace's repository.", "info"); return; }
        const action = await ctx.ui.custom<HerdfastPickerAction>((tui, theme, _keys, done) =>
          new HerdfastPicker(inventory.value, theme, done, () => tui.requestRender(), Math.max(1, Math.min(8, Math.floor(tui.terminal.rows * 0.85) - 7))),
          { overlay: true, overlayOptions: { anchor: "center", width: "90%", maxHeight: "85%" } },
        );
        if (action.kind === "close") return;
        if (action.kind === "delete") {
          if (action.tree.current || !action.tree.linked) {
            ctx.ui.notify("Herdfast: cannot delete the current workspace or the primary checkout.", "warning");
            continue;
          }
          const confirmed = await ctx.ui.confirm("Delete Git worktree and Herdr workspace?", `${action.tree.path}\nWorkspace ${action.tree.workspaceId}: all its tabs, panes, and running agents will close.\nOnly a clean, unlocked worktree can be removed. The branch is kept. No --force.`);
          if (!confirmed) continue;
          const removed = await worktrees.remove(ctx.cwd, workspaceId, action.tree);
          ctx.ui.notify(removed.ok ? `Removed ${action.tree.path} and its Herdr workspace; branch kept.` : removed.error.message, removed.ok ? "info" : "error");
          continue;
        }
        const focused = await worktrees.focus(ctx.cwd, workspaceId, action.tree);
        if (!focused.ok) ctx.ui.notify(focused.error.message, "error");
        return;
      }
    },
  });
}
