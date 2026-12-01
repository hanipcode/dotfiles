# dotfiles

macOS development environment: **Ghostty + herdr + nvim + pi**, themed Catppuccin
Macchiato throughout. Managed with GNU Stow — `home/` mirrors `$HOME`, so the files
in this repo *are* the live configs.

```sh
git clone <this> ~/.dotfiles && cd ~/.dotfiles
./dot brew          # install packages
./dot stow          # symlink home/ into $HOME
./dot agents        # coding agents, their integrations, seeds, MCP servers
./dot plugins       # link herdr plugins
./dot tools         # install and link personal CLIs (runbox, hanif-agent, hshot)
./dot doctor        # verify
```

Or all of it at once: `./dot bootstrap`. See [New machine](#new-machine) for the
files that do not come from git.

## How it works

`dot stow` runs `stow -R -d ~/.dotfiles -t ~ home`, creating symlinks in `$HOME` that
point back here. Editing `~/.config/nvim/init.lua` edits this repo — `git status` sees
it immediately. No sync step.

Stow **folds trees**: it links the highest directory it can. That gives two different
behaviours, both intentional:

| Target | Result | Why |
| --- | --- | --- |
| `~/.config/nvim`, `~/.config/sketchybar` | whole directory is one symlink | new files you add are tracked automatically |
| `~/.config/herdr`, `~/.config/opencode`, `~/.pi/agent`, `~/.agents`, `~/.claude` | individual files linked | those directories also hold **sockets, logs, `node_modules`, credentials, or externally installed content** — folding them would pull all of that into the repo |

The per-file behaviour only happens because those directories already exist as real
directories on this machine. On a **fresh machine they won't**, so stow will fold them
and the tools will start writing state into this repo. `.gitignore` covers that case,
and `dot doctor` fails loudly if a credential or a `.sock`/`.log` ever gets tracked.

## Layout

```
dot                          management CLI (stow + brew + skills + doctor)
packages/Brewfile            brews, casks, taps, npm, vscode
archive/skills/              disabled skills, outside agent discovery paths
mcp/                         MCP server manifests per agent + sync.py (dot mcp)
seed/                        configs copied once, then owned by the tool (dot seed)
private/                     git-ignored: work MCP servers and skills
home/                        stowed to $HOME
  .config/nvim/              lazy.nvim, Catppuccin Macchiato
  .config/sketchybar/        the bar (absorbed from its own repo)
  .config/ghostty/config
  .config/herdr/config.toml  tmux-style keys, ctrl+a prefix
  .config/btop/              conf + Macchiato theme
  .config/opencode/          AGENTS.md, tui.json, commands/
  .pi/agent/                 settings.json, themes/, extensions/
  .agents/skills/            canonical personal Agent Skills
  .claude/settings.json      Claude settings
  .claude/skills/            compatibility links into .agents/skills
  skills-lock.json           Skills CLI project lock (tracked, not stowed)
  .local/bin/                dilc, dilw, tmux-sessionizer, tmux-windowizer
  .tmux.conf .zshrc .zshenv
heherdr/                     herdr plugin source — NOT stowed, see below
runbox/                      Git-aware managed runner for agent worktrees
hanif-agent/                 reusable agent workflow CLI (adversarial review first)
hshot/                       native macOS window screenshot CLI
oxlint-rules/                dependency-free lint plugins copied into projects
```

## New machine

Git carries everything public. Three things have to be copied from the old
machine first, by hand (AirDrop, 1Password, a USB stick — never this repo):

| From the old machine | Holds |
| --- | --- |
| `~/.dotfiles/private/` | work MCP servers (`private/mcp/`), work-only skills |
| `~/.config/zsh/local.zsh` | every token: MCP credentials, API keys (`chmod 600`) |
| `~/.ssh/` | GitHub access, so the clone and `img2threejs` submodule work |

`~/.config/zsh` is a stowed link into the repo, so `local.zsh` physically lives at
`~/.dotfiles/home/.config/zsh/local.zsh` (git-ignored). Copy it there after cloning.

Then:

```sh
xcode-select --install
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
git clone git@github.com:hanipcode/dotfiles.git ~/.dotfiles && cd ~/.dotfiles
# copy private/ and local.zsh into place now
./dot bootstrap
```

`bootstrap` runs `brew`, `stow`, `agents`, `plugins`, `tools`, then `doctor`. It
finishes by listing the sign-ins only you can do: `pi` → `/login`,
`claude-second auth login` (pi's Claude account), `claude auth login`,
`codex login`, and `pi mcp login <server>` for each OAuth MCP server that
`pi mcp list` reports as needing sign-in. MCP OAuth tokens are per machine and
are not copied.

`dot stow` first creates `~/.config`, `~/.local/bin`, `~/.pi/agent/extensions`,
`~/.claude`, `~/.codex` and the other state-holding directories as real
directories, so stow links the files inside them instead of folding the whole
directory into this repo.

## Coding agents

| Agent | Config from this repo | Installed by |
| --- | --- | --- |
| pi | `settings.json`, `themes/`, `extensions/*` stowed; packages in `settings.json` install on first start | `pi.dev/install.sh` |
| Claude Code | `~/.claude/settings.json` stowed (plugins, hooks, statusline) | `claude.ai/install.sh` |
| Claude (pi's second account) | `seed/.claude-second/settings.json`; pi routes to it via the `claude-second` extension | — |
| Codex | `seed/.codex/config.toml` | `npm i -g @openai/codex` |
| OpenCode | `AGENTS.md`, `tui.json`, `commands/` stowed; `seed/.config/opencode/` | Brewfile |

**Global instructions** live once in `home/.agents/AGENTS.md`. Tracked symlinks
expose it as `~/.claude/CLAUDE.md`, `~/.claude-second/CLAUDE.md`,
`~/.codex/AGENTS.md` and `~/.pi/agent/AGENTS.md`; OpenCode keeps its own
`AGENTS.md` and loads the shared file through `instructions` in `opencode.json`.

`dot agents` installs whichever are missing, then runs the integrations that
write into those configs on every machine: `herdr integration install` for each
agent (the `herdr-agent-state` hooks) and `supernala coding-agent install`
(its skill, MCP entry and `~/.pi/agent/extensions/supernala.js`). Neither output
is tracked here.

**Seeds** (`seed/`, mirrors `$HOME`) are configs the tools rewrite in place, so a
stowed symlink would not survive. `dot seed` copies each one only where no file
exists yet, expanding `${HOME}`. After that the tool owns the file.

## MCP servers

Every agent keeps its MCP servers in a file that also holds credentials and app
state, so they are managed by `mcp/sync.py` instead of stow:

```
mcp/<agent>.json            public servers, tracked        (pi, claude, claude-second, codex, opencode)
private/mcp/<agent>.json    work servers + Claude project-scoped servers, git-ignored
private/mcp/markers.txt     substrings that make capture file a server as private
```

Each manifest uses the agent's own server format under `"servers"` (Claude adds
`"projects"`). Strings may contain `${HOME}` and `${VAR}`; the variables come from
`local.zsh`. Servers whose variable is unset are skipped with a warning.

```sh
./dot mcp            # apply: add or replace managed servers in every agent
./dot mcp status     # what apply would change, plus servers that exist only live
./dot mcp capture    # rewrite the manifests from the live configs
./dot mcp apply pi   # one agent
```

After adding a server to an agent the usual way (`pi mcp add`, `claude mcp add`,
…), run `dot mcp capture` and commit. Capture replaces credential values with
the `${VAR}` that holds them in `local.zsh` and refuses to write a clear-text
credential it cannot map, so add the token to `local.zsh` first. Entries written
by other installers (`supernala`, and Codex's `node_repl`/`computer-use`) are
never captured.

## Window screenshots

`hshot` captures a window with ScreenCaptureKit without focusing, raising, or moving
it. Window IDs match AeroSpace, and every command emits JSON for scripts and agents:

```sh
hshot permissions --request
hshot list --workspace D --pretty
hshot capture --id 432 -o /tmp/chrome.png
hshot capture --focused | jq -r .path
```

Run `./dot tools` to build the native executable. macOS grants Screen Recording
permission to the terminal or agent host that launches it.

## Agent workflows

`hanif-agent` is the standalone home for reusable agent workflows. Its first
command reviews the current branch plus staged, unstaged, and untracked changes
through four parallel Luna specialists and a concurrent independent Astra review,
followed by Astra reconciliation:

```sh
hanif-agent review
hanif-agent review --base main
hanif-agent review-worktree
hanif-agent review-lc
```

Use `--json --progress json` for headless agent execution; incomplete reviews exit
`2` rather than appearing successful. `review-preflight`, `review-status`,
`review-result`, and `review-retry` support setup checks, inspection, and compatible
checkpoint recovery. See `hanif-agent/README.md` for the result contract.

Review history is an expendable, repository- and branch-scoped cache under
`/tmp/agentic-review`. Successful reviews also place a paste-ready Markdown report
on the macOS clipboard in interactive mode only. Run `./dot tools` after cloning to install dependencies and
expose the CLI through Bun's global link.

## Commit comparison

`dilc` opens the latest commit diff in DiffDash. `dilw` lists earlier commits
with `fzf`, then opens the selected commit diff:

```sh
dilc
dilw
```

## Agent skills

Personal skills live once under `~/.agents/skills`. OpenCode, Codex, and pi load
that Agent Skills standard location directly. Claude Code only scans
`~/.claude/skills`, so each entry there is a relative symlink back to the canonical
skill. Plugin-managed skills remain in each tool's own plugin cache.

The second Claude account (`~/.claude-second`, used by pi through pi-claude-bridge
and the `claude-second` alias) gets the same links in `~/.claude-second/skills`.
`./dot skills reload` and every restow keep them in sync; Claude's own `synced/`
directory there is left alone.

Manage sourced skills through the wrapper so the CLI runs against the tracked
collection, updates `home/skills-lock.json`, creates any missing Claude links, and
restows the result:

```sh
./dot skills add mattpocock/skills -y
./dot skills update -p -y
```

Temporarily disable a skill without deleting it, then enable it again later:

```sh
./dot skills disable my-skill
./dot skills enable my-skill
```

Disabled skills move to `archive/skills`, outside every agent discovery path. The
wrapper removes or restores the Claude compatibility link and restows automatically.
Project-wide updates only include enabled skills, so an archived sourced skill is not
silently reinstalled from `home/skills-lock.json`. Git-backed skills such as the
`img2threejs` submodule cannot be disabled this way because moving them would invalidate
their repository metadata.

If `npx skills` is run directly from `home/`, run `./dot stow` afterward. The lock
file is intentionally excluded from Stow; it belongs to this repository, not
`~/skills-lock.json`.

To create a personal skill, initialize it through the same wrapper:

```sh
./dot skills init my-skill
$EDITOR home/.agents/skills/my-skill/SKILL.md
./dot doctor
```

`init` writes into `home/.agents/skills/my-skill` and restows automatically. This exposes
it as `~/.agents/skills/my-skill` and creates the Claude compatibility link at
`~/.claude/skills/my-skill`. A skill only needs valid frontmatter and its body:

```md
---
name: my-skill
description: Explain what this skill does and when an agent should use it.
---

# My Skill

Instructions for the agent.
```

If linking manually, the tracked compatibility link is relative to
`home/.claude/skills`:

```sh
ln -s ../../.agents/skills/my-skill home/.claude/skills/my-skill
./dot stow
```

Normally this manual step is unnecessary because `dot stow` creates and prunes
those Claude links automatically.

## Authenticated browser control

The model-invoked `browser-control` skill drives tabs in the existing Chrome
profile through the Browser Control extension. This preserves normal sessions
and installed extensions such as 1Password without exposing the profile through
a remote-debugging port. Password-manager unlock, Touch ID, CAPTCHA, and other
human-only prompts remain explicit handoffs.

After `./dot brew`, complete the browser-side setup once in the one Chrome
profile agents should use:

```sh
printf '%s\n' "$(npm root --global)/@opencode-ai/browser-control/extension/dist"
```

Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**,
select that directory, and pin Browser Control. Keep the extension disabled in
other simultaneously running profiles because one relay controls one browser
profile at a time. Reload the unpacked extension after package upgrades.

Verify the local installation with:

```sh
browser-control doctor
browser-control status
```

The Chrome DevTools MCP remains configured but disabled globally so agents use
Browser Control for browser work. Re-enable it only for isolated DevTools tasks
that need its performance or memory tooling.

`img2threejs` is pinned as a Git submodule because it is maintained as its own
repository. `dot stow` initializes submodules before creating the home-directory
links, so the normal setup command works on a fresh clone.

## This repo in the sessionizer

Both pickers list the **children** of `~/Projects` and `~/.config`; a root is never
itself an entry. So this repo, at `~/.dotfiles`, needs help to show up:

- `tmux-sessionizer` names `~/.dotfiles` directly — no filesystem trick needed.
- herdr's sessionizer plugin only takes `[projects].roots`, with no way to name one
  path, so `dot stow` creates `~/.config/dotfiles -> ~/.dotfiles` and the picker
  finds it as a child of `~/.config`. `dot unstow` removes it; `dot doctor` checks it.

Working inside `~/.config/dotfiles` is the same as working in `~/.dotfiles` — git
resolves the link, so `--show-toplevel`, commits and pushes all land on the real
repo. `dot` itself uses `pwd -P` so running it through the link still stows from the
real path.

`~/Projects/dotfiles` is a stale 2024 repo, unrelated to this one.

## heherdr is not stowed

`heherdr/` is a herdr **plugin source tree**, not a config. herdr links it by absolute
path, so it lives outside `home/` and is wired up with `dot plugins`:

```sh
herdr plugin link ~/.dotfiles/heherdr
```

That means moving this repo breaks the link until you re-run `dot plugins`. See
`heherdr/AGENTS.md` for its architecture.

## What is deliberately not here

Credentials and machine state stay outside the repo, as real files:
`~/.pi/agent/auth.json`, `~/.pi/agent/mcp-auth.json`, `~/.claude/.credentials.json`,
`~/.codex/auth.json`, `~/.local/share/opencode/auth.json`,
`~/.config/opencode/node_modules`, and herdr's sockets, logs, `session.json` and
cloned plugins. The generated MCP configs (`~/.pi/agent/mcp.json`,
`~/.claude.json`, `~/.codex/config.toml`) contain expanded tokens and are never
tracked.

There is no secret management or per-machine templating — stow does not do that. If
this ever needs to cover a second machine with different values, that is the point to
consider chezmoi.

## Fonts

`Maple Mono NF` — ligatures, Nerd Font icons, real italics at every weight. Ghostty
and sketchybar both name it; everything else inherits from the terminal.

`design.sh` in sketchybar hardcodes an advance width of 8px/char for menu sizing.
Maple is 0.600em = 7.8px at 13px (Fira Code was 0.6154em = 8.0px), so the value now
over-estimates slightly, which widens menus harmlessly instead of truncating labels.
