/**
 * Reads someone's own Facebook download (Accounts Center → Download your information, JSON) into the posts Circlo can
 * import (owner 2026-12-05, v1.4; PLAN.md "Importers"). Pure apart from reading the archive; nothing leaves the device.
 *
 * What comes across, all of it the person's own:
 * - **Posts** (your_posts_N.json, or your_posts__check_ins__photos_and_videos_N.json in newer downloads): what they
 *   wrote, their photos and videos, and a link they shared, at the post's date. Posts of more than 20 photos come as
 *   several posts.
 * - **Albums** (album/N.json): photos in an album they made that weren't in a post, up to 20 to a post, with the
 *   album's name, dated by the newest photo in it.
 * - **Other** photos and videos that weren't in a post: Facebook's own albums (Mobile uploads, Profile pictures…),
 *   your_videos.json and your_uncategorized_photos.json, each as a post with its description.
 * - **Stories** (any JSON under a stories folder): off to begin with, as on Instagram.
 * - Friends' names (your_friends.json / friends.json), to invite, on this device only.
 *
 * Left out (rule 1): other people's posts on my timeline, posts in groups, check-ins' places, feelings, tags, comments,
 * likes, and posts that only reshare something from Facebook (Circlo has no reposts).
 */
import { collector, fixMetaText, type ImportDownload, type ImportKind, type ImportMedia } from './import-download';
import type { Archive } from './zip-reader';

type FbMedia = { uri?: string; creation_timestamp?: number; title?: string; description?: string };
type FbData = { media?: FbMedia; external_context?: { url?: string }; text?: string };
type FbPost = { timestamp?: number; title?: string; data?: { post?: string }[]; attachments?: { data?: FbData[] }[] } & FbMedia;
type FbAlbum = { name?: string; photos?: FbMedia[]; description?: string };

/** Facebook's own albums, not ones the person made and named: their photos come one to a post. */
const OWN_ALBUMS = /^(mobile uploads|timeline photos|profile pictures|cover photos|untitled album|instagram photos|videos)$/i;

/** A link to something on Facebook or Instagram: what someone else posted, shared on. */
const FACEBOOK_LINK = /^https?:\/\/([a-z0-9-]+\.)*(facebook\.com|fb\.com|fb\.watch|fb\.me|instagram\.com)(\/|$)/i;

/** The list in a file: the file itself, or the first list in it (`{ "videos_v2": [...] }`). */
function listIn(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') for (const v of Object.values(raw)) if (Array.isArray(v)) return v;
  return [];
}

export async function readFacebook(archive: Archive): Promise<ImportDownload> {
  const c = collector(archive);
  let found = false;
  /** Files already in a post (by their path in the archive), so albums and the rest don't bring them twice. */
  const used = new Set<string>();
  const take = (media: ImportMedia[]) => {
    const fresh = media.filter((m) => !used.has(m.path));
    fresh.forEach((m) => used.add(m.path));
    return fresh;
  };
  const uriOf = (m: FbMedia | undefined) => (typeof m?.uri === 'string' ? m.uri : undefined);

  /** A post, or a story written like one. */
  const post = (p: FbPost, kind: ImportKind) => {
    const raws: FbMedia[] = [];
    let link: string | undefined;
    let reshare = false;
    for (const a of p.attachments ?? []) {
      for (const d of a.data ?? []) {
        if (uriOf(d.media)) raws.push(d.media!);
        const url = d.external_context?.url;
        if (typeof url === 'string' && url) {
          if (FACEBOOK_LINK.test(url)) reshare = true;
          else link ??= url;
        }
      }
    }
    // A story or loose item can be one media file itself.
    if (uriOf(p)) raws.push(p);
    const media = take(c.media(raws.map((m) => m.uri!)));
    // Something from Facebook shared on, with none of my own photos: someone else's post (rule 1, no reposts).
    if (reshare && !media.length) return;
    let text = fixMetaText((p.data ?? []).map((d) => d.post).find((t): t is string => typeof t === 'string' && !!t.trim()) ?? '').trim();
    if (!text && raws.length === 1) text = fixMetaText(raws[0].description ?? '').trim();
    if (link && !text.includes(link)) text = text ? `${text}\n\n${link}` : link;
    const at = p.timestamp ?? raws[0]?.creation_timestamp;
    const first = uriOf(raws[0]);
    c.add({ id: first ? `${kind}:${first}` : `${kind}:t${at}:${text.slice(0, 40)}`, kind, at, text, media });
  };

  for (const raw of await c.json(/(^|\/)your_posts(?![a-z_]*group)[a-z_]*?(_\d+)?\.json$/)) {
    for (const p of listIn(raw) as FbPost[]) {
      if (!p || typeof p !== 'object') continue;
      found = true;
      post(p, 'post');
    }
  }

  /** A photo or video that wasn't in a post, as a post of its own with what was written on it. */
  const single = (m: FbMedia) => {
    const media = take(c.media([m.uri!]));
    if (media.length) c.add({ id: `other:${m.uri}`, kind: 'other', at: m.creation_timestamp, text: m.description, media });
  };

  for (const raw of await c.json(/(^|\/)album\/\d+\.json$/)) {
    const album = raw as FbAlbum;
    const photos = (album?.photos ?? []).filter((m) => uriOf(m)).sort((a, b) => (a.creation_timestamp ?? 0) - (b.creation_timestamp ?? 0));
    if (!photos.length) continue;
    found = true;
    const name = fixMetaText(album.name ?? '').trim();
    if (!name || OWN_ALBUMS.test(name)) {
      // Facebook's own albums: each photo is a post of its own.
      for (const m of photos) single(m);
      continue;
    }
    // An album I made: up to 20 photos to a post, with its name, at the newest photo's date.
    const fresh = photos.map((m) => ({ m, media: take(c.media([m.uri!])) })).filter((x) => x.media.length);
    for (let i = 0; i < fresh.length; i += 20) {
      const chunk = fresh.slice(i, i + 20);
      c.add({ id: `album:${chunk[0].m.uri}`, kind: 'album', at: chunk[chunk.length - 1].m.creation_timestamp, text: name, media: chunk.flatMap((x) => x.media) });
    }
  }

  for (const raw of await c.json(/(^|\/)(your_videos|your_uncategori[sz]ed_photos)\.json$/)) {
    for (const m of listIn(raw) as FbMedia[]) {
      if (!uriOf(m)) continue;
      found = true;
      single(m);
    }
  }

  for (const raw of await c.json(/(^|\/)stories\/[^/]+\.json$/)) {
    for (const s of listIn(raw) as FbPost[]) {
      if (s && typeof s === 'object') post(s, 'story');
    }
  }

  const friends: string[] = [];
  for (const raw of await c.json(/(^|\/)(your_)?friends\.json$/)) {
    for (const f of listIn(raw) as { name?: string }[]) {
      const name = typeof f?.name === 'string' ? fixMetaText(f.name).trim() : '';
      if (name && !friends.includes(name)) friends.push(name);
    }
  }

  return c.result(friends, found);
}
