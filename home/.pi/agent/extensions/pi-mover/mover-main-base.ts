import { MoverFailure, type MoverResult } from "./mover-domain.ts";
import type { MoverCommands } from "./mover-worktrees.ts";

/** Fetch origin/main before choosing a new worktree base; never pull, merge, or switch the current branch. */
export async function refreshMoverMainBase(commands: MoverCommands, cwd: string): Promise<MoverResult<"refs/remotes/origin/main" | "refs/heads/main">> {
  try {
    const remote = await commands.run("git", ["remote", "get-url", "origin"], cwd);
    if (remote.code === 0) {
      const advertised = await commands.run("git", ["ls-remote", "--exit-code", "--heads", "origin", "refs/heads/main"], cwd);
      if (advertised.code === 0) {
        // Explicit mapping also works when the clone has no standard origin fetch refspec.
        const fetched = await commands.run("git", ["fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"], cwd);
        if (fetched.code !== 0) return mainRefreshFailure(fetched);
        const verified = await commands.run("git", ["show-ref", "--verify", "--quiet", "refs/remotes/origin/main"], cwd);
        if (verified.code !== 0) return mainRefreshFailure(verified);
        return { ok: true, value: "refs/remotes/origin/main" };
      }
      if (advertised.code !== 2) return mainRefreshFailure(advertised);
    } else if (remote.code !== 2) return mainRefreshFailure(remote);
    const localMain = await commands.run("git", ["show-ref", "--verify", "--quiet", "refs/heads/main"], cwd);
    if (localMain.code !== 0) return { ok: false, error: new MoverFailure("Neither origin/main nor local main exists; no worktree created.") };
    return { ok: true, value: "refs/heads/main" };
  } catch (error) {
    return { ok: false, error: error instanceof MoverFailure ? error : new MoverFailure(error instanceof Error ? error.message : String(error)) };
  }
}

function mainRefreshFailure(result: { readonly stderr: string; readonly stdout: string; readonly code: number }): MoverResult<never> {
  return { ok: false, error: new MoverFailure(result.stderr.trim() || result.stdout.trim() || `Main refresh failed (${result.code}).`) };
}
