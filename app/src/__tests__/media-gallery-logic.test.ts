// Owner 2026-12-10 (v1.4.1): a profile's Media tab is a list (the posts, as now) or a grid: every photo and video as
// a square, newest first, and a photo opens the viewer where all the grid's photos swipe. Owner 2026-12-11: its videos
// are in that viewer too, so I slide through photos and videos alike.
import { galleryIndex, galleryRows, galleryTiles } from '@/lib/view-logic';

const img = (k: string) => ({ objectKey: k, url: `https://x/${k}`, type: 'image' as const, width: 1, height: 1 });
const vid = (k: string) => ({ ...img(k), type: 'video' as const, durationMs: 3000 });
const post = (id: string, media: object[]) => ({ postId: id, media }) as never;

describe('the Media grid', () => {
  it('has every photo and video of every post, in the posts’ order', () => {
    const tiles = galleryTiles([post('p1', [img('a'), vid('b')]), post('p2', []), post('p3', [img('c')])]);
    expect(tiles.map((t) => [t.postId, t.media.objectKey])).toEqual([
      ['p1', 'a'],
      ['p1', 'b'],
      ['p3', 'c'],
    ]);
    expect(new Set(tiles.map((t) => t.key)).size).toBe(3);
  });

  it('lays them out three to a row', () => {
    expect(galleryRows([1, 2, 3, 4, 5, 6, 7])).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(galleryRows([])).toEqual([]);
  });

  it('opens a photo or a video at its place among all the photos and videos', () => {
    const tiles = galleryTiles([post('p1', [img('a'), vid('b')]), post('p3', [img('c')])]);
    const media = tiles.map((t) => t.media);
    expect(galleryIndex(tiles, tiles[2])).toEqual({ media, index: 2 });
    expect(galleryIndex(tiles, tiles[1])).toEqual({ media, index: 1 });
  });
});
