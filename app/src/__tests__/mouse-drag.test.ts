import { MOUSE_SLOP, picksUp } from '@/lib/mouse-drag';

// Owner 2026-12-09: on desktop, holding a to-do and moving it didn't work, because a mouse is pressed and moved at
// once and the row opened instead. A pressed mouse that moves up or down picks the row up straight away.
describe('dragging a row with a mouse', () => {
  it('a press that barely moves is a click', () => {
    expect(picksUp(0, MOUSE_SLOP)).toBe(false);
    expect(picksUp(2, -3)).toBe(false);
  });

  it('a move up or down picks the row up', () => {
    expect(picksUp(0, MOUSE_SLOP + 1)).toBe(true);
    expect(picksUp(3, -20)).toBe(true);
  });

  it('a sideways move is left to swipe to delete', () => {
    expect(picksUp(-40, 10)).toBe(false);
  });
});
