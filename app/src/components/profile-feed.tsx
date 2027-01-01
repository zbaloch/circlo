import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState, type ReactElement } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Avatar } from "@/components/avatar";
import { GalleryRow, MediaLayoutBar, type MediaLayout } from "@/components/media-gallery";
import { usePostActions } from "@/components/post-actions";
import { PostCard } from "@/components/post-card";
import { emptyFilterText, filterValue, PostFilterBar, postFilterOptions } from "@/components/post-filter-bar";
import { emptyYearText, OrderChip, PostOrderBar } from "@/components/post-order-bar";
import { ReplyCard } from "@/components/reply-card";
import { ShelfFilterChips, ShelfGrid } from "@/components/shelf-ui";
import { TheirShelfSheet } from "@/components/their-shelf-sheet";
import { Spinner } from "@/components/ui/spinner";
import { Text } from "@/components/ui/text";
import { loadAddressBook, type AddressBook } from "@/lib/addressbook";
import { openViewer, photoAttachment, putPosts, useFeed } from "@/lib/feed-store";
import type { StoredAccount } from "@/lib/keystore";
import { fetchAuthorPosts, fetchPostYears, type FeedPost, type PostOrder, type YearCount } from "@/lib/posts";
import { fetchShelf, type ShelfEntry, type ShelfFilter, type ShelfStateFilter } from "@/lib/shelf";
import { keepLoaded } from "@/lib/merge-page";
import { fetchUserReplies, type UserReply } from "@/lib/thread";
import { useNow } from "@/lib/use-now";
import { galleryRows, galleryTiles, postsForTab, profileTabs, type GalleryTile, type ProfileTab } from "@/lib/view-logic";
import { ContentText } from "@/components/content-text";

const TAB_LABEL: Record<ProfileTab, string> = {
  posts: "Posts",
  replies: "Replies",
  shelf: "Shelf",
  media: "Media",
  likes: "Likes",
};

type Props = {
  account: StoredAccount;
  userId: string;
  name: string;
  handle?: string;
  bio?: string;
  avatarUrl?: string | null;
  friendCount?: number;
  /** Buttons under the bio (Edit profile, Preview as…, Move, Unfriend…). */
  actions?: ReactElement;
  /** Buttons on the right of the avatar, X / Bluesky style. */
  headerRight?: ReactElement;
  /** Extra content above the tabs. */
  extra?: ReactElement;
};

/**
 * Profile (PLAN.md 2A): photo (tap to see it full screen), name, @handle, bio, friend count, then Posts | Replies | Media | Likes. Replies
 * lists their replies on posts I can see, each with the post it answers.
 */
export function ProfileFeed({
  account,
  userId,
  name,
  handle,
  bio,
  avatarUrl,
  friendCount,
  actions,
  headerRight,
  extra,
}: Props) {
  const own = userId === account.userId;
  const timeline = useFeed();
  const [book, setBook] = useState<AddressBook | null>(null);
  const [tab, setTab] = useState<ProfileTab>("posts");
  // The Media tab as a list of the posts (the normal view) or a grid of every photo and video (owner 2026-12-10).
  const [mediaLayout, setMediaLayout] = useState<MediaLayout>("list");
  const [authored, setAuthored] = useState<FeedPost[] | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // My own profile can show only the posts shared with Only me, Everyone or one circle.
  const [filterKey, setFilterKey] = useState("all");
  const filterOptions = own ? postFilterOptions(book) : [];
  const filterOption = filterOptions.find((o) => o.key === filterKey);
  const audience = own && filterOption ? filterValue(filterKey) : undefined;
  // Newest or oldest first, and one year or all (owner 2026-12-08), offering only the years with posts I may see.
  const [order, setOrder] = useState<PostOrder>("newest");
  const [year, setYear] = useState<number>();
  const [years, setYears] = useState<YearCount[]>([]);
  // Answers to an earlier filter that arrive late are ignored.
  const loadId = useRef(0);
  // What's loaded, and for which person and filter: coming back from a post keeps it (lib/merge-page).
  const authoredRef = useRef<{ key: string; posts: FeedPost[] } | null>(null);
  const repliesRef = useRef<UserReply[] | null>(null);
  const [replies, setReplies] = useState<UserReply[] | null>(null);
  const [repliesMore, setRepliesMore] = useState(true);
  // Shelf: all of mine on my own profile; on theirs, what their posts I can see are about.
  const [shelf, setShelf] = useState<ShelfEntry[] | null>(null);
  // On someone else's Shelf: the item opened, and my own Shelf (to say whether I have it, and add it if not).
  const [theirs, setTheirs] = useState<ShelfEntry | null>(null);
  const [mine, setMine] = useState<ShelfEntry[]>([]);
  const [shelfFilter, setShelfFilter] = useState<ShelfFilter>("all");
  const [shelfState, setShelfState] = useState<ShelfStateFilter>("all");
  const now = useNow();

  const loadReplies = useCallback(() => {
    const before = repliesRef.current;
    fetchUserReplies(account, userId).then(
      (r) => {
        const all = keepLoaded(before, r, { id: (x) => x.reply.replyId, at: (x) => x.reply.createdAtMs, more: r.length >= 30 });
        repliesRef.current = all;
        setReplies(all);
        if (all.length === r.length) setRepliesMore(r.length >= 30);
      },
      () => setReplies([]),
    );
  }, [account, userId]);

  const loadShelf = useCallback(() => {
    fetchShelf(account, userId).then(setShelf, () => setShelf([]));
    if (!own) fetchShelf(account, account.userId).then(setMine, () => {});
  }, [account, userId, own, setMine]);

  const load = useCallback(() => {
    loadAddressBook(account).then(setBook, () => {});
    const id = ++loadId.current;
    const key = `${userId}|${audience ?? ''}|${order}|${year ?? ''}`;
    const before = authoredRef.current?.key === key ? authoredRef.current.posts : null;
    fetchPostYears(userId, audience).then(
      (y) => {
        if (id === loadId.current) setYears(y);
      },
      () => {},
    );
    fetchAuthorPosts(account, userId, { audience, order, year }).then(
      (page) => {
        if (id !== loadId.current) return;
        putPosts(page.posts);
        const all = keepLoaded(before, page.posts, { id: (x) => x.postId, at: (x) => x.createdAtMs, more: page.hasMore, oldestFirst: order === "oldest" });
        authoredRef.current = { key, posts: all };
        setAuthored(all);
        // Older posts already loaded past the first page: keep the cursor that continues after them.
        if (all.length === page.posts.length) {
          setCursor(page.cursor);
          setHasMore(page.hasMore);
        }
      },
      () => {
        if (id === loadId.current) setAuthored([]);
      },
    );
  }, [account, userId, audience, order, year]);
  useFocusEffect(load);
  useFocusEffect(
    useCallback(() => {
      if (tab === "replies") loadReplies();
      if (tab === "shelf") loadShelf();
    }, [tab, loadReplies, loadShelf]),
  );
  const actionsFor = usePostActions(account, book, { onChange: load });

  const more = async () => {
    if (tab === "replies") {
      const last = replies?.[replies.length - 1];
      if (!last || !repliesMore || loadingMore) return;
      setLoadingMore(true);
      try {
        const page = await fetchUserReplies(account, userId, new Date(last.reply.createdAtMs).toISOString());
        const all = [...(repliesRef.current ?? []), ...page];
        repliesRef.current = all;
        setReplies(all);
        setRepliesMore(page.length >= 30);
      } finally {
        setLoadingMore(false);
      }
      return;
    }
    if (!hasMore || loadingMore || !cursor) return;
    setLoadingMore(true);
    const id = loadId.current;
    try {
      const page = await fetchAuthorPosts(account, userId, { before: cursor, audience, order, year });
      if (id !== loadId.current) return;
      putPosts(page.posts);
      const all = [...(authoredRef.current?.posts ?? []), ...page.posts];
      authoredRef.current = { key: `${userId}|${audience ?? ''}|${order}|${year ?? ''}`, posts: all };
      setAuthored(all);
      setCursor(page.cursor);
      setHasMore(page.hasMore);
    } finally {
      setLoadingMore(false);
    }
  };

  // Prefer the live copy from the store so likes and reply counts stay in sync with the thread view.
  const live = (authored ?? []).map(
    (p) => timeline.posts.find((t) => t.postId === p.postId) ?? p,
  );
  type Row = { key: string; post?: FeedPost; reply?: UserReply; shelfGrid?: boolean; gallery?: GalleryTile[] };
  const tiles = tab === "media" && mediaLayout === "grid" ? galleryTiles(postsForTab("media", live, timeline.posts)) : [];
  const data: Row[] =
    tab === "media" && mediaLayout === "grid"
      ? galleryRows(tiles).map((row) => ({ key: `grid-${row[0].key}`, gallery: row }))
      : tab === "shelf"
      ? shelf?.length
        ? [{ key: "shelf-grid", shelfGrid: true }]
        : []
      : tab === "replies"
      ? (replies ?? []).map((r) => ({ key: r.reply.replyId, reply: r }))
      : postsForTab(tab, live, timeline.posts).map((p) => ({ key: p.postId, post: p }));
  const waiting = tab === "shelf" ? shelf === null : tab === "replies" ? replies === null : authored === null;

  return (
    <>
      <FlatList
        className="flex-1 bg-surface dark:bg-surface-dark"
        data={data}
        keyExtractor={(r) => r.key}
        onEndReached={tab === "likes" || tab === "shelf" ? undefined : more}
        onEndReachedThreshold={0.5}
        ListHeaderComponent={
          <View>
            {/* No banner (owner decision 2026-11-20: there's no way to set one): the photo leads, larger. */}
            <View className="gap-2 px-4 pt-4">
              <View className="flex-row items-start justify-between">
                {avatarUrl ? (
                  <Pressable
                    accessibilityRole="imagebutton"
                    accessibilityLabel={`${name}’s photo`}
                    accessibilityHint="Opens it full screen"
                    onPress={() => {
                      openViewer([photoAttachment(avatarUrl)], 0);
                      router.push("/viewer");
                    }}
                  >
                    <Avatar size="xl" id={userId} name={name} uri={avatarUrl} />
                  </Pressable>
                ) : (
                  <Avatar size="xl" id={userId} name={name} uri={avatarUrl} />
                )}
                {headerRight ? <View className="ml-3 mt-2 flex-1 flex-row flex-wrap items-center justify-end gap-2">{headerRight}</View> : null}
              </View>
              <Text className="text-2xl font-bold text-ink dark:text-ink-dark">
                {name}
              </Text>
              {handle ? (
                <Text className="text-muted dark:text-muted-dark">
                  @{handle}
                </Text>
              ) : null}
              {bio ? (
                <ContentText text={bio} selectable className="text-base text-ink dark:text-ink-dark" />
              ) : null}
              {friendCount !== undefined ? (
                <Text className="text-muted dark:text-muted-dark">
                  <Text className="font-bold text-ink dark:text-ink-dark">
                    {friendCount}
                  </Text>{" "}
                  {friendCount === 1 ? "person" : "people"}
                </Text>
              ) : null}
              {actions}
              {extra}
            </View>
            <View
              className="mt-3 flex-row border-b border-border dark:border-border-dark"
              accessibilityRole="tablist"
            >
              {profileTabs(own).map((t) => (
                <Pressable
                  key={t}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab === t }}
                  onPress={() => {
                    setTab(t);
                    if (t === "replies" && replies === null) loadReplies();
                    if (t === "shelf" && shelf === null) loadShelf();
                  }}
                  className="flex-1 items-center pt-3"
                >
                  <Text
                    className={
                      tab === t
                        ? "font-bold text-ink dark:text-ink-dark"
                        : "text-muted dark:text-muted-dark"
                    }
                  >
                    {TAB_LABEL[t]}
                  </Text>
                  <View
                    className={`mt-3 h-1 w-14 rounded-full ${tab === t ? "bg-primary dark:bg-primary-dark" : "bg-transparent"}`}
                  />
                </Pressable>
              ))}
            </View>
            {own && (tab === "posts" || tab === "media") ? (
              <PostFilterBar
                options={filterOptions}
                selected={filterOption?.key ?? "all"}
                leading={
                  years.length > 0 || year !== undefined ? (
                    <OrderChip
                      order={order}
                      onOrder={(o) => {
                        setOrder(o);
                        setAuthored(null);
                        setHasMore(false);
                      }}
                    />
                  ) : undefined
                }
                onSelect={(o) => {
                  if (o.key === filterKey) return;
                  setFilterKey(o.key);
                  // The years follow the filter; a year it hasn't got would show nothing.
                  setYear(undefined);
                  setAuthored(null);
                  setHasMore(false);
                }}
              />
            ) : null}
            {(tab === "posts" || tab === "media") && (years.length > 0 || year !== undefined) ? (
              <PostOrderBar
                showOrder={!own}
                order={order}
                onOrder={(o) => {
                  setOrder(o);
                  setAuthored(null);
                  setHasMore(false);
                }}
                years={years}
                year={year}
                onYear={(y) => {
                  if (y === year) return;
                  setYear(y);
                  setAuthored(null);
                  setHasMore(false);
                }}
              />
            ) : null}
            {tab === "media" ? <MediaLayoutBar value={mediaLayout} onChange={setMediaLayout} /> : null}
            {tab === "shelf" && shelf?.length ? <ShelfFilterChips value={shelfFilter} onChange={setShelfFilter} state={shelfState} onStateChange={setShelfState} entries={shelf} /> : null}
            {waiting ? <Spinner className="py-8" /> : null}
          </View>
        }
        ListEmptyComponent={
          waiting ? undefined : (
            <Text className="px-6 py-10 text-center text-muted dark:text-muted-dark">
              {emptyFilterText(filterOption, tab === "media") && (tab === "posts" || tab === "media")
                ? emptyFilterText(filterOption, tab === "media")
                : emptyYearText(year, tab === "media") && (tab === "posts" || tab === "media")
                ? emptyYearText(year, tab === "media")
                : tab === "shelf"
                ? own
                  ? "Add what you’re reading, watching, listening to and playing from Shelf in the menu."
                  : "Nothing on their Shelf yet."
                : tab === "likes"
                ? "Posts you like appear here."
                : tab === "replies"
                  ? "No replies yet."
                : tab === "media"
                  ? "No photos or videos yet."
                  : "No posts yet."}
            </Text>
          )
        }
        ListFooterComponent={
          loadingMore ? <Spinner className="py-6" /> : undefined
        }
        renderItem={({ item }) =>
          item.gallery ? (
            <GalleryRow row={item.gallery} tiles={tiles} />
          ) : item.shelfGrid ? (
            <ShelfGrid
              entries={shelf ?? []}
              filter={shelfFilter}
              state={shelfState}
              own={own}
              empty="Nothing here yet."
              // A cover opens the newest post about it (with its conversation); on my own profile, my Shelf.
              // Mine: the post about it, else my Shelf. Someone else's: a sheet to see it and add it to mine.
              onPress={(e) => (own ? () => router.push(e.postId ? `/post/${e.postId}` : "/shelf") : () => setTheirs(e))}
              onSeeAll={(kind) => {
                setShelfFilter(kind);
                setShelfState("all");
              }}
            />
          ) : item.reply ? (
            <ReplyCard item={item.reply} now={now} />
          ) : item.post ? (
            <PostCard post={item.post} {...actionsFor.cardProps(item.post)} hideYou={own} />
          ) : null
        }
      />
      {actionsFor.sheet}
      {own ? null : (
        <TheirShelfSheet
          entry={theirs}
          owner={name}
          mine={mine}
          book={book}
          onClose={() => setTheirs(null)}
          onAdded={(e) => setMine((m) => [e, ...m.filter((x) => x.itemId !== e.itemId)])}
        />
      )}
    </>
  );
}
