import { Input, Key, matchesKey, type TuiMouseEvent, type TuiMouseEventResult } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { HERDR_PANEL_INSET, renderHerdrPanel } from "../herdfast/herdr-panel.ts";

/** New starts an independent Pi session; fork preserves the current conversation in a new session. */
export type HerdrCreateSelection = { readonly branch: string; readonly sessionMode: "new" | "fork" };

/** Branch entry and session-mode toggle share one padded floating panel; opening it has no side effects. */
export class HerdrCreateForm {
  private readonly input = new Input({ prompt: "branch: " });
  private sessionMode: "new" | "fork" = "new";
  private error = "";

  constructor(private readonly theme: Pick<Theme, "fg">, private readonly done: (selection: HerdrCreateSelection | undefined) => void, private readonly requestRender: () => void) {}

  /** Forward keyboard focus and the cursor to the branch input. */
  get focused(): boolean { return this.input.focused; }
  set focused(value: boolean) { this.input.focused = value; }

  /** Shift+Tab toggles New/Fork without changing the branch text; Enter submits and Escape cancels. */
  handleInput(data: string): void {
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl("c"))) { this.done(undefined); return; }
    if (matchesKey(data, Key.shift("tab"))) this.toggleSessionMode();
    else if (matchesKey(data, Key.enter)) {
      const branch = this.input.getValue().trim();
      if (!branch || branch.startsWith("-") || /\s/.test(branch)) this.error = "Enter a branch name without spaces or a leading dash.";
      else { this.done({ branch, sessionMode: this.sessionMode }); return; }
    } else {
      this.input.handleInput(data);
      this.error = "";
    }
    this.requestRender();
  }

  /** Clicking the session toggle is equivalent to Shift+Tab. */
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== "press" || event.button !== "left" || event.y !== 6 || event.x < HERDR_PANEL_INSET || event.x >= event.width - HERDR_PANEL_INSET) return undefined;
    this.toggleSessionMode();
    this.requestRender();
    return { handled: true, render: true };
  }

  /** Keep the selected session mode visible inside a bordered and padded floating window. */
  render(width: number): string[] {
    return renderHerdrPanel([
      this.theme.fg("accent", "Herdr Create"),
      "",
      ...this.input.render(Math.max(1, width - HERDR_PANEL_INSET * 2)),
      "",
      this.theme.fg("accent", `Pi session: ${this.sessionMode === "new" ? "[New]  Fork" : "New  [Fork]"} · Shift+Tab`),
      this.theme.fg(this.error ? "warning" : "dim", this.error || "Enter create and focus · Esc cancel"),
    ], width, this.theme);
  }

  /** Refresh input layout when the terminal or theme changes. */
  invalidate(): void { this.input.invalidate(); }

  private toggleSessionMode(): void { this.sessionMode = this.sessionMode === "new" ? "fork" : "new"; }
}
