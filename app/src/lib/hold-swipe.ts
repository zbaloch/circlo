/**
 * Swipe to delete in a phone's browser (owner 2026-12-03): the row is swiped only after the finger has held it still
 * for a moment, so any other touch, a quick flick included, is a scroll the browser keeps. Plain functions, for tests.
 */

/** How long a finger holds a row before it can be swiped. */
export const HOLD_MS = 300;
/** How far a finger may wander while holding (and the sideways move that starts a swipe). */
export const HOLD_SLOP = 8;
/** How far the row moves to show Delete (its button's width, w-24). */
export const DELETE_WIDTH = 96;

/** Whether this move is a swipe of the row: only after a hold, and only sideways. */
export function takesSwipe(held: boolean, dx: number, dy: number): boolean {
  return held && Math.abs(dx) > HOLD_SLOP && Math.abs(dx) > Math.abs(dy);
}

/** Where the row sits for a finger moved `dx` from where it was (open or closed): never right, never past Delete. */
export function rowOffset(dx: number, open: boolean): number {
  return Math.max(-DELETE_WIDTH, Math.min(0, (open ? -DELETE_WIDTH : 0) + dx));
}

/** Whether the row stays open on Delete when the finger lets go. */
export function opensOnRelease(dx: number, open: boolean): boolean {
  return rowOffset(dx, open) < -DELETE_WIDTH / 2;
}
