#!/usr/bin/env python3
"""Keep coding-agent MCP servers in sync with the manifests in this directory.

Each agent stores its MCP servers inside a file it also fills with credentials and
machine state (~/.claude.json, ~/.codex/config.toml, ...), so none of them can be
stowed. Instead every agent has a manifest here, in the agent's own server format:

    mcp/<target>.json           public servers, tracked
    private/mcp/<target>.json   work servers, git-ignored, same shape

    { "servers":  { "<name>": { ...native server config... } },
      "projects": { "${HOME}/Projects/x": { "<name>": {...} } } }   # claude only

Strings may use ${HOME} and ${VAR}. They are expanded on apply from the
environment, which `dot mcp` loads from ~/.config/zsh/local.zsh. A server whose
variable is unset is skipped with a warning instead of being written half-broken.

    sync.py apply     upsert manifest servers into each agent's live config
    sync.py status    show what apply would change, plus live-only servers
    sync.py capture   rewrite the manifests from the live configs

Apply only adds or replaces the servers it manages; servers that exist only in the
live config are reported by status and left alone. Entries other tools own (see
MANAGED_ELSEWHERE) are never captured or written.
"""

from __future__ import annotations

import json
import os
import re
import sys
import tomllib
from pathlib import Path

HOME = Path.home()
DOTFILES = Path(__file__).resolve().parent.parent
PUBLIC_DIR = DOTFILES / "mcp"
PRIVATE_DIR = DOTFILES / "private" / "mcp"
# One substring per line. capture puts any server whose config contains one into
# the private manifest, so work hostnames never reach the public repo.
PRIVATE_MARKERS = PRIVATE_DIR / "markers.txt"

# Header/env keys whose values are credentials. capture refuses to write one in
# clear text: it must match a variable from local.zsh so it becomes ${VAR}.
SECRET_KEY = re.compile(r"authorization|token|secret|api[_-]?key|password", re.I)
PLACEHOLDER = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")

# Written by the tool's own installer on every machine; capturing them would pin
# this machine's node version or app bundle paths.
MANAGED_ELSEWHERE = {
    "claude": {"supernala"},          # supernala coding-agent install
    "claude-second": {"supernala"},
    "codex": {"supernala", "node_repl", "computer-use"},  # + ChatGPT app
    "opencode": {"supernala"},
    "pi": set(),  # pi's supernala entry is hand-made (toolExposure), keep it
}


class Skip(Exception):
    pass


def warn(msg: str) -> None:
    print(f"  ! {msg}", file=sys.stderr)


# --- expansion ------------------------------------------------------------------

def expand(value, server: str):
    if isinstance(value, str):
        def sub(m: re.Match) -> str:
            name = m.group(1)
            if name == "HOME":
                return str(HOME)
            if name not in os.environ or os.environ[name] == "":
                raise Skip(f"{server}: ${{{name}}} is not set (add it to ~/.config/zsh/local.zsh)")
            return os.environ[name]
        return PLACEHOLDER.sub(sub, value)
    if isinstance(value, list):
        return [expand(v, server) for v in value]
    if isinstance(value, dict):
        return {k: expand(v, server) for k, v in value.items()}
    return value


def secret_env() -> dict[str, str]:
    """value -> variable name, for credentials exported by local.zsh."""
    out: dict[str, str] = {}
    local = HOME / ".config/zsh/local.zsh"
    names = re.findall(r"^\s*export\s+([A-Za-z_][A-Za-z0-9_]*)=", local.read_text(), re.M) if local.exists() else []
    for name in names:
        value = os.environ.get(name, "")
        if SECRET_KEY.search(name) and len(value) >= 8:
            out[value] = name
    return out


def redact(value, server: str, secrets: dict[str, str], key: str = ""):
    if isinstance(value, dict):
        return {k: redact(v, server, secrets, k) for k, v in value.items()}
    if isinstance(value, list):
        return [redact(v, server, secrets, key) for v in value]
    if not isinstance(value, str):
        return value
    for secret, name in sorted(secrets.items(), key=lambda kv: -len(kv[0])):
        value = value.replace(secret, f"${{{name}}}")
    if SECRET_KEY.search(key) and not (value.startswith("!") or PLACEHOLDER.search(value)):
        raise SystemExit(
            f"refusing to capture a clear-text credential: {server} -> {key}\n"
            f"  export it from ~/.config/zsh/local.zsh and run capture again"
        )
    return value.replace(str(HOME), "${HOME}")


# --- live config adapters ---------------------------------------------------------

def read_json(path: Path) -> dict:
    return json.loads(path.read_text()) if path.exists() else {}


def write_atomic(path: Path, text: str, mode: int = 0o600) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.dot-mcp.tmp")
    tmp.write_text(text)
    os.chmod(tmp, mode)
    os.replace(tmp, path)


class JsonTarget:
    """pi, claude, claude-second: servers live under a JSON key."""

    def __init__(self, name: str, path: Path, key: str = "mcpServers", projects: bool = False):
        self.name, self.path, self.key, self.projects = name, path, key, projects

    def read(self) -> tuple[dict, dict]:
        data = read_json(self.path)
        servers = dict(data.get(self.key) or {})
        projects = {}
        if self.projects:
            for proj, cfg in (data.get("projects") or {}).items():
                if cfg.get("mcpServers"):
                    projects[proj] = dict(cfg["mcpServers"])
        return servers, projects

    def write(self, servers: dict, projects: dict) -> None:
        # Re-read right before writing: Claude rewrites ~/.claude.json constantly.
        data = read_json(self.path)
        data.setdefault(self.key, {}).update(servers)
        for proj, entries in projects.items():
            data.setdefault("projects", {}).setdefault(proj, {}).setdefault("mcpServers", {}).update(entries)
        write_atomic(self.path, json.dumps(data, indent=2) + "\n")


class OpencodeTarget(JsonTarget):
    """opencode accepts servers flat under "mcp" and nested under "mcp.servers"."""

    def __init__(self, path: Path):
        super().__init__("opencode", path, key="mcp")

    def read(self) -> tuple[dict, dict]:
        mcp = dict(read_json(self.path).get("mcp") or {})
        nested = mcp.pop("servers", {}) or {}
        return {**nested, **mcp}, {}

    def write(self, servers: dict, projects: dict) -> None:
        data = read_json(self.path)
        mcp = data.setdefault("mcp", {})
        nested = mcp.get("servers") or {}
        for name in servers:
            nested.pop(name, None)
        if "servers" in mcp and not nested:
            del mcp["servers"]
        mcp.update(servers)
        write_atomic(self.path, json.dumps(data, indent=2) + "\n", mode=0o644)


class CodexTarget:
    """~/.codex/config.toml: [mcp_servers.<name>] tables, edited textually so the
    rest of the file (comments, app state, ordering) survives untouched."""

    name = "codex"
    projects = False

    def __init__(self, path: Path):
        self.path = path

    def read(self) -> tuple[dict, dict]:
        if not self.path.exists():
            return {}, {}
        return dict(tomllib.loads(self.path.read_text()).get("mcp_servers") or {}), {}

    @staticmethod
    def _owner(header: str) -> str | None:
        m = re.match(r'^mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))(?:\.|$)', header)
        return (m.group(1) or m.group(2)) if m else None

    @staticmethod
    def _key(k: str) -> str:
        return k if re.fullmatch(r"[A-Za-z0-9_-]+", k) else json.dumps(k)

    @classmethod
    def _value(cls, v) -> str:
        if isinstance(v, bool):
            return "true" if v else "false"
        if isinstance(v, (int, float)):
            return repr(v)
        if isinstance(v, str):
            return json.dumps(v, ensure_ascii=False)
        if isinstance(v, list):
            return "[" + ", ".join(cls._value(x) for x in v) + "]"
        raise TypeError(f"cannot render {v!r} as a TOML value")

    @classmethod
    def _render(cls, name: str, server: dict) -> str:
        table = f"mcp_servers.{cls._key(name)}"
        lines = [f"[{table}]"]
        lines += [f"{cls._key(k)} = {cls._value(v)}" for k, v in server.items() if not isinstance(v, dict)]
        for k, v in server.items():
            if isinstance(v, dict):
                lines += ["", f"[{table}.{cls._key(k)}]"]
                lines += [f"{cls._key(kk)} = {cls._value(vv)}" for kk, vv in v.items()]
        return "\n".join(lines) + "\n"

    def write(self, servers: dict, projects: dict) -> None:
        text = self.path.read_text() if self.path.exists() else ""
        out, skipping = [], False
        for line in text.splitlines(keepends=True):
            header = re.match(r"^\s*\[([^\[\]]+)\]\s*(#.*)?$", line)
            if header:
                skipping = self._owner(header.group(1).strip()) in servers
            if not skipping:
                out.append(line)
        body = "".join(out).rstrip("\n") + "\n"
        for name, server in servers.items():
            body += "\n" + self._render(name, server)
        tomllib.loads(body)  # never leave codex with a config it cannot parse
        write_atomic(self.path, body)


TARGETS = {
    "pi": JsonTarget("pi", HOME / ".pi/agent/mcp.json"),
    "claude": JsonTarget("claude", HOME / ".claude.json", projects=True),
    "claude-second": JsonTarget("claude-second", HOME / ".claude-second/.claude.json", projects=True),
    "codex": CodexTarget(HOME / ".codex/config.toml"),
    "opencode": OpencodeTarget(HOME / ".config/opencode/opencode.json"),
}


# --- manifests ------------------------------------------------------------------

def load_manifest(target: str) -> tuple[dict, dict]:
    servers, projects = {}, {}
    for base in (PUBLIC_DIR, PRIVATE_DIR):
        m = read_json(base / f"{target}.json")
        servers.update(m.get("servers") or {})
        for proj, entries in (m.get("projects") or {}).items():
            projects.setdefault(proj, {}).update(entries)
    return servers, projects


def desired(target: str) -> tuple[dict, dict]:
    servers, projects = load_manifest(target)
    out_s, out_p = {}, {}
    for name, cfg in servers.items():
        try:
            out_s[name] = expand(cfg, name)
        except Skip as e:
            warn(f"{target}: skipping {e}")
    for proj, entries in projects.items():
        path = expand(proj, proj)
        for name, cfg in entries.items():
            try:
                out_p.setdefault(path, {})[name] = expand(cfg, name)
            except Skip as e:
                warn(f"{target}: skipping {e}")
    return out_s, out_p


def plan(target: str):
    t = TARGETS[target]
    want_s, want_p = desired(target)
    live_s, live_p = t.read()
    change_s = {n: c for n, c in want_s.items() if live_s.get(n) != c}
    change_p = {}
    for proj, entries in want_p.items():
        for n, c in entries.items():
            if live_p.get(proj, {}).get(n) != c:
                change_p.setdefault(proj, {})[n] = c
    managed = MANAGED_ELSEWHERE[target]
    extra = sorted(n for n in live_s if n not in want_s and n not in managed)
    return t, live_s, live_p, change_s, change_p, extra


def cmd_apply(targets: list[str], dry: bool) -> int:
    drift = 0
    for target in targets:
        t, live_s, live_p, change_s, change_p, extra = plan(target)
        print(f"{target}  ({t.path})")
        for n in change_s:
            print(f"  {'+' if n not in live_s else '~'} {n}")
        for proj, entries in change_p.items():
            for n in entries:
                print(f"  {'+' if n not in live_p.get(proj, {}) else '~'} {n}  [{proj.replace(str(HOME), '~')}]")
        for n in extra:
            print(f"  ? {n}  (live only — not in any manifest; run `dot mcp capture` to keep it)")
        if not (change_s or change_p or extra):
            print("  ✓ in sync")
        drift |= bool(change_s or change_p or extra)
        if not dry and (change_s or change_p):
            t.write(change_s, change_p)
            print(f"  ✓ wrote {len(change_s) + sum(map(len, change_p.values()))} server(s)")
    return 1 if (dry and drift) else 0


def cmd_capture(targets: list[str]) -> int:
    secrets = secret_env()
    markers = [m.strip() for m in PRIVATE_MARKERS.read_text().splitlines() if m.strip() and not m.startswith("#")] if PRIVATE_MARKERS.exists() else []
    for target in targets:
        live_s, live_p = TARGETS[target].read()
        private_names = set((read_json(PRIVATE_DIR / f"{target}.json").get("servers") or {}))
        pub: dict = {"servers": {}}
        priv: dict = {"servers": {}}
        for name, cfg in sorted(live_s.items()):
            if name in MANAGED_ELSEWHERE[target]:
                continue
            clean = redact(cfg, name, secrets)
            blob = json.dumps(cfg)
            is_private = name in private_names or any(m in blob for m in markers)
            (priv if is_private else pub)["servers"][name] = clean
        if live_p:
            # Project paths and project servers are personal; never publish them.
            priv["projects"] = {
                redact(proj, proj, secrets): {n: redact(c, n, secrets) for n, c in sorted(entries.items())}
                for proj, entries in sorted(live_p.items())
            }
        write_atomic(PUBLIC_DIR / f"{target}.json", json.dumps(pub, indent=2) + "\n", mode=0o644)
        if priv["servers"] or priv.get("projects"):
            write_atomic(PRIVATE_DIR / f"{target}.json", json.dumps(priv, indent=2) + "\n")
        n_proj = sum(map(len, priv.get("projects", {}).values()))
        print(f"  ✓ {target}: {len(pub['servers'])} public, {len(priv['servers'])} private, {n_proj} project-scoped")
    return 0


def main(argv: list[str]) -> int:
    if not argv or argv[0] in {"-h", "--help", "help"}:
        print(__doc__)
        return 0
    cmd, names = argv[0], argv[1:] or list(TARGETS)
    unknown = [n for n in names if n not in TARGETS]
    if unknown:
        print(f"unknown target(s): {', '.join(unknown)} (known: {', '.join(TARGETS)})", file=sys.stderr)
        return 2
    if cmd == "apply":
        return cmd_apply(names, dry=False)
    if cmd == "status":
        return cmd_apply(names, dry=True)
    if cmd == "capture":
        return cmd_capture(names)
    print(f"unknown command: {cmd}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
