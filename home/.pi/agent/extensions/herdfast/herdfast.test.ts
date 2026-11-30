import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { HerdfastPicker, type HerdfastPickerAction } from "./herdfast-picker.ts";
import { HerdfastWorktrees, type HerdfastCommands, type HerdfastResult, type HerdfastWorktree } from "./herdfast-worktrees.ts";

function value<T>(result: HerdfastResult<T>): T { if (!result.ok) assert.fail(result.error.message); return result.value; }

function recordingHerdr() {
  const calls: string[][] = [];
  let closed = false;
  let failFocus = false;
  const commands: HerdfastCommands = { async run(args, cwd) {
    assert.equal(cwd, "/repo");
    calls.push(args);
    if (args[0] === "workspace") return { code: failFocus ? 1 : 0, stdout: JSON.stringify({ result: {} }), stderr: failFocus ? "Workspace closed" : "" };
    assert.deepEqual(args, ["worktree", "list", "--workspace", "w1"]);
    return { code: 0, stderr: "", stdout: JSON.stringify({ result: {
      source: { repo_key: "/repo/.git", repo_name: "project" },
      worktrees: [
        { path: "/repo", branch: "main", label: "project", open_workspace_id: "w1" },
        ...(!closed ? [{ path: "/repo-worktrees/topic", branch: "feature/topic", label: "Topic", open_workspace_id: "w2" }] : []),
        { path: "/repo-worktrees/closed", branch: "closed" },
        { path: "/repo.git", is_bare: true },
      ],
    } }) };
  } };
  return { commands, calls, close: () => { closed = true; }, fail: () => { failFocus = true; } };
}

test("open-only repository inventory marks current workspace and persists successful focus recency", async context => {
  const directory = await mkdtemp(join(tmpdir(), "herdfast-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const cli = recordingHerdr();
  const service = new HerdfastWorktrees(cli.commands, directory, () => 100);
  const inventory = value(await service.list("/repo", "w1"));
  assert.deepEqual(inventory.worktrees.map(tree => tree.workspaceId), ["w1", "w2"]);
  assert.equal(inventory.worktrees[0]?.current, true);
  const topic = inventory.worktrees[1];
  assert.ok(topic);
  value(await service.focus("/repo", "w1", topic));
  assert.deepEqual(cli.calls.at(-1), ["workspace", "focus", "w2"]);
  // A fresh service in another caller workspace reads the same on-disk history.
  const otherCommands: HerdfastCommands = { async run(args) {
    assert.deepEqual(args, ["worktree", "list", "--workspace", "w3"]);
    return cli.commands.run(["worktree", "list", "--workspace", "w1"], "/repo");
  } };
  const reopened = new HerdfastWorktrees(otherCommands, directory, () => 100);
  assert.deepEqual(value(await reopened.list("/repo", "w3")).worktrees.map(tree => tree.workspaceId), ["w2", "w1"]);
  assert.ok(cli.calls.every(args => args[0] !== "agent" && args[1] !== "create"));
});

test("stale worktrees and failed focus return errors without recording a successful target visit", async context => {
  const directory = await mkdtemp(join(tmpdir(), "herdfast-stale-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const cli = recordingHerdr();
  const service = new HerdfastWorktrees(cli.commands, directory, () => 100);
  const topic = value(await service.list("/repo", "w1")).worktrees[1];
  assert.ok(topic);
  cli.fail();
  const failed = await service.focus("/repo", "w1", topic);
  assert.equal(failed.ok, false);
  assert.equal(value(await service.list("/repo", "w1")).worktrees[1]?.visitedAt, 0);
  cli.close();
  const count = cli.calls.filter(args => args[0] === "workspace").length;
  assert.equal((await service.focus("/repo", "w1", topic)).ok, false);
  assert.equal(cli.calls.filter(args => args[0] === "workspace").length, count);
});

test("current selection is a no-op and malformed CLI responses are rejected", async context => {
  const directory = await mkdtemp(join(tmpdir(), "herdfast-invalid-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const cli = recordingHerdr();
  const service = new HerdfastWorktrees(cli.commands, directory, () => 100);
  const current = value(await service.list("/repo", "w1")).worktrees[0];
  assert.ok(current);
  value(await service.focus("/repo", "w1", current));
  assert.ok(cli.calls.every(args => args[0] !== "workspace"));
  for (const stdout of ["invalid", "{}", JSON.stringify({ result: { source: {}, worktrees: [] } })]) {
    const invalid = new HerdfastWorktrees({ run: async () => ({ code: 0, stdout, stderr: "" }) }, directory, () => 100);
    assert.equal((await invalid.list("/repo", "w1")).ok, false);
  }
});

test("picker searches branches, paths and labels without reranking recency; Enter selects and Esc cancels", () => {
  const selected: Array<HerdfastWorktree | undefined> = [];
  const trees: HerdfastWorktree[] = [
    { workspaceId: "w2", path: "/项目/recent", label: "Shared recent", branch: "feature/recent", current: false, linked: true, visitedAt: 200 },
    { workspaceId: "w1", path: "/项目/old", label: "Shared old", branch: "main", current: true, linked: true, visitedAt: 100 },
  ];
  const make = () => new HerdfastPicker({ repoKey: "/repo/.git", repoName: "项目", worktrees: trees }, { fg: (_color, text) => text }, action => selected.push(action.kind === "focus" ? action.tree : undefined), () => {});
  const picker = make();
  picker.focused = true;
  assert.equal(picker.focused, true);
  assert.ok(picker.render(80).some(line => line.includes("(active)")));
  picker.handleInput("shared");
  picker.handleInput("\r");
  assert.equal(selected.pop()?.workspaceId, "w2");
  const branch = make();
  branch.handleInput("MAIN");
  branch.handleInput("\r");
  assert.equal(selected.pop()?.workspaceId, "w1");
  const path = make();
  path.handleInput("/项目/old");
  path.handleInput("\r");
  assert.equal(selected.pop()?.workspaceId, "w1");
  const missing = make();
  missing.handleInput("not-open");
  missing.handleInput("\r");
  assert.equal(selected.length, 0);
  assert.ok(missing.render(80).some(line => line.includes("No matching open worktrees")));
  missing.handleInput("\x1b");
  assert.deepEqual(selected, [undefined]);
  for (const width of [10, 20, 40, 80]) for (const line of picker.render(width)) assert.ok(visibleWidth(line) <= width);
});

test("focus picker matches Mover's compact square modal with paths, recency and framed mouse offsets", () => {
  const tree: HerdfastWorktree = { workspaceId: "w2", path: "/repo/topic", label: "topic", branch: "topic", current: false, linked: true, visitedAt: Date.now() - 3_600_000 };
  const selected: Array<HerdfastWorktree | undefined> = [];
  const picker = new HerdfastPicker({ repoKey: "/repo/.git", repoName: "project", worktrees: [tree] }, { fg: (_color, text) => text }, action => selected.push(action.kind === "focus" ? action.tree : undefined), () => {});
  const lines = picker.render(80);
  assert.ok(lines[0]?.startsWith("┌"));
  assert.ok(lines.at(-1)?.endsWith("┘"));
  assert.ok(lines[1]?.startsWith("│worktree search:"));
  assert.equal(lines[2]?.trim(), "│" + " ".repeat(78) + "│");
  assert.ok(lines[3]?.startsWith("│› /repo/topic"));
  assert.ok(lines[3]?.endsWith("1h ago│"));
  assert.ok(lines.every(line => visibleWidth(line) === 80));
  assert.ok(lines.every(line => !line.includes("Herdr Focus ·")));
  const event = { type: "click" as const, button: "left" as const, x: 5, y: 3, screenX: 5, screenY: 3, width: 80, height: lines.length, shift: false, alt: false, ctrl: false };
  assert.equal(picker.handleMouse({ ...event, x: 0 }), undefined);
  assert.equal(selected.length, 0);
  assert.equal(picker.handleMouse(event)?.handled, true);
  assert.equal(selected.pop()?.workspaceId, "w2");
});

test("compact picker scrolls through long lists and keeps checkout names visible at narrow widths", () => {
  const trees: HerdfastWorktree[] = Array.from({ length: 12 }, (_, index) => ({
    workspaceId: `w${index}`, path: `/long/shared/repository-worktrees/topic-${index}`, label: `topic-${index}`,
    branch: `topic-${index}`, current: index === 0, linked: index !== 0, visitedAt: Date.now() - index * 60_000,
  }));
  const selected: Array<HerdfastWorktree | undefined> = [];
  const picker = new HerdfastPicker({ repoKey: "/repo/.git", repoName: "project", worktrees: trees }, { fg: (_color, text) => text }, action => selected.push(action.kind === "focus" ? action.tree : undefined), () => {}, 3);
  for (let i = 0; i < 5; i++) picker.handleInput("\x1b[B");
  const rows = picker.render(40);
  assert.equal(rows.length, 10);
  assert.ok(rows.some(line => line.includes("topic-5")));
  assert.ok(rows.every(line => visibleWidth(line) === 40));
  picker.handleInput("\r");
  assert.equal(selected.pop()?.workspaceId, "w5");
});

const exec = promisify(execFile);

async function removalFixture() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "herdfast-remove-")));
  const root = join(directory, "project");
  const checkout = join(directory, "topic");
  await mkdir(root);
  const git = async (args: string[], cwd = root) => (await exec("git", args, { cwd, encoding: "utf8" })).stdout;
  await git(["init", "-q", "-b", "main"]);
  await git(["config", "user.name", "Herdfast Test"]);
  await git(["config", "user.email", "herdfast@example.test"]);
  await writeFile(join(root, "README.md"), "initial\n");
  await git(["add", "."]);
  await git(["commit", "-qm", "initial"]);
  await git(["worktree", "add", "-qb", "topic", checkout]);
  let open = true;
  let closed = 0;
  const calls: string[][] = [];
  const commands: HerdfastCommands = { async run(args) {
    calls.push(args);
    if (args[0] === "worktree" && args[1] === "list") {
      return { code: 0, stderr: "", stdout: JSON.stringify({ result: {
        source: { repo_key: join(root, ".git"), repo_name: "project" },
        worktrees: [
          { path: root, branch: "main", label: "project", open_workspace_id: "w1", is_linked_worktree: false },
          ...(open ? [{ path: checkout, branch: "topic", label: "topic", open_workspace_id: "w2", is_linked_worktree: true }] : []),
        ],
      } }) };
    }
    assert.deepEqual(args, ["worktree", "remove", "--workspace", "w2"]);
    // Faithful native removal contract: non-force Git removal first, close Herdr only on success.
    try {
      await git(["worktree", "remove", checkout]);
      open = false;
      closed++;
      return { code: 0, stderr: "", stdout: JSON.stringify({ result: { type: "worktree_removed" } }) };
    } catch (error) {
      return { code: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) };
    }
  } };
  const service = new HerdfastWorktrees(commands, join(directory, "history"), () => 100);
  const inventory = value(await service.list(root, "w1"));
  const target = inventory.worktrees.find(tree => tree.workspaceId === "w2");
  const primary = inventory.worktrees.find(tree => tree.workspaceId === "w1");
  assert.ok(target);
  assert.ok(primary);
  return { directory, root, checkout, git, calls, service, target, primary, closed: () => closed, hide: () => { open = false; } };
}

test("Ctrl+D emits only a delete intent for the selected row; plain d stays search text", () => {
  const tree: HerdfastWorktree = { workspaceId: "w2", path: "/repo/develop", label: "develop", branch: "develop", current: false, linked: true, visitedAt: 100 };
  const actions: HerdfastPickerAction[] = [];
  const picker = new HerdfastPicker({ repoKey: "/repo/.git", repoName: "project", worktrees: [tree] }, { fg: (_color, text) => text }, action => actions.push(action), () => {});
  picker.handleInput("d");
  assert.equal(actions.length, 0);
  picker.handleInput("\x04");
  assert.deepEqual(actions.pop(), { kind: "delete", tree });
  picker.handleInput("missing");
  picker.handleInput("\x04");
  assert.equal(actions.length, 0);
  assert.ok(picker.render(80).some(line => line.includes("Ctrl+D delete")));
});

test("confirmed native removal removes Git checkout and Herdr workspace while retaining branch", async context => {
  const fixture = await removalFixture();
  context.after(() => rm(fixture.directory, { recursive: true, force: true }));
  value(await fixture.service.remove(fixture.root, "w1", fixture.target));
  assert.equal(fixture.closed(), 1);
  await assert.rejects(readFile(join(fixture.checkout, ".git")), { code: "ENOENT" });
  assert.ok(!(await fixture.git(["worktree", "list", "--porcelain"])).includes(fixture.checkout));
  assert.ok(await fixture.git(["show-ref", "--verify", "refs/heads/topic"]));
  assert.ok(fixture.calls.every(args => !args.includes("--force")));
});

test("dirty and locked native removals fail without closing Herdr or deleting files", async context => {
  const fixture = await removalFixture();
  context.after(() => rm(fixture.directory, { recursive: true, force: true }));
  const untracked = join(fixture.checkout, "keep.txt");
  await writeFile(untracked, "keep me");
  assert.equal((await fixture.service.remove(fixture.root, "w1", fixture.target)).ok, false);
  assert.equal(await readFile(untracked, "utf8"), "keep me");
  assert.equal(fixture.closed(), 0);
  await rm(untracked);
  await writeFile(join(fixture.checkout, "README.md"), "uncommitted");
  assert.equal((await fixture.service.remove(fixture.root, "w1", fixture.target)).ok, false);
  assert.equal(fixture.closed(), 0);
  await fixture.git(["restore", "README.md"], fixture.checkout);
  await fixture.git(["worktree", "lock", fixture.checkout]);
  assert.equal((await fixture.service.remove(fixture.root, "w1", fixture.target)).ok, false);
  assert.equal(fixture.closed(), 0);
  assert.ok(await readFile(join(fixture.checkout, ".git"), "utf8"));
});

test("removal refuses current workspace, primary checkout, source cwd and stale targets before mutation", async context => {
  const fixture = await removalFixture();
  context.after(() => rm(fixture.directory, { recursive: true, force: true }));
  assert.equal((await fixture.service.remove(fixture.root, "w2", { ...fixture.target, current: false })).ok, false);
  assert.equal((await fixture.service.remove(fixture.root, "w2", fixture.primary)).ok, false);
  assert.equal((await fixture.service.remove(fixture.checkout, "w1", fixture.target)).ok, false);
  fixture.hide();
  assert.equal((await fixture.service.remove(fixture.root, "w1", fixture.target)).ok, false);
  assert.ok(fixture.calls.every(args => args[1] !== "remove"));
  assert.equal(fixture.closed(), 0);
});
