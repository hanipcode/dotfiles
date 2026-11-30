import { Input, Key, matchesKey, sliceByColumn, truncateToWidth, visibleWidth, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { formatMoverRecency } from "../pi-mover/mover-domain.ts";
import type { HerdfastInventory, HerdfastWorktree } from "./herdfast-worktrees.ts";

/** Delete is an intent only; the command handler must confirm before removing anything. */
export type HerdfastPickerAction =
  | { readonly kind: "close" }
  | { readonly kind: "focus"; readonly tree: HerdfastWorktree }
  | { readonly kind: "delete"; readonly tree: HerdfastWorktree };

/** Mover-style path picker; search preserves recency order and selection only changes Herdr focus. */
export class HerdfastPicker {
  private readonly input = new Input({ prompt: "worktree search: " });
  private selected = 0;

  constructor(
    private readonly inventory: HerdfastInventory,
    private readonly theme: Pick<Theme, "fg">,
    private readonly done: (action: HerdfastPickerAction) => void,
    private readonly requestRender: () => void,
    private readonly maxRows = 8,
  ) {}

  /** Keep the search input cursor available for IME composition. */
  get focused(): boolean { return this.input.focused; }
  set focused(value: boolean) { this.input.focused = value; }

  /** Type to filter, arrows/pages to select, Enter to focus, Ctrl+D to request deletion, Escape to close. */
  handleInput(data: string): void {
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl("c"))) { this.done({ kind: "close" }); return; }
    if (matchesKey(data, Key.enter) || matchesKey(data, Key.ctrl("d"))) {
      const tree = this.filtered()[this.selected];
      if (tree) this.done({ kind: matchesKey(data, Key.ctrl("d")) ? "delete" : "focus", tree });
      return;
    }
    if (matchesKey(data, Key.up)) this.select(this.selected - 1);
    else if (matchesKey(data, Key.down)) this.select(this.selected + 1);
    else if (matchesKey(data, Key.pageUp)) this.select(this.selected - this.maxRows);
    else if (matchesKey(data, Key.pageDown)) this.select(this.selected + this.maxRows);
    else {
      const previous = this.input.getValue();
      this.input.handleInput(data);
      if (previous !== this.input.getValue()) this.selected = 0;
    }
    this.requestRender();
  }

  /** Mouse rows start beneath the search and spacer, just like Mover's compact modal. */
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.x < 1 || event.x >= event.width - 1) return undefined;
    const trees = this.filtered();
    if (event.y < 3 || event.y >= 3 + Math.min(this.maxRows, trees.length)) return undefined;
    if (event.type === "wheel") {
      this.select(this.selected + (event.wheelDelta ?? 0));
      this.requestRender();
      return { handled: true, render: true };
    }
    const index = this.windowStart() + event.y - 3;
    const tree = trees[index];
    if (!tree || !["move", "press", "click"].includes(event.type)) return undefined;
    this.selected = index;
    if (event.button === "left" && (event.type === "press" || event.type === "click")) this.done({ kind: "focus", tree });
    this.requestRender();
    return { handled: true, focus: true, render: true };
  }

  /** Match Mover's square border, path-first rows, right-aligned recency, and compact footer. */
  render(width: number): string[] {
    const contentWidth = Math.max(1, width - 2);
    const pad = (line: string, columns: number) => {
      const text = truncateToWidth(line, columns);
      return text + " ".repeat(Math.max(0, columns - visibleWidth(text)));
    };
    const frame = (line: string) => this.theme.fg("borderAccent", "│") + pad(line, contentWidth) + this.theme.fg("borderAccent", "│");
    const border = "─".repeat(contentWidth);
    const lines = [this.theme.fg("borderAccent", `┌${border}┐`), frame(this.input.render(contentWidth)[0] ?? ""), frame("")];
    const trees = this.filtered();
    const start = this.windowStart();
    if (!trees.length) lines.push(frame(this.theme.fg("warning", "No matching open worktrees")));
    for (let index = start; index < Math.min(trees.length, start + this.maxRows); index++) {
      const tree = trees[index];
      if (!tree) continue;
      const recency = formatMoverRecency(tree.visitedAt || null, Date.now());
      const pathWidth = Math.max(1, contentWidth - recency.length - 3);
      const label = `${index === this.selected ? "›" : " "} ${tree.path}${tree.current ? " (active)" : ""}`;
      const columns = visibleWidth(label);
      // Retain the checkout name on narrow terminals instead of showing only a shared parent path.
      const path = columns > pathWidth && pathWidth > 4
        ? `${sliceByColumn(label, 0, 2)}…${sliceByColumn(label, columns - pathWidth + 3, pathWidth - 3)}`
        : truncateToWidth(label, pathWidth);
      const row = `${pad(path, pathWidth)}   ${recency}`;
      lines.push(frame(index === this.selected ? this.theme.fg("accent", row) : row));
    }
    lines.push(frame(""), frame(this.theme.fg("dim", "↑↓ select · Enter focus · Ctrl+D delete · Esc close")), frame(this.theme.fg("dim", "Most recent first · (active) current workspace")), this.theme.fg("borderAccent", `└${border}┘`));
    return lines.map(line => truncateToWidth(line, Math.max(1, width)));
  }

  /** Refresh input layout when the theme or terminal changes. */
  invalidate(): void { this.input.invalidate(); }

  private filtered() {
    const query = this.input.getValue().trim().toLowerCase();
    return this.inventory.worktrees.filter(tree => `${tree.branch} ${tree.label} ${tree.path} ${tree.workspaceId}`.toLowerCase().includes(query));
  }

  private select(index: number): void { this.selected = Math.max(0, Math.min(Math.max(0, this.filtered().length - 1), index)); }
  private windowStart(): number { return Math.max(0, this.selected - this.maxRows + 1); }
}
