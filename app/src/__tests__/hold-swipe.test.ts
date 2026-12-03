import { DELETE_WIDTH, HOLD_MS, HOLD_SLOP, opensOnRelease, rowOffset, takesSwipe } from '@/lib/hold-swipe';

// Owner 2026-12-03: in a phone's browser, swipe to delete stays, but only after the finger holds the row; any other
// touch is a scroll and belongs to the browser.
describe('hold, then swipe (a phone’s browser)', () => {
  it('a finger that hasn’t held still is a scroll, whichever way it goes', () => {
    expect(takesSwipe(false, -60, 2)).toBe(false);
    expect(takesSwipe(false, -5, -200)).toBe(false);
  });

  it('after a hold, a sideways move is a swipe; an up or down one still scrolls', () => {
    expect(takesSwipe(true, -HOLD_SLOP - 1, 2)).toBe(true);
    expect(takesSwipe(true, -HOLD_SLOP + 1, 0)).toBe(false);
    expect(takesSwipe(true, -20, 40)).toBe(false);
  });

  it('the row follows the finger left, as far as the Delete button and no further, and never right', () => {
    expect(rowOffset(-30, false)).toBe(-30);
    expect(rowOffset(-500, false)).toBe(-DELETE_WIDTH);
    expect(rowOffset(40, false)).toBe(0);
    // Open, a move right closes it.
    expect(rowOffset(30, true)).toBe(-DELETE_WIDTH + 30);
    expect(rowOffset(500, true)).toBe(0);
  });

  it('let go past halfway: it stays open on Delete; otherwise it closes', () => {
    expect(opensOnRelease(-DELETE_WIDTH / 2 - 1, false)).toBe(true);
    expect(opensOnRelease(-20, false)).toBe(false);
    expect(opensOnRelease(20, true)).toBe(true);
    expect(opensOnRelease(DELETE_WIDTH, true)).toBe(false);
  });

  it('a hold is a moment, not a long press', () => {
    expect(HOLD_MS).toBeGreaterThanOrEqual(250);
    expect(HOLD_MS).toBeLessThanOrEqual(500);
  });
});
