import { scrollerFrom, wheelPixels } from '@/lib/wheel';

type Fake = { name: string; parentElement: Fake | null; scrolls?: boolean };
const chain = (...names: string[]): Fake[] => {
  const nodes: Fake[] = names.map((name) => ({ name, parentElement: null }));
  nodes.forEach((n, i) => (n.parentElement = nodes[i + 1] ?? null));
  return nodes;
};

describe('wheel scrolling beside the web sidebar (owner 2026-12-08)', () => {
  it('turns a wheel step into pixels, whatever unit the mouse reports', () => {
    expect(wheelPixels(120, 0, 900)).toBe(120); // pixels (trackpads, most mice)
    expect(wheelPixels(3, 1, 900)).toBe(48); // lines
    expect(wheelPixels(1, 2, 900)).toBe(900); // pages
  });

  it('finds the nearest element that can scroll, without going past the frame', () => {
    const [text, card, list, column, frame, body] = chain('text', 'card', 'list', 'column', 'frame', 'body');
    list.scrolls = true;
    body.scrolls = true;
    const canScroll = (n: Fake) => !!n.scrolls;
    expect(scrollerFrom(text, column, canScroll)).toBe(list);
    expect(scrollerFrom(column, frame, canScroll)).toBeNull();
    expect(scrollerFrom(frame, body, canScroll)).toBeNull();
    expect(scrollerFrom(null, frame, canScroll)).toBeNull();
    expect(card.name).toBe('card');
  });
});
