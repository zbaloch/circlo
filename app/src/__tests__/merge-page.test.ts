import { keepLoaded } from '@/lib/merge-page';

type P = { id: string; at: number };
const p = (id: string, at: number): P => ({ id, at });
const id = (x: P) => x.id;
const at = (x: P) => x.at;

// Owner 2026-12-08: back from a post far down a profile, the list jumped near the top (it was cut to its first page).
describe('keepLoaded: a fresh first page without losing what was scrolled to', () => {
  const loaded = [p('a', 9), p('b', 8), p('c', 7), p('d', 6), p('e', 5), p('f', 4)];

  it('keeps everything past the fresh first page', () => {
    expect(keepLoaded(loaded, [p('a', 9), p('b', 8)], { id, at, more: true }).map(id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('takes the fresh page’s changes: a new post on top, one deleted inside it', () => {
    expect(keepLoaded(loaded, [p('new', 10), p('a', 9), p('c', 7)], { id, at, more: true }).map(id)).toEqual(['new', 'a', 'c', 'd', 'e', 'f']);
  });

  it('is the fresh page alone when that is everything there is', () => {
    expect(keepLoaded(loaded, [p('a', 9), p('b', 8)], { id, at, more: false }).map(id)).toEqual(['a', 'b']);
  });

  it('is the fresh page when nothing was loaded before', () => {
    expect(keepLoaded(null, [p('a', 9)], { id, at, more: true }).map(id)).toEqual(['a']);
  });

  it('works oldest first too', () => {
    const oldest = [...loaded].reverse();
    expect(keepLoaded(oldest, [p('f', 4), p('e', 5)], { id, at, more: true, oldestFirst: true }).map(id)).toEqual(['f', 'e', 'd', 'c', 'b', 'a']);
  });
});
