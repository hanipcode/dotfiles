import { randomUUID } from "node:crypto";
import { refreshMoverMainBase } from "../pi-mover/mover-main-base.ts";
import type { MoverCommands } from "../pi-mover/mover-worktrees.ts";

/** Creation errors retain enough context to recover without killing a possibly running Pi instance. */
export class HerdrCreateFailure extends Error {
  readonly _tag = "HerdrCreateFailure";
  constructor(message: string) { super(`Herdr Create: ${message}`); }
}

/** Expected CLI, session preparation, and lifecycle failures remain explicit. */
export type HerdrCreateResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: HerdrCreateFailure };

/** Creating a fork prepares its session only after Herdr returns the actual destination checkout. */
export type HerdrCreateSession =
  | { readonly kind: "new" }
  | { readonly kind: "fork"; readonly prepare: (path: string) => Promise<HerdrCreateResult<string>> };

/** Native Herdr worktree creation and Pi startup belong to one recoverable operation. */
export interface IHerdrCreateWorktree {
  create(input: {
    readonly cwd: string;
    readonly workspaceId: string;
    readonly branch: string;
    readonly session: HerdrCreateSession;
    readonly isIdle: () => boolean;
  }): Promise<HerdrCreateResult<{ readonly workspaceId: string; readonly path: string; readonly branch: string }>>;
}

/** Use native Herdr grouping and checkout location, but always create from refreshed main. */
export class HerdrCreateWorktree implements IHerdrCreateWorktree {
  constructor(
    private readonly commands: MoverCommands,
    private readonly agentName: () => string,
    private readonly branchSuffix: () => string = () => randomUUID().replaceAll("-", "").slice(0, 8),
  ) {}

  /** Create without stealing focus, start New/Fork Pi, then focus only after startup succeeds. */
  async create(input: Parameters<IHerdrCreateWorktree["create"]>[0]): ReturnType<IHerdrCreateWorktree["create"]> {
    let workspaceId: string | undefined;
    let sessionPath: string | undefined;
    try {
      const requested = input.branch.trim();
      if (!requested || requested.startsWith("-") || /\s/.test(requested)) throw new HerdrCreateFailure("Enter a branch name without spaces or a leading dash.");
      if (!input.isIdle()) throw new HerdrCreateFailure("Finish or interrupt the current turn and clear queued prompts before creating a worktree.");
      const source = await this.run(["worktree", "list", "--workspace", input.workspaceId], input.cwd);
      if (!isHerdrCreateObject(source.source) || typeof source.source.repo_root !== "string" || !source.source.repo_root) throw new HerdrCreateFailure("Herdr returned no repository root; no worktree created.");
      const base = await refreshMoverMainBase(this.commands, source.source.repo_root);
      if (!base.ok) throw new HerdrCreateFailure(`Unable to refresh main; no worktree created. ${base.error.message}`);
      if (!input.isIdle()) throw new HerdrCreateFailure("The source agent became busy while refreshing main. No worktree created.");
      const branch = await this.availableBranch(requested, source.source.repo_root);
      const result = await this.run(["worktree", "create", "--workspace", input.workspaceId, "--branch", branch, "--base", base.value, "--label", branch, "--no-focus"], input.cwd);
      if (!isHerdrCreateObject(result.workspace) || typeof result.workspace.workspace_id !== "string") throw new HerdrCreateFailure("Herdr returned no workspace ID. Inspect Herdr before retrying.");
      workspaceId = result.workspace.workspace_id;
      if (result.type !== "worktree_created" || !isHerdrCreateObject(result.root_pane) || typeof result.root_pane.pane_id !== "string" || !isHerdrCreateObject(result.worktree) || typeof result.worktree.path !== "string") throw new HerdrCreateFailure("Herdr returned an invalid worktree creation response. No agent was started.");
      const path = result.worktree.path;
      if (!input.isIdle()) throw new HerdrCreateFailure("The source agent became busy during creation. No destination agent was started.");
      if (input.session.kind === "fork") {
        const prepared = await input.session.prepare(path);
        if (!prepared.ok) throw prepared.error;
        sessionPath = prepared.value;
        if (!input.isIdle()) throw new HerdrCreateFailure("The source agent became busy during fork preparation. No destination agent was started.");
      }
      const args = ["agent", "start", this.agentName(), "--kind", "pi", "--pane", result.root_pane.pane_id];
      if (sessionPath) args.push("--", "--session", sessionPath);
      await this.run(args, input.cwd);
      await this.run(["workspace", "focus", workspaceId], input.cwd);
      return { ok: true, value: { workspaceId, path, branch } };
    } catch (error) {
      const failure = error instanceof HerdrCreateFailure ? error : new HerdrCreateFailure(error instanceof Error ? error.message : String(error));
      if (workspaceId) failure.message += ` Workspace ${workspaceId}${sessionPath ? ` and fork ${sessionPath}` : ""} retained for recovery; inspect it before retrying.`;
      return { ok: false, error: failure };
    }
  }

  /** An existing local or origin branch gets a random 8-character suffix instead of failing creation. */
  private async availableBranch(requested: string, repoRoot: string): Promise<string> {
    let branch = requested;
    for (let attempt = 0; attempt < 5; attempt++) {
      const refs = await this.commands.run("git", ["for-each-ref", "--format=%(refname)", `refs/heads/${branch}`, `refs/remotes/origin/${branch}`], repoRoot);
      if (refs.code !== 0) throw new HerdrCreateFailure(`Unable to check whether ${branch} exists; no worktree created. ${refs.stderr.trim()}`);
      if (!refs.stdout.trim()) return branch;
      branch = `${requested}-${this.branchSuffix()}`;
    }
    throw new HerdrCreateFailure(`Unable to find an unused branch name for ${requested}; no worktree created.`);
  }

  private async run(args: string[], cwd: string): Promise<Record<string, unknown>> {
    const result = await this.commands.run("herdr", args, cwd);
    if (result.code !== 0) throw new HerdrCreateFailure(result.stderr.trim() || result.stdout.trim() || "Herdr command failed.");
    const response: unknown = JSON.parse(result.stdout);
    if (!isHerdrCreateObject(response) || !isHerdrCreateObject(response.result)) throw new HerdrCreateFailure("Herdr returned an invalid response.");
    return response.result;
  }
}

function isHerdrCreateObject(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
