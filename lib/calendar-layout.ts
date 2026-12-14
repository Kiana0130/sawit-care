/**
 * Calendar geometry.
 *
 * React Native lays out with border-box, so a container's `width` includes its
 * border and padding. The calendar was sized `CELL * 7 + padding`, which left
 * only 306px of content for 308px of cells: the seventh weekday ("Sab") wrapped
 * onto a second row and every date was drawn one column off, so the whole month
 * read as the wrong weekday. Keeping the arithmetic here makes it testable.
 */
export const CELL = 44;
export const PADDING = 8;
export const BORDER = 1;
export const COLUMNS = 7;

/** Width of the seven-cell rows, and of the grid's content box. */
export const GRID_WIDTH = CELL * COLUMNS;

/** Outer width of the calendar box, including border and padding. */
export const CALENDAR_WIDTH = GRID_WIDTH + PADDING * 2 + BORDER * 2;

/** Content width actually available inside the calendar box. */
export function contentWidth(outerWidth: number = CALENDAR_WIDTH): number {
  return outerWidth - PADDING * 2 - BORDER * 2;
}
