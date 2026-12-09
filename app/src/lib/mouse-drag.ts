import { useRef } from 'react';
import { Platform, type GestureResponderEvent } from 'react-native';

import { isTouchWeb } from '@/lib/touch-web';

/** How far a pressed mouse moves, mostly up or down, before it picks the row up. */
export const MOUSE_SLOP = 5;

/** Whether a mouse pressed and moved this far picks a row up: up or down more than sideways (sideways swipes to delete). */
export function picksUp(dx: number, dy: number): boolean {
  return Math.abs(dy) > MOUSE_SLOP && Math.abs(dy) > Math.abs(dx);
}

/**
 * Dragging a row with a mouse (owner 2026-12-09: on desktop "hold and position" didn't work). A long press waits for a
 * still mouse, but a mouse is pressed and moved at once, so the row opened instead. In a desktop browser the row is
 * picked up as soon as the pressed mouse moves up or down, and the release that drops it doesn't open it. Elsewhere
 * (the apps, phone browsers) this does nothing and the long press picks it up.
 */
export function useMouseDrag(onDrag: (() => void) | undefined) {
  const dragged = useRef(false);
  const desktop = Platform.OS === 'web' && !!onDrag && !isTouchWeb();

  const onPressIn = (e: GestureResponderEvent) => {
    dragged.current = false;
    if (!desktop) return;
    const { pageX: x, pageY: y } = e.nativeEvent;
    const move = (m: PointerEvent) => {
      if (!picksUp(m.pageX - x, m.pageY - y)) return;
      dragged.current = true;
      stop();
      onDrag?.();
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };

  /** Whether the press that just ended moved the row (so it doesn't also open). */
  const wasDragged = () => dragged.current;

  return { onPressIn, wasDragged };
}
