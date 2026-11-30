import { homedir } from "node:os";
import { join } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// pi-claude-bridge runs Claude Code with pi's own process.env and reads
// CLAUDE_CONFIG_DIR at request time. Setting it here routes every pi instance
// to the second Claude account, however pi was launched (zsh, herdr panes,
// pi-mover, scripts). The standalone `claude` CLI keeps its own login.
// An explicitly exported CLAUDE_CONFIG_DIR still wins.
const CLAUDE_SECOND_CONFIG_DIR = join(homedir(), ".claude-second");

export default function claudeSecond(_pi: ExtensionAPI): void {
	process.env.CLAUDE_CONFIG_DIR ??= CLAUDE_SECOND_CONFIG_DIR;
}
