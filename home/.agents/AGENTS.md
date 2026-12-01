# Global Rules

Shared by every coding agent (Claude Code, Codex, pi, OpenCode). Canonical file:
`~/.dotfiles/home/.agents/AGENTS.md`.

## Browser automation

Never use the Playwright MCP (`playwright`, `mcp__playwright__*`) unless the user
explicitly asks for Playwright. For any browser work, use one of:

- **Supernala browse**: the `browse` MCP server (`mcp__browse__*`). It drives the
  user's real Chrome through the browse extension, so logins and open tabs are
  already there.
- **browser-control**: the `browser-control` skill and CLI, for deterministic
  Playwright-style scripting of the user's existing Chrome profile.
