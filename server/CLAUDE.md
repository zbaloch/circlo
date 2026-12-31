# server/ — circlo-server (Spring Boot 4.1, Java 21)

- Maven `com.circlo:circlo-server`, base package `com.circlo.server`, config prefix `circlo.*`, env prefix `CIRCLO_`.
- Owner decision 2026-11-01: no end-to-end encryption. The server stores accounts, posts, replies, chats and media as
  they are sent (over TLS) and **decides who may see what**. Every read goes through an access check:
  posts via `posts.PostAccess` (author; Everyone = current friends; circles = whoever is in the post's
  circles now, from `post_circles` and `circle_members`; a reply is seen by its writer, the post's author, people
  connected with its writer, and people the author put in exactly the same circles as its writer, on circle and
  Everyone posts alike, owner 2026-12-11:
  `PostAccess.replyVisibleTo`; answers follow the reply they hang from), chats via membership, profiles via a connection (`social.People.relation`).
- Circle names, memberships and a post's audience are returned **only to their owner**. Never add them to a view
  another user can fetch. The one exception is `social.CircleMates` (owner decision 2026-11-20): people in a circle
  with `members_visible` on see each other on the owner's profile, as one list sorted by name with no circle id,
  name or grouping, minus people with `show_in_circles` off and blocks; they may send each other friend requests.
  Only people in exactly the same circles of the owner's, every one with `members_visible` on, count (owner 2026-12-11).
  Deleting chats (owner 2026-12-03, V55): `DELETE /v1/chats/{id}` deletes a 1:1 chat (two people or fewer) for me only
  (`chat_members.cleared_seq` and `hidden`: everything up to it is gone for me in every read, quote and my export) and
  a group for everyone, by its owner only (`ChatController.owner`: `created_by` while in it, else the longest in it;
  403 `not_owner`), who is also the only one who removes people. `POST .../clear` clears a chat for me and keeps it. `POST .../messages/{id}/delete-for-me` (owner 2026-12-11, V61
  `chat_hidden`) deletes one message, anyone's, for me only: every chat read filters it through `ChatAccess.seenBy`.
  Group chats (owner 2026-12-03): a group's people must all be in one of my circles together when I start it or add
  someone (`ChatController.requireOneCircle`, 400 `not_one_circle`); the answer says nothing about anyone's circles.
  Shelf items added by name (no `source`) can have their title, byline and year changed (`PUT /v1/shelf/{id}/details`,
  owner 2026-12-08); catalogue entries can't.
  Bookmarks (owner 2026-12-09, V59): Shelf items of kind `bookmark` with a `url`, seen like other items; their preview
  is read by `shelf.LinkPreviews` from public addresses only, and their picture (an `og:image`) is signed like an
  article image. Tags (`shelf_tags`) are returned only to their owner; bookmarks can't be posted about or copied, and
  only apps that send `bookmarks` in X-Circlo-Features see them. Pins (`pinned_at`, V60) are mine only, like tags.
  Shelf (`shelf.*`, owner 2026-12-01): my connections (current friends) see my items except those marked
  `only_me`, and an item with a `circle_id` only the people in that circle of mine now (`ShelfItems.IN_CIRCLE`);
  strangers see none; `onlyMe` and `audience` (with the circle id) only go to me. Connections get an item's id and catalogue entry so they
  can add it to their own Shelf (`copyOf`, owner 2026-12-01), which copies only what they may see. Links to posts about an item go through
  `PostAccess.VISIBLE`. Catalogues are asked only by the server; only cover addresses that came from a catalogue
  answer (or a bookmark's page, through the article image proxy) are ever signed. Facts (`ShelfCatalogs.facts`, owner 2026-12-02: age rating, score, explicit) are public
  catalogue data cached a day; the asker's country is never sent to a catalogue.
  Responses about other people use `People.Person` (name, username, photo), never their email. The only signed-out
  read of a person is `GET /v1/invites/{token}/card` (name and photo of a current link's owner, for link previews).
  `GET /v1/admin/growth` (admins by email, `growth.Admins`) returns counts only, never about one person.
  Spam (owner 2026-12-17, V62, V63): a post or reply with `spam_at` set (by hand in the database) is seen only by
  whoever wrote it; `PostAccess.VISIBLE` and `PostAccess.replyVisibleTo` hide it from everyone else (a reply even from
  the post's author), so any new read of posts or replies must go through them or check `spam_at`.
- Search (owner 2026-12-31, v1.4.3; `search.*`, `POST /v1/search`): only what the person may already see, never anyone they're
  not connected with. Who may see what is in `SearchSources`, one entry per kind, with the same rules as the endpoints that
  open it (`PostAccess`, `ChatAccess`); every "?" there is the person searching. A new kind, or a new rule on who sees
  something, needs its place in `SearchSources` and in `SearchAccessIT`. My own Shelf only, never a connection's. The words are
  never logged, stored, counted or put in an address.
- Passwords: Argon2id via `auth.PasswordHasher` only; never stored, logged or returned. Emailed codes are stored only
  as hashes (`auth.EmailCodes`). Refresh tokens, invite tokens and check tokens are stored only as SHA-256.
- Email goes through `mail.EmailSender` (SMTP in production; `circlo.mail.mode=log` prints to the console in the
  local profile; tests capture with `TestMail`). `CIRCLO_JWT_KEY` comes only from the environment.
- Schema changes only via Flyway migrations in `src/main/resources/db/migration` (`V<n>__<name>.sql`). V18 replaced the
  encrypted design's tables. No tracking columns (IPs, locations, devices, last seen): `SchemaIT` enforces this.
- Database: the existing MariaDB/MySQL in WSL. Dev DB `circlo`; tests use `circlo_test` only
  (profile `test`, Flyway clean+migrate per test class). CI uses a MariaDB service container; local dev never does.
- Never log request bodies, headers, IPs, names, emails, codes or content. No access log. Don't add
  `CommonsRequestLoggingFilter`. `NoPayloadLoggingIT` checks it.
- Unit tests: `*Test` (surefire, `mvn test`). DB/S3 tests: `*IT` (failsafe, `mvn verify`) extend `IntegrationTest`
  (random port, Flyway clean+migrate per class, generated JWT key); `TestUser` signs up through the real code flow.
- Boot 4 module names: `spring-boot-starter-webmvc`, `spring-boot-starter-flyway` (without it migrations don't run),
  `spring-boot-starter-webmvc-test`. Jackson 3. Error responses are `{"error": code}` plus fixed details only.
- Usage counts (`usage.*`, owner request 2026-11-29): a successful call to a route in `UsageActions.ROUTES` is sent to
  NeatStats as a path like `/ios/posts/created`, a time and a fixed per-platform user agent (`UsageCounter.USER_AGENTS`);
  never ids, IPs, real user agents or content. Add only actions
  people take, not reads or polling, and keep `UsageCountsIT` passing. Tests never reach the real NeatStats.
- Voice messages (owner request 2026-11-30): one `audio` attachment (audio/mp4, no preview, 1 s to 5 min) and no
  text, chats only. Every chat endpoint returns them as audio only with `?voice=1`; without it a voice message comes
  as `ChatController.VOICE_PLACEHOLDER` with no attachments, because older apps draw any non-video as a photo.
- Calls (`calls.*`, owner request 2026-12-01): 1:1 audio/video, peer-to-peer WebRTC. `LiveCalls` keeps live calls in
  memory only (one per person; a restart ends them) and passes each side's signals to the other; the server never
  sees audio or video. TURN credentials are coturn REST ones (`IceServers`: expiring random username, HMAC-SHA1),
  never a user id. Nothing about a call is logged or stored except the chat message that records how it ended
  (`ChatController.recordCall`, `chat_messages.call_*`). Only the two people in a call see it; anyone else gets 404.
  Setup: `docs/ops/coturn.md`. Group calls (`GroupCalls`, owner 2026-12-02): a group chat's call, up to 6, each phone
  connected to each other one; the server keeps who's in it and passes each signal only to its `to`, never between
  people who blocked each other; only the people in it or rung for it see it, and anyone in the chat that it's on.
  Only apps that send `groupcalls` in X-Circlo-Features see or start group calls; older ones get a group call's
  message as text only (no `call`), so they offer no "Call back".
  Ringing with the app closed (owner 2026-12-02): `CallRinger` pushes to each phone's call
  token (`devices.call_token_enc`, sealed like push tokens), with the caller's name, user id and the call and chat ids
  (the owner accepted Apple and Google seeing names); never a photo link, email or anything else.
- Rolodex reminders (`notify.PeopleReminders`, owner 2026-12-03, V56): pushed at 9am their time with the person's name
  and the date's label, only to phones with `devices.people_push` (1.3 apps). No time zone is stored: `users.people_hour`
  is the UTC hour that is 9am for them (sent by the app) and `people_sent_on` keeps it to once a day. A missed call is
  pushed as "Missed voice call from Ana" ("… in Picnic" for a named group); a call I declined isn't pushed.
- The calm note about activity (`notify.DailyDigests`) is weekly since 1.4.1 (owner 2026-12-09): Sunday around 6pm
  their time, worked out from `users.digest_hour` (no time zone kept), only in weeks something happened, by push
  (`push_daily`, the app's "Weekly reminder") and email. The names `daily_digests`, `push_daily` and `pushDaily` stay.
- Pushes (`notify.Notifier`, owner 2026-12-02): who and what kind of thing ("Ana replied to you", a group's name for a
  group message), never what anyone wrote, no counts, photos or emails; a tap opens the screen from random ids.
  Every push (messages, replies, friends, calls ringing or missed, Rolodex reminders) names people by their first
  name only, through `notify.PushNames.first` (owner 2026-12-03: better for privacy from Apple and Google).
- Security audit 2026-12-03 (keep these): someone added to a group sees its messages from then on only
  (`chat_members.cleared_seq` set on add); likers and like counts follow the reply rule (`PostAccess.likerVisible`:
  same circle as the viewer, still the author's friend, no blocks either way); a group call's signals need chat
  membership; the login lock is kept apart for username, email and signed-in checks (`AuthService.throttleKey`); every
  request's device and account must still be active (`SecurityConfig.deviceActive`); unexpected errors log only the
  exception's class (`ApiExceptionHandler.unexpected`); article images are rate-limited per address, refused before
  the body unless an image, and failures cached; 5 GB of uploads a day each.
- Closed chats (owner 2026-12-03): a chat of two people who are no longer connected (unfriended, or blocked either way)
  is `closed` (`ChatController.closed`): readable, but sending is 403 `not_connected` and a 1:1 call is 404 until they
  connect again. Blocked people never see each other's messages, in any chat, nor get notified about each other. Signup
  never says an email has an account: it answers 201 and emails that address that it has one, with no code
  (`SecurityAlerts.signupWithYourEmail`); only `username_taken` is refused.
- Importers (owner 2026-12-04, v1.4; PLAN.md "Importers"; the app imports from Instagram and Facebook): `posts.ImportController`. The app reads the person's own
  download on their device; only their chosen posts arrive, one at a time, at `POST /v1/imports/{source}/posts`: kept at
  their original date (2004 to now), never notifying anyone or counting toward an evening note, up to 20 photos and
  videos together and 5,000 characters, and never twice (`posts.imported_key`, a SHA-256 the app makes, unique per
  author: a repeat answers 200 with the existing post). Apps without `albums` in X-Circlo-Features get any post's items
  through `Attachments.forOlderApps` (at most 4 photos, never a mix). Upload slots with `forImport` must fit in the 5 GB
  free storage (413 `storage_full`). `DELETE /v1/imports/{source}` removes all of one network's imported posts.
- Editing (owner 2026-12-08, V58): `PUT /v1/posts/{id}/text`, `.../replies/{id}/text` and `/v1/chats/{id}/messages/{id}/text`
  change only the author's own words (anyone else 404), set `edited_at` and keep no old words. A message edit bumps
  `chats.edit_seq` and stamps the message with it; apps catch up with `GET .../messages?edited=n`. `PUT /v1/chats/{id}/name`
  is the group owner's only.
- The web app calls the API from the browser: allowed origins in `CIRCLO_CORS_ORIGINS`.
- Endpoints under `/dev/**` exist only in profile `local`.
- API contract: `docs/api/openapi.yaml`, kept in sync with controllers.
