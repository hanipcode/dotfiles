import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { prepareMoverSession } from "../pi-mover/mover-sessions.ts";
import { HerdrCreateForm, type HerdrCreateSelection } from "./herdr-create-form.ts";
import { HerdrCreateWorktree, HerdrCreateFailure, type HerdrCreateSession } from "./herdr-create-worktree.ts";

/** Register /herdr-create; loading the extension never creates layout, checkouts, or agents. */
export default function herdrCreateExtension(pi: ExtensionAPI): void {
  const enabled = process.env.HERDR_ENV === "1";
  const workspaceId = process.env.HERDR_WORKSPACE_ID;
  const worktree = new HerdrCreateWorktree(
    { run: (command, args, cwd) => pi.exec(command, args, { cwd }) },
    () => `create-${randomUUID().slice(0, 8)}`,
  );
  pi.registerCommand("herdr-create", {
    description: "Create a Herdr worktree with a new or forked Pi session",
    handler: async (_args, ctx) => {
      if (!enabled || !workspaceId) { ctx.ui.notify("Herdr Create requires a Herdr-managed pane and workspace.", "warning"); return; }
      if (ctx.mode !== "tui") { ctx.ui.notify("Herdr Create requires interactive mode.", "warning"); return; }
      const isIdle = () => ctx.isIdle() && !ctx.hasPendingMessages();
      if (!isIdle()) { ctx.ui.notify("Herdr Create: finish or interrupt the current turn and clear queued prompts first.", "warning"); return; }
      const selection = await ctx.ui.custom<HerdrCreateSelection | undefined>((tui, theme, _keys, done) =>
        new HerdrCreateForm(theme, done, () => tui.requestRender()),
        { overlay: true, overlayOptions: { anchor: "center", width: "80%", maxHeight: "85%" } },
      );
      if (!selection) return;
      let session: HerdrCreateSession = { kind: "new" };
      if (selection.sessionMode === "fork") {
        const source = ctx.sessionManager.getSessionFile();
        if (!source) { ctx.ui.notify("Herdr Create: forking requires a persistent Pi session. Choose New instead.", "warning"); return; }
        session = { kind: "fork", prepare: async targetCwd => {
          const prepared = await prepareMoverSession({ source, targetCwd, leafId: ctx.sessionManager.getLeafId(), mode: "fork", currentSession: ctx.sessionManager });
          return prepared.ok
            ? { ok: true, value: prepared.value.path }
            : { ok: false, error: new HerdrCreateFailure(`Unable to fork the current session: ${prepared.error.message}`) };
        } };
      }
      ctx.ui.setStatus("herdr-create", `Refreshing origin/main and creating ${selection.branch} with a ${selection.sessionMode} Pi session…`);
      try {
        const result = await worktree.create({ cwd: ctx.cwd, workspaceId, branch: selection.branch, session, isIdle });
        ctx.ui.notify(result.ok ? `Opened ${result.value.branch}${result.value.branch === selection.branch ? "" : ` (${selection.branch} already exists)`} in Herdr workspace ${result.value.workspaceId}. This Pi session remains here.` : result.error.message, result.ok ? "info" : "error");
      } finally { ctx.ui.setStatus("herdr-create", undefined); }
    },
  });
}
