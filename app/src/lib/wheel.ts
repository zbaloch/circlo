/**
 * Pure parts of scrolling beside the web app's sidebar (lib/wide-scroll): the page in the middle column scrolls with
 * the wheel wherever the pointer is, as on X (owner 2026-12-08).
 */

/** The `id`s (nativeID) of the app frame and its middle column. */
export const FRAME_ID = 'circlo-frame';
export const COLUMN_ID = 'circlo-column';

/** A wheel event's delta in pixels: browsers report pixels, lines (mode 1) or pages (mode 2). */
export function wheelPixels(delta: number, mode: number, pageHeight: number): number {
  if (mode === 1) return delta * 16;
  if (mode === 2) return delta * pageHeight;
  return delta;
}

/** The nearest element from `start` upwards, stopping before `stop`, that can scroll. */
export function scrollerFrom<T extends { parentElement: T | null }>(start: T | null, stop: T | null, canScroll: (el: T) => boolean): T | null {
  for (let el = start; el && el !== stop; el = el.parentElement) {
    if (canScroll(el)) return el;
  }
  return null;
}
