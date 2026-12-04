/**
 * Reads someone's own Instagram download (Accounts Center → Download your information, JSON) into the posts Circlo
 * can import (owner 2026-12-04, v1.4; PLAN.md "Importers"). Pure apart from reading the archive; nothing leaves the
 * device here.
 *
 * Only their own content comes across: photos, videos, captions and dates. Other people's comments, likes and tags,
 * locations and the photos' hidden details are never read. Instagram has changed the download's layout over the years,
 * so files are found by name wherever they are (posts_1.json, reels.json, stories.json, close_friends.json, and the
 * older media.json), and each media file by the end of its path.
 */
import { collector, type ImportDownload, type ImportKind } from './import-download';
import type { Archive } from './zip-reader';

type RawMedia = { uri?: string; path?: string; creation_timestamp?: number; taken_at?: string; title?: string; caption?: string };
type RawPost = { media?: RawMedia[]; title?: string; creation_timestamp?: number };

export async function readInstagram(archive: Archive): Promise<ImportDownload> {
  const c = collector(archive);
  let found = false;

  const make = (kind: ImportKind, raws: RawMedia[], text: unknown, at: number | undefined) => {
    const uris = raws.map((m) => m.uri ?? m.path).filter((u): u is string => !!u);
    const first = raws.find((m) => m.uri ?? m.path);
    const media = c.media(uris);
    // Every Instagram post has a photo or video: one whose files can't be imported is left out, caption and all.
    if (!media.length || !first) return;
    const when = at ?? first.creation_timestamp ?? (first.taken_at ? Date.parse(first.taken_at) / 1000 : undefined);
    c.add({ id: `${kind}:${first.uri ?? first.path}`, kind, at: when, text, media });
  };

  const posts = (raw: unknown, kind: ImportKind) => {
    const list = Array.isArray(raw) ? raw : ((raw as Record<string, unknown>)?.ig_archived_post_media as unknown[]) ?? [];
    for (const p of list as RawPost[]) {
      if (!p?.media?.length) continue;
      found = true;
      // A carousel has its caption and time on the post; a single photo on its only media.
      make(kind, p.media, p.title ?? p.media[0]?.title, p.creation_timestamp ?? p.media[0]?.creation_timestamp);
    }
  };
  for (const raw of await c.json(/(^|\/)posts_\d+\.json$/)) posts(raw, 'post');
  for (const raw of await c.json(/(^|\/)archived_posts\.json$/)) posts(raw, 'archived');
  for (const raw of await c.json(/(^|\/)reels\.json$/)) {
    for (const r of ((raw as { ig_reels_media?: RawPost[] })?.ig_reels_media ?? [])) {
      if (!r?.media?.length) continue;
      found = true;
      make('reel', r.media, r.title ?? r.media[0]?.title, r.creation_timestamp ?? r.media[0]?.creation_timestamp);
    }
  }
  for (const raw of await c.json(/(^|\/)stories\.json$/)) {
    for (const s of ((raw as { ig_stories?: RawMedia[] })?.ig_stories ?? [])) {
      found = true;
      make('story', [s], s.title, s.creation_timestamp);
    }
  }
  // Downloads from before 2020: one media.json with photos, videos and stories.
  for (const raw of await c.json(/(^|\/)media\.json$/)) {
    const old = raw as { photos?: RawMedia[]; videos?: RawMedia[]; stories?: RawMedia[] };
    for (const [list, kind] of [[old.photos, 'post'], [old.videos, 'post'], [old.stories, 'story']] as const) {
      for (const m of list ?? []) {
        found = true;
        make(kind, [m], m.caption, m.taken_at ? Date.parse(m.taken_at) / 1000 : undefined);
      }
    }
  }

  const closeFriends: string[] = [];
  for (const raw of await c.json(/(^|\/)close_friends\.json$/)) {
    for (const r of ((raw as { relationships_close_friends?: { title?: string; string_list_data?: { value?: string; href?: string }[] }[] })
      ?.relationships_close_friends ?? [])) {
      const d = r.string_list_data?.[0];
      const name = d?.value || r.title || d?.href?.replace(/\/+$/, '').split('/').pop();
      if (name && !closeFriends.includes(name)) closeFriends.push(name);
    }
  }

  return c.result(closeFriends, found);
}
