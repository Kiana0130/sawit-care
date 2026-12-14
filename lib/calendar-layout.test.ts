import { describe, expect, it } from 'vitest';
import { BORDER, CALENDAR_WIDTH, CELL, COLUMNS, GRID_WIDTH, PADDING, contentWidth } from '@/lib/calendar-layout';

describe('calendar-layout', () => {
  it('fits exactly seven cells, so "Sab" cannot wrap onto a second row', () => {
    expect(contentWidth()).toBe(GRID_WIDTH);
    expect(contentWidth()).toBe(CELL * COLUMNS);
  });

  it('would have been 2px short with the old border-box arithmetic', () => {
    // The regression: width = CELL*7 + padding left no room for the border.
    const oldWidth = CELL * COLUMNS + PADDING * 2;
    expect(contentWidth(oldWidth)).toBe(GRID_WIDTH - BORDER * 2);
    expect(contentWidth(oldWidth)).toBeLessThan(GRID_WIDTH);
  });

  it('keeps the outer width bigger than the grid by border and padding only', () => {
    expect(CALENDAR_WIDTH - GRID_WIDTH).toBe(PADDING * 2 + BORDER * 2);
  });
});
