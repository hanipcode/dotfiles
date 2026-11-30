import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { prepareMoverSession } from "../pi-mover/mover-sessions.ts";
import type { MoverCommands } from "../pi-mover/mover-worktrees.ts";
import { HerdrCreateForm, type HerdrCreateSelection } from "./herdr-create-form.ts";
import { HerdrCreateWorktree, HerdrCreateFailure } from "./herdr-create-worktree.ts";

function recordingHerdr(path: string) {
  const calls: string[][] = [];
  const gitCalls: string[][] = [];
  const commands: MoverCommands = { async run(command, args, cwd) {
    assert.equal(cwd, "/repo/source");
    if (command === "git") {
      gitCalls.push(args);
      return { code: 0, stderr: "", stdout: "" };
    }
    assert.equal(command, "herdr");
    calls.push(args);
    if (args[0] === "worktree" && args[1] === "list") return { code: 0, stderr: "", stdout: JSON.stringify({ result: { source: { repo_root: "/repo/source" }, worktrees: [] } }) };
    return { code: 0, stderr: "", stdout: JSON.stringify({ result: args[0] === "worktree" ? {
      type: "worktree_created", workspace: { workspace_id: "w2" }, root_pane: { pane_id: "w2:p1" }, worktree: { path },
    } : {} }) };
  } };
  return { calls, commands, gitCalls };
}

const baseInput = { cwd: "/repo/source", workspaceId: "w1", branch: "feat/topic", isIdle: () => true };

test("New creates a native grouped worktree, starts a fresh Pi, and focuses only after startup", async () => {
  const cli = recordingHerdr("/repo/new");
  const service = new HerdrCreateWorktree(cli.commands, () => "create-test");
  const result = await service.create({ ...baseInput, session: { kind: "new" } });
  assert.deepEqual(result, { ok: true, value: { workspaceId: "w2", path: "/repo/new", branch: "feat/topic" } });
  assert.deepEqual(cli.calls, [
    ["worktree", "list", "--workspace", "w1"],
    ["worktree", "create", "--workspace", "w1", "--branch", "feat/topic", "--base", "refs/remotes/origin/main", "--label", "feat/topic", "--no-focus"],
    ["agent", "start", "create-test", "--kind", "pi", "--pane", "w2:p1"],
    ["workspace", "focus", "w2"],
  ]);
});

test("Fork starts an independent real Pi session at the returned checkout without touching the original", async context => {
  const directory = await mkdtemp(join(tmpdir(), "herdr-create-fork-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const targetCwd = join(directory, "new-tree");
  await mkdir(targetCwd);
  const original = SessionManager.create("/repo/source", join(directory, "original"));
  original.appendMessage({ role: "user", content: "Keep this branch", timestamp: 1 });
  const leafId = original.getLeafId();
  original.appendMessage({ role: "user", content: "Abandoned", timestamp: 2 });
  const source = original.getSessionFile();
  assert.ok(source);
  const contents = await readFile(source, "utf8");
  const cli = recordingHerdr(targetCwd);
  const result = await new HerdrCreateWorktree(cli.commands, () => "create-fork").create({
    ...baseInput, session: { kind: "fork", prepare: async path => {
      assert.equal(path, targetCwd);
      const prepared = await prepareMoverSession({ source, targetCwd: path, leafId, mode: "fork", sessionDirectory: join(directory, "fork") });
      if (!prepared.ok) return { ok: false, error: new HerdrCreateFailure(prepared.error.message) };
      return { ok: true, value: prepared.value.path };
    } },
  });
  assert.equal(result.ok, true);
  const startup = cli.calls.find(args => args[0] === "agent");
  assert.ok(startup);
  assert.deepEqual(startup.slice(0, 9), ["agent", "start", "create-fork", "--kind", "pi", "--pane", "w2:p1", "--", "--session"]);
  const forkPath = startup[9];
  assert.ok(forkPath);
  const fork = SessionManager.open(forkPath);
  assert.notEqual(fork.getSessionId(), original.getSessionId());
  assert.equal(fork.getHeader()?.parentSession, source);
  assert.equal(fork.getCwd(), targetCwd);
  assert.equal(fork.getBranch().filter(entry => entry.type === "message").length, 1);
  assert.equal(await readFile(source, "utf8"), contents);
});

test("invalid branch or busy source creates nothing; busy-after-create never starts an agent", async () => {
  const cli = recordingHerdr("/repo/new");
  const service = new HerdrCreateWorktree(cli.commands, () => "create-test");
  for (const branch of ["", "-flag", "bad name"]) {
    assert.equal((await service.create({ ...baseInput, branch, session: { kind: "new" } })).ok, false);
  }
  assert.equal((await service.create({ ...baseInput, isIdle: () => false, session: { kind: "new" } })).ok, false);
  assert.equal(cli.calls.length, 0);
  let checks = 0;
  const busy = await service.create({ ...baseInput, isIdle: () => ++checks <= 2, session: { kind: "new" } });
  assert.equal(busy.ok, false);
  assert.equal(cli.calls.length, 2);
  if (!busy.ok) assert.match(busy.error.message, /Workspace w2/);
});

test("fork preparation and startup failures retain recovery data and never focus or kill panes", async () => {
  const cli = recordingHerdr("/repo/new");
  const preparation = await new HerdrCreateWorktree(cli.commands, () => "create-test").create({
    ...baseInput, session: { kind: "fork", prepare: async () => ({ ok: false, error: new HerdrCreateFailure("Preparation failed") }) },
  });
  assert.equal(preparation.ok, false);
  assert.equal(cli.calls.length, 2);
  const calls: string[][] = [];
  const failing: MoverCommands = { async run(command, args, cwd) {
    if (command === "herdr") calls.push(args);
    if (command === "herdr" && args[0] === "agent") return { code: 1, stdout: "", stderr: "agent_not_ready" };
    return cli.commands.run(command, args, cwd);
  } };
  const started = await new HerdrCreateWorktree(failing, () => "create-test").create({
    ...baseInput, session: { kind: "fork", prepare: async () => ({ ok: true, value: "/sessions/fork.jsonl" }) },
  });
  assert.equal(started.ok, false);
  if (!started.ok) {
    assert.match(started.error.message, /w2/);
    assert.match(started.error.message, /fork.jsonl/);
  }
  assert.deepEqual(calls.map(args => args[0]), ["worktree", "worktree", "agent"]);
});

test("CLI failure or malformed creation responses never start a replacement agent", async () => {
  for (const response of [
    { code: 1, stdout: "", stderr: "branch already exists" },
    { code: 0, stdout: "{}", stderr: "" },
    { code: 0, stdout: JSON.stringify({ result: { type: "worktree_created", workspace: { workspace_id: "w2" } } }), stderr: "" },
  ]) {
    let calls = 0;
    const cli = recordingHerdr("/repo/new");
    const service = new HerdrCreateWorktree({ run: async (command, args, cwd) => {
      if (command === "herdr" && args[1] === "create") { calls++; return response; }
      return cli.commands.run(command, args, cwd);
    } }, () => "create-test");
    assert.equal((await service.create({ ...baseInput, session: { kind: "new" } })).ok, false);
    assert.equal(calls, 1);
  }
});

test("floating form defaults to New, visibly toggles with Shift+Tab, preserves input, and cancels", () => {
  const selections: Array<HerdrCreateSelection | undefined> = [];
  const theme = { fg: (_color: string, text: string) => text };
  const form = new HerdrCreateForm(theme, selection => selections.push(selection), () => {});
  form.focused = true;
  assert.equal(form.focused, true);
  const initial = form.render(80);
  assert.ok(initial[0]?.startsWith("╭"));
  assert.ok(initial.at(-1)?.endsWith("╯"));
  assert.ok(initial.some(line => line.includes("Pi session: [New]  Fork")));
  assert.ok(initial[2]?.startsWith("│  Herdr Create"));
  form.handleInput("\r");
  assert.equal(selections.length, 0);
  form.handleInput("feat/test");
  form.handleInput("\x1b[Z");
  assert.ok(form.render(80).some(line => line.includes("Pi session: New  [Fork]")));
  form.handleInput("\r");
  assert.deepEqual(selections.pop(), { branch: "feat/test", sessionMode: "fork" });
  form.handleInput("\x1b[Z");
  form.handleInput("\r");
  assert.deepEqual(selections.pop(), { branch: "feat/test", sessionMode: "new" });
  const cancel = new HerdrCreateForm(theme, selection => selections.push(selection), () => {});
  cancel.handleInput("\x1b");
  assert.deepEqual(selections, [undefined]);
  for (const width of [5, 10, 20, 40, 80]) for (const line of form.render(width)) assert.ok(visibleWidth(line) <= width);
});

test("session toggle can be clicked inside its padded panel", () => {
  const selected: Array<HerdrCreateSelection | undefined> = [];
  const form = new HerdrCreateForm({ fg: (_color, text) => text }, selection => selected.push(selection), () => {});
  form.handleInput("feat/mouse");
  const event = { type: "press" as const, button: "left" as const, x: 8, y: 6, screenX: 8, screenY: 6, width: 80, height: 10, shift: false, alt: false, ctrl: false };
  assert.equal(form.handleMouse({ ...event, x: 0 }), undefined);
  assert.equal(form.handleMouse(event)?.handled, true);
  form.handleInput("\r");
  assert.deepEqual(selected.pop(), { branch: "feat/mouse", sessionMode: "fork" });
});

const exec = promisify(execFile);

async function mainRefreshFixture() {
  const directory = await mkdtemp(join(tmpdir(), "herdr-create-main-"));
  const seed = join(directory, "seed");
  const root = join(directory, "project");
  const remote = join(directory, "origin.git");
  const checkout = join(directory, "new-tree");
  const git = async (args: string[], cwd = root) => (await exec("git", args, { cwd, encoding: "utf8" })).stdout.trim();
  await mkdir(seed);
  await git(["init", "-q", "-b", "main"], seed);
  await git(["config", "user.name", "Herdr Create Test"], seed);
  await git(["config", "user.email", "herdr-create@example.test"], seed);
  await writeFile(join(seed, "README.md"), "initial\n");
  await git(["add", "."], seed);
  await git(["commit", "-qm", "initial"], seed);
  await git(["clone", "-q", "--bare", seed, remote], directory);
  await git(["clone", "-q", remote, root], directory);
  await git(["config", "user.name", "Herdr Create Test"]);
  await git(["config", "user.email", "herdr-create@example.test"]);
  await git(["switch", "-qc", "unrelated-feature"]);
  await writeFile(join(root, "feature.txt"), "not the worktree base\n");
  await git(["add", "."]);
  await git(["commit", "-qm", "feature"]);
  const sourceHead = await git(["rev-parse", "HEAD"]);
  await writeFile(join(root, "keep.txt"), "untracked source work");
  const events: Array<{ command: string; args: string[]; cwd: string }> = [];
  let failFetch = false;
  const commands: MoverCommands = { async run(command, args, cwd) {
    events.push({ command, args, cwd });
    if (command === "git") {
      if (failFetch && args[0] === "fetch") return { code: 1, stderr: "test fetch failure", stdout: "" };
      try { return { code: 0, ...await exec(command, args, { cwd, encoding: "utf8" }) }; }
      catch (error) {
        if (error instanceof Error && "code" in error && typeof error.code === "number" && "stderr" in error && typeof error.stderr === "string") return { code: error.code, stdout: "", stderr: error.stderr };
        throw error;
      }
    }
    assert.equal(command, "herdr");
    let result: object = {};
    if (args[0] === "worktree" && args[1] === "list") result = { source: { repo_root: root }, worktrees: [] };
    if (args[0] === "worktree" && args[1] === "create") {
      const branch = args[args.indexOf("--branch") + 1];
      const base = args[args.indexOf("--base") + 1];
      assert.ok(branch);
      assert.ok(base);
      await git(["worktree", "add", "--no-track", "-b", branch, checkout, base]);
      result = { type: "worktree_created", workspace: { workspace_id: "w2" }, root_pane: { pane_id: "w2:p1" }, worktree: { path: checkout } };
    }
    return { code: 0, stderr: "", stdout: JSON.stringify({ result }) };
  } };
  return { directory, seed, root, remote, checkout, git, sourceHead, commands, events, fail: () => { failFetch = true; } };
}

test("Herdr create fetches latest origin/main before creating and leaves the source feature branch untouched", async context => {
  const fixture = await mainRefreshFixture();
  context.after(() => rm(fixture.directory, { recursive: true, force: true }));
  await fixture.git(["config", "--unset-all", "remote.origin.fetch"]);
  await writeFile(join(fixture.seed, "latest.txt"), "new upstream main");
  await fixture.git(["add", "."], fixture.seed);
  await fixture.git(["commit", "-qm", "latest main"], fixture.seed);
  await fixture.git(["push", fixture.remote, "main"], fixture.seed);
  const upstream = await fixture.git(["rev-parse", "HEAD"], fixture.seed);
  const result = await new HerdrCreateWorktree(fixture.commands, () => "create-main").create({
    ...baseInput, cwd: fixture.root, session: { kind: "new" },
  });
  assert.equal(result.ok, true);
  assert.equal(await fixture.git(["rev-parse", "HEAD"], fixture.checkout), upstream);
  assert.notEqual(upstream, fixture.sourceHead);
  assert.equal(await fixture.git(["rev-parse", "HEAD"]), fixture.sourceHead);
  assert.equal(await fixture.git(["branch", "--show-current"]), "unrelated-feature");
  assert.equal(await readFile(join(fixture.root, "keep.txt"), "utf8"), "untracked source work");
  const fetch = fixture.events.findIndex(event => event.command === "git" && event.args[0] === "fetch");
  const create = fixture.events.findIndex(event => event.command === "herdr" && event.args[1] === "create");
  assert.ok(fetch >= 0 && create > fetch);
  assert.ok(fixture.events.every(event => event.args[0] !== "pull" && event.args[0] !== "merge"));
});

test("fetch failure stops Herdr creation and agent startup instead of using stale origin/main", async context => {
  const fixture = await mainRefreshFixture();
  context.after(() => rm(fixture.directory, { recursive: true, force: true }));
  fixture.fail();
  const result = await new HerdrCreateWorktree(fixture.commands, () => "create-main").create({
    ...baseInput, cwd: fixture.root, session: { kind: "new" },
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error.message, /fetch failure/);
  assert.ok(fixture.events.every(event => event.command !== "herdr" || event.args[1] !== "create"));
  assert.ok(fixture.events.every(event => event.args[0] !== "agent"));
  await assert.rejects(readFile(join(fixture.checkout, ".git")), { code: "ENOENT" });
  assert.equal(await fixture.git(["rev-parse", "HEAD"]), fixture.sourceHead);
});

test("Herdr creation falls back to local main only when origin is absent", async context => {
  const fixture = await mainRefreshFixture();
  context.after(() => rm(fixture.directory, { recursive: true, force: true }));
  await fixture.git(["remote", "remove", "origin"]);
  const main = await fixture.git(["rev-parse", "main"]);
  const result = await new HerdrCreateWorktree(fixture.commands, () => "create-local").create({
    ...baseInput, cwd: fixture.root, session: { kind: "new" },
  });
  assert.equal(result.ok, true);
  assert.equal(await fixture.git(["rev-parse", "HEAD"], fixture.checkout), main);
  const create = fixture.events.find(event => event.command === "herdr" && event.args[1] === "create");
  assert.ok(create?.args.includes("refs/heads/main"));
});

test("source becoming busy during the main refresh prevents workspace creation", async () => {
  const cli = recordingHerdr("/repo/new");
  let checks = 0;
  const result = await new HerdrCreateWorktree(cli.commands, () => "create-main").create({
    ...baseInput, isIdle: () => ++checks === 1, session: { kind: "new" },
  });
  assert.equal(result.ok, false);
  assert.deepEqual(cli.calls.map(args => args.slice(0, 2)), [["worktree", "list"]]);
  assert.ok(cli.gitCalls.some(args => args[0] === "fetch"));
});

test("existing local or origin branch gets a random 8-character suffix; a fresh name is used as-is", async context => {
  const fixture = await mainRefreshFixture();
  context.after(() => rm(fixture.directory, { recursive: true, force: true }));
  await fixture.git(["branch", "feat/topic", "main"]);
  const suffixes = ["a1b2c3d4"];
  const result = await new HerdrCreateWorktree(fixture.commands, () => "create-suffix", () => suffixes.shift() ?? "unused00").create({
    ...baseInput, cwd: fixture.root, session: { kind: "new" },
  });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value.branch, "feat/topic-a1b2c3d4");
  assert.equal(await fixture.git(["branch", "--show-current"], fixture.checkout), "feat/topic-a1b2c3d4");
  const create = fixture.events.find(event => event.command === "herdr" && event.args[1] === "create");
  assert.deepEqual(create?.args.slice(4, 6), ["--branch", "feat/topic-a1b2c3d4"]);
  assert.ok(create?.args.includes("--label") && create.args[create.args.indexOf("--label") + 1] === "feat/topic-a1b2c3d4");

  const cli = recordingHerdr("/repo/new");
  const fresh = await new HerdrCreateWorktree(cli.commands, () => "create-test", () => assert.fail("suffix not needed")).create({ ...baseInput, session: { kind: "new" } });
  assert.equal(fresh.ok, true);
  if (fresh.ok) assert.equal(fresh.value.branch, "feat/topic");
});

test("origin-only branch also gets a suffix", async context => {
  const fixture = await mainRefreshFixture();
  context.after(() => rm(fixture.directory, { recursive: true, force: true }));
  await fixture.git(["update-ref", "refs/remotes/origin/feat/topic", "main"]);
  const result = await new HerdrCreateWorktree(fixture.commands, () => "create-suffix", () => "deadbeef").create({
    ...baseInput, cwd: fixture.root, session: { kind: "new" },
  });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value.branch, "feat/topic-deadbeef");
});
