# Circlo: Circles Social Network, Build Plan for Claude Code

## Current design (owner decision 2026-11-01), read this first

Circlo is a **traditional circles-based social network**, no longer end-to-end encrypted. For people using it nothing
changes (circles, the timeline, threads, chats, invites, no tracking; no search for people, and since 1.4.3 search of what I can already see), but sign-up and recovery are simple
and there is a web app.

| Area | Now |
|---|---|
| Accounts | Name, @username, email and password. The email is confirmed with a 6-digit code before the account exists; a forgotten password is reset with an emailed code. The photo can be added or changed later in Edit profile |
| Passwords | Stored only as Argon2id hashes (server). Strength checked in the app (zxcvbn, 12+ characters) |
| Data | Sent over HTTPS (TLS), stored as sent. The **server enforces who sees what** (THREAT_MODEL.md v2.0) |
| Circles | Kept on the server: up to 10 per person (8 until 2026-12-05) (starters Family, Close Friends, School, Work, Acquaintances since 2026-11-03). Names, memberships and a post's audience are returned only to the owner, except that people the owner has put in exactly the same circles, all of which the owner lets see each other (Family and Close Friends by default), see each other on the owner's profile, never the circle's name (owner decision 2026-11-20; exactly the same circles since 2026-12-11) |
| Post audience | Only me; Everyone (all current friends); or circles: the people in them **now** (owner decision 2026-11-01: taking someone out of a circle closes its posts to them, earlier ones too; putting them back reopens them; deleting a circle leaves posts shared only with it to the author). Unfriend/block removes access to everything |
| Chats | Server-stored 1:1 and group chats between friends; read state per person, so it's the same on every device. A 1:1 chat is with any friend; a group's people are all in one of its starter's circles together, some or all of them, never people from different circles (owner 2026-12-03, v1.3; the same when adding people: everyone else in it must then share one of my circles). Started only from New message (the v1.3 circle groups were taken out again, V54). Deleting a chat in one go (owner 2026-12-03, V55): a long press in the inbox or ⋯ in a chat. A 1:1 chat is deleted for me only (it leaves my inbox until someone writes again; they keep theirs); in a group I clear it for me or leave. A group's owner (who started it, or whoever has been in it longest once they leave) deletes it for everyone and is the only one who removes people. Messages are still deleted one by one by their sender, for everyone |
| Media | Metadata removed on the device, then presigned upload to a private bucket; presigned downloads (1 hour) |
| Clients | iOS, Android and the **web app at app.hellocirclo.com**, all one Expo codebase (`app/`, `.web.ts` siblings for native-only modules) |
| Email | SMTP (`CIRCLO_MAIL_*`); the local profile prints codes to the console |
| Removed | `core/` (Rust crypto core), OPAQUE, MLS, key backups, recovery phrases and passkeys, device linking, safety numbers, sealed reports, the leaked-database drill |

Sections 1–3 and the crypto parts of the phases below describe the original end-to-end encrypted design. They are
kept as history and are **superseded** where they conflict with this table. Section 2A (UI) and the repo rules
(0A, 0B) still apply, minus the crypto rows.

## Version 2.0 (owner decision 2026-11-27): Feeds, Todos, Rolodex (personal CRM)

Three features, built one at a time, shipped together as app version 2.0.

**Older apps keep working.** The server is deployed before store apps update, and 1.x apps can't be made to
upgrade, so every 2.0 server change is additive: new endpoints (`/v1/reading/*` and so on) and new optional fields
only; nothing an older app calls is removed or changes meaning; new activity kinds and pushes are sent only to apps
that ask for them (as `?replies=all` does). An older app that receives an unknown push type opens Notifications.

### Feeds (built 2026-11-27)

Follow blogs, newsletters, YouTube channels and podcasts with web feeds (RSS, Atom); see what's new in Circlo and open
anything on its own site. Named Feeds (owner decision 2026-11-27: prosumers know the word; first called Reading); in
code and the API it's `reading`, because `/v1/feed` and `feed-store` are the Home timeline. In the side drawer between Profile and Settings and privacy, with a quiet dot when something new arrived
(no counts, no pushes).

- **Server** (`reading` package): ROME parses feeds, jsoup turns summaries into plain text and finds the feed a page
  names. Each feed is fetched once for everyone who follows it, every 30 minutes, with conditional requests; failing
  feeds back off to 12 hours and say so quietly. Links lose tracking parameters. Only public http(s) addresses are
  fetched, re-checked on every redirect (`UrlGuard`); up to 25 MB, as podcast feeds carry their archive. YouTube
  video descriptions come from Media RSS. Everything a feed carries is kept (publishers cap their feeds; Circlo reads at most 100 items), so quiet blogs show their posts; articles older than 60 days go only beyond each source's newest 100. Feeds nobody follows are dropped.
  What someone follows is returned only to them, is in their data export and goes with their account.
  **Logos** (`SourceIcons`, V36): a source's tile shows the feed's own logo (Atom icon or logo, RSS image, iTunes
  cover), else the one its site names (apple-touch-icon, the largest icon, never SVG; a YouTube channel's picture),
  else /favicon.ico; each candidate is fetched to make sure it's really an image. Looked for right after the first
  follow, then on a full fetch at most weekly. Served through the same signed image links as article images, so
  sites never see who follows them; the app falls back to the coloured initial if there's none or it fails.
- **App**: Feeds at `/feeds` (above the list a source picker, "All ▾" opening a scrolling list of sources with their logos and unread counts, and an Unread toggle; the two combine (owner 2026-11-27); article rows with the source's logo tile, source · time, bold title while
  unread, two-line summary; tap opens the in-app browser and marks it read; ⋯ has Mark as unread, Send in a chat,
  Copy link, Open in browser; "New articles" pill; ＋ Add a source; ⋯ only once something is followed, with Mark all as read only while something is unread, and
  Manage sources). Add a source
  takes a plain site address and shows the feed's name and latest articles before Follow. Manage sources lists each
  source with "Updated 2h ago" or "Couldn't update since Monday", Unfollow, and OPML import/export.
- **JSON Feed** (owner decision 2026-11-27): feeds in JSON Feed 1 and 1.1 (jsonfeed.org; micro.blog, some blogs) read
  into the same items as RSS and Atom (`JsonFeed`, sharing `FeedParser.item`): HTML or plain-text content, summary,
  authors, dates, image, and an audio attachment as a podcast episode. Pages naming `application/feed+json` are found.
- **YouTube videos show their thumbnail** (owner decision 2026-11-27): items keep their own picture (itunes:image,
  else the largest Media RSS thumbnail, else a media:content image; V39), sent as `image` through the image proxy. A
  YouTube video's row shows it 16:9 with a play mark, as does its screen (tapping opens YouTube). Videos still open
  on YouTube; Shorts filtering and playing in Circlo wait until the owner has used it a while.
- **Podcasts play in Circlo** (owner decision 2026-11-27, option 1): the server keeps each episode's audio (the first
  audio enclosure: address, type, itunes:duration) and its artwork (itunes:image, through the image proxy); V38. An
  episode always opens on its screen: artwork, a position bar, back 15 s, play/pause, forward 30 s, speed (1×, 1.25×,
  1.5×, 2×), then its show notes and "Open on <site> ↗". One player for the app (`lib/podcast-player`, expo-audio):
  it keeps playing in the background with lock-screen controls, a bar at the bottom of Feeds returns to it, and where
  you stopped is kept on the phone (the last 30 episodes; cleared at sign-out). The phone plays the file from the
  podcast's own server, so its host sees the listener's IP, as with any podcast app, and creators' download counts
  stay right; streaming through Circlo was turned down (it would count every Circlo listener as one, and cost
  bandwidth). Rows show an episode's length. Needs a native build (expo-audio).
- **Reading in Circlo** (owner decision 2026-11-27): the server also keeps each item's fullest text (content:encoded,
  Atom content, else the description) as simple blocks (`FeedContent`: paragraphs with bold/italic/code/links,
  headings, lists, quotes, code, images, rules; scripts, frames, forms and tracking pixels dropped). An article with
  clearly more than its summary, or pictures, opens on its own screen (`/feeds/<id>`) drawn with Circlo's text
  styles, then "Read on <site> ↗" (or "Watch on YouTube"); a headline-only one opens on its site as before.
  **Images go through Circlo** (owner: keep the no-tracking promise): signed, expiring links
  (`/v1/reading/image`, key derived from CIRCLO_JWT_KEY), JPEG/PNG/GIF/WebP/AVIF only, cached an hour on the server
  and a day on the phone, so publishers never see readers.
- **Not in 2.0**: Readability-style extraction of pages whose feed has only a summary, thumbnails in the list,
  email-only newsletters, a podcast player, sharing an article as a post.

### Todos (owner decisions 2026-11-27, simplified 2026-11-28)

**Personal only**: nobody else ever sees my to-dos (no sharing, assigning or circles). **Like pen and paper**
(owner 2026-11-28): a to-do is a title and a tick. No due dates, repeats, reminders or badges (dates and repeats
were built, then dropped as confusing).

- **Lists.** Every to-do is in a list. **General** is the first list, made for me, can be renamed but not deleted, and
  is where new to-dos go under All. Lists can be added, renamed and deleted (with their to-dos and notes).
- **Notes are a log**, like comments: each to-do has entries, oldest first, newest at the bottom (each keeps the
  time it was added, in the database and the export, but the app doesn't show it; owner 2026-11-28); I add one
  with the field at the bottom of the to-do's screen and long-press one to delete it. Links in them are tappable. A
  to-do with notes shows a quiet mark in the list.
- **What I see**: a list picker, **All** to start or one list, and a **Completed** toggle (like Feeds' source picker
  and Unread). All shows every list's heading with its open to-dos; one list shows just its own. Everywhere, a long
  press moves a to-do, and in All dropping it under another heading moves it to that list; swiping
  a to-do left shows Delete (asking first when it has notes).
  Completed shows what I ticked in the last 30 days, to untick; completed to-dos are let go after that.
- **Quick add** at the bottom: type and press return; it goes to the list shown (General under All).
- **Ticking**: a check, a light haptic, and a moment later it slides away (tapping again in that moment undoes it).
- **A to-do's screen**: a box to tick it off (then back to the list), its title and list (saved by themselves as I
  change them), then its notes and the field for the next one; delete in the header.
- **Server** (`todos` package, V40 then V41): `todo_lists`, `todos` (title, position, completed_at) and `todo_notes`
  (body, created_at). Every read and write is the owner's own; anything else is 404. Limits: 100 lists, 5,000 open
  to-dos, 500 notes a to-do. In the data export; deleted with the account. Nothing is logged.
- **App**: "Todos" in the drawer, after Feeds (no dot). `/todos` (picker, Completed, list, quick add) and
  `/todos/[id]` (title, list, notes).

### Rolodex: a personal CRM (owner decisions 2026-11-28)

The third personal tool (after Feeds and Todos), towards a paid plan: the people in my life, on Circlo or not, to
remember birthdays and keep catching up. Replaces the "Logged" placeholder. **Its own page in the side menu**
(`/rolodex`, book-user icon; menu order Profile, then the personal tools people first: Rolodex, Todos, Feeds, then
Settings and privacy; no divider for now; owner 2026-11-28), apart from the People tab, which is about circles and invites (owner). **Named
Rolodex** (owner: a trademark, used only as the feature's name; the name lives in one constant, `ROLODEX` in
`lib/people`, so it can be renamed in one place). "People" and "Connections" were considered and dropped. `contacts`
in the server and API, `lib/people*` in the app's code.

- **The Rolodex page**: **Coming up** (who's due a catch-up, most overdue first, then, soonest first, catch-ups due
  in the next week ("Catch up Tuesday"; owner 2026-11-28) and dates in the next two weeks),
  then everyone A–Z: my connections and the people I add by name with **Add** (anyone, on Circlo or not); a search
  field once there are more than eight. Each row has one quiet line only I see: a date soon, "Time to catch up", or
  "Caught up 2 weeks ago". Everyone opens their page. A connection's profile also shows an **In your Rolodex** card
  (only to me) opening their page. A connection gets an entry of its own with the first thing I write about them.
- **A person's page** (`/rolodex/[id]`, an entry's id or `u-<userId>`): name and photo ("@handle · on Circlo" with View
  profile and Message, or "Not on Circlo" with Link to a connection), **Keep in touch** (Off, Week, 2 weeks, Month,
  3 months, 6 months, Year; "Last caught up 2 weeks ago · next in 16 days"; **Caught up**, today or a day before, with
  optional words), **Dates** (Birthday, Anniversary or my own words; day and month, the year if known, shown as an
  age: "14 March · turns 66 in 106 days"), and **Notes**, a dated log (unlike Todos, the day shows: "12 March",
  "Caught up"), long-press to delete. ⋯: Rename, Unlink from their account, Delete (my notes, for a connection).
  No phone numbers, emails or addresses (owner: people keep those elsewhere; later if asked).
- **Linking to Circlo**: an entry about a connection is linked to them; one made before someone joined can be linked
  once we're connected; each connection is linked to at most one entry. When we stop being connected (unfriend,
  decline, block, account deleted) the link drops and my entry stays with my notes; an entry with nothing written in
  it goes. The person never knows they're in anyone's Rolodex.
- **Reminders are pushed by the server** (owner 2026-12-03, replacing the 1.2 local notifications; `notify.PeopleReminders`,
  V56): at 9 am my time, each birthday or other date that falls that day ("Bilal’s birthday · Turns 40 today", 29 February
  on the 28th in other years) and each catch-up that comes due that day ("Catch up with Maira · It’s been a month"),
  at most 10 a day, once a day. First names are in them (Apple and Google see them, as with other pushes). No time zone is
  kept: the app sends `peopleHour`, the UTC hour that is 9 am on the phone's clock, on every launch, and the day is
  worked out from it (offsets taken as UTC−10 to UTC+13). Only phones that say `peoplePush` (1.3 apps) get them, so a
  1.2 app's local ones never double up; 1.3 cancels any left on the phone. One switch for all my phones in Settings →
  Notifications (Rolodex: "Birthdays and catch-ups", `pushPeople`). Tapping one opens that person; the web app has
  Coming up instead.
- **Server** (`contacts` package, V42): `contacts` (name, linked_user_id, keep_days, keep_since), `contact_dates`,
  `contact_notes` (body, caught_up, noted_at). Every read and write is the owner's own; anything else is 404; a linked
  person's name and photo are sent only while we're connected. Limits: 5,000 people, 20 dates and 500 notes each,
  20,000 notes in all, 300 writes an hour. In the data export (`rolodex`); deleted with the account. Nothing is logged.
- **Not now**: phone/email/address details, importing from the phone's contacts, Invite to Circlo from an entry
  (linking when they join), photos for people not on Circlo.

## Shelf: what I'm reading, watching, listening to and playing (owner decisions 2026-11-30)

Books, films, TV series, games, albums and songs I want to get to, am into now, or have finished, and posts about them so
friends can talk about them in the right circles. Inspired by media trackers (Logged, Letterboxd), but Circlo's own:
**a Shelf item is talked about through a post**, so who sees it and the conversation under it follow the post's
audience, as everything else in Circlo does. Built before voice messages and calls. Named **Shelf** (in the app,
the API and the code: `shelf`; not `media`, which is photo and video uploads).

- **Kinds and states** (owner 2026-11-30: Books, Films, TV, Games, Albums, Songs): `book`, `film`, `series`, `game`,
  `album` (an album or EP) and `song` (V44 renamed `music` to `album` and added `song`); each `want`, `now`,
  `finished` or (V48, owner 2026-12-01) `dropped`. The app says it each kind's way: books Want to read / Reading /
  Read / Dropped; films and TV Watchlist / Watching / Watched / Dropped; games Backlog / Playing / Played / Dropped;
  albums Want to listen / Listening / Listened / Dropped. **Songs are just heard**: always `finished` ("Listened to"),
  no state to choose (the server stores any song as `finished`). Things have no Dropped (`invalid_state`). Once a kind
  is picked on a Shelf, a second row of chips picks one of its states. Apps that don't announce `dropped`
  (X-Circlo-Features) are never sent a Dropped item, and read a post about one as its text line. (`lib/shelf` holds the
  words; the server has its own copy only for older apps' text.)
- **Things** (owner 2026-12-01, V46; hidden for a while, **back on** 2026-12-01: `THINGS_ENABLED` in `app/src/lib/features.ts`;
  off, the app hides Thing and doesn't announce `things`, and the server holds every Thing back): a car, a camera, a bag… kind `thing`, said **Want / Have / Had** (Had covers
  sold, given away, thrown out or stopped working; under the Things filter the sections are headed Have, Want, Had).
  Found on **Wikidata** (`wbsearchentities`, then each item's image, P18) with photos from **Wikimedia Commons**,
  or typed. Commons photos come under their own licences (often CC BY-SA), so each keeps its credit
  (`cover_credit`: "Photo: name, licence (Wikimedia Commons)") and shows it beside the photo: on post cards, the add
  sheet and the item's sheet (the cover grid has no room for it). Square covers. Only me as for every kind.
- **Two ways in** (owner 2026-11-30):
  1. **From my Shelf** (side menu): Add → pick a kind, search or type a title → Want to / Now / Finished →
     **Add to Shelf** (with **Who sees it**: Everyone by default, one of my circles, or Only me) or **Add and post** (opens the composer with it
     attached).
  2. **Through a post**: the composer's Shelf button attaches an item (searched or typed) with its state. Posting
     adds it to my Shelf, or moves the item already there to that state.
- **Who sees what** (owner decision 2026-12-01, replacing "only through posts"): **all my connections see my
  Shelf**, except items I mark **Only me** (V45 `shelf_items.only_me`). **One circle** (owner 2026-12-01, V50
  `shelf_items.circle_id`): an item can instead be shown to the people in one of my circles, as the circle is now
  (moving someone in or out changes what they see); deleting the circle makes its items Only me. Chips on the add and
  item sheets: Everyone, each circle by name, Only me, with "Only people in Family · 4 people". An item first added by
  a post gets the post's audience: Only me, Everyone, its one circle, or Only me for a post to several circles (never
  shown more widely than the post). Apps from before send `onlyMe` alone (it clears the circle). Strangers see nothing. A post about an item still goes to the post's own audience; on my Shelf
  tab a cover links each viewer to the newest post about it they may see, with its replies. Circle labels are never
  shown.
- **The Shelf page** (`/shelf`, side menu after Profile, `library` icon): kind chips (All, Books, Films, TV, Games,
  Albums, Songs; the picker's are Book, Film, TV, Game, Album, Song), then **Now**, **Want to**, **Finished** (newest change first), each a **grid of covers** three across (owner
  2026-12-01: covers first, text second): the cover (posters for books, films, TV and games; square for albums and
  songs; a grey jacket with the title set in type and the kind's icon small at its foot when there's none (impeccable audit 2026-12-11)), the title and byline · year in small type under it,
  and a lock on Only me items. **All** (owner 2026-12-03) is a row per kind instead (Books, Films, TV, Games,
  Albums, Songs, then Things: a thing is just had, so it never mixes in with what's being read or watched), each
  newest first, scrolling sideways, with **See all** at the right of its heading opening that kind's tab; no Now /
  Want to / Finished there. Every cover says where it is ("Watched", "Want to read", "Have") in a small badge at its
  bottom right (none for songs). Tapping one opens its sheet: the three states, **Only me**, **Post about it**,
  **See post** (when posted), **Remove from Shelf** (posts about it stay).
- **The profile Shelf tab** (after Replies, on everyone's profile): the same kind chips and cover grid. On someone
  else's (owner 2026-12-01) a cover opens a sheet: what it is and their state, "See their post", and whether it's on
  my Shelf ("On your Shelf · Reading") or **Add to my Shelf** (state chips, Only me), which copies their item, cover
  and all (`POST /v1/shelf` with `copyOf`; only what I may see, else 404). On my own, a cover opens the newest post
  about it. On a connection's profile, everything not Only me; on
  my own, my whole Shelf.
- **Editing what I typed** (owner 2026-12-08): something added by name has "Edit details" in its sheet: its title, byline
  and year (`PUT /v1/shelf/{id}/details`). Catalogue entries don't (their details are the catalogue's); posts about it
  keep what they said.
- **My own photo** (owner 2026-12-01, V47): something without a catalogue cover (added by name, or a Wikidata thing
  without an image) can have a photo of mine: "Add a photo (optional)" when adding by name, and Add a photo / Change
  photo / Remove photo in the item's sheet. Uploaded like a profile photo (1024 px JPEG, metadata removed), kept in
  the private bucket (`shelf_items.photo_key`, copied to `post_shelf` so a post keeps the photo it was posted with)
  and shown through signed links to whoever may see the item. The sweeper keeps a file while any item or post uses
  it. Copying a connection's item brings their photo along.
- **Post card**: a Shelf post shows a card above any photos: cover, "Reading" (the state's words), title, byline ·
  year. The text is optional on a Shelf post (like a photo post).
- **Catalogue search**, run by Circlo's server so the catalogues never see who searches (a generic user agent,
  nothing about the person; queries are never logged), cached for a day and shared by everyone, at most 10 results:
  - Books: **Open Library** (search.json; covers from covers.openlibrary.org). No key.
  - Films: **TMDB** (search/movie, sourceId `movie:603`; posters from image.tmdb.org; key `CIRCLO_TMDB_TOKEN`). Games:
    **IGDB** (sourceId its number; covers from images.igdb.com; keys `CIRCLO_IGDB_CLIENT_ID`,
    `CIRCLO_IGDB_CLIENT_SECRET`). Back since 2026-12-26 (owner: "put igdb and tmdb back for now because dont plan to ask
    for payments just yet"), because Wikidata has almost no posters. Free only while Circlo takes no money.
  - Albums and songs, and films and games when there's no key: **Wikidata** (CC0; owner 2026-12-12, replacing
    MusicBrainz, which needs a paid licence once Circlo earns anything): a label search (`wbsearchentities`, 50), kept when the
    description says what it is ("film" or "movie"; "video game"; "album", "EP" or "mixtape"; "song" or "single", each
    minus series, franchises, soundtracks and the like), then one SPARQL query (query.wikidata.org) for the year
    (P577), the byline (directors P57, developers P178, performers P175) and, for films only, a free poster (P3383, a
    Commons file, credited like a thing's photo; game boxes and album covers on Commons are almost never free). An
    item counts when it has the kind's marking id (TMDB film P4947, IGDB P5794, MusicBrainz release group P436) or a
    byline and a date. sourceId `film:Q…`, `game:Q…`, `album:Q…`, `song:Q…`. Only films can have a poster; the rest
    show the title jacket. The Query Service is often slow or down (the same query took 0.7 s, 14 s, then a 502 on
    2026-12-12), so when it hasn't answered within 4 seconds the results are made from the label search's descriptions
    ("1972 film directed by Francis Ford Coppola": year and byline), without posters, and not cached.
  - Series: **TVmaze** (`/search/shows`; CC BY-SA, free for any use with a link back, in Settings → About), with the
    network or streaming service as the byline and TVmaze's poster. No key; about 20 requests in 10 seconds allowed.
  - Things: **Wikidata** search (free for any use, CC0) with photos from **Wikimedia Commons** (free licences, credited
    beside each photo; three requests a search: the search, the items' images, the photos' credits). No key; a user
    agent with a contact address, as Wikimedia asks.
  - **Add by name** follows every finished search, below its results ("Not here? Add “…” by name"), since what
    someone wants may not be among them; it isn't offered before a search (owner 2026-11-30). A kind whose catalogue
    fails finds nothing, so it's add by name only (`searchable: false`). Not used: Google Books (its terms forbid
    ever charging users), Steam (undocumented endpoints, PC games only), RAWG (non-commercial only free),
    MusicBrainz's API and Deezer's (commercial use needs paid agreements), the Cover Art Archive (covers belong to
    their owners).
  - **Facts** (owner 2026-12-02, `GET /v1/shelf/facts`, v1.3): shown under an item where it's opened (mine, a
    connection's, and before adding). Films, series and games (owner 2026-12-12; a TMDB film has TMDB's own age rating, and TMDB's score when there's no IMDb one): the age rating in the phone's region
    (expo-localization), else the US one marked "(US)", from about 30 countries' rating properties on Wikidata (the
    latest given in each; descriptions shortened to "12+" or "All ages"; games: ESRB, PEGI for most of Europe, USK,
    CERO and others), and IMDb's and Rotten Tomatoes' (Tomatometer) scores for films and series, Metacritic's for
    games, as Wikidata records them (P444, the latest), in `scores` so older apps never show them as a book's. A series is found on Wikidata by the IMDb id TVmaze gives; TVmaze's users' rating shows when
    Wikidata has no IMDb score. Books: Open Library readers' star rating (`/works/<id>/ratings.json`, 3 or more).
    Albums and songs have none since 2026-12-12 ("Explicit" came from Deezer, whose API isn't free for commercial
    use). Asked by the server and cached a day, shared by everyone; the region never leaves Circlo (Wikidata answers
    for every country at once).
  - **Covers** go through Circlo's signed image links (`ReadingImages`, `/v1/reading/image`), as in Feeds, so the
    catalogues never see who looks. Only cover addresses that came from a catalogue answer are ever signed; the
    app never sends an image address.
  - **Before the first sale**: Open Library, Wikidata (CC0), Wikimedia Commons (each photo's own free licence, credited)
    and TVmaze (CC BY-SA) are free for any use. **TMDB and IGDB aren't** (owner 2026-12-26): before Circlo takes any
    money (a paid plan, or ads) get TMDB's commercial licence and an IGDB partnership, or remove their keys from the
    server's .env and restart: films and games then come from Wikidata and `ShelfCatalogMove` moves the entries on
    Shelves there and takes the posters away. Settings → About credits each source, with links to TVmaze and IGDB and
    TMDB's logo and required notice.
  - **Coming back** (owner 2026-12-26): with the keys, `ShelfCatalogMove.bringBack` moves Wikidata's films and games to
    TMDB and IGDB at server start, by the ids Wikidata records (P4947, P5794), else by the same title and year; ones
    left as typed on 2026-12-12 come back the same way. My own photo of something stays.
  - **Leaving TMDB, IGDB and MusicBrainz** (owner 2026-12-12): `ShelfCatalogMove` moves the entries on Shelves once,
    at server start: by their old id where Wikidata records it (a TMDB film, P4947; a TMDB series, P4983, then TVmaze
    by its TVmaze id, P8600, or IMDb id; a MusicBrainz album, P436), else by title (songs, games, and albums Wikidata
    doesn't know by id), taken only when the year and byline agree. One the free catalogues don't have stays as if
    typed by name, without its old cover, and posts about any of them lose the old catalogues' covers.
- **Server** (`shelf` package, **V43**): `shelf_items` (my items: kind, state, title, byline, year, source,
  source_id, cover_url, created_at, updated_at; one item per catalogue entry per person) and `post_shelf` (what a
  post is about, as it was posted: kind, state, title, byline, year, cover_url, and the item it came from, which
  becomes NULL if I remove the item; deleted with the post).
  - `GET /v1/shelf/search?kind=&q=` → `{searchable, results: [{source, sourceId, title, byline, year, cover}]}`,
    60 a minute. The server remembers what it answered for a day; adding a catalogue entry takes title, byline,
    year and cover from that memory, or (after a restart) the title, byline and year the app sends, with no cover.
  - `GET /v1/users/{userId}/shelf` → `{items: [{itemId and onlyMe (mine only), kind, state, title, byline, year,
    cover, postId, updatedAt}]}`: mine in full; a connection's without their Only me items, each with the newest post
    about it I may see (`PostAccess.VISIBLE`). A stranger gets an empty list, as for posts.
  - `POST /v1/shelf` (add, or move the existing item to the given state; `onlyMe`), `PATCH /v1/shelf/{itemId}`
    (`state` and/or `onlyMe`),
    `DELETE /v1/shelf/{itemId}`. Someone else's item is 404. 5,000 items; 300 changes an hour.
  - `POST /v1/posts` takes `shelf: {itemId}` or `shelf: {kind, source, sourceId, title, byline, year}`, plus
    `state`; `PostView.shelf` = `{kind, state, title, byline, year, cover}` or null.
  - **Older apps** don't know `shelf`: apps that do send `X-Circlo-Features: shelf` (a fixed list of what the app
    understands, the same for every copy of a version), and `things` once they know Things. An app is never sent a
    kind it doesn't know (`ShelfItems.understood`): such items are left out of Shelf lists and posts about them come
    as text (an iPhone build from before Things crashed on one, 2026-12-01). The app also never fails on an unknown
    kind (plain words, a book's look). Without it, a Shelf post's text starts with its line
    ("Reading: Project Hail Mary, Andy Weir"), so it's never an empty post. Notifications show the title when a post
    has no text.
  - In the data export (`shelf`, and `shelf` on each post); deleted with the account. Nothing is logged.
- **App**: `lib/shelf` (API, words, sections), `components/shelf-ui` (cover, row, post card), `components/shelf-picker`
  (kind, search, add by name; used by the Shelf page and the composer), `/shelf`, the profile tab, the compose
  button, and the post card. The API client sends `X-Circlo-Features: shelf` (CORS allows it).
- **Tests first**. Server (`ShelfIT`, catalogues served by a local web server): search per kind with signed cover
  links, cached; add by search and by name; states; remove keeps posts; posting adds or moves the item; post views
  carry `shelf`; older apps get the text line; the profile Shelf through each viewer's eyes (connections see what
  isn't Only me, each linked to the newest post they may see; a stranger or an unfriended person sees nothing); someone else's item 404; validation;
  export; account deletion. Unit tests read each catalogue's answer (`ShelfCatalogsTest`). App: the words, sections
  and filters (`shelf-logic`), the picker, the Shelf page, compose with a Shelf item, the post card, the profile tab.
- **Done when**: on a phone and the web app, I add a book by search, a film by name and a game as Want to on my
  Shelf; post "Reading" about the book to Family; a Family friend sees it on my Shelf tab and replies, a Work friend
  doesn't see it; an older app build shows the text line.

### Shelf, phase 2: Explore (later)

Like Logged's search page, a place to find things: **Explore** inside the Shelf page (a Search | Explore switch).

- **Trending** this week and **New** releases, per kind: TVmaze's schedule for new series (films need a free
  source first; TMDB is no longer used); Open Library `trending/weekly.json`; games and music need a free source
  too (IGDB and MusicBrainz are no longer used) or wait. Fetched by the server a few times a day, shared by
  everyone, covers through the signed image links.
- **From your friends**: what's on my friends' shelves, only from posts I can already see, most-posted first. Never
  says who unless I open it, and then only the posts I may see.
- Every item has a one-tap **Want to read / watch / listen to / play** (straight onto my Shelf, private), and opens
  a detail sheet (cover, byline, year, the catalogue's short description, Add to Shelf, Post about it).
- **Later still**: ratings on Finished, a page per title (with my friends' visible posts about it), podcasts
  (Podcast Index), importing from Letterboxd or Goodreads exports.

## Voice messages and calls (owner request 2026-11-30)

Two chat features: **voice messages** (record, send, play in any chat) and **voice calls** between two people.
Built after Shelf. **Build order**: voice messages first (smaller; they bring the microphone permission and the "one thing plays at a
time" audio handling that calls reuse), then Calls phase 1. Same rules as 2.0: older apps keep working, every server
change is additive, and older apps never receive something they'd draw wrongly.

**Not end-to-end encrypted**, as everywhere since 2026-11-01: voice messages are stored in the private bucket like
photos; call audio is encrypted in transit (DTLS-SRTP) and passes through Circlo's own media server, which can't
store it and isn't configured to. **Nothing is recorded**: no call audio, no transcripts.

### Voice messages

- **Recording** (chat composer): while the text field is empty and nothing is attached, the send button is a
  microphone. Tap it to record: the composer turns into a recording bar (red dot, timer, a live level meter), with a
  bin to throw it away and send to stop and send. Tap-to-record rather than hold-to-record, so it works the same
  with a mouse on the web. Up to **5 minutes** (recording stops itself at the limit and waits for send or bin);
  anything under 1 second is dropped. Starting a recording pauses the podcast player and any voice message playing.
- **Format: AAC in MP4 (`audio/mp4`, .m4a), mono, about 48 kbit/s** (5 minutes ≈ 1.8 MB), the one format every
  client both records and plays. Phones: expo-audio's recorder with these settings (`lib/voice-recorder`). Web:
  `MediaRecorder` with `audio/mp4` (`lib/voice-recorder.web.ts`); a browser that can't record it (Firefox today)
  doesn't show the microphone, but still plays voice messages.
  The web app's `Permissions-Policy` header (`app/vercel.json`) has `microphone=()`, which blocks recording and
  calls in browsers: change it to `microphone=(self)` with this feature.
- **Playing** (bubble in the chat): play/pause, a position bar to tap or drag, time left (the length before it
  starts), and a speed chip (1×, 1.5×, 2×). One thing plays at a time across the app: a voice message pauses the
  podcast player and vice versa (`lib/voice-player`, sharing audio focus with `lib/podcast-player`). Played from
  the presigned URL (1 hour), like videos. Loudspeaker only (the earpiece and raising the phone to the ear come later).
- **Server** (`media` and `chats`): uploads accept `audio/mp4` up to 10 MB (`UploadController.MAX_AUDIO`). An
  attachment of type `audio` has **no preview file** and no width or height, but a `durationMs` of 1 s to 5 min. A
  voice message is exactly one audio attachment and no text, and chats only: a post with audio is
  `wrong_media_type`. **The next migration**: `attachments.type` adds `'audio'`, and `preview_key` becomes NULL-able (only audio
  leaves it empty). `AttachmentView.previewKey/previewUrl` are null for audio. Deleting the message releases the
  file (`MediaSweeper`), as for photos. Reports, blocks, the data export and account deletion treat it like a chat
  photo. The usual message push.
- **Older apps**: they draw anything that isn't a video as a photo, so the app asks for voice messages with
  `?voice=1` on `GET /v1/chats` and `GET /v1/chats/{id}/messages` (as `?replies=all` does). Without it, a voice
  message comes back with no attachments and the text "Voice message. Update Circlo to play it."
- **Asking for the microphone** (owner 2026-12-01: "explain that app is going to request for permissions and when user
  clicks ok then ask", as for push): the first tap on the microphone opens Circlo's own page (`/enable-microphone`:
  what it's for, that it listens only while recording, who gets it). The system popup follows only "Allow microphone";
  "Not now" leaves the popup unused, so the next tap asks on Circlo's page again. Turned off in Settings: an alert
  says where to turn it back on (Open Settings on phones). `lib/microphone`.
- **App config**: `expo-audio` gets `microphonePermission` ("Circlo uses the microphone for voice messages and
  calls.") and `recordAudioAndroid: true`. That's a native change, so a fresh dev build is needed. The App Store and Play
  privacy labels gain "Audio data" (user content, not linked to tracking).
- **Tests first**. Server (`VoiceMessagesIT`): upload and send one; audio with text, two audio files, audio plus a
  photo, audio on a post, a wrong MIME type, 0 s or over 5 minutes are each rejected; a non-member gets 404; a
  blocked person doesn't see it; without `?voice=1` the placeholder text and no attachment; deleting releases the
  file. App: the mic shows only on an empty composer and only where recording works; record → send calls upload
  then send with `type: 'audio'`; bin sends nothing; the 5-minute stop; playing one message pauses the podcast; a
  bubble's play, seek and speed, with expo-audio mocked as in `podcast.test.tsx`.
- **Done when**: an iPhone, an Android phone and a browser (Chrome or Safari) each record a voice message that the
  other two play; an older app build sees the placeholder; the server log shows nothing about it.

### Calls (owner request 2026-12-01: replaces the LiveKit plan)

**Audio and video calls between two people, WhatsApp/FaceTime style.** Owner's constraints: very low latency, and
nothing that adds real load to the existing Hetzner VPS (Ubuntu, nginx, MariaDB, the Circlo server), and **no Docker**.
So calls are **peer-to-peer WebRTC**: audio and video go straight from one phone to the other (the lowest latency
there is), encrypted in transit (DTLS-SRTP). The VPS only helps the two find each other:

- **Signalling** through the Circlo server, over the existing long-poll (`/v1/events`): each side posts its messages
  (offer, answer, network candidates) to the call and the other side's app is woken at once. No WebSocket, no new
  nginx config.
- **coturn** on the VPS (`apt install coturn`, a systemd service, no Docker): STUN for every call (tiny), and a TURN
  relay only for the roughly 15–25% of calls where the two networks can't reach each other directly (strict mobile
  carriers, office Wi-Fi). A relayed audio call is about 50–100 kbit/s each way, video about 1.5 Mbit/s, only while
  it lasts. Short-lived credentials from the Circlo server (TURN REST: HMAC of an opaque, expiring username, never a
  user id). Setup, config and hardening: `docs/ops/coturn.md`.
- **Privacy**: peer-to-peer means each phone sees the other's network address for the call, as with WhatsApp's
  default; both people are connected friends. A "relay my calls" setting (TURN only, hiding addresses, more VPS
  traffic) can come later. Nothing is recorded; the server keeps only the outcome as a chat message.

**Stages.** 1) Audio and video calls that ring while Circlo is open on the phone or in a browser (this PR). 2)
Ringing when Circlo is closed or the phone is locked: iOS CallKit with VoIP pushes, Android's own incoming-call
screen (Jetpack Core-Telecom), through `expo-callkit-telecom`; needs the Apple and Play Console declarations (built
2026-12-02, v1.3: see "Calls, stage 2" in PROGRESS.md). 3) Group calls: peer-to-peer, up to 6 (owner 2026-12-02, v1.3;
no SFU; built, see "Group calls" below).

#### Group calls (owner 2026-12-02, v1.3: "group calls can be made too"; chose peer-to-peer, up to 6)

- A group chat's call (`GroupCalls`, in memory like `LiveCalls`): `POST /v1/calls {chatId, video}` in a group chat
  starts it, ringing everyone in the chat who isn't busy or blocked either way with the starter (call pushes show the
  group's name, or "Ana and 2 others"), or joins the one that's on. Up to 6 in it at once (409 `call_full`); one call
  per person across 1:1 and group calls (`in_call`, `busy`). Anyone in the chat sees it's on with
  `GET /v1/chats/{chatId}/call` (who's in it) and can join while it lasts.
- **A mesh**: each phone connects straight to each of the others (5 links at most), so the VPS still carries nothing
  but signals and the odd TURN relay. Whoever joins later sends the offer to each person already in, so two never
  offer to each other at once. Signals carry `to` (whom for) and `from`; the server passes each only to that person,
  never between two people who blocked each other (who don't see each other in the call either).
- Decline stops it ringing for me; end leaves it; it ends when nobody's in it, or one is and nobody's being rung
  (ringing stops after 45 s); someone silent for 90 s, or taken out of the chat, is out of it. One message from
  whoever started it records it: "Group voice call · 12:04" (from when two were first in it until fewer than two
  were), or "Missed group voice call" when nobody joined.
- App: video and voice call buttons beside the people icon in a group's header, a "Group voice call · Bo and Cy ·
  Join" bar in the chat while one is on, the others as tiles on the call screen (1 full, 2 stacked, 2×2, 2×3), the
  group's title on the incoming screen and the phone's own call screen. Sending video to five people at once is heavy
  on a phone's upload: worth watching in device tests.

#### Server (`calls` package)

- **Config**: `CIRCLO_CALLS_ENABLED` (default false: `POST /v1/calls` → 503 `calls_off`), `CIRCLO_CALLS_TURN_URLS`
  (comma-separated `turn:`/`turns:`/`stun:` URLs, optional: on a LAN, calls connect without them),
  `CIRCLO_CALLS_TURN_SECRET` (coturn's `static-auth-secret`). `GET /v1/calls/config` → `{enabled}`.
- **Live calls in memory** (`LiveCalls`, one server instance, like `Signals`; a restart ends them). One call per
  person at a time.
- `POST /v1/calls {chatId, video}` → 201 `{call, iceServers}`. A member of a 1:1 chat (a group chat: its group call,
  below); unknown chat, not a member, or blocked either way → 404. 409 `in_call` if I'm in a call; 409 `busy`
  if they are (it's recorded as a missed call for them). 20 calls in 10 minutes.
- `GET /v1/calls/current` → `{call, iceServers}` or 204. `call`: `{callId, chatId, person: Person, direction: in|out,
  video, state: ringing|connected, since}`. Every device of the person gets it; the app rings on the callee's devices
  and shows the call only on the device that started or answered it.
- `POST /v1/calls/{id}/answer` → `{call, iceServers}` (callee, while ringing; otherwise 409 `not_ringing`).
  `POST /v1/calls/{id}/decline` (callee, while ringing). `POST /v1/calls/{id}/end` (either; the caller ending while it
  rings cancels it). Anyone else: 404.
- **Signals**: `POST /v1/calls/{id}/signals {type: offer|answer|candidate|camera|bye, data}` (data up to 64 KB, 500
  per call) queues it for the other person and wakes their app; `GET /v1/calls/{id}/signals?after=n` → `{signals:
  [{seq, type, data}]}`, what the other person sent. Participants only. Never logged or stored.
- **Ends by itself**: unanswered after 45 s → missed. While connected each app posts `POST /v1/calls/{id}/alive`
  every 10 s; nothing from one side for 90 s → ended (40 s until 2026-12-02). At most 4 hours.
- **The record**: every finished call adds a chat message from the caller. Migration: `chat_messages.call_outcome
  ENUM('missed','declined','answered') NULL`, `call_seconds INT NULL`, `call_video BOOLEAN NULL`. Its text is a fixed
  line ("Missed voice call", "Declined video call", "Voice call · 4:12") so older apps and the export read it; message
  views add `call: {outcome, seconds, video}`. Missed and declined are unread for the callee (the usual message
  push); answered is read for both.
- **ICE servers**: `[{urls, username, credential}]`, username `<expiry>:<random>`, credential
  base64(HMAC-SHA1(secret, username)), valid 5 hours. Without a secret, `stun:` URLs only.
- Every state change bumps `Signals` for both people. Usage counts: `calls/started`, `calls/answered`.

#### App

- `react-native-webrtc` (with `@config-plugins/react-native-webrtc`) on phones, the browser's own WebRTC on the web
  (`lib/rtc.ts` / `lib/rtc.web.ts`), `react-native-incall-manager` for earpiece/speaker and the proximity sensor.
  `CALLS_ENABLED` in `lib/features.ts`. Native modules: a fresh dev build is needed.
- `lib/calls`: one call at a time; starting, ringing, answering, the peer connection, signals (woken by
  `onLiveChange`, also polled every second while a call is being set up), the heartbeat, and ending. The caller sends
  its offer at once, so the call connects the moment it's answered.
- **Where to call from**: the phone and video icons in a 1:1 chat's header (in place of the people icon; owner
  2026-12-01), and on a person's profile beside Message.
- **Incoming call** (over any screen): their photo and name, "Voice call"/"Video call", Decline and Accept (for video:
  Accept with or without camera), Circlo's own ringtone (an original sound in `assets/sounds`), vibration. Stops when
  answered on another device, cancelled, or after 45 s.
- **The call screen** (`/call`): their photo and name (video: their picture full screen, mine small in a corner), the
  status (Calling…, Ringing…, Connecting…, 0:42, Call ended), and buttons: Mute, Speaker (phones), Camera on/off,
  Switch camera (video), End. A call can start as voice and the camera can be turned on later (the other side sees it
  when it's on). Leaving the screen keeps the call going, with a bar on top to go back.
- **Permissions**: the microphone (and for video the camera) are asked for with Circlo's own page first, as for voice
  messages (`/enable-microphone`, `/enable-camera`).
- **In the chat**: call rows ("Missed voice call" in red for the callee, "Video call · 4:12"), with call back.
- Calls pause the podcast and voice messages (`lib/audio-focus`).

#### Ops (owner, once)

1. `sudo apt install coturn`, then `/etc/turnserver.conf` from `docs/ops/coturn.md` (shared secret, realm, ports
   3478 UDP/TCP and 5349 TLS with the site's certificate, relay ports 49160–49999 UDP, private and IPv4-mapped ranges
   denied, no CLI, logging to /dev/null).
2. Open those ports in the Hetzner firewall and `ufw`.
3. Set `CIRCLO_CALLS_ENABLED=true`, `CIRCLO_CALLS_TURN_URLS`, `CIRCLO_CALLS_TURN_SECRET` for the server and restart it.
4. Optional, for networks that only allow HTTPS: TURN over TLS on 443 beside nginx (nginx `stream` + `ssl_preread`),
   described in the same doc.

### Owner decisions needed before calls

1. **coturn on the VPS** (decided 2026-12-01: peer-to-peer calls, coturn without Docker beside nginx and the
   database; `docs/ops/coturn.md`). Open UDP 3478 and 49160–49999, TCP 3478 and 5349; a `turn.` subdomain with its
   own certificate. TURN over TLS on 443 through nginx's `stream` module is optional.
2. **Voice message length**: 5 minutes is the planned default.
3. **Firefox** can't record voice messages (it can still play them); planned to hide the microphone there.
4. **Countries that restrict internet calls** (UAE and others): Circlo isn't a licensed calling provider anywhere.
   Calls are built as an ordinary feature, TURN over 443 is there for reliability, and Circlo doesn't advertise
   calls as working where other apps' calls are blocked. Get legal advice before promoting Circlo in those countries.

## Importers: Instagram, Facebook, Snapchat (owner request 2026-12-04; all three built for v1.4)

Years of photos are what keep people on the big networks. Each of the three lets people download their own data, so
Circlo reads that download and turns it into the person's own Circlo posts. **Build order**: Instagram (closest to
Circlo, and its Close Friends list fits a circle), then Facebook (Meta's two exports are alike, so it reuses most of
the code), then Snapchat Memories (Snapchat now charges for Memories storage over a free amount, so people are
looking for a new home for them). Same rules as 2.0: older apps keep working and every server change is additive.

**Never logs into anyone's account and never scrapes.** The person downloads their archive from the platform and
picks the file(s) in Circlo; that is all Circlo touches.

### Rules (owner 2026-12-04)

1. **Only my own content.** My photos, videos, captions and dates. Never other people's comments, likes, tags
   or messages: they didn't agree to be on Circlo. Location tags and coordinates in the export are dropped (no
   locations, as everywhere). Mentions in a caption stay as plain text I wrote, never links.
2. **Read on the device.** The archive is opened in the app; it is never uploaded and the server never sees it. Each
   photo and video goes through `lib/media` like any upload (re-encoded, EXIF/GPS and metadata boxes removed).
3. **Keep the original date.** Re-encoding removes it, so the date comes from the export's JSON. An imported post
   sits in the timeline at its original date, never at the top.
4. **I choose who sees it, while importing** (owner: "users can choose while importing what they want by default for
   the full import"). Before anything is uploaded, one **default audience for the whole import** (the same choices
   as Compose: Only me, Everyone, or one or more circles), shown preselected as Only me. Then I can change it for a
   year, a kind (posts, stories, reels, albums) or a single post, and untick anything to leave it out. Afterwards
   each imported post is an ordinary post: its audience can be changed like any other.
5. **No noise for friends.** Imported posts never notify anyone, never count as new in the weekly email or badges,
   and (rule 3) never land at the top of a timeline, whatever audience I chose.
6. **Friends don't come across.** Exports hold names and handles, never emails, and Circlo has no search. Instagram's
   Close Friends (and Facebook's friends) are shown **on the device only** as a list to invite: "Copy my invite link"
   to send them on Instagram or Facebook. The names are never sent to the server.
7. **Undo.** "Remove everything I imported from Instagram" deletes those posts and their media in one go.
8. **Web app first.** People download these archives on a computer, and they can be several GB in several zip files,
   which phones handle badly. Phones come later, once the web importer is proven.

### What each export gives (check against a real export before building: the formats change)

| | How the person gets it | What Circlo takes |
|---|---|---|
| **Instagram** (Threads is in the same download) | Accounts Center → Your information and permissions → Download your information → JSON, All time, High media quality | Posts (photos, carousels, videos) with captions and dates; reels; stories archive (off by default, since stories were meant to vanish); the Close Friends list for rule 6 |
| **Facebook** | Same place, Facebook profile, JSON (accountscenter.facebook.com/info_and_permissions/dyi/) | Posts with my photos/videos and text, and words-only posts (a link I shared stays in the text); albums I made (photos not already in a post, up to 20 to a post with the album's name); other photos and videos not in a post (Facebook's own albums such as Mobile uploads and Profile pictures, your_videos, uncategorised photos), one to a post; stories (off by default); friends' names for rule 6. Not check-ins' places, posts in groups, other people's posts on my wall, friends' tags, or posts that only reshare something from Facebook or Instagram. Life events not yet |
| **Snapchat** | accounts.snapchat.com → My Data, with **Export your Memories** ticked | Saved Memories (photos, videos), one to a post, at the time json/memories_history.json gives (matched by the `mid` in its links; else noon on the date in the file's name); a photo's `-overlay.png` (caption, stickers, drawings) drawn onto it before upload, a video's left out; friends' names for rule 6. Without Export your Memories the download only links to them (Snapchat's links can't be fetched from a browser), so the screen asks for the download again. Not chat media, and the JSON's locations are never read. Built 2026-12-05 from Snapchat's documented layout: check against a real download |

Known gotcha: Meta's JSON writes text as UTF-8 bytes escaped as Latin-1 (`Ã©` for "é"), so captions are
decoded once more before use. Fixtures in tests are **made-up** exports in the real shape; never commit a real one
(the repo is public).

### Server (built for Instagram, v1.4: `posts.ImportController`, V57)

- `POST /v1/imports/{source}/posts` (`instagram`; `facebook` and `snapchat` are accepted for later) with
  `{ text, audience, at: <original time>, key: <SHA-256 of source + the item's id in the download>, media }`. The
  post's `created_at` is `at` (not in the future, not before 2004: `invalid_date`); no "New posts", push or
  evening-note count; `imported_source` and `imported_key` kept. The key is unique per author, so the same import
  run again or resumed makes nothing new: the answer is 200 with the post already made (201 for a new one). A
  separate endpoint, not a field on `POST /v1/posts`, so imports have their own limits (300 a minute) and aren't
  counted as "posts/created" in usage counts.
- An imported post may have up to 20 items, photos and videos together (`Attachments.attach(..., album)`,
  `MAX_IMPORTED`), and up to 5,000 characters (`posts.body` is VARCHAR(5000) since V57). Posts made by hand keep
  1,500 characters and 4 photos or 1 video.
- Apps that send `albums` in X-Circlo-Features (1.4) get every item. Others (1.2, 1.3) get, for a post with more than
  4 photos or photos and videos together, its first 4 photos, or its first video when it has no photo
  (`Attachments.forOlderApps`, in `PostController.views`, so the feed, profiles, threads and previews all agree).
- `Post.importedFrom` (`instagram` …, null otherwise); older apps ignore it, 1.4 shows "from Instagram" beside the date.
- `POST /v1/media/uploads` takes `forImport: true`: the files must fit in the 5 GB of free storage with everything
  already kept (`UploadController.IMPORT_FREE_BYTES`), else 413 `storage_full`. The 5 GB a day still applies.
- `GET /v1/imports` (per network, how many posts) and `DELETE /v1/imports/{source}` (deletes them with their replies,
  likes and files: rule 7).
- Imported posts are ordinary posts for everything else: the same access checks, in my export, gone with my account.
- Tests: `ImportsIT` (date and no notifying, never twice, the limits, older apps, removing, storage, other people).

### App (built for Instagram, Facebook and Snapchat, v1.4; web app only)

- **Import** in the side menu (owner 2026-12-05: one place for every network; `app/import/index.tsx`) lists Instagram,
  Facebook and Snapchat, each its own page (`app/import/instagram.tsx`, `facebook.tsx`, `snapchat.tsx`, all
  `components/import-screen` with the network's details from `lib/import-sources`): a button straight to the network's
  Download your information page (owner 2026-12-05: Meta makes it hard to find), every step in both versions of Meta's
  wording ("Create export" / "Download or transfer information"; JSON, All time, High quality), then pick the zip
  file(s). On phones the screen says to use the web app, with the same button.
- `lib/zip-reader`: reads the picked zips without loading them whole: the central directory only, then each entry
  sliced out and inflated with the browser's DecompressionStream; Zip64; several parts read as one. No library
  (zip.js needs WebAssembly and workers, which the web bundle doesn't take well).
- `lib/import-download`: what the readers share (item types, Meta's escaped text, captions cut at 5,000, finding the
  media a JSON names; more than 20 photos make several posts). `lib/facebook-import`: your_posts(…)_N.json, album/N.json,
  your_videos.json, your_uncategorized_photos.json, stories/*.json and your_friends.json (or friends.json), in today's
  layout (your_facebook_activity/posts/…) or the older one (posts/, photos_and_videos/); each photo once.
- `lib/instagram-import`: finds posts_N.json, archived_posts.json, reels.json, stories.json, close_friends.json and the
  pre-2020 media.json wherever they are, and each file by the end of its path. Captions decoded (Meta's escaped
  UTF-8), cut at 5,000. HEIC and other types, files missing from the picked parts and files over the limits are
  counted and left out. Threads posts and the HTML download aren't read (the screen asks for JSON).
- `lib/import-plan` (rule 4): the whole import's audience first (starts as Only me), then per kind, year or post (the
  most specific wins); posts, reels and archived posts on, stories off; archived posts as Only me until the person
  picks for them (owner 2026-12-05); what fits in the free space ticked, newest first.
- `lib/import-run`: newest first, each post's photos and videos prepared like any upload (`lib/media`), uploaded with
  `forImport`, then sent; rate limits waited out, dropped connections retried, a full storage stops it, Stop works,
  and done keys are kept in local storage so a second run skips what's in.
- The album grid (`MediaGrid` → `AlbumGrid`): the first 4 as tiles, a play mark on videos, "+N" on the last; a photo
  opens the viewer (all the post's photos swipe), a video opens full screen.
- **Invite list** (rule 6) at the end, from Close Friends, on the device only, with "Get my invite link".
- `lib/snapchat-import`: the memories folder (`<date>_<id>-main.<ext>` and `-overlay.png`, or older `<date>_<id>.<ext>`)
  with times from memories_history.json, and friends.json's Friends. The overlay is drawn in the browser
  (`import-web` `drawOverlay`: canvas, JPEG) and `lib/media` then re-encodes it like any photo; if drawing fails the
  photo comes without it.
- Tests: `zip-reader`, `instagram-import`, `facebook-import`, `snapchat-import`, `import-plan`, `import-run`,
  `import-screen`, `album-grid`.

### Website and stores

- Privacy policy: imports are read on the device, the archive never leaves it, only the chosen posts are uploaded,
  and other people's data in the archive is left out. Support page: how to download each archive.
- No new kind of data for the store privacy labels (photos, videos and text are already declared).

### Owner decisions (2026-12-04: "go with your recommendations for all four")

1. **More than 4 photos**: an imported post holds up to **20 items**, photos and videos mixed (as an Instagram
   carousel), drawn as 4 tiles with "+16" on the last. Facebook albums become one post per 20 photos, in order,
   each with the album's name. Posts made by hand keep 4 photos or 1 video.
2. **Long text**: imported text up to **5,000 characters** (hand-made posts keep 1,500). The rare longer Facebook
   post is cut at 5,000 with "…".
3. **Storage**: importing doesn't wait for the storage plans. Imports count toward the same total as everything else
   (Settings → Storage), with the draft free allowance of **5 GB** (500 MB from 1.5.0, owner 2026-12-12). The review screen shows what fits and lets me
   choose (newest first by default); the rest can wait for a paid plan. Checked 2026-12-05: photos and videos already
   live in Hetzner Object Storage, not on the server's disk, so imports need no move.
4. **Stories**: off by default; one switch turns them on.

### Does Circlo's post format fit? (checked 2026-12-04 against `Attachments`, `MediaGrid`, `UploadController`)

Mostly yes: photos (JPEG/PNG/WebP/GIF), videos (MP4/MOV/WebM up to 512 MB and 1 hour), text, and every photo
shape (`singlePhotoShape` covers 1:2 to 3:1, so Instagram's 4:5, square and 1.91:1 and 9:16 stories all fit) are
already handled. What changes or is left out:

| What | Today | For imports |
|---|---|---|
| Carousels over 4 items, albums | 4 photos or 1 video (`Attachments.MAX_PER_ITEM`, `too_much_media`) | Up to 20 on imported posts (decision 1); a new tile grid with "+N" and a play mark on video tiles; a photo opens the viewer, where the post's photos swipe, and a video opens full screen |
| Photos and videos mixed in one post | Not allowed (`videos == 1 && items.size() > 1`) | Allowed on imported posts only |
| **Older apps (1.2, 1.3)** | `MediaGrid` draws only the video if there is one, and only 3 tiles for 5+ photos | 1.4 says `albums` in X-Circlo-Features and gets all items. Older apps get a post they draw correctly: its first 4 photos, or, for a carousel that's all videos, its first video. They never get more than 4 or a mix |
| Captions over 1,500 | `invalid_text` | Up to 5,000 (decision 2) |
| Text-only posts (Facebook statuses) | Fine | As they are; a shared link stays as a link in the text |
| Snapchat overlays (captions, stickers, drawings) | — | If the export gives the overlay as a separate picture, it's drawn onto photos before upload; videos come without it (re-encoding video in the browser is too slow) |
| Videos over 512 MB or 1 hour (Facebook Lives) | Refused | Skipped, listed on the review screen as "too long to import" |
| Reels with Instagram's licensed music | — | Imported as they are, for the people I share with; Circlo never plays them to anyone else |
| Other people's reshared posts, check-ins, polls, tags of friends, feelings, comments, likes | — | Left out (rule 1; Circlo has no reposts) |
| Alt text, filters, likes counts | Circlo has none | Dropped |

## Version 1.4.3: Search (owner request and decisions 2026-12-31; built on branch search-1-4-3)

The next version. 1.5.0 (Circlo Plus, below) is on hold; no date. UI/UX improvements may join 1.4.3 once the owner
lists them.

One place to find anything **I can already see** in Circlo: type words, and tabs across the top narrow the results by
kind, as on X. It never helps anyone find new people: "no handle search" (2026-10-28) stands, so someone I'm not
connected with never appears, and searching their exact @username looks the same as searching for nobody.

### What it searches

| Tab | Matches on | Whose | Tapping opens |
|---|---|---|---|
| **All** | The best few of each kind below, with "See all" | | |
| **Posts** | A post's words, and the title of the Shelf item it's about; a reply's words | Mine, and those I may see | The post; for a reply, the post at that reply, highlighted (exists) |
| **People** | Name and @username of my connections; names of my own circles | Mine | The profile, or the circle |
| **Messages** | A message's words; a group's name; the other person's name in a 1:1 chat | Chats I'm in | The chat at that message, highlighted (new) |
| **Shelf** | Title, byline, description; a bookmark's address and my tags | My items only | The item on my Shelf (new: `/shelf?item=<id>`) |
| **Rolodex** | Name, dates' labels, notes | Mine | The person's Rolodex page |
| **Todos** | Title, notes, list names; ticked ones too, while kept (30 days) | Mine | The to-do; for a list, that list |
| **Feeds** | An article's title and summary (not its full text), a source's name | Feeds I follow | The article, or the source |

Not searched: words inside photos, videos and voice messages; call records; the Shelf's catalogues (adding to the Shelf
keeps its own search); settings. Nobody's email address is ever searched or returned.

### Who may see what (the rule that matters most)

**Search shows nothing I couldn't already open by going to it.** The server decides, on every request and every page of
results, in the same SQL query that looks for the words. It never finds things first and hides them afterwards, and the
app is never relied on to hide anything.

| Kind | Check, reusing the existing one (never a second copy of the rule) |
|---|---|
| Posts | `PostAccess.VISIBLE`: mine; Everyone posts of current friends; circle posts only if I'm in one of those circles **now**; never one marked as spam, except to its author |
| Replies | `PostAccess.VISIBLE` for the post **and** `PostAccess.REPLY_VISIBLE` for the reply. A reply I can't see never brings up its post |
| People | Accepted friendships only, minus blocks either way. No pending requests, circle mates or strangers |
| Circles | `owner_id` = me. Nobody else's circle names, and never "you're in …" |
| Messages | I'm in the chat now; after my `cleared_seq` (deleted or cleared chats, and what was said before I was added); not in `chat_hidden`; not from anyone blocked either way. `ChatController.seenBy` moves to a shared `ChatAccess` so chats and search use the same code |
| Shelf, Todos, Rolodex | `user_id` = me. A Rolodex entry's linked name and photo only while we're connected |
| Feeds | Joined through my `reading_follows` |

And beyond the rows themselves:

- **No hints.** The number of results counts only what I may see. Never "some results are hidden", and no error that
  differs between "doesn't exist" and "not yours".
- **Audiences stay private.** A post's audience comes back only on my own posts, through the same view as the timeline.
- **Changes count at once.** Results aren't cached on the server, so leaving a circle, unfriending, blocking, deleting or
  marking as spam takes effect at the next search. Opening a result goes through its own access check again.
- **The user is always the one in the sign-in token**; the request has no user id. The cursor says only where to
  continue, so changing it can't widen what's seen.
- **Search words are data.** Bound as SQL parameters, with `%`, `_` and the escape character escaped.
- **Search words are private.** Sent in a POST body, never in an address, so no proxy, host or browser history keeps
  them; never logged, stored or counted by the server (nothing in `UsageActions`).
- **Limits**: signed in only; 2 to 100 characters, at most 8 words; 60 searches a minute per person.

### Server (`search` package)

- `POST /v1/search` with `{q, tab?, filter?, cursor?}`. Without `tab`: up to 3 of each kind, and `next` when there are more.
  With one: 20 at a time, `next`, `count` (stops at 100, "100+") and `filters` (the chips there are results for). Every
  result is the same small row (`Hit`): what it is, a name or title, the words around the match (160 characters), who, a
  picture, and what it opens in. A row never carries an audience. In `docs/api/openapi.yaml`.
- **Matching**: every word must be there, in any order, anywhere in a word, ignoring capitals and accents. Things found by
  name (people, circles, chats, lists, sources, Rolodex) first, best match then A–Z; then the rest, newest first.
- **How**: plain `LIKE` over rows already narrowed to me by the existing indexes; no search engine and no copy of
  anyone's words in another index. This is enough at today's size, finds parts of words and works in every language,
  including those written without spaces, on both MySQL 8 and MariaDB. No migration is expected. Each query has a 2-second limit; a kind that
  fails says so by itself and the others still show.
- **One look through**: a tab reads which things match once, newest first (also its count), then reads only the rows it
  shows, checking access both times. The words are compared before the full access rule, which is the slow part.
- **Measured** (`SearchSpeedIT`, made-up data on the dev machine): with 500 connections, 100,000 visible posts, 50,000
  replies and 200,000 messages, All takes 0.8 to 1.5 s, Posts 0.1 to 0.8 s, Messages 0.7 s. That misses the 500 ms
  aimed for, but the time is reading that many rows, so it falls with how much someone has, and nobody has near this.
  Measure again if anyone passes about 50,000 messages; a full-text index would be the next step.
- **Version 1.6 conflict**: field encryption (below) makes stored words unreadable to the database, so `LIKE` stops
  working. Every kind goes through one class (`SearchSource`), so 1.6 can replace it with decrypting and matching my rows in the
  server's memory. End-to-end encryption, if ever chosen, would move search of that content onto the device.

### App and web app

- **Getting there** (owner 2026-12-31): on phones and narrow browsers, a magnifier at the top right of Home and the other
  tabs, beside anything already there; the bottom bar keeps its four tabs. On tablets and computers, a Search link in
  the web app's sidebar, after the tabs (icon only up to 1023px, icon and name from 1024px, like the others).
- **Its own screen**, `/search` (owner 2026-12-31), opened above the tabs. The People tab, which had that address, is now
  `/people`; `/search` with an `invite` or `section` still goes there, so old links keep working. The words are never put in
  the address.
- **The page** (owner's example, 2026-12-31), top to bottom, in Circlo's own colours and type:
  1. The back arrow and the search field in one row, ready to type, with a magnifier in it and a clear button.
  2. Tabs as words, the chosen one bold and underlined, scrolling sideways: All, Posts, People, Messages, Shelf,
     Rolodex, Todos, Feeds.
  3. Filter chips, only where a tab has more than one kind of thing: Posts (Posts, Replies), People (People, Circles),
     Messages (Chats, Messages), Shelf (Books, Films and so on), Todos (Lists, Open, Completed), Feeds (Sources, Articles);
     only those with results. None chosen shows them all.
  4. "47 results", then the results: a picture (photo, cover, or the kind's icon), a bold title, and a quiet second line
     such as "Book · Frank Herbert" or "Ana · 3 March". All groups them by kind, each with "See all".
- **Typing**: results come 300 ms after I stop; an older answer never replaces a newer one. Changing tab keeps the
  words. Matched words are bold and long text is cut around the match.
- **Tapping a result opens that thing's own page** (the table above); back returns to the results where I left them.
- **Before typing**: my last 10 searches, kept on this device only, each removable, with Clear all; gone when I log out.
- **States**: loading rows; "No results for “…”"; a failed kind with Try again; offline.
- **Opening a chat at a message**: `/chat/<id>?message=<seq>` loads back to it in pages of 200, joined to the newest, so
  scrolling on has no gaps, then shows it as tapping a quote does. If it's gone, a line says so.
- **Accessibility**: tabs and results named for screen readers, and the number of results loaded announced; on the web,
  arrow keys move between tabs and `/` goes to the search field.

### Tests first

**Access (`SearchAccessIT`; any failure blocks the release).** Every kind is searched by everyone who shouldn't see
it, with a unique word planted in each thing, checking both All and that kind's tab, and that the raw answer never
contains the word:

- Posts: a stranger, a pending request, an ex-friend, someone blocked (each way), a friend outside the circle, someone
  taken out of it, Only me, a deleted circle, spam; and visible again when put back in the circle.
- Replies: someone in a different circle of the author's; an answer under a reply they can't see; spam; a reply whose
  post they can't see.
- Messages: not a member, left the group, before being added, a cleared chat, deleted for me, a blocked sender in a group.
- Shelf, Todos, Rolodex, circles and tags: a connection searching mine finds nothing, even for Shelf items they may see
  on my profile.
- People: an exact @username or email of someone I'm not connected with answers exactly as a made-up one does.
- Feeds: articles from a source I don't follow.
- Access lost between the first page and the second; a changed cursor; signed out; a revoked device.
- **One rule, two ways**: for a generated mix of people, circles, posts, replies and messages, everything search returns
  is something the ordinary endpoints also give that person.

**Everything else**: matching (word order, capitals, accents, Urdu, Arabic and Chinese, emoji, `%`, `_`, quotes), paging without gaps or
repeats, limits, and `NoPayloadLoggingIT` with a search. App: tabs, late answers, recent searches and logging out,
opening a chat at an old message, the magnifier on phones and the
sidebar link on wide screens, chips, and going back to the same results.

### Order of work, and done when

1. Access tests, `ChatAccess`, then the server's search for every kind. 2. The Search screen and the ways to it.
3. Opening a chat at a message and a Shelf item by link. 4. Speed test, `/security-review` of the branch, and
   `docs/THREAT_MODEL.md`. 5. Deploy the server first, then the web app and store builds. It's one new endpoint, so older
   apps are unaffected.

**Done when**: on a phone and the web app I can find a post, a reply, a person, an old message, a Shelf item, a to-do, a
Rolodex note and an article, and open each at the right place; and every access test passes.

### Owner decisions (2026-12-31)

1. **Where Search lives**: a magnifier at the top right on phones and a link in the sidebar on tablets and computers,
   opening its own screen; not a fifth bottom tab.
2. **Shelf**: my own items only, not my connections'.
3. **Feeds**: included.

## Version 1.5.0: Circlo Plus (pricing; owner decisions 2026-12-11 and 2026-12-12, not built yet)

**Decisions (owner 2026-12-11, revised 2026-12-12):**
1. **Storage, original quality and longer videos; nothing social is ever paid for** (owner 2026-12-12, replacing
   "storage plans, nothing else": "storage alone is not enough because I have data in Facebook from 2008 and it was
   100MB only"). Free is 500 MB (was 5 GB), photos at up to 2048 px and videos up to 3 minutes; Plus and Family add
   storage, original-quality photos and videos up to 10 minutes. Viewing is never charged for. Everything social
   (posts, replies, circles, invites, chats, voice messages, calls) and the personal tools (Shelf, Rolodex, Todos,
   Feeds) stay free for everyone, and free uploads have no other limits, so people fill their 500 MB early. Ads (owner 2026-12-12, replacing
   "no ads"): none today and not ruled out, but never personalised. Nothing about a person, who they're connected
   with or what they share is ever used to choose an ad or given to advertisers. The website says exactly this
   (its `/no-personalized-ads` page) and never promises "no ads".
2. **Over the allowance: keep everything, pause uploads.** Nothing is ever deleted. Over the limit, new photos, videos
   and voice messages wait until the person upgrades or frees up space; text posts, replies and chat messages always
   work, and so does changing the profile photo.
3. **Shelf's posters need licences before the first sale** (owner 2026-12-26, replacing "free for any use" of
   2026-12-12): films are TMDB's (a commercial licence reported at about $149 a month) and games IGDB's (a partnership)
   again while Circlo takes no money. **Release blocker for 1.5.0**: license them, or remove their keys (films and games
   go back to Wikidata, without posters). Music is Wikidata's and series TVmaze's, both free for any use.
4. **Payments without third-party code in the apps** (follows the 2026-12-10 no-analytics decision): Apple's StoreKit
   and Google Play Billing directly, checked by Circlo's server; Paddle on the web. No RevenueCat.

**Usage on 2026-12-11** (production, totals only): 37 accounts, 0.23 GB between them; 20 keep nothing, 17 under
100 MB, none over; median 0, mean 6 MB, largest 97 MB. Nobody is over 500 MB, so nothing changes for anyone now. The
owner's own Facebook history since 2008 is about 100 MB (small old photos), so imports alone won't fill much; photos at
full resolution and videos will.

### Plans (owner 2026-12-12; US dollars, stores set local prices from them)

| Plan | Storage | Photos | Videos | Monthly | Yearly |
|---|---|---|---|---|---|
| Free | 500 MB | up to 2048 px | up to 3 minutes | — | — |
| Plus | 100 GB | original quality | up to 10 minutes | $3.99 | $39.99 |
| Family | 250 GB shared by up to 6 people | original quality | up to 10 minutes | $7.99 | $79.99 |

- **First month free** for first-time subscribers (owner 2026-12-12, as FamilyAlbum does): a one-month trial on every
  plan, monthly or yearly. Paddle: the trial is on the price, so each plan has a price with the trial and one without;
  the server offers the one without to an account that has had a plan before. Apple and Google: an introductory offer
  (free, one month) on each product; the stores decide who is eligible.
- A plan bought anywhere (iPhone, Android or the web) works everywhere: the server keeps it.
- Family: the buyer adds up to 5 of their connections, who each must accept; together they share 250 GB, and each sees
  only their own use and the total. Leaving or being removed puts someone back on Free (and paused uploads if over 500 MB).
  Apple's own Family Sharing is switched off for these products (Circlo's family is Circlo accounts).
- **What it earns** (owner 2026-12-12: "a profitable way… 4x of the storage cost of hetzner"). Hetzner Object Storage
  (its pricing page, 2026-12-12, excl. VAT): €6.49 a month including 1 TB stored and 1 TB downloaded, then €0.0087
  per TB-hour (about €6.47 per TB-month) and €1 per TB downloaded; requests free. Kept twice, and downloaded about
  twice a month, a GB costs about $0.016 a month (€1 = $1.08). Plus $3.99 leaves about $3.39 after Apple's or
  Google's 15% (Small Business Program, subscriptions) or about $3.29 after Paddle's 5% + 50¢; Family $7.99 leaves
  about $6.79.
  - **The rule**: at least 4× the storage cost on expected use (a third of the allowance, as paid storage goes) and
    never a loss even when completely full. Plus: about 7× at 30 GB, 2.1× full. Family: about 5.6× at 75 GB, 1.7×
    full. 4× even when full would need $7.99 for Plus and $18.99 for Family, well above Snapchat, iCloud and
    FamilyAlbum (One $2.99, Family $5.99, Family Pro $10.99 a month).
  - Free costs under 1¢ a person a month even when full; 500 MB is there to make Plus worth having, not to save money.
  - Catalogue licences come on top if we take them (decision 3): TMDB's alone needs about 45 Plus subscribers.

### Original quality, video length and asking (owner 2026-12-12)

- **Photos**: free photos are kept at up to 2048 px on the long side, as every photo is today (`lib/media`, JPEG 0.85;
  Instagram keeps 1080 px, Facebook 2048). Plus and Family keep the original resolution too (still re-encoded and
  stripped of EXIF and GPS): a third file, `original`, beside `full` (2048 px, shown in lists) and `preview`. Opening,
  zooming or saving a photo loads the original when there is one. An original can't be added later: photos posted on
  Free stay at 2048 px after upgrading, and the explainer says so.
- **Videos**: free up to 3 minutes, Plus and Family up to 10 (FamilyAlbum: 2 and 10). Today any length up to 512 MB is
  allowed, so this is new for free accounts. The app checks the length when a video is picked; the server checks the
  `durationMs` of every video attachment and refuses one over the plan's limit (400 `video_too_long`).
- **The HD switch**: a small "HD" switch on the composer's photo strip (and in chat), as in WhatsApp. On for Plus and
  Family. For Free, tapping it opens one sheet: "Photos are saved at up to 2048 px. Plus keeps the full resolution,
  for printing and zooming in. Photos you've already posted stay as they are", with the plans.
- **One-time tip**: the first time someone on Free adds a photo larger than 2048 px, one line under the photo strip
  says it will be saved at 2048 px, with "Plus keeps the original" and "Don't show again". Never again after that.
- The server refuses an `original` file from an account without Plus or Family (403 `plan_required`), so an older or
  changed app can't get around it.

### Paddle catalogue (owner 2026-12-12: "production should create the products when I deploy")

- `billing.PaddleCatalog` makes sure Paddle has Circlo's products and prices whenever the server starts, from the list
  in code (`billing.Plans`): products Plus and Family; for each, monthly and yearly prices, with and without the
  one-month trial (8 prices). Each carries `custom_data.circlo` (for example `plus.yearly.trial`), which is how it is
  found again: what exists is left alone, what's missing is created, nothing is deleted. A changed amount creates a
  new price and archives the old one (current subscribers keep theirs). So the sandbox gets them when the local
  server starts, and production on its first deploy.
- `CIRCLO_PADDLE_API_KEY` (in `.env` only) and `CIRCLO_PADDLE_ENV` (`sandbox` or `production`, which picks
  sandbox-api.paddle.com or api.paddle.com). A sandbox key with `production`, or a live key with `sandbox`, is
  refused; no key, nothing is done.
- Prices are tax-exclusive in the US and as Paddle's account settings say elsewhere (`tax_mode: account_setting`);
  tax category `standard`.

### Server

- **Plans and allowances**: new tables (new migrations only): `subscriptions` (user, plan `plus`/`family`, source
  `apple`/`google`/`paddle`, the store's subscription id, product, status, current period end, auto-renew, times) and
  `family_members` (a family subscription's members, invited and accepted). `billing.Plans` works out each person's
  plan and allowance (500 MB, 100 GB, or the family's 250 GB pool, summed over its members) from these only.
- **Every upload is checked**, not only imports: `POST /v1/media/uploads` refuses photos, videos and audio that
  would take me over my allowance with 413 `storage_full` (avatars exempt). Used bytes are counted as in
  `StorageController`. Older apps show their usual "couldn't upload" for it; 1.5 apps say why and offer Plus.
- **`GET /v1/me/plan`**: plan, allowance, used, renews or ends on, where it was bought (so the app can say "Manage in
  the App Store" or open Paddle's portal), and family members (to the buyer only; members see the buyer's name).
- **Apple**: the app sends StoreKit 2's signed transaction (`POST /v1/billing/apple/transactions`); the server checks
  its signature chain to Apple's root and the App Store Server API, and takes App Store Server Notifications v2 at
  `/v1/billing/apple/notifications`. Each purchase carries an `appAccountToken` (a UUID the server gives the app per
  account) so notifications find their account without anything else about the person.
- **Google**: the app sends the purchase token (`POST /v1/billing/google/purchases`, with an obfuscated account id);
  the server checks it with the Play Developer API (`purchases.subscriptionsv2`), acknowledges it (Google refunds
  purchases not acknowledged within 3 days), and takes Real-time developer notifications (Pub/Sub push) at
  `/v1/billing/google/notifications`.
- **Paddle** (web): checkout opened by the web app with the account's id as custom data; webhooks at
  `/v1/billing/paddle/notifications`, checked with Paddle's signature; the customer portal for changes and cancelling.
- Stored and logged: only what the plan needs (no card details ever reach Circlo; no amounts, addresses or receipts
  logged). Purchases are in the data export. Deleting an account with an active store subscription says first that it
  keeps renewing until cancelled in the App Store or Google Play (Apple's rule); a Paddle one is cancelled with it.
- Usage counts (NeatStats): `plans/started` and `plans/cancelled` per platform, nothing else.

### App and web app

- **Settings → Storage**: a bar, "120 MB of 500 MB", and the plans. **Plans screen** (`/plans`): Plus and Family,
  monthly or yearly, what each gives, Restore purchases, and links to the Terms and Privacy Policy (Apple requires
  them on the purchase screen). Family: add from my connections, see who accepted, remove; members can leave.
- **Asking at the right moment, never nagging**: at 80% a quiet line on the Storage screen; when an upload is paused,
  the composer and chat say so with "Get more storage"; the importer's review screen says "1.4 GB found; 500 MB fit
  for free" with Plus beside it; the HD switch and the one-time tip (above). No pop-ups, badges or emails about it.
- **In-app purchases**: a StoreKit/Play Billing module that works with Expo SDK 58 (check `expo-iap` and
  `react-native-iap` when building); needs a native build. iOS products in one subscription group, "Circlo Plus":
  `plus.monthly`, `plus.yearly`, `family.monthly`, `family.yearly`; the same ids on Google Play.
- **Web app**: Paddle.js checkout overlay; someone with an Apple or Google subscription is told to manage it there.
- **US App Store link to the web**: Apple currently takes no commission on US link-out purchases, but only under an
  interim court order still under appeal. Leave it out of 1.5.0; revisit when the rate is settled.

### Owner setup (before the first sale)

- Apple: Paid Apps Agreement, banking and tax forms, the Small Business Program (15%), the subscription group and
  products with prices, App Store Server Notifications URL, an App Store Server API key.
- Google: payments profile and merchant account, the subscription products, Real-time developer notifications
  (Pub/Sub topic), a service account for the Play Developer API (the same one could later publish releases).
- Paddle: a Circlo account of its own (not RiskRegisterHQ's: one account has one legal name and one card-statement
  descriptor, "PADDLE.NET* CIRCLO"), signed up as billing@hellocirclo.com; website approval for hellocirclo.com and
  app.hellocirclo.com; confirm onboarding works for a seller in Bahrain; the API key in the server's `.env`
  (products and prices are made by the server, above); webhook secret. A sandbox account exists (2026-12-12).
- Catalogue licences signed, or TMDB's and IGDB's keys removed (decision 3).
- Terms of Use: plans, auto-renewal, cancelling, refunds (by the stores, or Paddle on the web), what happens over the
  allowance. Privacy Policy: purchase records and who handles payments. Store labels: Apple "Purchases" (linked to the
  account, not used for tracking); Google Play data safety "Purchase history".

### Tests first
Allowance per plan and family pool; uploads over it refused (`storage_full`), text never; avatars allowed; a store
purchase and each notification (renewed, expired, refunded, revoked, family member left) change the plan; forged or
replayed Apple/Google/Paddle messages rejected; nobody sees another person's plan except a family's buyer seeing who's
in it; older apps unaffected apart from the refused upload.

## Version 1.6: security (owner decision 2026-12-11; not built yet)

v1.5.0 is pricing only (plans and payments, above). v1.6 is security: Circlo's own servers in layers, then encryption at
rest. The details of today's server stay out of this public repo.

### Separate servers in layers

Today the API, the database and TURN run on one server, so anything that gets into one of them gets into all of
them. v1.6 splits them, each on its own Hetzner Cloud server joined by a private network, and only the first layer
reachable from the internet:

| Layer | What runs there | Reachable from |
|---|---|---|
| 1. Edge | DDoS protection and the public address (Cloudflare, or Hetzner's own; see below) | The internet |
| 2. Proxy | nginx only: TLS, HSTS, `server_tokens off`, `limit_req` on `/v1/auth/`, the real client address passed on for rate limits (`CIRCLO_TRUSTED_PROXIES`) and never logged | The edge only (ports 80 and 443) |
| 3. App | circlo-server only, as its own system user, `/opt/circlo` and its `.env` readable only by it | The proxy only, over the private network |
| 4. Database | MySQL only (production runs MySQL 8.0; dev and CI use MariaDB 11.8, keep both working), with Circlo's own database user allowed only `circlo.*` | The app only, over the private network |
| TURN | coturn, on its own small server or the proxy: calls need its UDP ports public and can't go through Cloudflare | The internet (TURN ports only) |

- **Admin access**: SSH by key only, over Tailscale; no passwords anywhere. Deploys from GitHub Actions with a deploy
  key and a Tailscale auth key (the planned "automated deployment"), so nobody copies jars by hand.
- **Cloudflare or not** (to decide): Cloudflare's proxy decrypts every request to inspect it, so it would see sign-ins,
  posts and messages in transit, and it logs IP addresses. That's a new processor for the Privacy Policy and sits
  awkwardly with "no tracking". Alternatives: Cloudflare for DNS only; Hetzner's DDoS protection (included); or
  Cloudflare's TCP passthrough (paid, no decryption). Media never goes through it (phones fetch signed links from
  object storage directly), nor do the web app and website (Vercel).
- **One app server at first.** A second needs live calls shared between them (`LiveCalls` and `GroupCalls` keep
  calls in memory) or sticky routing; plan that before adding one.
- **Moving over**: build the new servers, copy the database at a quiet hour (a few minutes' pause), switch DNS, keep
  the old one for a week, then wipe it. About €20–40 a month for four small servers.

### Encryption at rest

Goal: someone who gets a copy of Circlo's data (a backup, a database dump, the disk, the media bucket or its
credentials) can read none of it. The keys stay with the server, so **the running server, and the owner, can still read
everything**: this is "encrypted at rest", never to be called end-to-end. Nothing changes for people using Circlo, and
older apps keep working (the API doesn't change). Built in v1.6, after the servers are split, in this order:

1. **Backups** (the owner sets them up separately). Every backup of
   the database and the bucket is encrypted before it leaves the server (restic or age) with a key kept **offline**:
   in the owner's password manager, never on the server or in the backup's storage. A restore is tested once.
2. **The database.**
   - The database's own encryption of its files: in production MySQL 8 (InnoDB tablespace, redo and undo log and
     binlog encryption with a keyring component), in dev MariaDB (`file_key_management`); the key outside the data
     directory and outside backups. Stops a stolen disk or copied data files.
   - **Field encryption in the server's own code** for content, so a database dump (an injection bug, a leaked
     backup made the wrong way) is unreadable: AES-256-GCM, a fresh 12-byte nonce each time, the row's id as
     associated data (a value can't be moved to another row), and a key id prefix so keys can be rotated. Like
     `notify.PushTokens`, but with its own key, `CIRCLO_DATA_KEY` (not derived from `CIRCLO_JWT_KEY`, so rotating
     sign-in keys never loses data). The key is in the server's environment only; a copy is kept offline with the
     backup key. Losing it loses the data.
   - What's encrypted: everything people write or keep: post, reply and chat message text; chat and circle names;
     Rolodex names, dates' labels and notes; to-do lists, titles and notes; Shelf items' own text (titles added by
     name, notes); bookmarks' addresses and tags; what feeds someone follows; report details; bios. People's names
     and emails too: the email gets a keyed hash beside it (HMAC with a key from `CIRCLO_DATA_KEY`) so sign-in and
     "has this email an account" still look it up by equality. Usernames stay plain (sign-in, invites and @handles look
     them up), as do ids, times, counts, kinds and states, which the server sorts and filters on.
   - Done with new columns and new migrations (never editing a run one): write both, backfill in batches, read the
     encrypted one, then drop the plain one in a later release. Nothing about this is logged.
3. **Photos, videos and voice messages in the bucket** (the most common real-world leak: a bucket or its keys).
   Each file gets its own random key, kept (field-encrypted) in `attachments`/`media_uploads`, and handed only to
   people the existing access checks let see that file, beside its signed link. Two ways, to choose when built:
   - **Storage decrypts (SSE-C)**: the upload and download requests carry the file's key; the store encrypts and
     decrypts and never keeps it. Video seeking keeps working (range requests), and the app's image and video players
     can send the key as headers. Check first: Hetzner Object Storage and MinIO support for SSE-C with presigned links,
     and the web app, whose `<video>` can't send headers (it would fetch and decrypt itself).
   - **The app encrypts**: the phone encrypts before uploading (videos in 64 KB chunks so they can still seek) and
     decrypts after downloading, through a small local cache. Works with any store, but more work in the app, and
     video playback needs a local decrypting step.
   - Existing files are re-encrypted by a background job; previews and profile photos too.
4. **The server's disk**: encrypted volumes where Hetzner allows it. Lowest priority, as the data lives in the
   database and the bucket.

Then: `docs/THREAT_MODEL.md` (what at-rest encryption stops and doesn't), the Privacy Policy and the website may say
"encrypted on our servers", never "end-to-end". Tests: a dump of every encrypted column has no plain text
(`SchemaIT`-style), wrong row or key fails, rotation re-encrypts, the bucket holds no readable file.

## End-to-end encryption without a recovery phrase (proposal, 2026-12-11; owner undecided, not to be built yet)

The owner's worry: someone who loses their phone loses their account. With the design below **losing a phone, or
several, loses nothing**, and an account is never lost: sign-in stays email and password, and an emailed code still
resets the password. What could be lost is only the encrypted content, and only if **every** one of these fails at
once:

1. **Any device already signed in** approves a new one (scan its QR code, as WhatsApp Web does).
2. **A passkey**: the WebAuthn PRF extension gives the app a secret that unlocks the account key. Apple's iCloud
   Keychain and Google Password Manager sync passkeys, end-to-end encrypted, to every device on that Apple or Google
   account, so a new phone opens everything with Face ID or a fingerprint. Nothing to write down.
3. **The Circlo password**: the account key is also locked with a key the app derives from the password (Argon2id on
   the device). The server then must never see the password itself (it gets a separately derived login hash, as
   Bitwarden and Proton do, or OPAQUE). Forgetting the password still resets sign-in by email; content then opens
   through 1, 2 or 4.
4. **Trusted people (optional)**: the account key split between, for example, 3 people from my circles, any 2 of whom
   can help me back in (Shamir's secret sharing), without any of them alone being able to read anything.

So content is lost only by someone who has lost all their devices, their Apple or Google account, and their password,
and set up no trusted people. No design can be both unreadable by Circlo and recoverable without something the person
holds; this one asks them to hold nothing new.

**How it would be offered**: as a choice, like Apple's Advanced Data Protection. Encryption at rest (above) for
everyone; "End-to-end encryption" switched on by people who want it, with the four ways back shown and at least two
required before it turns on. Started where sharing is simplest:

1. My own things: Rolodex, Todos, Only me posts, Shelf items only I see (only my key; no sharing).
2. Chats: each chat's key for its members; a new key when someone leaves.
3. Posts to circles: each circle's key for the people in it now, a new one when someone is taken out (they keep what
   they already received; the server still refuses them anything later). This is the hardest part and changes most
   features.

**What changes when it's on**: reports send the words the reporter's phone can see; link previews and group names in
notifications are made on the phone; the server can't help recover anything; the web app is weaker (the server sends
its code); importing and exporting happen on the device.

**To find out before deciding**: Expo and React Native support for passkeys with PRF on iOS and Android (Apple's and
Google's passkeys support it on current iOS, Android, Chrome and Safari); how the web app would hold keys; an estimate
for step 1 alone. Size: months for all three steps, so a 2.0, not a point release.

### Idea: the Vault (owner 2026-12-12; an idea, not decided or planned into a version)

A paid feature: a private vault of photos and videos, end-to-end encrypted, that the person can share with people
they choose. Unlike everything else in Circlo, its content is **not recoverable by Circlo, even on the server**: the
server keeps only encrypted files and can't open them, so if the person loses every way back, the vault is gone, and
nobody, Circlo included, can get it back. That is the point of it, and the app says so plainly before anything goes in.

How it could work, using the pieces above:

- **Encrypted on the phone** before upload: each photo and video gets its own key, locked with the vault's key, which
  is locked with the person's account key (the "ways back" above: devices, passkey, password-derived key, trusted
  people; or, if the owner wants it strictly unrecoverable, only their devices and passkey).
- **Sharing with chosen people**: each person they pick gets the vault's key (or one album's key) locked to that
  person's own device key, so the server passes along keys it can't read. Taking someone out makes a new key for what's
  added from then on; they keep anything already opened, and the server refuses them anything new.
- **Separate from posts and circles**: nothing else in Circlo changes, so it could ship before, or instead of, the full
  end-to-end plan above. It's the smallest real end-to-end feature, and it pays for itself.

To decide before building: which ways back the Vault allows (every one above, or deliberately fewer); whether it
counts towards the storage plans or is its own paid tier; how the web app holds keys; and how reports work when the
server can't see the content (the reporter's device sends what it shows, as above). Building it replaces the
2026-11-01 "no end-to-end encryption" decision for the Vault only, so it needs the owner's go-ahead first (CLAUDE.md).

---

# Original plan (2026-10-25)


Hand this to Claude Code one phase at a time. Put this file in the repo at `docs/PLAN.md`, and tell Claude Code: *"Read docs/PLAN.md. Implement Phase N only. Write tests first. Stop and summarise when the phase's done-criteria pass."*

---

## 0. Decisions already made

| Area | Choice | Why |
|---|---|---|
| Backend | Spring Boot 3, Java 21, MySQL 8, Flyway | Your strength. The server only stores ciphertext, so it stays simple |
| Media storage | S3-compatible storage with presigned URLs. Locally: MinIO in Docker on Debian WSL2 | Encrypted blobs go straight from the device to storage, not through the API |
| Local dev environment | Windows + Debian WSL2. **Reuse the existing MySQL already installed in WSL** (no MySQL container). MinIO runs in Docker inside Debian WSL | See Phase 0 for exact setup |
| Mobile | **React Native (Expo, dev builds)**, not two native apps | One codebase, TypeScript, and you can share code with a Next.js web client later. Native-only means maintaining two apps for little gain here |
| UI/UX | **Twitter/X-style timeline** (see section 2A). Own name, logo and colours; copy the interaction patterns, not the brand | It's the most familiar and intuitive timeline UX |
| Styling | **NativeWind** (Tailwind CSS for React Native), current stable release, following its official Expo setup guide | Same Tailwind mental model as your Next.js work |
| App navigation and lists | `expo-router` (bottom tabs plus stacks), `@shopify/flash-list` for the timeline, `expo-image`, `expo-video`, `react-native-reanimated`, `react-native-gesture-handler` | Smooth, long, infinite-scroll feeds |
| Crypto | **One Rust crypto core**, exposed to React Native through `uniffi` (`uniffi-bindgen-react-native`) | Crypto is written and tested once, and runs fast natively (JavaScript crypto is too slow for video). The same core can later compile to WASM for web |
| Messaging | **MLS (RFC 9420) via OpenMLS** for both 1:1 and group chats | One protocol for everything. A 1:1 chat is a 2-member group. Gives forward secrecy and post-compromise security |
| Rust crates | `chacha20poly1305`, `x25519-dalek`, `ed25519-dalek`, `hpke`, `argon2`, `hkdf`, `blake3` or `sha2`, `openmls`, `bip39` | Audited, widely used |

~~**Rule for Claude Code: the server must never receive plaintext content, plaintext names or emails, private keys, or circle numbers.**~~ Superseded 2026-11-01 (see "Current design"): the server stores content and enforces access; circle data is returned only to its owner.

---

## 0A. Naming conventions: everything is "circlo"

The product is **Circlo** (domain `circlo.com`). Every project, package, database, bucket, container and identifier uses this name. Use exactly these values; don't invent variants.

| Thing | Name |
|---|---|
| Brand / display name in the UI | **Circlo** (capital H, everything else lowercase) |
| Git repo and monorepo folder | `circlo` (in WSL: `~/code/circlo`) |
| Monorepo subfolders | `core/`, `server/`, `app/`, `docs/`, `infra/` |
| **Rust crypto core** | crate `circlo-core` (lib name `circlo_core`), uniffi namespace `circlo_core` |
| React Native binding package | `@circlo/core` (generated by `uniffi-bindgen-react-native`) |
| **Spring Boot server** | Maven `groupId` `com.circlo`, `artifactId` `circlo-server`, base package `com.circlo.server`, main class `CircloServerApplication`, `spring.application.name=circlo-server` |
| Spring config properties prefix | `circlo.*` (e.g. `circlo.s3.bucket`, `circlo.s3.public-endpoint`, `circlo.auth.challenge-ttl`) |
| Environment variable prefix | `CIRCLO_` (e.g. `CIRCLO_DB_PASSWORD`, `CIRCLO_S3_ACCESS_KEY`) |
| **MySQL** databases | `circlo` (dev), `circlo_test` (tests) |
| MySQL user | `circlo` |
| Flyway history table | default `flyway_schema_history` inside `circlo` |
| **MinIO / S3** buckets | `circlo-media`, `circlo-media-test` |
| MinIO app (non-root) user | `circlo-app` |
| Docker Compose project name | `circlo` (set `name: circlo` at the top of `infra/docker-compose.yml`) |
| Containers and volume | `circlo-minio`, `circlo-minio-init`, volume `circlo-minio-data` |
| **Expo / React Native app** | `name: "Circlo"`, `slug: "circlo"`, `scheme: "circlo"` (deep links `circlo://…`) |
| npm package names | root workspace `circlo`, app package `@circlo/app` |
| iOS bundle identifier | `com.hellocirclo.app` (`com.circlo.app` was taken on Apple's side; owner decision 2026-10-31) |
| Android application ID | `com.hellocirclo.app` (the same as iOS; owner decision 2026-11-04) |
| Universal / app links | `https://circlo.com/i/<token>` (friend invites), `https://circlo.com/.well-known/…` |
| Keychain / Keystore service name | `com.circlo.app.keys` |
| Crypto domain-separation strings | all HKDF `info` and AAD labels start with `circlo/v1/` (e.g. `circlo/v1/circle-step`, `circlo/v1/reply`, `circlo/v1/post-ref`) |
| JWT issuer / audience | `circlo-server` / `circlo-app` |
| Push notification topic | `com.hellocirclo.app` (APNs topic = the iOS bundle ID) |
| Log and metric prefix | `circlo.` |

**Never** use the old working names "circles" or "orbits" for any identifier. "Circle" is still the in-app term for the 1–100 audience levels (e.g. the Circles screen, `circle` in code that handles audience levels), but never as a project, package, database or bucket name.

---

## 0B. Repository: one public monorepo, from day 1

Circlo is a **single monorepo**, and it is **public on GitHub from the first commit**. Being public suits an E2EE app: anyone can check that the app and server do what the privacy promise says. It also means **every commit is published forever**. A secret pushed even once must be treated as leaked: rotate it immediately. Rewriting git history afterwards does not help, because the repo may already have been cloned or scraped.

### Layout

```
circlo/
├── CLAUDE.md              # rules from section 5
├── README.md              # what Circlo is, how to run it locally
├── LICENSE                # see open decision 3
├── SECURITY.md            # how to report vulnerabilities privately
├── CONTRIBUTING.md
├── .gitignore
├── .gitleaks.toml         # secret-scanner config
├── .pre-commit-config.yaml
├── .editorconfig
├── Makefile               # make dev / make test / make core-android / make scan
├── .github/
│   ├── workflows/         # CI per folder (path filters) + secret scan
│   ├── dependabot.yml
│   └── CODEOWNERS
├── docs/                  # PLAN.md, CRYPTO.md, THREAT_MODEL.md, DEV_SETUP.md, api/openapi.yaml
├── core/                  # Rust crate circlo-core   (own CLAUDE.md)
├── server/                # Spring Boot circlo-server (own CLAUDE.md)
├── app/                   # Expo app @circlo/app     (own CLAUDE.md)
└── infra/                 # docker-compose.yml, dev-up.sh, .env.example
```

- Each part keeps its **native tooling**: Cargo in `core/`, Maven in `server/`, npm in `app/`. No Nx or Turborepo.
- Each subfolder gets a short `CLAUDE.md` with that part's conventions; the root `CLAUDE.md` holds the cross-cutting rules.
- The server API contract lives in `docs/api/openapi.yaml`; the app's TypeScript client is generated from it.

### Step 1: create the repo (you do this once, before starting Claude Code)

In Debian WSL:

```bash
# Commit as your GitHub "noreply" address so your personal email isn't published in every commit.
# Find it at GitHub → Settings → Emails ("Keep my email addresses private").
git config --global user.name  "Your Name"
git config --global user.email "<id>+<username>@users.noreply.github.com"

mkdir -p ~/code/circlo && cd ~/code/circlo
git init -b main
mkdir docs
cp /mnt/c/Users/<you>/Downloads/circlo-build-plan.md docs/PLAN.md
```

Create `CLAUDE.md` (paste section 5) and the `.gitignore` below, **before the first commit**.

### Step 2: `.gitignore` (root)

```gitignore
# --- secrets: never commit ---
.env
.env.*
!.env.example
*.env.local
*.pem
*.key
*.p8
*.p12
*.pfx
*.jks
*.keystore
!debug.keystore
*.mobileprovision
google-services.json
GoogleService-Info.plist
credentials.json
service-account*.json
**/secrets/
infra/data/

# --- build output ---
node_modules/
target/
build/
dist/
.gradle/
.expo/
.expo-shared/
app/ios/
app/android/
*.log
.DS_Store
.idea/
.vscode/*
!.vscode/extensions.json
```

`app/ios/` and `app/android/` are generated by Expo prebuild (continuous native generation), so they stay out of git. If a native folder ever has to be committed, remove those two lines deliberately and review it for keys first.

### Step 3: secret scanning on your machine (pre-commit hook)

Install [pre-commit](https://pre-commit.com) and [gitleaks](https://github.com/gitleaks/gitleaks) in WSL, then add `.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/gitleaks/gitleaks
    rev: v8.21.2        # Claude Code: update to the latest release tag when creating this file
    hooks:
      - id: gitleaks
  - repo: https://github.com/pre-commit/pre-commit-hooks
    rev: v5.0.0         # Claude Code: update to the latest release tag
    hooks:
      - id: detect-private-key
      - id: check-added-large-files
        args: ["--maxkb=1024"]
      - id: check-merge-conflict
      - id: end-of-file-fixer
      - id: trailing-whitespace
```

```bash
sudo apt-get install -y pipx && pipx install pre-commit
pre-commit install            # runs on every commit from now on
pre-commit run --all-files    # scan everything once
```

`.gitleaks.toml` extends gitleaks' default rules and allow-lists only the placeholder values used in `.env.example` files and test fixtures (e.g. `change-me`, `test-only-not-a-secret`).

### Step 4: first commit and push

```bash
git add .
git status                    # read the list: no .env files, no keys
git commit -m "Plan, rules and repo hygiene"
gh repo create circlo --public --source=. --remote=origin --push
```

(Or create an empty public repo named `circlo` on github.com and push to it.)

### Step 5: GitHub settings (do once, in the browser)

- **Settings → Code security:** turn on **Secret scanning** and **Push protection** (free for public repos; it blocks pushes that contain recognised secrets), **Dependabot alerts and security updates**, and **Private vulnerability reporting** (so people can report security bugs privately instead of in public issues).
- **Settings → Branches:** add a protection rule (or ruleset) for `main`: require pull requests, require status checks (CI and the secret scan) to pass, block force-pushes and deletions.
- **Settings → Actions → General:** require approval for workflows from first-time outside contributors; set the default `GITHUB_TOKEN` to read-only.
- **Settings → Secrets and variables → Actions:** the only place CI secrets live (e.g. `EXPO_TOKEN`). Never echo them in workflow logs.

### Where real secrets live (never in the repo)

| Secret | Where it lives |
|---|---|
| Local MySQL password, MinIO keys, JWT signing key | `server/.env.local`, `infra/.env` (git-ignored). Repo only has `.env.example` with placeholders |
| CI secrets | GitHub Actions secrets |
| App signing (Android keystore, iOS certificates, push keys) | **EAS credentials** (Expo's managed signing) and EAS environment variables, never files in the repo |
| `google-services.json` / `GoogleService-Info.plist` (FCM) | EAS file environment variables; referenced from `app.config.ts` |
| Production server secrets | The production host's secret store / environment variables, injected at deploy time |
| Production hostnames, internal IPs, admin URLs | Environment config only; never hard-coded |

### Rules that follow from being public

- Every config value that differs per environment is read from environment variables (`CIRCLO_*`), with a committed `.env.example` listing the names and placeholder values.
- Test fixtures use obviously fake values and generated keys; **never real user data, real phone numbers, or keys copied from a real environment**.
- Test key material in `core/` test vectors is fine to commit (it's public by design), but name it clearly (`test_vectors/`, `*_TEST_ONLY`) so scanners and readers know.
- Never paste secrets into issues, PR descriptions, commit messages or CI logs.
- **If a secret is ever pushed:** rotate it first (new password/key, revoke the old one), then clean it up. Rotation is what actually fixes it.
- CI runs `gitleaks` on every pull request as a required check, in addition to GitHub's own push protection.

---

## 1. Core design: circles as a one-way key chain

Circles are **concentric** (confirmed). A person in circle *k* sees every post addressed to circle *k* or any wider circle (*k*…100). Circle 1 is "only me".

### Key chain

```
C1 = random 32 bytes                (never leaves your own devices)
C(n+1) = HKDF(Cn, info="circlo/v1/circle-step")
```

- A friend placed in circle *k* receives **only** `Ck`, encrypted to their public key (HPKE).
- From `Ck` they can derive C(k+1)…C100 (wider circles), so they can read posts sent to those circles.
- They **cannot** derive `C(k-1)` or anything narrower, because HKDF is one-way.
- **Every friend receives exactly one wrapped key of identical size.** From the server's point of view, every friend looks the same. The server cannot tell which circle anyone is in.
- The friend is never told a circle number. Their app only knows "I hold a key from this person". **This is what lets you add people to circles without them knowing.**

### Posting to circle *n*

1. Generate a random `postKey`. Encrypt the content and media with it.
2. Wrap `postKey` with `Cn`.
3. Tag the post with `keyRef = H("circlo/v1/post-ref" || Cn)`. This is random-looking and doesn't reveal *n*.
4. A reader derives their chain C(k)…C100, computes the refs, and matches the tag.

### Moving people between circles (epochs)

| Change | What happens |
|---|---|
| Move a friend **inward** (9 → 7) | Send them `C7`. Cheap |
| Move **outward** or remove (7 → 9, or unfriend) | Start a new **epoch**: generate a fresh chain, re-wrap one key per remaining friend. This is fine even with 1,000 friends. New posts use the new epoch. Old posts stay readable to anyone who already had access. **No E2EE system can revoke something already seen** |

Your circle assignments (who is in which circle, plus your circle names) live in **your own encrypted "address book" blob**, synced only between your devices.

### Known leaks (accepted, documented)

- Readers fetch encrypted headers for all of an author's posts and decrypt locally. So a friend can tell *that* posts exist which they can't read, but not their content or audience. **Optional later fix:** decoy headers.
- Two friends who compare their app internals could tell whether they are in the same circle.
- The server sees the social graph (who is friends with whom), timestamps, and approximate sizes. Mitigations: pad sizes into buckets, don't log IPs.

---

## 2. Identity and login (server never sees the password or email)

- **Signup:**
  - The user picks a **handle** (optional, for discovery) and a password.
  - The device generates an identity keypair (X25519 + Ed25519) and a device keypair.
- **Auth key:**
  - `authSeed = Argon2id(password, serverSalt)`.
  - Derive a deterministic Ed25519 keypair from `authSeed`.
  - The server stores **only the public auth key**.
  - Login is a signed challenge.
- **Key backup:**
  - The identity private key, C1 chain root, and address book are encrypted with a key derived from `authSeed` (different HKDF info).
  - The backup is stored as a blob. The server releases it only after a successful signed challenge.
- **Recovery:** a 24-word phrase (BIP39) shown at signup, which encrypts a second copy of the backup. No email reset exists.
- **Profile** (display name, avatar, bio): encrypted with a `profileKey`, which is shared with friends inside the friendship handshake.
- **Upgrade path:** replace challenge-auth with OPAQUE (`opaque-ke`) later if desired.

---

## 2A. UI/UX: Twitter-style timeline

Build the familiar Twitter/X interaction model under the **Circlo** brand. Do not use X's name, bird/X logo, or its exact blue. Define a brand palette in `tailwind.config.js` as design tokens (`primary`, `surface`, `muted`, `border`, `danger`), and support light and dark mode from day one with NativeWind's `dark:` variants and the system setting.

### App shell
- **Bottom tab bar** with icons only:
  - **Home** (timeline)
  - **Search** (find friends by handle, or scan/share invite QR)
  - **Notifications** (friend requests, replies, likes)
  - **Messages** (DMs and groups)
- **Home header:**
  - Your avatar on the left; tapping it opens a **side drawer** with Profile, Circles, Devices, Settings, Recovery phrase, and Log out.
  - Circlo logo centred (until a real logo exists, use a simple placeholder mark of concentric rings with the "Circlo" wordmark).
  - The header hides on scroll down and reappears on scroll up.
- **Compose floating action button (FAB)**, bottom-right, above the tab bar. It's present on Home and Profile.
- **The web app on tablets and computers** (owner 2026-12-07; `lib/web-layout`, `components/web-sidebar`): from 768px wide, a **left sidebar** beside the 600px column, as on X: the logo, the tabs, then the side drawer's links, a **Post** button and me at the bottom, whose "…" menu has Log out (as on X). Icons only (named for screen readers) up to 1023px, icons with names from 1024px. The sidebar and column together are centred and never wider than 880px, so a 2K or 4K screen doesn't stretch them. With the sidebar there's no bottom tab bar, no avatar button or drawer, and no compose FAB; Home's header says Home, and the sidebar's own pages (Profile, Shelf, Rolodex, Todos, Feeds, Import, Settings and privacy) have no back arrow, while the pages under them keep theirs. Only the column scrolls, as on X: its scrollbars are thin (6px) and quiet, and the wheel scrolls the page in it wherever the pointer is (`lib/wide-scroll`). Narrower browsers and the phone apps keep the bottom tabs and the drawer, which never repeats the tabs.

### Timeline (Home)
- A single reverse-chronological feed of all readable posts from friends, rendered with FlashList.
- Pull-to-refresh, infinite scroll, and a "New posts" pill that appears at the top when fresh posts arrive.
- **Post card**, top to bottom:
  - avatar
  - **display name** in bold, `@handle`, and relative time (e.g. "2h")
  - text, with links auto-detected
  - media grid: 1 image in its own shape as on Bluesky (wide ones full width, tall ones as tall as the width and narrower; snapped to the nearest of 12 shapes from 1:2 to 3:1), 2 side-by-side, 3 as one large plus two stacked, 4 as a 2×2 grid; video with a poster frame and play button, muted autoplay in view
  - action row: **Reply** (count), **Like** (count), **Share-to-DM**, and an overflow menu (Mute, Block; Delete if it's your own post)
- **No reposts/retweets.** Resharing would leak a post beyond its intended circle. Leave this out deliberately.
- **Older posts on a profile** (owner 2026-12-08): above Posts and Media, Newest first / Oldest first and a chip for each year the person has posts in that I may see (All years first).
- **Editing** (owner 2026-12-08): I can change the words of my own posts (⋯ → Edit post), replies (⋯ → Edit reply, in the reply box) and chat messages (Edit, in the composer), and a group's owner its name. Edited ones show "Edited" beside their time; the old words aren't kept. Photos, dates and audiences aren't changed by an edit (the audience has its own "Change who can see this").
- **Tap a post** to open the thread view: the original post, then replies in order, then the reply box: my photo, a "Write a reply…" field and the Reply button, Facebook style (owner decision 2026-12-05, replacing X's reply screen and the 2026-10-31 "no reply bar docked at the bottom"). A reply's reply icon answers it from the same box ("Replying to Ana ✕"); a post's reply icon in a list opens the post, ready to type when it has no replies yet.
- **Navigation:** the drawer wraps only the tabs; every other screen is pushed on a stack above them, so back (header arrow, Android back, iOS left-edge swipe) returns to the previous screen and the drawer opens only on the tabs.
- **Media viewer:** full-screen, swipe between images, pinch to zoom, and swipe down to dismiss.
- Decrypted images and thumbnails are shown from local decrypted cache files. Show a skeleton/shimmer while decrypting, and a lock icon placeholder if decryption fails.

### Compose (modal sheet, like Twitter's composer)
Two steps, so the audience is chosen deliberately for every post (owner decision, 30 Oct 2026):
- **Step 1, write:** your avatar and text field with a character counter ring (limit 500), media buttons, plus Cancel and **Next** buttons.
- **Step 2, who can see this?:** a short preview of the post, then Only me, Everyone, and your circles (pick one or more) with a live count of people who can see it. Nothing is pre-selected, and **Post** stays disabled until you choose. Back (arrow or Android back) returns to step 1 with the draft kept. After posting or cancelling, the next post starts empty at step 1.
- Media buttons (gallery, camera), with thumbnails of selected items that can be removed or reordered (up to 4 images or 1 video).
- Upload progress shows inline in the timeline as an "uploading…" post card, so the user isn't blocked.

### Who sees circle labels
- **Only the author** sees the audience badge on their own posts (e.g. a small lock icon with "Closest friends+").
- **Readers never see any circle label**, number, or "you're in circle X" indicator anywhere in the UI.

### Profile
- Avatar (tap it to see the photo full screen), display name, `@handle`, bio, and friend count. No banner: there's no way to set one (owner decision 2026-11-20).
- Tabs: **Posts** | **Media** | **Likes** (Likes is visible only on your own profile).
- On your own profile only, a row of chips under Posts and Media (All · Only me · Everyone · each of your circles) shows just the posts you shared with that audience (owner request 2026-11-20). The server refuses this filter on anyone else's posts.
- On a friend's profile, show only what you can decrypt.
- Buttons: **Message**. On your own profile: **Edit profile**.
- **Friend actions are in the overflow menu:** Move to circle (author-only, silent), Unfriend, Block.

### Circles screen (from the drawer)
- A list of your circles with editable labels and member counts.
- Tap a circle to see its members, add or remove people, or drag a person to another circle. All of this is silent: no notification to anyone.
- A **"Preview as…"** option shows your profile exactly as a chosen friend would see it.

### Messages
- Inbox list, Twitter DM style: avatar, name, last-message preview (decrypted locally), time, and unread dot.
- Chat screen with bubbles (yours right-aligned in the primary colour, theirs left), date separators, image/video attachments, a typing composer, and long-press to react or delete for yourself. Reply to one message from its menu or, on phones, by swiping it to the right: the reply shows a short quote of it (sender and first line), and tapping the quote scrolls to that message.
- A "New message" FAB lets you pick one friend (DM) or several friends (group, with a group name and avatar).

### Notifications tab
- Friend requests (Accept/Decline inline), replies, likes, and group invites, in a Twitter-style list grouped by day.
- Push notifications never contain content (see Phase 10). The app fetches and decrypts the details when opened.

### Polish
- Haptic feedback on like/post.
- Optimistic likes and replies.
- Respect the system font size.
- Accessibility labels on all icon buttons.
- Empty states with an illustration and call to action (e.g. "Invite your first friend").

---

## 3. Data model (MySQL, all IDs are random UUIDv7 or 16-byte random)

```
users(id, handle_hash NULL, auth_pubkey, auth_salt, created_at)
key_backups(user_id, kind ENUM('password','recovery'), ciphertext, version)
devices(id, user_id, device_pubkey, push_token_enc, created_at, revoked_at)
identity_keys(user_id, x25519_pub, ed25519_pub, signature, version)
friendships(id, user_a, user_b, status, created_at)        -- graph is visible to server (documented)
friend_payloads(id, from_user, to_user, epoch_id, hpke_ciphertext)  -- wrapped Ck + profileKey; identical size
epochs(id, owner_id, created_at, active)
user_blobs(user_id, kind ENUM('address_book','settings'), ciphertext, version)
posts(id, author_id, epoch_id, key_ref BINARY(32), header_ct, created_at, size_bucket)
post_media(id, post_id, object_key, ct_size_padded, chunk_size, kind ENUM('full','thumb'))
post_replies(id, post_id, author_id, ciphertext, created_at)   -- encrypted with a key derived from the post's postKey
post_likes(post_id, liker_id, created_at)                      -- server sees who liked; counts shown only to those who can read the post
mls_key_packages(id, user_id, device_id, key_package, used)
mls_groups(id, created_at)                                   -- no names; names live in MLS group context
mls_messages(id, group_id, epoch, ciphertext, created_at)    -- delivery queue
mls_welcomes(id, recipient_device_id, ciphertext)
invites(token_hash, inviter_id, expires_at, used_at)
```

No `name`, `email`, `circle`, or `caption` columns, ever.

---

## 4. Phased build

Each phase lists **what to build**, then **done when**.

### Phase 0: Repo, spec, local infrastructure (Windows + Debian WSL2)

Prerequisite: you have done section 0B steps 1–5 (repo created, `.gitignore` and pre-commit hooks in place, pushed to a public GitHub repo, protections on). The repo lives **inside the WSL filesystem** (`~/code/circlo`), not under `/mnt/c/`, because cross-filesystem I/O is very slow.

Claude Code then scaffolds the layout from section 0B: `core/`, `server/`, `app/`, `docs/`, `infra/`, the root `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, `LICENSE`, `Makefile`, `.gitleaks.toml`, `.editorconfig`, a `CLAUDE.md` in each subfolder, `.github/workflows/` (CI per folder with path filters, plus a required `gitleaks` job), `.github/dependabot.yml` (Cargo, Maven, npm, GitHub Actions) and `.github/CODEOWNERS`.

#### 0.1 WSL networking (do once, on Windows)
Phones and emulators must reach the API and MinIO. Create `%UserProfile%\.wslconfig`:
```ini
[wsl2]
networkingMode=mirrored
```
Then run `wsl --shutdown` in PowerShell and reopen Debian. With mirrored mode, services in WSL listen on the Windows host's LAN IP. Allow ports **8080** (API), **9000** (MinIO S3) and **9001** (MinIO console) in Windows Defender Firewall for the Private profile.

#### 0.2 Existing MySQL (do not install another)
Claude Code must **not** add a MySQL container. Use the MySQL already running in WSL:
```bash
sudo service mysql start        # or: sudo systemctl start mysql (if systemd is enabled)
sudo mysql <<'SQL'
CREATE DATABASE IF NOT EXISTS circlo      CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE IF NOT EXISTS circlo_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'circlo'@'localhost' IDENTIFIED BY 'change-me';  -- use your own password here; put it only in server/.env.local
GRANT ALL PRIVILEGES ON circlo.*      TO 'circlo'@'localhost';
GRANT ALL PRIVILEGES ON circlo_test.* TO 'circlo'@'localhost';
FLUSH PRIVILEGES;
SQL
```
- Spring Boot runs in WSL and connects to `jdbc:mysql://localhost:3306/circlo`.
- Integration tests use the `circlo_test` database: Flyway clean and migrate before each test class. Never touch `circlo` from tests.
- Credentials come from `server/.env.local` (git-ignored, `CIRCLO_`-prefixed variables), loaded by Spring profile `local`. Commit a `.env.example` only.

#### 0.3 Docker Engine on Debian WSL (for MinIO)
If Docker Desktop is installed on Windows, enable *Settings → Resources → WSL Integration → Debian* and skip to 0.4. Otherwise install Docker Engine directly in Debian:
```bash
# enable systemd for WSL (needed for the docker service)
echo -e "[boot]\nsystemd=true" | sudo tee /etc/wsl.conf
# then in PowerShell: wsl --shutdown, and reopen Debian

sudo apt-get update && sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo $VERSION_CODENAME) stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo usermod -aG docker $USER   # log out and back in
docker run --rm hello-world
```
If MySQL was started with `service` before systemd was enabled, re-enable it after the switch: `sudo systemctl enable --now mysql`.

#### 0.4 MinIO via Docker Compose
`infra/docker-compose.yml` contains **MinIO only**:
```yaml
name: circlo
services:
  minio:
    image: minio/minio:latest
    container_name: circlo-minio
    command: server /data --console-address ":9001"
    ports: ["9000:9000", "9001:9001"]
    environment:
      MINIO_ROOT_USER: ${MINIO_ROOT_USER}
      MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD}
      MINIO_SERVER_URL: http://${LAN_IP}:9000   # presigned URLs must use an address phones can reach
    volumes: ["circlo-minio-data:/data"]
    restart: unless-stopped
  minio-init:
    image: minio/mc:latest
    container_name: circlo-minio-init
    depends_on: [minio]
    entrypoint: >
      /bin/sh -c "
      until mc alias set local http://minio:9000 $${MINIO_ROOT_USER} $${MINIO_ROOT_PASSWORD}; do sleep 2; done;
      mc mb --ignore-existing local/circlo-media;
      mc mb --ignore-existing local/circlo-media-test;
      mc anonymous set none local/circlo-media;
      mc admin user add local $${MINIO_APP_USER} $${MINIO_APP_PASSWORD};
      mc admin policy attach local readwrite --user $${MINIO_APP_USER};
      "
    environment:
      MINIO_ROOT_USER: ${MINIO_ROOT_USER}
      MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD}
      MINIO_APP_USER: ${MINIO_APP_USER}
      MINIO_APP_PASSWORD: ${MINIO_APP_PASSWORD}
volumes:
  circlo-minio-data:
```
- `infra/.env` (git-ignored) holds `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `MINIO_APP_USER` (= `circlo-app`), `MINIO_APP_PASSWORD`, and `LAN_IP` (the Windows machine's Wi-Fi/Ethernet IP from `ipconfig`). Commit `infra/.env.example`.
- **Presigned-URL gotcha:** the Spring Boot S3 client must sign URLs with `http://${LAN_IP}:9000`, not `localhost`, or phones will get unusable links. Enable path-style access in the AWS SDK v2 client (`forcePathStyle(true)`).
- Buckets are private. All access is via short-lived presigned URLs (PUT 15 min, GET 5 min).
- Add `infra/dev-up.sh`, which starts MySQL if it's stopped, runs `docker compose up -d`, waits for MinIO health, and prints the API/MinIO URLs.

#### 0.5 Mobile testing from Windows
- **Android:** use the Android Emulator on Windows or a physical phone on the same Wi-Fi. The app's API base URL is `http://${LAN_IP}:8080` (set via `app/.env`). Allow cleartext HTTP in dev builds only.
- **iOS:** iOS builds and the iOS Simulator require a Mac. From Windows, use **EAS Build** (Expo's cloud build) to produce a dev build and install it on a physical iPhone. Alternatively, develop Android-first and verify iOS at the end of each phase.
- **Rust core for Android** cross-compiles in WSL (`cargo-ndk`, Android NDK installed in WSL). The iOS framework builds in EAS or on a Mac.

#### 0.6 Specs
Have Claude Code write `docs/CRYPTO.md` (exact algorithms, byte formats, HKDF info strings, AAD for every ciphertext), `docs/THREAT_MODEL.md` from sections 1–2, and `docs/DEV_SETUP.md` reproducing 0.1–0.5.

**Done when:**
- `pre-commit run --all-files` and the CI `gitleaks` job both pass, and `git ls-files` shows no `.env`, key or credential files.
- `infra/dev-up.sh` brings everything up.
- The MinIO console opens at `http://${LAN_IP}:9001` from Windows and from a phone on the same Wi-Fi.
- Spring Boot connects to the existing MySQL `circlo` database.
- A presigned PUT URL generated by a test endpoint works from the phone.
- The specs are written and reviewed by you.

### Phase 1: Rust crypto core
Functions:
- keygen
- HPKE seal/open
- AEAD encrypt/decrypt
- chunked streaming encryption for files (64 KB chunks, each chunk authenticated, last-chunk flag)
- Argon2id auth seed
- circle chain derive / key_ref
- backup encrypt/decrypt
- BIP39 recovery
- safety-number computation

Expose through `uniffi`.

**Done when:**
- Unit tests and test vectors committed.
- Fuzz tests on decrypt paths.
- Tampered ciphertext always fails.
- Chain test: holding Ck derives C(k+1..100) but never C(k-1).

### Phase 2: Bind the core into React Native
Use `uniffi-bindgen-react-native` to generate a native module.

Also set up the app shell:
- Expo with `expo-router` and NativeWind configured, with brand tokens and dark mode
- The bottom tab bar (Home, Search, Notifications, Messages) and the side drawer, using placeholder screens from section 2A
- A dev screen that runs encrypt/decrypt round-trips

**Done when:** it works on the Android emulator (or an Android phone) and on an iPhone via an EAS dev build, and encrypting a 200 MB file streams without running out of memory.

### Phase 3: Server foundations
Spring Boot with Flyway migrations for the schema above. Endpoints:
- signup
- challenge/login (verify Ed25519)
- session tokens (short-lived JWT plus refresh)
- key-backup get/put
- device registration
- identity key publish

Rate limiting. **Do not log request bodies or IPs.**

**Done when:** integration tests pass against the `circlo_test` database on the existing WSL MySQL and the `circlo-media-test` bucket, and a grep of logs during tests shows no payloads.

### Phase 4: App onboarding
- Signup: generate keys, show the recovery phrase, confirm 3 of its words, upload the backup.
- Login on a new device: challenge, then download and decrypt the backup.
- Store keys in the iOS Keychain / Android Keystore.

**Done when:** you can sign up on device A, log in on device B, and both hold the same identity.

### Phase 5: Friends
- Invite by QR code or link (token plus inviter public-key fingerprint). No handle search: invites are the only way to connect (owner decision 2026-10-28).
- Update 2026-11-20 (owner): people in the same circle of a friend see each other on that friend's profile and can send each other a request (per-circle switch, on for Family and Close Friends; per-person "Show me" setting, on). Still no search. See PROGRESS.md.
- Update 2026-11-01 (owner): each person has one permanent invite link (and QR code) until they reset it; opening it connects at once, into the owner's Everyone, and the owner is told and can choose circles. See PROGRESS.md.
- Friend request, then accept.
- Both sides exchange `profileKey` and their current `Ck` via `friend_payloads`.
- Safety-number screen for verification.
- An identity-key change triggers a warning.

**Done when:** two test users become friends and see each other's decrypted profiles. The server DB contains no names.

### Phase 6: Circles
> Superseded in part by CRYPTO.md v1.3 (owner decision 2026-10-29): circles are now independent, not nested. Only me and Everyone are built in; each author has up to 8 circles (starters Family, Close Friends, School, Work, Acquaintances since 2026-11-03), a friend can be in any number, and a post can go to several circles at once. See PROGRESS.md decisions log.

- Address-book blob holding circles 1–100, editable labels (defaults: 1 Me, 2 Spouse, 3–4 Kids, 5 Parents & siblings, 6 Extended family, 7 Closest friends, 8 Neighbourhood, 9 Work, 10 Faded contacts, 11–100 unnamed).
- Assigning a friend to circle *k* sends them `Ck`.
- Moving a friend outward, or removing them, creates a new epoch and re-wraps keys for everyone, in a background job with retry.
- The friend sees no notification of the assignment.

**Done when:**
- A friend in circle 7 can read posts sent to circles 7 and 9 but not to circle 5.
- After moving them from circle 7 to circle 9, they cannot read new circle-7 posts.
- The server data looks identical for all friends.

### Phase 7: Posts and media
Composer: build the Twitter-style compose sheet from section 2A, with text, photos, video, and the audience chip and circle picker bottom sheet ("Visible to circle N and closer").

On the device:
- Strip EXIF/GPS.
- Generate the thumbnail and a video poster frame.
- Encrypt everything with chunked encryption.
- Pad sizes into buckets.
- Upload via presigned S3 URLs.
- Then create the `posts` row with the header ciphertext (caption, media keys, mime types).

**Done when:**
- Upload/download round-trips work.
- The S3 bucket contains only random object keys and ciphertext.
- Video plays progressively while chunks decrypt.

### Phase 8: Timeline, threads, replies, likes, profiles
- Build the Home timeline, post card, thread view, media viewer, Profile and Circles screens exactly as in section 2A.
- **Replies:** encrypted with `HKDF(postKey, "circlo/v1/reply")`, so anyone who can read the post can read its replies, and no one else.
- **Likes:** a plain row; counts and liker names are shown only in clients that can decrypt the post.
- The app fetches paginated post headers for each friend.
- It tries the chain keys locally.
- It renders readable posts and caches decrypted thumbnails in encrypted local storage.
- Pull-to-refresh and background fetch.

**Done when:**
- The feed of 500 posts across 50 friends loads in under 2 seconds on a mid-range Android phone, and scrolls at 60fps.
- Replies and likes work in the thread view.
- A friend's view never shows a circle label.
- "Preview as…" matches what that friend actually sees.

### Phase 9: Messaging (MLS)
- **Server:** an MLS Delivery Service that stores key packages, a group message queue ordered per group, and welcome messages. It is an opaque relay only.
- **App:** the Twitter-style Messages inbox and chat screens from section 2A, covering 1:1 chats (2-member groups) and group chats. Attachments reuse the Phase 7 media pipeline, with keys sent inside MLS messages. Add/remove members, read state kept local.

**Done when:**
- A 3-person group works.
- A removed member cannot decrypt new messages.
- Messages arrive across multiple devices per user.

### Phase 10: Multi-device and push
- Link a new device by scanning a QR code from an existing one (encrypted transfer).
- Revoke devices.
- ~~Push via APNs/FCM with no content~~ **Replaced (owner decision 2026-10-30): no remote push at all.** The Notifications tab lists requests, replies, likes and sign-ins; phones that opt in check in the background (expo-background-task) with a counts-only check token and show local notifications. Apple and Google learn nothing about anyone's activity.

**Done when:** linking and revoking work, and a push payload captured in tests contains no content or names.

### Phase 11: Safety, abuse, legal
- In-app report: the reporter's device sends decrypted content plus a signed context to a moderation endpoint.
  *Removed 2026-10-27, reinstated by owner decision 2026-10-29: sealed to the operator's moderation key (CRYPTO.md 13c).*
- Block (mute removed 2026-10-29). Report and block are reachable from posts, profiles and chat messages.
- Account deletion, which deletes all blobs and rows.
- Data-export of your own content (decrypted on the device).

**Done when:** these flows are tested. Get legal advice on platform liability and lawful-access rules in your launch countries.

### Phase 12: Hardening
- Dependency audit, reproducible builds, certificate pinning.
- Jailbreak/root warning (warn only).
- Leaked-DB drill: dump MySQL and S3 and confirm nothing readable.
- Load test.
- **External crypto audit before public launch** (non-negotiable for an E2EE claim).

---

## 5. Instructions to paste into Claude Code's CLAUDE.md

```
- The product is Circlo. Name every project, package, database, bucket, container, bundle ID and config key per docs/PLAN.md section 0A (circlo-core, @circlo/core, com.circlo.server / circlo-server, DBs circlo + circlo_test, buckets circlo-media + circlo-media-test, app com.hellocirclo.app, scheme circlo://, env prefix CIRCLO_, crypto labels circlo/v1/...). Never use "circles" or "orbits" as an identifier.
- Never send plaintext user content, names, emails, circle numbers or private keys to the server.
- All crypto lives in /core (Rust). The app and server never implement crypto primitives themselves.
- Every ciphertext uses AEAD with AAD binding (object type, id, version).
- No logging of request bodies, IPs, or decrypted data anywhere.
- Every phase: tests first; stop at done-criteria and summarise.
- If a feature seems to need server-side plaintext, stop and ask.
- Dev environment is Debian on WSL2 (Windows). Repo lives in the WSL filesystem, not /mnt/c.
- Use the EXISTING MySQL installed in WSL (databases: circlo, circlo_test). Never add a MySQL container.
- MinIO runs via infra/docker-compose.yml (Docker in Debian WSL). Buckets: circlo-media, circlo-media-test.
- Presigned URLs must be signed for http://${LAN_IP}:9000 with path-style access, so phones can reach them.
- THIS REPO IS PUBLIC. Every commit is published forever. Never commit secrets, real user data, production hostnames or credentials of any kind.
- Secrets live in git-ignored .env files (server/.env.local, infra/.env); commit only .env.example files with placeholder values. All config is read from CIRCLO_* environment variables.
- App signing keys, push keys, google-services.json and GoogleService-Info.plist live in EAS credentials / EAS environment variables, never in the repo. Do not commit app/ios or app/android (Expo prebuild generates them).
- Before every commit run `git status` and check nothing secret is staged; never bypass the pre-commit hook (no --no-verify).
- If you ever see a real secret in the working tree or history, stop and tell me so I can rotate it.
- Commit at the end of each phase with a clear message, on a branch, and open a PR to main.
- UI follows docs/PLAN.md section 2A: Twitter/X-style timeline, tabs, compose sheet and DMs, branded as Circlo with our own logo and colours.
- Style only with NativeWind classes and the tokens in tailwind.config.js; no inline style objects except for animations.
- Never show circle labels or numbers to anyone except the post's author. No reposts/retweets feature.
```

## 6. Open decisions for you

1. Should handles be searchable at all, or invite-only (more private)? **Decided 2026-10-28: invite-only, no search.** Still no search; since 2026-11-20 people in the same circle of a friend can also connect from that friend's profile.
2. Web client later: Next.js plus the core compiled to WASM, with the code-delivery risk noted earlier.
3. **License** (needed before the first public push). Common choice for E2EE apps is **AGPL-3.0** for the whole repo (Signal does this): anyone running a modified server must publish their changes. Alternatives: Apache-2.0 or MIT (most permissive; others can build closed products on your code). Pick one and Claude Code adds the `LICENSE` file.
