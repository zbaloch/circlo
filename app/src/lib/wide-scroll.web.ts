/**
 * Scrolling beside the web app's sidebar (owner 2026-12-08: "only the middle part scrolls but has no scrollbar", as
 * on X). Each page scrolls inside the 600px column, so its scrollbar sits in the middle of the screen: while the
 * sidebar shows, the column's scrollbars are thin and quiet (owner: "a smaller subtle one rather the default bigger of
 * the browser"), and the wheel scrolls the page in the column wherever the pointer is: over the sidebar or the empty
 * space either side. A sidebar taller than the window still scrolls itself, and
 * dialogs and sheets (drawn outside the frame) are left alone.
 */
import { useEffect } from 'react';

import { COLUMN_ID, FRAME_ID, scrollerFrom, wheelPixels } from './wheel';

/**
 * 6px, rounded, a see-through grey that suits light and dark, no track. Chrome, Edge and Safari take the -webkit- rules
 * (Chrome only while scrollbar-width is unset, so bars a screen hides stay hidden); Firefox takes scrollbar-width,
 * under :where() so it never outranks a hidden bar's `none`.
 */
const THUMB = 'rgba(128,128,128,0.35)';
const THIN_SCROLLBARS =
  `:where(#${COLUMN_ID}) *::-webkit-scrollbar{width:6px;height:6px}` +
  `:where(#${COLUMN_ID}) *::-webkit-scrollbar-track{background:transparent}` +
  `:where(#${COLUMN_ID}) *::-webkit-scrollbar-thumb{background:${THUMB};border-radius:3px}` +
  `:where(#${COLUMN_ID}) *::-webkit-scrollbar-thumb:hover{background:rgba(128,128,128,0.6)}` +
  `@supports not selector(::-webkit-scrollbar){:where(#${COLUMN_ID}) *{scrollbar-width:thin;scrollbar-color:${THUMB} transparent}}`;

/** Whether the element scrolls up and down and has room to go further by dy. */
function canScroll(el: Element, dy: number): boolean {
  if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY) || el.scrollHeight <= el.clientHeight) return false;
  return dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
}

export function useWideScroll(on: boolean): void {
  useEffect(() => {
    if (!on || typeof document === 'undefined') return;
    const style = document.createElement('style');
    style.textContent = THIN_SCROLLBARS;
    document.head.appendChild(style);

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.defaultPrevented) return; // pinch to zoom
      const frame = document.getElementById(FRAME_ID);
      const column = document.getElementById(COLUMN_ID);
      const target = e.target instanceof Element ? e.target : null;
      // Inside the column the browser scrolls as usual; outside the frame is a dialog or sheet.
      if (!frame || !column || !target || !frame.contains(target) || column.contains(target)) return;
      const dy = wheelPixels(e.deltaY, e.deltaMode, window.innerHeight);
      if (!dy || scrollerFrom<Element>(target, frame, (el) => canScroll(el, dy))) return;
      const box = column.getBoundingClientRect();
      const y = Math.min(Math.max(e.clientY, box.top + 1), box.bottom - 1);
      const under = document.elementFromPoint(box.left + box.width / 2, y);
      const scroller = scrollerFrom<Element>(under, column, (el) => canScroll(el, dy));
      if (!scroller) return;
      e.preventDefault();
      scroller.scrollBy({ top: dy });
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('wheel', onWheel);
      style.remove();
    };
  }, [on]);
}
