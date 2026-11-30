import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";

/** Floating Herdr panels reserve one border column and two padding columns on each side. */
export const HERDR_PANEL_INSET = 3;

/** Render a padded, fully filled border without exceeding terminal column width. */
export function renderHerdrPanel(lines: ReadonlyArray<string>, width: number, theme: Pick<Theme, "fg">): string[] {
  const columns = Math.max(1, width);
  if (columns < 7) return lines.map(line => truncateToWidth(line, columns));
  const contentWidth = columns - HERDR_PANEL_INSET * 2;
  const border = (left: string, right: string) => theme.fg("borderAccent", left + "─".repeat(columns - 2) + right);
  const row = (line: string) => {
    const text = truncateToWidth(line, contentWidth);
    return theme.fg("borderAccent", "│") + "  " + text + " ".repeat(Math.max(0, contentWidth - visibleWidth(text))) + "  " + theme.fg("borderAccent", "│");
  };
  return [border("╭", "╮"), row(""), ...lines.map(row), row(""), border("╰", "╯")];
}
