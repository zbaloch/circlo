/**
 * Where my small picture sits on a call (owner 2026-12-02): it can be dragged anywhere and settles in the nearest
 * corner, clear of the top bar and the call's buttons. Pure, so the gesture code stays small.
 */
export type Point = { x: number; y: number };

const MARGIN = 16;
/** How far ahead a flick carries the picture (seconds of its speed). */
const THROW = 0.15;

/** Top-left, top-right, bottom-left, bottom-right; `room` is what the top bar and the buttons take. */
export function pipCorners(area: { width: number; height: number }, size: { width: number; height: number }, room: { top: number; bottom: number }): Point[] {
  const left = MARGIN;
  const right = Math.max(MARGIN, area.width - size.width - MARGIN);
  const top = room.top;
  const bottom = Math.max(top, area.height - room.bottom - size.height);
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: left, y: bottom },
    { x: right, y: bottom },
  ];
}

/** The corner (index) it settles in, let go at `at` moving at `velocity` (points per second). */
export function pipSnap(at: Point, velocity: Point, corners: Point[]): number {
  'worklet';
  const x = at.x + velocity.x * THROW;
  const y = at.y + velocity.y * THROW;
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < corners.length; i++) {
    const d = (corners[i].x - x) ** 2 + (corners[i].y - y) ** 2;
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  return best;
}

/** The buttons and the name hide after a moment only while their picture fills the screen during the call. */
export function callChromeHidesItself(s: { phase: string; theirVideo: boolean }): boolean {
  return s.phase === 'connected' && s.theirVideo;
}
