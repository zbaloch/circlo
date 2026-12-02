import { callChromeHidesItself, pipCorners, pipSnap } from '@/lib/pip';

// The small picture of me on a call (owner 2026-12-02: "users cant move the tiny window of their own out of the way").
describe('my picture on a call', () => {
  const area = { width: 400, height: 800 };
  const size = { width: 112, height: 160 };
  const room = { top: 60, bottom: 200 };
  const corners = pipCorners(area, size, room);

  it('has four corners inside the screen, clear of the top bar and the buttons', () => {
    expect(corners).toEqual([
      { x: 16, y: 60 },
      { x: 272, y: 60 },
      { x: 16, y: 440 },
      { x: 272, y: 440 },
    ]);
  });

  it('snaps to the nearest corner when let go', () => {
    expect(pipSnap({ x: 30, y: 70 }, { x: 0, y: 0 }, corners)).toBe(0);
    expect(pipSnap({ x: 250, y: 400 }, { x: 0, y: 0 }, corners)).toBe(3);
    expect(pipSnap({ x: 100, y: 380 }, { x: 0, y: 0 }, corners)).toBe(2);
  });

  it('follows a flick: thrown towards the other side, it lands there', () => {
    // Let go near the top left, but flicked right and down.
    expect(pipSnap({ x: 40, y: 80 }, { x: 2500, y: 3000 }, corners)).toBe(3);
  });

  it('keeps out of the way on a small screen', () => {
    const tiny = pipCorners({ width: 200, height: 300 }, size, room);
    for (const c of tiny) expect(c.y).toBeGreaterThanOrEqual(room.top);
  });
});

describe('the buttons over a video call', () => {
  it('hide by themselves only while their picture fills the screen and the call is on', () => {
    expect(callChromeHidesItself({ phase: 'connected', theirVideo: true })).toBe(true);
    expect(callChromeHidesItself({ phase: 'connected', theirVideo: false })).toBe(false);
    expect(callChromeHidesItself({ phase: 'connecting', theirVideo: true })).toBe(false);
    expect(callChromeHidesItself({ phase: 'ended', theirVideo: true })).toBe(false);
  });
});
