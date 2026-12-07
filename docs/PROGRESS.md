# Circlo build progress

Memory file for Claude Code sessions. Read this first when resuming. Keep it accurate.

## 2026-11-01: no more end-to-end encryption (branch `plain-accounts`)

Owner decision: Circlo becomes a traditional circles-based social network, so people can't lock themselves out by
losing keys or a phrase, and a web app is possible. The user experience stays the same.

- **Server**: V18 drops every table of the encrypted design and creates a plain schema. Accounts (name, username,
  email, Argon2id password hash, bio, photo), signup finished with an emailed 6-digit code, login by username or
  email, password reset by code, devices and rotating sessions, circles and memberships, posts with an audience
  snapshot, replies, likes, chats with read state, attachments, reports with a copy of the content. CORS for the web
  app. 52 tests (`mvn verify`, MariaDB + MinIO).
- **App**: the same screens on plain API data; new signup / verify email / login / forgot password screens; photo
  upload in Edit profile; Devices = signed-in sessions; recovery, linking, safety numbers and the crypto self-test
  removed. Web app via Expo's static web export (`npm run build:web`, `app/vercel.json`). 104 tests, lint, typecheck.
- **Removed**: `core/`, `app/modules/circlo-core`, ubrn, react-native-passkey, docs/CRYPTO.md, docs/PASSKEY_RECOVERY.md,
  the leak drill, ci-core, cargo audits. THREAT_MODEL.md v2.0, PRIVACY.md, HARDENING.md, LEGAL.md rewritten.
- **Existing dev/test accounts start over** (nothing encrypted could be migrated). Empty the media bucket once.

#| 2026-11-01 | **Remote push is back on iPhone and Android** (owner; reverses 2026-10-30), **content-free**: "New reply" / "New message" / "New friend request" + random ids, sent straight to APNs and FCM (no third-party push service); same pushes and taps on both. An Android build without google-services.json falls back to background checks. Names/text on the lock screen later via an iOS Notification Service Extension that fetches them from our server ("option C") | Real-time notifications matter for a social app; Apple learns only timing. Option C keeps content off Apple |
| 2026-11-01 | **Live updates** for open apps: `GET /v1/events` long-poll on an in-memory per-person version (single server instance), bumped after commit; polling kept as a slower fallback | Instant dots, messages and "New posts" without WebSockets; works through any HTTP proxy and on the web |
| 2026-11-01 | **Likes on replies**, a **Replies tab** on every profile (replies on posts the viewer can see, each with its post), replies reportable; visible "…" menus on replies and chat messages (long-press still works) | Owner request: X-style engagement; delete wasn't discoverable behind long-press |
| 2026-11-01 | **Chat hidden** (owner): no Messages tab; direct links and message notifications go Home/Notifications. Screens, `lib/messaging` and `/v1/chats` stay intact behind `CHAT_ENABLED` (`app/src/lib/features.ts`) | Circlo is about posts in circles; people already chat on WhatsApp/iMessage. Kept so it can come back with one switch |
| 2026-11-01 | No over-the-air JS updates (expo-updates); every change ships through store review | Owner decision: expected user numbers exceed EAS Update's free tier |
| 2026-12-02 | **Removing from Shelf failed** (owner: "there is an error when trying to remove a thing from the shelf"). The server removed every kind fine (`ShelfIT.anythingOnMyShelfCanBeRemoved`); the app asked "Remove …?" from the item's sheet, which had no dialog host, so the dialog opened as a second Modal stacked with the sheet's (not presented on iPhones, an invisible layer on Android). Every `Sheet` now hosts its own dialogs inline (`dialog-hosts.test.tsx`) | One fix for every sheet |
| 2026-12-02 | **Call screen: my picture moves, their name steps aside** (owner: "users cant move the tiny window of their own out of the way… the name… should be hidden away once the video is open and show with profile only when video is off"). `SelfView` drags anywhere and settles in the nearest corner (a flick throws it; `lib/pip`), clear of the top bar and the buttons. With their picture on, name and time are a small pill at the top; a tap on the picture hides or shows the buttons, which hide by themselves after 5 s (never with a screen reader on). Photo and large name only while their camera is off | JS only |

## Waiting on owner (2026-11-01)

1. **SMTP provider** for production (Postmark, SES, Resend, ...): set `CIRCLO_MAIL_HOST`, `CIRCLO_MAIL_PORT`,
   `CIRCLO_MAIL_USERNAME`, `CIRCLO_MAIL_PASSWORD`, `CIRCLO_MAIL_FROM` in the server's secret store, and set up SPF,
   DKIM and DMARC for the sending domain.
2. **Web app hosting**: a Vercel project on `app/` (root directory `app`, uses `app/vercel.json`), the domain
   `app.hellocirclo.com`, and `EXPO_PUBLIC_API_URL` set to the API's HTTPS URL at build time.
3. **CORS**: `CIRCLO_CORS_ORIGINS=https://app.hellocirclo.com` on the server, and the same origin allowed on the
   bucket (S3 CORS rule for GET and PUT with `Content-Type`), or the web app can't upload or show photos.
4. Empty the old ciphertext out of the media bucket (V18 leaves it unreferenced).
5. Turn on encryption at rest for the database, backups and bucket (HARDENING.md, "Data at rest").
6. The App Store Connect / Play listings and the website copy no longer say "end-to-end encrypted" (website updated
   on branch `plain-accounts` of circlo-web); update the store descriptions and the privacy "nutrition labels"
   (now: email, name, user content, linked to the user).
7. Rewrite the load test for the new API (HARDENING.md).

### Needs manual check (2026-11-01)

- Phone and web: sign up (code arrives by email), log in by username and by email, forgot password, change password
  (other device signed out), add/change/remove photo, invite by link and QR, accept into circles, post to a circle
  and check a friend outside it can't see it, chat with photos, report, block, delete account.
- Web app: everything above in a desktop and a phone browser, including photo upload (needs bucket CORS) and opening
  `https://app.hellocirclo.com/i/<token>`.

## Current status

| Phase | Status |
|---|---|
| 0 Repo, spec, local infra | Done (merged PR #2); phone check still manual |
| 1 Rust crypto core | Done (merged PR #3) |
| 2 RN binding + app shell | Done on Android (merged PR #4); iPhone EAS build pending owner's Expo/Apple accounts |
| 3 Server foundations | Done (merged PR #5) |
| 4 App onboarding | Done on Android (merged PR #6) |
| 5 Friends | Done on Android (merged PR #7) |
| 6 Circles | Done on Android (merged PR #8) |
| 7 Posts and media | Done on Android (merged PR #9) |
| 8 Timeline, threads, replies, likes, profiles | Done on Android (merged PR #10) |
| 9 Messaging (MLS) | Done on Android (merged PR #11; attachments finished in Phase 10) |
| 10 Multi-device and push | Done on Android (merged PR #12) |
| 11 Safety, abuse, legal | Done on Android (merged PR #13) |
| 12 Hardening | Done (merged PR #14); external crypto audit still required before launch |

## Final summary (all phases, 2026-10-27)

**What's built.** Circlo is an end-to-end encrypted, circles-based social app: a Twitter-style timeline, threads,
replies, likes, profiles and DMs. Posts go only to the circles the author picks, and the server can't tell which.

- **Core (Rust, `circlo-core`)**: every cryptographic step:
  - XChaCha20-Poly1305 with AAD binding everywhere; Padmé padding;
  - HKDF circle chains with per-post keys and read tokens; HPKE friend payloads; Ed25519 signatures;
  - STREAM media encryption; OPAQUE login; BIP39 recovery;
  - MLS messaging (OpenMLS); QR device linking.

  It is bound to the app (uniffi/JSI) and to the server (JNI). It is fuzzed in CI, and the release build is
  reproducible.
- **Server (Spring Boot 4, MariaDB, S3/MinIO)**:
  - stores only ciphertext, hashes and opaque ids; no names, emails, phone numbers, plaintext handles, circle
    numbers or IPs;
  - content-free push;
  - account deletion that leaves no trace;
  - rate limits.

  It has 50 integration tests plus an on-demand load test (919 req/s locally).
- **App (Expo SDK 58, Android verified on emulators)**:
  - signup and login with a 24-word recovery phrase;
  - invites and safety numbers;
  - circles with key rotation;
  - posts with photos and video (metadata stripped, encrypted on the phone);
  - a timeline and threads;
  - MLS chats with attachments;
  - linking devices by QR, and revoking them;
  - block and mute;
  - data export;
  - account deletion;
  - certificate pinning and a rooted-phone warning in release builds.
- **Proven**: the leaked-database drill finds nothing readable in a dump of the database, the bucket and the server
  log. Pushes carry no content (tested). Each phase's flows were checked on emulators (see each phase below).

**Still needs checking on real devices**: everything under "Needs manual check". Most importantly: iOS has never
run; push on locked phones; video recorded on a real phone; performance on a mid-range Android release build; and
pinning against the real HTTPS host.

**Must happen before a public launch**:

1. An **external cryptography audit** of /core and docs/CRYPTO.md (non-negotiable for an E2EE claim), plus a
   penetration test of the server and app.
2. A **legal review** (docs/LEGAL.md): platform liability, CSAM and lawful-access duties, GDPR, export controls, and
   app-store rules on reporting user content, since in-app reporting was removed.
3. Production infrastructure:
   - secrets in a secret store (OPAQUE setup, handle/JWT/push keys);
   - TLS with pinned keys plus an offline backup key;
   - a dedicated database user and encrypted backups;
   - FCM/APNs credentials;
   - Rust in the EAS build image.
4. The items under "Waiting on owner".

## Environment (as of 2026-10-25)

- **Windows is the main dev platform (owner decision).** Repo at `C:\Users\zaheer\code\circlo`; public GitHub repo
  `zbaloch/circlo`, default branch `main`.
- Windows tools: git, gh (logged in as `zbaloch`), Java 21, Maven 3.9.12, Node 24, Python 3.12, pre-commit 4.7
  (`python -m pre_commit`), Rust via rustup (`%USERPROFILE%\.cargo\bin`, not on Git Bash PATH by default) with
  cargo-ndk and Android targets, VS Build Tools 2022. No `make`.
- Debian WSL2 (mirrored networking): MariaDB 11.8.6 (bound to 127.0.0.1, reachable from Windows at localhost:3306),
  Docker 26.1 with the owner's MinIO container **`minio`** (`cgr.dev/chainguard/minio`), reached at `http://<LAN_IP>:9000`.
  `infra/.env` sets `MINIO_CONTAINER=minio` so dev-up reuses it.
- **WSL idles out** ~1 min after the last WSL process exits, stopping MariaDB/MinIO. `infra/dev-up.ps1` starts a keep-alive.
  If tests fail with ConnectException, run `.\infra\dev-up.ps1` first.
- `server/.env` currently uses the MariaDB `root` account (should be the `circlo` user, see owner questions).
- Owner's MinIO also has unrelated buckets `circlo`, `myapp` — leave them alone.

## Phase 0 plan

- [x] Root `CLAUDE.md`, `.gitignore`, `.pre-commit-config.yaml`, `.gitleaks.toml`, `.editorconfig`
- [x] `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, `Makefile`, `LICENSE` (AGPL-3.0)
- [x] `core/`, `server/`, `app/` `CLAUDE.md`
- [x] `.github/workflows/` (ci-core, ci-server, ci-app with path filters; secret-scan gitleaks), `dependabot.yml`, `CODEOWNERS`
- [x] `infra/docker-compose.yml` (MinIO only, Chainguard image), `infra/dev-up.sh`, `infra/dev-up.ps1`, `.env.example`s
- [x] Server skeleton: S3 presigner (public endpoint, path-style), `/dev/presign-put` (profile `local` only)
- [x] Server tests (7, all passing locally): `MediaUrlSignerTest` (3), `DevPresignControllerTest` (1),
      `DatabaseConnectivityIT` (circlo_test), `PresignedUploadIT` (2: PUT/GET round trip, unsigned → 403)
- [x] Smoke test: server with profile `local` connects to the `circlo` DB (Flyway history table created);
      `/dev/presign-put` → PUT/GET via `http://<LAN_IP>:9000/circlo-media` works from Windows
- [x] Buckets `circlo-media`, `circlo-media-test` created (private)
- [x] `docs/CRYPTO.md` (draft), `docs/THREAT_MODEL.md` (draft), `docs/DEV_SETUP.md` (Windows-first), `docs/api/openapi.yaml` stub
- [ ] `pre-commit run --all-files` clean, PR `phase-0-foundation` merged with CI green
- [ ] Owner: MinIO console + presigned PUT from a phone (see "Needs manual check")
- [ ] Owner: review/approve CRYPTO.md and THREAT_MODEL.md

## Phase 1 (Rust crypto core) — summary

- [x] CRYPTO.md v1.0 + THREAT_MODEL v1.0 approved (owner delegated: "most secure option")
- [x] `core/` crate `circlo-core`: AEAD envelope, Padmé, circle chain + per-post key refs, identity/device keys,
      HPKE Auth friend payloads, posts/replies with author signatures, chunked media STREAM, backups,
      BIP39 recovery, OPAQUE client and server, encrypted blobs, push-token sealing, handle lookup, invites, safety numbers, uniffi FFI
- [x] 59 tests: unit, `tests/flows.rs` (signup A → login B same identity; circle 7 reads 7/9 not 5; 7→9 epoch
      rotation closes new circle-7 posts; replies; media), `tests/tamper.rs` (property tests, every ciphertext type)
- [x] Test vectors committed (`core/test_vectors/vectors_TEST_ONLY.json`) + published vectors (RFC 5869, BIP39, XChaCha draft)
- [x] 7 cargo-fuzz targets (CI runs 30 s each on nightly)
- [x] 200 MB file: encrypt+decrypt in 0.6 s with 8 MB peak working set (release, Windows)
- [x] CI green, merged (PR #3); CI fuzzing found the OPAQUE server-state rule (see decisions)

## Phase 2 (RN binding + app shell) — summary

- [x] Expo SDK 58 app in `app/` (`@circlo/app`, RN 0.88, expo-router, NativeWind 4.2 + Tailwind 3.4, brand tokens, dark mode)
- [x] Drawer (Profile, Circles, Devices, Settings, Recovery phrase, Log out) + 4 icon-only tabs + Home header + FABs + empty states
- [x] `@circlo/core` generated from `core/` by uniffi-bindgen-react-native 0.31 **jsi2** flavour (`app/modules/circlo-core`);
      app depends directly on `@ubjs/react-native`
- [x] Dev screen "Crypto self-test" (`circlo://dev`, dev builds only)
- [x] typecheck, lint, 9 jest tests pass
- [x] **Android emulator (API 36.1, x86_64): all self-tests PASS** — blob tamper rejected, circle 7 reads 7/9 not 5
      (payload 160 B), recovery phrase, OPAQUE register+login (Argon2id 64 MiB, ~0.5 s debug), 5 MB stream
- [x] **200 MB file streamed on the emulator: PASS, app memory flat (PSS 409 MB before, 408 MB peak during)**; 43 s in
      a debug (unoptimised) Rust build
- [ ] iPhone via EAS dev build (needs owner: Expo account + Apple developer account; see "Waiting on owner")
- [x] CI green, merged (PR #4)

## Phase 3 (server foundations) — summary

- [x] Spring Boot 4.1.2 (decided: 3.5 OSS support over; Boot 4 modules adopted)
- [x] Rust core over JNI (`core/src/jni_bridge.rs`, feature `jni`; test client feature `jni-test-client`); Java facade `CircloCore`
- [x] Flyway V1: all PLAN.md tables, adjusted per CRYPTO.md §14 (opaque_record, handle_lookup, recovery_pubkey, profile blob)
      + opaque_login_states, recovery_challenges, refresh_tokens
- [x] Endpoints: register start/finish, login start/finish (OPAQUE), refresh (rotating), recovery start/finish,
      password start/finish, backups get/put, devices, identity get/put (docs/api/openapi.yaml)
- [x] JWT (HS256, iss circlo-server, aud circlo-app, scopes full|recovery), refresh tokens stored as hashes
- [x] Rate limits: 30 auth requests/min per client address (hashed in memory), 10 login/recovery attempts/min per handle
- [x] No request-body/IP logging (no access log; error bodies are fixed codes) — `NoPayloadLoggingIT` asserts logs during
      real traffic contain no handles, passwords, tokens, keys, user ids or IPs
- [x] 26 server tests pass locally against circlo_test + circlo-media-test; local server smoke-tested against `circlo`
- [x] CI green, merged (PR #5; CI caught Flyway logging the JDBC URL — silenced)

## Phase 4 (app onboarding) — summary

- [x] Signup: handle + password → OPAQUE → keys + 24-word phrase → confirm 3 words → keys and both encrypted backups uploaded
- [x] Login on a new device: OPAQUE → download + decrypt password backup on the device → rebuild identity locally
      (`identity_from_secrets`) and **refuse if it doesn't match the published keys** → register this device
- [x] Recovery: 24 words → signed challenge → decrypt recovery backup → new password (other sessions revoked)
- [x] Keys in Android Keystore / iOS Keychain via expo-secure-store (`com.circlo.app.keys`, this device only, excluded from backups)
- [x] Navigation resets on sign-in/out (finished onboarding screens incl. the phrase can't be revisited)
- [x] Screenshots/recordings blocked on the three recovery-word screens (expo-screen-capture; verified: capture is all black)
- [x] Abandoned signup no longer blocks the handle (found by the owner); 30 minutes to finish
- [x] **Emulator check: signup as demo_alice, log out, log in again → identical identity fingerprint
      (18ba 3d73 6df8 d6d9 2bdf 00b5 d4e5 9801); Devices lists both devices**
- [x] app typecheck/lint/15 tests; server 27 tests
- [x] CI green, merged (PR #6); iPhone check still pending accounts

## Phase 5 (friends) — summary

- [x] Server: invites (hash only, single use, 7 days), opt-in handle search, requests (only after redeeming the target's
      invite or if the target is discoverable), accept/decline, 160-byte payload relay, encrypted profile + address
      book blobs (versioned), V2 migration (invites.redeemed_by); `SocialFlowIT` 4 tests
- [x] App: invite QR + link (fingerprint in the URL fragment), paste/scan to redeem with fingerprint + signature check,
      Notifications with Accept/Decline, friends list, friend profile, safety number (60 digits + QR, scan to verify),
      identity-change warning, Edit profile (encrypted), Settings: "Let people find me" (off by default)
- [x] **Emulator end to end (demo_alice + demo_bob):** Alice set an encrypted profile and made an invite; Bob signed up,
      pasted the link (keys checked against the fingerprint) and sent a request; Alice saw "Bob Demo · @demo_bob wants
      to be friends" decrypted on her phone and accepted; each sees the other's decrypted name and bio;
      **safety numbers identical on both sides** (18662 41244 68215 34172 46366 84690 87695 03189 65010 09040 41676 91708)
- [x] **DB dump after the test: no display names, bios, handles or passwords, as text or hex** (profiles, address books,
      payloads all ciphertext)
- [x] THREAT_MODEL.md: comparison with Threema; CRYPTO.md v1.1 (epoch secrets in the address book)
- [x] CI green, merged (PR #7)

## Phase 6 (circles) — summary

- [x] Server: batch payload re-wrap (`PUT /v1/friend-payloads/batch`, all-or-nothing, ≤500; accepted friends + my pending
      requests), unfriend (`DELETE /v1/friends/{id}` removes friendship + all payloads both ways); `CircleRotationIT`
- [x] App: Circles screen (defaults 1 Me only … 10 Faded contacts, custom 11–100, member + audience counts), circle
      detail (rename, add/remove), friend profile "In circle" (author-only) + Move + Unfriend
- [x] Every placement change and unfriend rotates the epoch (CRYPTO.md 8.4): new epoch saved to the encrypted address
      book first, registered, re-wrapped for everyone at their circle, profile re-encrypted; resumable with retry
- [x] **Emulator: Alice moved Bob 100 → 7.** Server before: Alice 1 epoch, 1 payload → Bob. After: Alice 2 epochs
      (1 active), 2 payloads → Bob, all 160 bytes. Bob still decrypts Alice's (re-encrypted) profile; Bob sees nothing
      about Alice's circles
- [x] Crypto-level circle semantics already proven in `core/tests/flows.rs` (circle 7 reads 7 and 9 not 5; 7 → 9 closes
      new circle-7 posts). **Re-verify on the emulator with real posts in Phase 7.**
- [x] app 23 tests, server 33 tests
- [x] CI green, merged (PR #8)

## Phase 7 (posts and media) — summary

- [x] Server: size-locked upload slots (`POST /v1/media/uploads`, random 64-hex object keys, PUT locked to the padded
      ciphertext size), posts with encrypted header + per-post key ref (`POST /v1/posts`; epoch must be mine, media
      owned, unattached, < 23 h old and present at the declared size), friend-only reads and 5-min download URLs,
      delete; `MediaSweeper` removes deleted posts' media and uploads unattached after 24 h; V3/V4 migrations;
      `PostsFlowIT` 4 tests, `PresignedUploadIT`
- [x] Core: `PlaybackSession` loopback server for progressive video (127.0.0.1 only, 256-bit token per video,
      plaintext only in memory one chunk at a time; downloader follows what the player needs next); 3 tests incl.
      out-of-order download and tamper rejection
- [x] App: compose sheet (audience chip + bottom sheet with live "visible to this circle and closer · N people",
      remembers last circle, starts at "Me only"; counter ring; up to 4 photos or 1 video; remove/reorder),
      background outbox with inline "Encrypting and uploading… N%" card and retry, basic Home feed with media grid,
      decrypted-image cache, inline progressive video, author-only audience badge, delete
- [x] Metadata: JPEG re-encode + APP1/APP13/COM removal; MP4 `udta`/`meta` zero-filled (tested on a real ffmpeg file
      with a GPS location tag: location and device tags gone, video still decodes); picker copies deleted after
      posting/cancel; all media caches wiped at sign-out
- [x] **Emulator (demo_bob → demo_alice):** Bob posted 2 photos to circle 7 (Alice is in his circle 7) and a 10 MB,
      20 s video to circle 5. Upload progress card shown; feed showed decrypted thumbnails and poster.
      **Video played progressively** (ExoPlayer PLAYING at 2.9 s with 14.9 s of 20 s buffered; only the
      10,488,340-byte ciphertext on disk). **Alice sees the circle-7 post and not the circle-5 video**, and no audience
      label. Decrypted cache files: no EXIF/GPS/camera tags, 480 px thumbnails
- [x] **Bucket: 5 objects, all random 64-hex keys; no JPEG/JFIF/Exif/ftyp markers or post text in the raw data.**
      DB: headers are ciphertext (no text/mime hits), `posts` has no circle column
- [x] Bug found and fixed on the way: readers didn't fetch an author's new epoch keys after a rotation; the feed now
      refreshes a contact's payloads when it meets an unknown epoch
- [x] app 35 tests, core 62, server 37
- [x] CI green, merged (PR #9)

## Phase 8 (timeline, threads, replies, likes, profiles) — summary

- [x] Server: `ThreadController` (encrypted replies ≤ 8 KiB, delete by reply or post author, idempotent likes, likers),
      counts on `PostView` (`replyCount`, `likeCount`, `likedByMe`), one-call `GET /v1/feed` (me + accepted friends,
      newest first, cursor paging), V5 index on `friendships(user_b, status)`; `ThreadFlowIT` 4 tests incl. perf
- [x] Core: `ReaderKeyring::for_circle(epoch_root, circle)`; flow test proves "Preview as" opens exactly what the
      friend's own keyring opens, circles 1–100
- [x] App: FlashList timeline with paging, pull-to-refresh, "N new posts" pill (background check each minute), header
      hides on scroll; post card with links, Reply/Like counts, overflow (Delete own / local Mute); thread view with
      docked reply composer, "Liked by…" (names only for people I know); full-screen viewer (swipe, pinch, double-tap,
      swipe down); Profile with banner, bio, friend count, Posts | Media | Likes (own only); friend profiles with
      posts and "Preview as…"
- [x] Images decrypt in memory (core chunk decryptor) — no plaintext image files; thumbnails/posters cached on disk
      sealed with a per-device `local_cache_key` (CRYPTO.md §10, in the keystore, never backed up); batched
      download URLs; per-epoch `placements` recorded so Preview-as uses the exact circle per epoch
- [x] **Emulator (demo_alice / demo_bob):** Alice liked and replied to Bob's circle-7 post; Bob's thread shows
      "Liked by Alice Demo" and her decrypted reply. Alice posted to circle 7 and circle 2; **Preview as Bob showed only
      the circle-7 post, and Bob's own login showed exactly the same** (not the Spouse or Me-only posts, no labels)
- [x] **Perf:** server `GET /v1/feed` for 500 posts across 50 friends: first page of 50 in 29 ms, all 500 in 214 ms
      (`ThreadFlowIT`). Client: opening 500 posts from 50 friends (incl. 200 trial decryptions that fail) 1,014 ms on
      the emulator with the *debug* core build. First screen (50 posts) ≈ 130 ms
- [x] Bugs found and fixed: React Compiler memoized module-level store reads (feed now reads only through
      `useSyncExternalStore` snapshots); Drawer back went to Home instead of the previous screen (`backBehavior="history"`)
- [x] app 45 tests, core 62, server 41
- [x] CI green, merged (PR #10)

## Phase 9 (messaging, MLS) — summary

- [x] Core: `mls.rs` on OpenMLS 0.9 (RFC 9420, ciphersuite 0x0003). One MLS client per device; Basic credential
      `user_id || device_id || binding` where the identity key signs the device's MLS key (CRYPTO.md 13a); key
      packages incl. last resort; create/add/remove/merge/clear; join from Welcome; Padmé-padded CBOR chat payload;
      state exported and sealed with the device's `local_cache_key`. 5 tests (3 people on 4 devices, removal,
      restore, payload, garbage)
- [x] Server: MLS delivery service (`MessagingController`, V6): device-scoped key packages with friend-only claims,
      groups with a device ACL, one ordered log per group (commits must target the current epoch — first wins,
      loser gets 409), welcomes per added device, 30-day retention; reads only clear MLS framing via JNI
      `mlsMessageMeta`. `MessagingFlowIT` drives real MLS clients through the real endpoints
- [x] **Done-criteria (MessagingFlowIT):** a 3-person group works; Alice's second device receives everything;
      **a removed member can't fetch (404) and can't decrypt new messages** even with the bytes; a stale commit is
      rejected; strangers can't claim key packages or be added
- [x] App: Messages inbox (unread counts kept on device), new chat / add people picker (friends only), chat screen
      (bubbles, date separators, composer, members sheet with add/remove, delete-for-me), members' credential
      bindings verified against pinned identity keys (sending blocked if one fails), local history sealed on device
- [x] **Emulator, two separate devices (Circlo_Phone_2 = demo_alice, Circlo_Phone_3 = demo_bob):** Alice started a
      chat, Bob's device joined from the Welcome, messages went both ways and decrypted on each phone. DB: 3 MLS
      messages, 0 plaintext hits; two texts of different lengths both stored as 446 bytes (padding)
- [x] app 48 tests, core 66, server 43
- [x] Carry-overs (attachments, new devices joining chats, revoke on sign-out) done in Phase 10
- [x] CI green, merged (PR #11)

## Phase 10 (multi-device, push, and Phase 9 carry-overs) — summary

- [x] Device linking by QR (CRYPTO.md 13b): new phone shows a QR (`circlo://link/<id>#<key>`) and a 6-digit code;
      the signed-in phone checks the code, seals the account secrets to that key (HPKE), and the server relays them
      once (10 min, single use, rate-limited pickup with a session). Core `link.rs` with tests (round trip, bound to
      link id + user, wrong key/tamper fail, code stability)
- [x] Revoke devices (Devices screen, and automatically on sign-out): removed from chats' server ACL, key packages,
      welcomes and push token deleted
- [x] Carry-over: a member's new device is added to existing chats by any member (`missing-devices` + claim by
      device id), throttled to every 5 min per chat
- [x] Carry-over: chat attachments — same strip/encrypt/upload pipeline as posts, objects attached to the group
      (members-only download URLs, 30-day retention, never swept as unattached), keys and object keys inside MLS
- [x] Push: content-free `{"type":"activity"}` + a fixed generic notification; recipients only (chat messages to
      other members' devices, replies/likes to the author, friend requests); tokens sealed with
      CIRCLO_PUSH_TOKEN_KEY; FCM HTTP v1 sender when configured. App registers via expo-notifications and syncs on
      a push. **DevicesFlowIT captures the push: only the recipient's token, data exactly `{"type":"activity"}`, no
      names, ids or content**
- [x] **Emulator:** Alice → Bob photo in a chat (decrypted on Bob's phone); Bob's phone linked a fresh phone by QR
      (codes matched on both screens) → it signed in as Bob without a password; Bob's two phones both got the new
      chat and message ("You: …" on the other device)
- [x] Bugs found and fixed: access tokens (15 min) were never renewed while the app stayed open — the API client
      now refreshes once (single flight, so a rotating refresh token is never reused) and retries; `onResponse`
      must return `undefined` for unchanged responses; MLS state now kept per device id and discarded if it can't
      be opened (re-install); scanned link codes passed in memory (a `#` in a route param was dropped)
- [x] app 50 tests, core 68, server 47
- [x] CI green, merged (PR #12)

## Phase 11 (safety, abuse, legal) — summary

- [x] **Read token** (owner-approved, CRYPTO.md 13c): `read_token = HKDF(post_key, "circlo/v1/read-token")`; the
      post stores only its labelled SHA-256 hash; listing/adding replies and likes, likers and counts all need the
      token (`X-Circlo-Read-Token`, constant-time compare). Counts moved out of the feed into `POST /v1/posts/stats`.
      Friends outside a post's circle can no longer see who interacted. THREAT_MODEL leak 14 closed
- [x] ~~Reports to the operator~~: built (HPKE-sealed to a moderation key, offline CLI), checked on the emulator,
      then **removed by owner decision** — posts are shared between people who know each other, who can ask each
      other to remove things. V10 drops the `reports` table. App store review may still ask for reporting (LEGAL.md)
- [x] **Block**: unfriends first (rotates my epoch), then a server-side block that refuses friend requests, invite
      redemption and chat adds both ways; unblock in Settings. Mute stays local
- [x] **Account deletion** (retype handle): S3 objects first, then the user; every row cascades (V9 added the
      missing posts→epochs cascade). SafetyFlowIT checks no table still holds the user id
- [x] **Data export**: decrypted on the device (profile, friends as I named them, circle labels, my posts with
      photos as data URIs, chats) to one JSON file in a folder the user picks. Nothing goes to the server
- [x] Settings screen: discoverable, blocked people, export, delete account; reusable ActionSheet (Android alerts
      allow only three buttons)
- [x] Legal: docs/LEGAL.md lists the questions for counsel (platform liability for content we can't see, CSAM
      reporting duties, lawful access requests, GDPR roles and data export/erasure, app store rules for user content,
      AGPL obligations). **Needs a lawyer before launch**
- [x] app 50 tests, core 69, server 50

## Phase 12 (hardening) — summary

See docs/HARDENING.md for how to repeat each check.

- [x] **Certificate pinning** in release builds (Android pin-set, iOS NSPinnedDomains). The host comes from
      `EXPO_PUBLIC_API_URL` and the pins from `CIRCLO_PIN_SHA256` (EAS env), so no production hostname or key is in
      git. A production build fails without a live pin and a backup pin. Tested: config generation and validation
- [x] **Rooted/jailbroken warning**: checked once per launch; dismissible Home banner plus a permanent note in
      Settings. Warns only, never blocks
- [x] **Reproducible builds**: server jar byte-identical across clean builds (fixed outputTimestamp; checked
      locally and in CI); Rust release library checked in CI from two source paths
      (`core/scripts/check-reproducible.sh`)
- [x] **Optimised app core**: Cargo profile `app` (release, panic=unwind so a Rust bug becomes a JS error),
      `make core-android-release`. Android library is now 4.5 MB, down from 75 MB
- [x] **Dependency audit**:
      - new CI workflow `deps-audit`: osv-scanner over the Rust, npm and Maven dependencies, plus cargo-deny for
        advisories, AGPL-compatible licences and crates.io-only sources; runs on lockfile changes and weekly;
      - `npm audit fix` updated node-forge;
      - the remaining zod 3 advisory is in Expo's build-time command-line tool only (not in the app), accepted until
        2027-01-31 in `osv-scanner.toml`;
      - the first CI run found 6 Rust advisories. None is reachable or exploitable in Circlo, so each is accepted until
        2027-01-31 with its reason in `osv-scanner.toml` and `core/deny.toml`:
        - crypto-bigint timing: only in P-256 code, and Circlo uses X25519/Ed25519 only;
        - block-buffer: needs a hash function to panic;
        - libcrux-kem and basic-toml: in Cargo.lock but never compiled;
        - proc-macro-error2: build-time only.

        The crypto-bigint and block-buffer fixes need upstream releases (OpenMLS, opaque-ke)
- [x] **Leaked-database drill** (`infra/leak-drill.sh` + scanner): dev DB (125 KB dump) and all 11 bucket objects
      plus the server log scanned for 13 markers typed on the emulators (handles, names, post text, EXIF test tags),
      image/video signatures, emails and IPs, and low-entropy objects: **PASS, nothing readable**. The scanner's own
      tests prove each kind of leak is caught (run in CI)
- [x] **Load test** (`LoadIT`, on request, 64 clients, 30 s, real OPAQUE logins). It found two N+1 query patterns
      (feed media, batch stats) and an undersized connection pool. Fixed:

      | | Before | After |
      |---|---|---|
      | Throughput | 106 req/s | 919 req/s |
      | Feed p95 | 963 ms | 156 ms |
      | Stats p95 | 3.5 s | 204 ms |
      | Errors | 0 | 0 |

      The pool size is set by `CIRCLO_DB_POOL_SIZE` (default 24)

## Decisions log

| Date | Decision | Why |
|---|---|---|
| 2026-10-25 | **Windows-native dev**, repo at `C:\Users\zaheer\code\circlo`; WSL only for DB + MinIO. CLAUDE.md updated | Owner decision |
| 2026-10-25 | License **AGPL-3.0** | Owner decision (open decision 3) |
| 2026-10-25 | Server secrets in `server/.env` (not `.env.local`), imported via `spring.config.import=optional:file:./.env[.properties]` in profiles `local` and `test` | Owner created `server/.env`; it's git-ignored |
| 2026-10-25 | Target **MariaDB 11.8** with `mariadb-java-client` + `flyway-mysql`; CI uses a `mariadb:11.8` service container | Existing DB is MariaDB; CI matches it. Local dev never uses a DB container |
| 2026-10-25 | MinIO image `cgr.dev/chainguard/minio` (local compose and CI); bucket/user init via the bundled `mc` from dev-up.sh; dropped the `circlo-minio-init` container | `minio/minio` and `minio/mc` are no longer on Docker Hub; Chainguard image has no shell |
| 2026-10-25 | `dev-up.sh` reuses an existing MinIO container if `MINIO_CONTAINER` is set | Owner already runs one on 9000 |
| 2026-10-25 | `infra/dev-up.ps1` (Windows entry point) keeps WSL awake with a hidden `sleep infinity` | WSL idle shutdown stopped MinIO mid-test |
| 2026-10-25 | Spring Boot **3.5.16** (latest 3.x) for now | PLAN.md says Boot 3; asked owner about 4.x (Flyway also warns MariaDB 11.8 is newer than it supports) |
| 2026-10-25 | Data access via `spring-boot-starter-jdbc` (no JPA) | Rows are mostly opaque blobs; plain SQL keeps it obvious what's stored |
| 2026-10-25 | CI gitleaks runs the release binary directly | No license key or third-party action needed |
| 2026-10-25 | gitleaks allow-list includes exact `circlo/v1/...` label strings | They're public KDF labels; gitleaks flagged `"circlo/v1/reply"` as an API key |
| 2026-10-25 | Owner delegated crypto choices ("best possible security, no PII on server, DB theft reveals nothing") → adopted A1–A11 in CRYPTO.md §14 | Owner instruction |
| 2026-10-25 | **OPAQUE (RFC 9807)** replaces Argon2id+Ed25519 challenge login; `ServerSetup` lives in `CIRCLO_OPAQUE_SERVER_SETUP`, not the DB | Original design let a DB thief guess passwords offline and open password backups |
| 2026-10-25 | Handle required (login name), stored only as `HMAC(CIRCLO_HANDLE_KEY, handle)`; not searchable unless the user opts in | No plaintext handles in the DB; resolves open decision 1 |
| 2026-10-25 | Every circle change rotates the epoch; profile key is per epoch | Single inward-move payloads would reveal who moved; ex-friends must lose future profile access |
| 2026-10-25 | Backup plaintext is a fixed binary layout, not CBOR | All-secret payload: fully zeroizable, no parser |
| 2026-10-25 | Core crypto crates pinned to one RustCrypto generation (digest 0.10/rand_core 0.6), matching opaque-ke 4; hpke 0.13 (not 0.15, published the same day) | Consistency, audited versions, avoid brand-new releases |
| 2026-10-25 | uniffi 0.31 (matches uniffi-bindgen-react-native 0.31) | Phase 2 binding generator compatibility |
| 2026-10-25 | Server will call circlo-core via JNI for OPAQUE/HMAC/push-token sealing (Phase 3) | "All crypto lives in /core"; no trustworthy Java OPAQUE |
| 2026-10-25 | OPAQUE server login state stays server-side only (Phase 3: short-lived row/cache, single use) | CI fuzzing showed that whoever supplies the state can complete a login; fuzz target now uses a genuine state |
| 2026-10-26 | Expo SDK 58 / RN 0.88 / NativeWind 4.2.7 with Tailwind 3.4.19 | Latest stable; NativeWind 4 requires Tailwind 3 |
| 2026-10-26 | Core bound with ubrn **jsi2** (shared `@ubjs/react-native` player, no per-library C++) | Simplest native build, especially on Windows |
| 2026-10-26 | Generated TS bindings committed; built `.so`/xcframework not (regenerate with `make core-android`) | CI typechecks without Rust; binaries are 20 MB+ debug |
| 2026-10-26 | Colour tokens in `app/src/theme/tokens.js`, shared by Tailwind and `usePalette()` | One source of truth for classes and navigation options |
| 2026-10-26 | Full drawer navigator not rendered in jest (Reanimated 4.7 native init fails under jest-expo); screens/config tested directly, navigation checked on emulator | Upstream incompatibility; avoid fragile hand-written Reanimated mocks |
| 2026-10-26 | Android build pins CMake 4.1.2 via config plugin; Windows LongPathsEnabled=1 | RN codegen object paths exceed 260 chars; ninja ≥1.12 needed |
| 2026-10-26 | **Spring Boot 4.1.2** (owner delegated technical choices) | Boot 3.5 OSS support ended; Flyway in 3.5 warned on MariaDB 11.8 |
| 2026-10-26 | Server crypto via JNI into circlo-core (`jni` 0.21 API), built with profile `server` (panic=unwind) | All crypto in core; a Rust panic becomes a Java exception instead of killing the JVM |
| 2026-10-26 | Client-side JNI functions only behind `jni-test-client` | Integration tests act as a real app; production server lib excludes them |
| 2026-10-26 | Server-assigned user id at register/start (pending row, 10 min) | Identity signature and backup AAD bind the user id before registration finishes |
| 2026-10-26 | Unknown handles: fake OPAQUE response (opaque-ke) and stable fake user id for recovery | No account enumeration |
| 2026-10-26 | Local-dev server secrets generated into git-ignored server/.env by GenerateSecrets | Needed to run the server locally; production uses the secret store |
| 2026-10-26 | API client generated from docs/api/openapi.yaml with openapi-typescript (run via pinned npx; peer-dep on TS 5) + openapi-fetch | One contract for server and app |
| 2026-10-26 | Access tokens in memory only; refresh token + keys in SecureStore (WHEN_UNLOCKED_THIS_DEVICE_ONLY) | Keys never migrate via OS backups; new devices log in or link |
| 2026-10-26 | Unfinished signups are replaced by a new register/start (only active accounts block a handle) | Owner hit a dead end after abandoning signup; a pending row holds no keys |
| 2026-10-26 | Dev builds allow cleartext HTTP (APP_VARIANT != production); release builds HTTPS only | Local server on the LAN/emulator |
| 2026-10-26 | New friends start in circle 100 (widest) until the author places them (Phase 6 UI) | A circle key must be sent at request/accept time; widest is the safe default |
| 2026-10-26 | Friend requests need a redeemed invite from the target, or a discoverable target | Stops strangers from spamming requests |
| 2026-10-26 | Profiles readable by connected users in any non-blocked state (incl. incoming requests) | So you can see who is asking before accepting; still ciphertext to the server |
| 2026-10-26 | Progressive video via a loopback HTTP server in the core (`core/src/playback.rs`), fed ciphertext pieces by the app | Platform players can't read STREAM; keeps all decryption in the core and never writes plaintext video to disk |
| 2026-10-26 | Metadata stripping is byte-level in TS (`strip-metadata.ts`): JPEG APP1/APP13/COM removed after re-encode; MP4 `udta`/`meta` renamed to `free` and zero-filled | No ffmpeg on device; renaming alone would leave location bytes readable by friends |
| 2026-10-26 | A post's circle is stored only in my encrypted address book (`postCircles`); composer default is the last circle, else "Me only" | The header must not reveal the audience; nothing is shared by accident |
| 2026-10-26 | Media of deleted posts and uploads unattached after 24 h are swept from the bucket; posts may attach uploads < 23 h old | No ciphertext retained without a reason; no sweep/attach race |
| 2026-10-27 | One `GET /v1/feed` (me + friends, newest first) instead of 50 per-friend calls | Same headers and metadata as per-author fetches; meets the 2 s budget |
| 2026-10-27 | Images decrypted in memory to data URIs; thumbnails sealed on disk with a per-device local_cache_key | No plaintext images on disk (PLAN.md Phase 8 "encrypted local storage") |
| 2026-10-27 | Mute is local (address book); Block/Report wait for Phase 11; Share-to-DM waits for Phase 9 | Don't ship dead buttons; mute needs no server state |
| 2026-10-27 | Reply/like visibility = any friend of the author (spec: plain likes); read-token fix proposed, not built | Changing it needs a new key derivation → owner decision |
| 2026-10-27 | MLS via OpenMLS 0.9 with our own exportable storage provider, state sealed with local_cache_key | All MLS crypto in the core; state never leaves the device |
| 2026-10-27 | Calling device named by `X-Circlo-Device` header and checked against my devices (tokens have no device claim) | Smallest change to auth; a user can only act as their own devices |
| 2026-10-27 | Server orders commits by epoch from the clear MLS framing (first wins, 409 for the loser) | Prevents forks without reading content |
| 2026-10-27 | gitleaks allowlist moved to `[[allowlists]]`; crate name `libcrux-secrets` allowed only in Cargo.lock | False positive from OpenMLS's dependency list; every rule still applies elsewhere |
| 2026-10-27 | **Owner approved** the per-post read token (`circlo/v1/read-token`) so only a post's audience can see/add replies and likes; built in Phase 11 | Closes THREAT_MODEL leak 14 |
| 2026-10-27 | Device linking: HPKE base to a QR key + 6-digit confirmation code; single-use 10-min server hand-off with a session | Encrypted transfer; resists scanning an attacker's code |
| 2026-10-27 | Pushes: `{"type":"activity"}` plus a fixed generic notification text; tokens sealed with CIRCLO_PUSH_TOKEN_KEY | No content, names or counts ever leave the server in a push |
| 2026-10-27 | **Owner removed reporting to the operator** (built, then removed before merge); block + mute only | Posts are between acquaintances; nothing should ever become readable by the operator |
| 2026-10-27 | Pinning: leaf SPKI pins (live + offline backup) from EAS env; production builds fail without them; only the API host is pinned | No hostnames in a public repo; backup key avoids lock-out; media is E2EE and AEAD-checked |
| 2026-10-27 | Rooted/jailbroken: warn only (expo-device check) | PLAN.md says warn; the check is heuristic and blocking hurts honest users |
| 2026-10-27 | App core built with Cargo profile `app` (panic=unwind) instead of `release` (abort) | uniffi turns a panic into a JS error instead of killing the app |
| 2026-10-27 | osv-scanner + cargo-deny in CI instead of local tools; accepted findings need a reason and expiry | One scanner for all three ecosystems; accepted risk is revisited |
| 2026-10-27 | **No tracking** (owner rule): no IP/email/phone/location/device/last-seen data anywhere; install-referrer and ad-id permissions stripped; iOS privacy manifest declares no tracking; schema test blocks tracking columns; docs/PRIVACY.md lists everything stored | Only what users post for others is kept, and only as ciphertext |
| 2026-10-28 | **Renamed Halqo → Circlo** everywhere: packages (`circlo-core`, `@circlo/core`, `com.circlo.*`), DBs `circlo`/`circlo_test`, buckets `circlo-media(-test)`, `CIRCLO_*` env, `circlo://` scheme, crypto labels `circlo/v1/...` (test vectors regenerated; 16-byte MLS state label is now `circlo-mlsstate1`) | Owner decision. Changed labels and OPAQUE server id make existing dev accounts and ciphertext unreadable: re-register on dev. V1 migration comments changed, so existing DBs need a Flyway checksum repair |
| 2026-10-28 | **No handle search** (owner decision): `/v1/users/search`, `/v1/me/discoverable` and `users.discoverable` removed (V11); friend requests need a redeemed invite from the target; the Search tab is now Friends | Invite link or QR is the only way to connect: nobody can probe whether a handle exists or spam requests |
| 2026-10-28 | **Security hardening** after a library audit: MLS credential bindings use strict Ed25519; the loopback video server parses requests with `httparse` (+ fuzz target); rate limits use Bucket4j + Caffeine with the client IP from Tomcat's RemoteIpValve, trusted only for `CIRCLO_TRUSTED_PROXIES`; reusing a rotated refresh token revokes all of the user's sessions (RFC 9700) | Replace hand-written security code with standard libraries; the shared multi-instance limit belongs at the edge (HARDENING.md). Rate-limit keys stay in memory only (no-tracking rule) |
| 2026-10-28 | **Brand: Halo mark, Tailwind sky primary** (owner): icons, adaptive/themed icon, iOS dark/tinted icons, notification icon and splash from `circlo-brand-assets`; in-app mark drawn from the pack's SVG geometry. Primary is sky-600 on light / sky-400 on dark, with an `on-primary` token (white / sky-950) for text on primary; splash is white on light, ink on dark | Teal looked off. White text on sky-500 is only 2.8:1 and on sky-400 2.1:1, so light uses sky-600 (4.1:1) and dark puts dark text on sky-400 |
| 2026-10-29 | **Brand: wordmark with dotted "o"** (owner) replaces the Halo mark: icons, adaptive/themed icon, iOS dark/tinted icons, notification icon and wordmark splash from the `circlo-wordmark-assets` pack (kept in `circlo-brand-assets/`); icons and splash are white (gray-950 in dark), never sky; in-app `CircloWordmark` / `CircloSymbol` drawn from the pack's SVG geometry | Owner decision. Brand tokens: ink `#101828`, accent sky-500 / sky-400, background `#FFFFFF` / `#030712` |
| 2026-10-29 | **Reporting posts is back** (owner; reverses 2026-10-27; CRYPTO.md v1.4, 13c) | Needed for safety and app review. The reporter's phone seals the post as they see it (text, photos, author, reason, note) to the operator's moderation key, signed by the reporter, with the report id bound into the AAD; the server stores ciphertext only (V14 `reports`, 20/hour), the operator opens reports offline (`circlo-moderation`). Report shows only when the server has `CIRCLO_MODERATION_PUBLIC_KEY`. Messages and profiles can't be reported yet |
| 2026-10-29 | **App store safety features** (owner): block restored (post menu, profile sheet, chat long-press, and after any report; blocked list in Settings); report a person (profile) or one chat message, same sealed format as posts; terms and privacy agreement required at signup; Settings links to Terms, Privacy, Child safety standards and Support on www.hellocirclo.com | Apple guideline 1.2 and Google Play's UGC policy require report, block and agreed terms. Blocking removes the friendship (keys rotate) and the server refuses requests, invites and new chats both ways; in chats that already exist, a blocked person's messages are hidden on my devices and no longer push to me (server skips pushes to blockers). Mute stays removed |
| 2026-10-28 | **Circles reshaped + Close Friends** (owner): Only me is level 0; defaults My person / Kids / Parents & siblings / Friends / Everyone at chain positions 20/40/60/80/100 (gaps for circles added later), new friends default to Friends; **Close Friends** is an exclusive circle off the chain (CRYPTO.md v1.2, 8.5): key `X1 = HKDF(C1, "circlo/v1/exclusive-circle/1")`, carried in friend payload v2 (192 bytes; random filler for non-members), V12 widens the column; old books migrate once and rotate | Exclusive audience without revealing membership to the server or other friends; closer chain circles grant nothing. Membership changes rotate the epoch like any circle change. One exclusive slot per payload for now |
| 2026-10-29 | Moving someone closer does **not** open earlier posts | Past posts keep the audience they were shared with; only new posts follow the new circle (mirrors: moving someone out can't revoke what they saw) |
| 2026-10-29 | **Independent circles, multi-select audiences** (owner; CRYPTO.md v1.3) | Nested circles confused people ("Kids" also reached "My person"). Now: Only me and Everyone are built in; up to 8 circles of my own (starters Close Friends, Family, Kids, Work; rename, delete, add); a friend can be in any number; a post goes to Only me, Everyone, or any set of circles, and a circle's posts reach its members only. Friend payload v3 (416 bytes, 8 circle slots; v1/v2 still open, V13 widens the column); posts carry 8 shuffled key slots so every audience looks the same to the server. One-time migration per address book: My person → Close Friends + Family, Kids → Kids, Parents & siblings → Family, Close Friends members stay, Friends/Everyone → no circle; then a rotation. Composer defaults to the last audience (Only me before the first post) |
| 2026-10-27 | **UI identical on iOS and Android, X/Bluesky style**: bundled Inter font, own header/tab bar/dialogs/toggle/spinner instead of native ones; teal brand kept | Owner request; native headers, alerts and switches looked like stock Material on Android. Fonts ship in the app (no runtime download, no third-party requests) |
| 2026-10-25 | Only `secret-scan / gitleaks` should be a required check | Path-filtered CI workflows don't run on every PR |
| 2026-10-30 | **Compose is two steps**: write, then choose who can see it, with nothing pre-selected (the remembered last audience is no longer used). PLAN.md 2A updated | Owner decision: the audience must be a deliberate choice on every post |
| 2026-10-30 | **Login hardening**: passwords need 12+ characters, zxcvbn score 3+ and not in a leaked list (zxcvbn's ~49k + NCSC top 100k); 3 wrong passwords lock password login for 15 min, 1 h, then 24 h (escalating, not until recovery, so a handle can't be used to force someone through recovery); new sign-ins alert other devices; change-password screen | Owner request; lockout style chosen by owner |
| 2026-10-30 | **No remote push.** FCM removed (server sender, push-token endpoint and columns, CIRCLO_PUSH_TOKEN_KEY/CIRCLO_FCM_*); no APNs. Notifications tab lists requests, replies, likes and sign-ins (`GET /v1/activity`); opt-in background checks (expo-background-task) with a per-device counts-only check token (`GET /v1/activity/pending`) and local notifications | Owner decision: Apple and Google must not learn about users' activity; slower notifications accepted |
| 2026-10-31 | **iOS bundle ID `com.hellocirclo.app`** (Android stays `com.circlo.app`) | `com.circlo.app` was not available to register at Apple; the App Store Connect app uses `com.hellocirclo.app` |
| 2026-10-31 | **Root stack + drawer around the tabs only**; no docked "Post your reply" bar | On iOS the left-edge swipe opened the drawer instead of going back (every screen was a drawer screen). Replying starts only from the reply button |
| 2026-11-01 | **No end-to-end encryption** (owner): content over TLS, stored as sent, server enforces access; Rust core, OPAQUE, MLS, recovery phrases/passkeys, device linking and safety numbers removed | Simple sign-up and recovery (nothing to lose), and a web app |
| 2026-11-01 | **Accounts: name, username, email, password**; email verified with a 6-digit code (15 min, 5 guesses, hashed) before the account exists; login by username or email; reset by emailed code; Argon2id hashes | Owner request. Unverified signups don't hold a username or email and are deleted after a day |
| 2026-11-01 | **Sign-up asks no name** (username, email, password only); the name is optional, set or cleared in Edit profile (V19: `users.name` nullable). Others see the username until a name is set | Owner request: fewer fields at sign-up |
| 2026-11-01 | **Web app is a centred 600px column** with side borders (`components/app-frame.tsx`, `web:`-only classes) | Owner request: full browser width looked odd; phone apps unchanged |
| 2026-11-01 | **Letter avatars get a per-person colour**: user id hashed (FNV-1a) onto 10 colour pairs in `tokens.js` (`avatar`), light and dark, each 4.5:1+; the letter keeps the name's case. Computed in the app, not a DiceBear URL | Owner request. DiceBear's web API would receive every name/username and viewer IP; the id never changes, unlike the name |
| 2026-11-01 | Login lock (3 failures → 15 min / 1 h / 24 h) kept, now keyed by account and counting real failures; a password reset lifts it | The server now sees wrong passwords; reset by email replaces "the recovery phrase always works" |
| 2026-11-01 | Circle posts reach the circle's members **as they were when posted**; Everyone = current friends; unfriend/block removes access to everything | Keeps "moving someone closer doesn't open earlier posts" (2026-10-29); revocation is now possible, so it's done |
| 2026-11-01 | Invite links are `https://www.hellocirclo.com/i/<token>` (no key fingerprint); the website forwards browsers to the web app | Nothing to verify without keys |
| 2026-11-01 | Chats stored on the server with per-person read state; a sender can delete a message for everyone | Same chats on every device and on the web |
| 2026-11-01 | Web app = Expo static web export at app.hellocirclo.com; session refresh token in localStorage there | One codebase; accepted XSS risk documented in THREAT_MODEL.md |
| 2026-11-01 | Still invite-only (no username search) | "Rest of the flow stays the same"; search can be added later if wanted |
| 2026-11-01 | **Likes hidden** (owner): no like buttons, counts, "Liked by" lines, Likes tab or like notifications (`LIKES_ENABLED = false` in app/src/lib/features.ts). Server likes and app code kept intact | Vanity and a dopamine loop; if something matters, people reply |
| 2026-11-01 | **Calm daily notifications** (owner): replies, messages, requests and new friends are told once a day, only on days something happened, at about 6pm on the person's clock (users.digest_hour in UTC, set by the app on every launch; default 18:00 UTC), on one channel: push "You have a few new things waiting. Catch up when you're ready." if they have the phone app, otherwise an email "Your day on Circlo" naming the kinds waiting (never who, what or how many). Notifications off in the app or phone: nothing, not even an email. Account events are emailed straight away regardless: new sign-in, password changed or reset, another device signed out from the Devices list (its kind only; signing yourself out sends nothing). V24 renames email_digests to daily_digests | Calm, no dopamine pull, still lets people catch up; account safety can't wait |
| 2026-11-01 | **Permanent invite link** (owner): one link and QR code per person, the same until reset (V23). Opening it connects at once; the owner is told ("joined with your invite link", push or email) and the joiner sits in the owner's Everyone until the owner chooses circles. Replaces one-time invites in the app (the server still honours ones already sent, and older apps' redeem). Guards: at most 20 joins per link per day; someone the owner removed or declined can't come back through it, even after a reset (cleared if the owner opens theirs); blocks apply. The token is derived from a stored nonce with a key from CIRCLO_JWT_KEY, so it isn't stored; rotating that key changes everyone's link | Easier to share (bio, group chat) than one link per person, while removal and reset keep control with the owner |
| 2026-11-01 | **One channel per person for activity** (owner): signed in to the phone app → push only (even with the web signed in; a phone with notifications off still counts, no email); no app → one email gathering replies, messages and requests, 15 min after the first, with a link to the web app and one-click unsubscribe. Devices record their kind (`ios`/`android`/`web`, V22), which the owner confirmed isn't tracking: it's the minimum needed to pick a channel. Lapsed sessions (refresh token expired) are signed out hourly, and a push token Apple/Google call dead stops the phone counting as an app until it registers again | People without the app still hear about replies; people with it never get both |
| 2026-11-01 | **Circle posts follow the circle now** (owner; V25, replaces the 2026-10-29 and earlier 2026-11-01 snapshot rows): a circle post is seen by current friends who are in one of its circles now. Taking someone out of a circle closes its posts to them, earlier ones included; putting them back (or in for the first time) opens them. Deleting a circle leaves posts shared only with it to the author. The `post_audience` snapshot table is dropped | Posts belong to circles, as in the encrypted design where leaving a circle rotated its key; "who can see this" is always answered by the circle as it is now |
| 2026-11-03 | **New starter circles** (owner): new accounts start with 1 Family (starred), 2 Close Friends, 3 School, 4 Work, 5 Acquaintances (3 free slots of 8). Each owner can rename, delete or add circles; names are theirs alone. V26 moves existing accounts over without changing who sees what: an untouched Close Friends (1) and Family (2) swap places with their people and posts, Kids becomes School (its people stay), Acquaintances goes in the lowest free id; circles the owner renamed are left alone. Circle 1 keeps its star while named Family or Close Friends | Family is the circle most people fill first; School/Work/Acquaintances cover the usual rest |
| 2026-11-03 | **Settings and privacy, My Circles, Only me (my mind)** (owner): the side menu is Profile, My Circles, Settings and privacy. Settings and privacy is a list of links, X style, each to its own page: Devices (moved from the side menu), Your account (password, export, delete), Notifications, Privacy and safety (who can add you, device security, blocked people), About Circlo. Only me is shown as "Only me (my mind)": posts in it are private to you and nobody else can see them | One long settings page was hard to scan; "My" makes clear circles are the person's own |
| 2026-11-04 | **Security alerts pushed too** (owner): a new sign-in, a password changed or reset, and another device signed out from Devices are pushed at once to the account's phones with notifications on, as well as emailed; never the device that did it, and a phone being signed out still hears why. Fixed text only, no where-from or device detail beyond its kind. They can't be turned off, like the security emails | Email alone can be missed; an account takeover should reach the phone straight away |
| 2026-11-04 | **Everyone is explicit when connecting** (owner): everyone I connect with (invite link, QR, accepting a request) is in Everyone, shown as a ticked, locked first row in every circle picker, with more circles optional below ("Also add to"). Messages say where they are: "They’re in Everyone" or "Everyone, Family" | "None" read as if the person saw nothing; Everyone is the minimum |
| 2026-11-04 | **Android package `com.hellocirclo.app`** (owner), the same as the iOS bundle ID, before the first Play upload (the package can't change after it). Firebase's Android app uses it too. The Keychain/Keystore service name stays `com.circlo.app.keys` so stored sessions survive | One ID across Apple, Google and Firebase; the earlier google-services.json was registered for it |
| 2026-11-06 | **Replies stay in the circle they came from** (owner): on a post shared with several circles, a reply is seen by its writer, the post's author, and people who share one of the post's circles with the writer (circles as they are now); the post author's own replies reach the whole audience; Everyone posts are one conversation. Applies to thread lists, reply counts (feed, post, Preview as), a person's Replies tab, liking and reporting a reply (404 otherwise) and reply-like activity (`PostAccess.replyVisibleTo`, `ReplyCirclesIT`). Server-only, so it covers app builds already out. Still to come in an app version: a Reply button on a reply, so the author's answer stays in that person's circles | Seeing Maira's (Family) reply told Imran (Close Friends) who else the post went to, breaking "a post's audience is returned only to its owner" |
| 2026-11-06 | **Change who can see a post** (owner: core feature): ⋯ on my post → "Change who can see this" opens the compose audience picker on the current audience; `PUT /v1/posts/{id}/audience` (author only, 404 for anyone else) replaces it at once, so people added see it with its replies and people removed lose it, nobody told; open apps of both refresh (`ChangeAudienceIT`). The author's badge now names every circle (no "Family +2") | Before, fixing a wrong audience meant deleting the post and its replies |
| 2026-11-06 | **"· You"** after my name on my own posts and replies (timeline, thread, others' profiles; not my own profile or Preview as) | Owner request: tell my posts apart at a glance |
| 2026-11-07 | **Reply to a reply** (owner): a reply button on every reply in a thread opens the composer with that reply above "Replying to @them". The answer stays in the circle of the reply it answers, however deep it goes (`post_replies.parent_id` + `scope_author_id`, V27; `PostAccess.replyVisibleTo` checks the top reply's writer too), so the post author's answer to someone in Family never reaches Close Friends. "Replying to" names the writer only for people who can see that reply; deleting it keeps the answers, still in their circle. The reply's writer gets a "replied to your reply" notification (`/v1/activity?replies=all`, so 1.0 apps don't see an unknown kind) (`ReplyThreadsIT`) | Parked on 2026-11-06 until an app version could carry it |
| 2026-11-07 | **Circle screen and My People** (owner): a circle's people are X followers-list rows (photo, name, @handle, bio) that open the profile; adding or removing someone asks first, says what it means (earlier posts too), and a toast confirms; Done is the main button and Delete circle a quiet link at the bottom. My People shows the circles I put each person in (only I see it). `GET /v1/friends` now includes each friend's bio | Delete was the biggest button on a circle I'd just made; membership changes happened on one tap without saying what they do |
| 2026-11-07 | **Intro screens, Get started, Why Circlo** (owner): four swipeable intro screens (The anti-social network, Your people in circles, Invite only, Private by design) replace the welcome page; the last one has Create account and Log in. First launch starts at screen 1, later signed-out launches on screen 4; Skip jumps there; the "seen" flag stays on the device. An empty Home shows a Get started card (Invite someone, ticked once connected; Write your first post) instead of the old empty states. About Circlo has Why Circlo (hellocirclo.com/why) and Watch the intro again (`/intro`, Close or Done). Invite links opened while signed in go straight to "Add them to your circles", which says what they'll see | New users saw what Circlo is, not why or how |
| 2026-11-07 | **Chat is back** (owner; reverses 2026-11-01): `CHAT_ENABLED = true` brings back the Messages tab, one-to-one and group chats, and message pushes opening their chat. Report and block on every message (long press) as before; nothing changed on the server (`/v1/chats` was kept) | WhatsApp isn't a good enough place for it any more; Circlo's people should be able to talk in Circlo |
| 2026-11-07 | **"Ana accepted your request"** (owner): accepting a request records `friendships.accepted_at` (V28) and counts a new friend in the requester's daily note and background checks; Notifications shows "accepted your request" (opens their profile), sent only to apps asking for the newer kinds (`/v1/activity?replies=all`) (`AcceptedRequestIT`). The server logs at startup whether iPhone (APNs) and Android (FCM) push are on. Privacy Policy: Apple and Google also see security alert text | Before, an accepted request told nobody; a missing push credential was invisible |
| 2026-11-07 | **Daily note on two channels** (owner; changes 2026-11-01's "one channel per person"): the daily note goes as a push to phones with notifications on **and** as an email unless daily emails are off; neither replaces the other, and each stops only when the person turns it off. Security alerts were already on both. Settings copy, website FAQ, support and Privacy Policy updated (`NotifyChannelsIT`) | Push and email are separate ways to reach someone; and with push parked, phone users were getting nothing |
| 2026-11-07 | **A code by email at login** (owner: a second factor, not just username and password): apps from 1.1.0 send `emailCode: true`; the right password emails a 6-digit sign-in code and answers 202 with the address partly hidden and a one-time challenge; `/v1/auth/login/verify` with the code and challenge signs in (and only then the "New sign-in" alert); `/login/resend` works only for a live attempt. Codes: hash only, 15 minutes, 5 tries, tied to the attempt (V29). Apps already in the stores are unchanged (password only) until `CIRCLO_LOGIN_CODE_FOR_OLD_APPS=true`, which sends them the code through their existing "Check your email" screen (`LoginCodeIT`, `LoginCodeForOldAppsIT`) | A stolen password alone no longer opens an account; the server is deployed before store apps update, so old apps must keep working |
| 2026-11-07 | **Right-to-left text and Arabic-script fonts** (owner): posts, replies, messages and bios are drawn paragraph by paragraph in their own direction (first real letter, like `dir="auto"`), so Sindhi, Urdu, Persian and Arabic are right-aligned, and so are the compose, reply and message boxes while you type them. The language is told from its letters, once per text: Sindhi and Arabic in Noto Naskh Arabic, Urdu and Persian in Noto Nastaliq Urdu (taller line height). Latin, Greek and Cyrillic stay in Inter; Chinese, Japanese, Korean and the rest use the phone's fonts. Fonts are bundled from the `@expo-google-fonts` packages (OFL), so nothing is fetched from Google or any other site, on the phone or the web (`lib/script`, `ContentText`) | A Sindhi post was left-aligned in a generic Arabic font |
| 2026-11-07 | **One People tab: People, Circles, Invite** (owner): your people (requests, sent requests, people with their circles), your circles (Only me, Everyone, your circles, New circle; the My Circles list) and Invite (your QR code and link, then "Got an invite?" to scan or paste) in one tab. It opens on Invite while you have nobody yet. My Circles leaves the side menu (its screen stays for links); links to the old Got an invite? go to Invite | People and circles were in two places, and inviting is the first thing a new user needs |
| 2026-11-15 | **The phone's own fonts for every script Inter doesn't cover** (owner): Latin, Greek and Cyrillic stay in Inter; Urdu, Sindhi, Persian, Arabic, Hebrew, Hindi, Chinese, Japanese, Korean and the rest are drawn in the phone's or browser's own fonts (no font family set, weight kept). Right-to-left text stays right-aligned. The bundled Lateef, Noto Naskh Arabic and Noto Nastaliq Urdu are removed (replaces the 2026-11-07 and 11-08 font choices) | The system fonts know each script best and look native; a smaller app |
| 2026-11-18 | **Push as it happens** (owner, 1.1.1; un-parks push): messages ("New message", opens the chat), replies ("New reply", opens the reply), friend requests ("New friend request") and new friends ("Your friend request was accepted", "Someone joined with your invite link") are pushed to the recipient's phones at once, content-free, at most one a minute per chat, post or kind; never the actor's own phones, never from someone blocked, never to a phone with notifications off (`PushIT`). Security alerts are unchanged (push and email at once); the 6pm daily note stays as the once-a-day reminder. `POST /v1/push/test` sends a test to all my phones and answers per phone sent / unregistered / failed / notifications_off / provider_off, with whether APNs and FCM have credentials (10 an hour; DEV_SETUP "Testing push"). Push failures log the HTTP status and Apple's or Google's error code (never the token) | Real-time alerts matter for a social app; a test endpoint makes a missing credential or a broken build visible in seconds, locally and in production |
| 2026-11-18 | **Notification settings per kind, X-style; posts in the reminder** (owner): Settings → Notifications has this phone's push on/off, then "As it happens" (Messages, Replies, Friend requests and new friends), "Once a day" (Daily reminder), Email (Daily email) and Always on (Security alerts). The kinds are account settings for all my phones (`users.push_*`, V31), on until turned off; security alerts ignore them. The 6pm reminder also counts new posts I can see (`daily_digests.posts`, counted for each reader when the post is made): "Your circles shared something today." on days with only posts, the usual note otherwise; the email says "a new post from your circles" (`NotificationSettingsIT`) | People should keep what they want (e.g. messages without replies), and the reminder is there to bring them back to what their circles shared |
| 2026-11-19 | **Sessions stay put through lost refresh answers** (owner: "keep sessions sticky"): a refresh token presented again while the token that replaced it was never used is a retry (the app missed our answer: connection lost, app closed, server restarting), not a theft: the device gets a fresh pair and the unused token is voided. Reusing a token whose replacement was already used still signs out every device (`AuthFlowIT`). Sessions already survived restarts (stored in the database, signing key from the environment) and last 30 days from the last use | One lost answer used to sign someone out on every device |
| 2026-11-19 | **Settings → Display: colour mode and dark theme** (owner): Color mode System (default) / Light / Dark, and, unless Light, Dark theme Dim / Dark (default Dark), as segmented controls like Bluesky's Appearance; kept on the device. Dim is classic Twitter's navy (`#15202B` background, `#38444D` borders, `#8899A6` secondary text) with Circlo's sky accent. The two dark themes differ only in five neutrals, which Tailwind now reads as CSS variables (`--circlo-*-dark`, tokens.js `darkNeutrals`): set on `:root` / `:root.dim` for the web, and with NativeWind's `vars()` on the app's root view on phones (the one non-animation `style` prop, as variables can't be set with classes) | One switch for everyone who wants the old Twitter look, without touching 340 component classes |
| 2026-11-20 | **People in the same circle see each other** (owner; V32): on a friend's profile I see the others in their circles that I'm in too, as one list sorted by name ("You may know Imran, Zulfi and 2 others through Zaheer", opening `/mates/<id>`), never which circle, and can send any of them a request (they land in my Everyone). Each circle has a switch "People in this circle can see each other" (circle screen; asks first both ways, saying what it does, then a toast): on for Family and Close Friends, including existing circles still named so; off for every other circle and for new circles. Each person has "Show me to others in the same circles" in Privacy and safety, on by default; off hides them from every list and stops requests through it. Only the owner's accepted friends are listed, blocks hide people from each other, and "See what they can see" lists who each friend sees (without how they're connected to each other). `/v1/users/{id}/circle-mates`, `/v1/me/preview/{id}/circle-mates`, `PUT /v1/circles/{id}/members-visible`, `PUT /v1/me/privacy` (`CircleMatesIT`, `CircleMatesMigrationIT`, `circle-mates.test.tsx`). Still no search; email/username add and introductions not wanted for now. CLAUDE.md, THREAT_MODEL (accepted risk 5: circles can be guessed from the lists), PRIVACY.md updated | New users didn't know who else was on Circlo and the only way in was someone's link; the owner's circles already say who belongs together ("my Family circle is a circle for them too") |
| 2026-11-20 | **People you may know on Home** (owner; no push): a card listing, per friend, the people in their switched-on circles I'm not connected with yet ("You may know Imran and Zulfi through Zaheer"), each opening that friend's list; up to three friends. Closing it is remembered on the device until someone new appears (`/v1/me/people-you-may-know`, `PeopleYouMayKnowIT`) | People only found circle mates by visiting a profile |
| 2026-11-20 | **Invite link previews** (owner): www.hellocirclo.com/i/<token> is now a page (circlo-web `api/invite.ts`, a Vercel function) with preview tags: "Zaheer invited you to Circlo" and a 1200×630 picture of the inviter's photo, name and the wordmark (`api/invite-card.ts`, satori + resvg; non-Latin names go only in the title, which the chat app draws). People are sent on to app.hellocirclo.com/i/<token>. The API gives the name and photo signed out (`GET /v1/invites/{token}/card`, `InviteCardIT`); noindex, cached 5 minutes. Set `CIRCLO_API_BASE` on Vercel if the API isn't api.hellocirclo.com | Most growth comes from shared links; a bare URL said nothing about who sent it |
| 2026-11-20 | **Growth page for admins** (owner): Settings → Growth, shown when `/v1/me` says `admin` (email in `CIRCLO_ADMIN_EMAILS`): totals, the last 7 days against the 7 before, and each of the last 30 UTC days (sign-ups, invite joins, connections, posts, replies). Counted from existing rows, so nothing new is stored and deleted accounts or posts drop out of past days (`GrowthIT`) | To tell whether a change helped, without tracking anyone |
| 2026-11-20 | **Profile without a banner; photo opens full screen; chat times; replies note** (owner): the empty banner strip is gone (there was no way to set one) and the profile photo leads, a size larger; tapping it opens the photo viewer. Chat bubbles show the time under the last message of each run (one person, within 5 minutes, same day). Picking several circles in compose or Change audience says "Each circle sees only its own replies" | A banner nobody could fill looked unfinished; people expect to see a photo bigger and a message's time; reply scoping was invisible to authors |
| 2026-11-20 | **Reply to one message in a chat** (owner, for 1.1.2; two people asked): Reply in a message's menu ("…" or long-press), or on phones a swipe to the right as in WhatsApp (a reply arrow fades in and the phone ticks at the reply point; `components/swipe-to-reply`, expo-haptics, new in 1.1.2's native build), shows "Replying to Bo" with its first line above the composer (✕ to stop). The reply carries a quote of it, which the server builds when it's read: sender and first 140 characters, or Photo/Video; "Message unavailable" once it's deleted or from someone I blocked. Tapping a quote scrolls to that message and highlights it. Only a message in the same chat can be replied to (`invalid_reply`). V33 adds `chat_messages.reply_to`, no foreign key (`ChatReplyIT`). Older apps ignore the quote and show the reply as a plain message | Asked for by people using chats |
| 2026-11-20 | **Photos in chats** (owner): the chat header now shows the person's photo and name (the shared header was dropping a screen's own `headerTitle`, so only the name showed, on every platform), and their photo sits beside the last message of each of their runs, opening their profile (X style) | Photos showed in the chat list but not in the chat |
| 2026-11-20 | **Starter circles keep their names** (owner): Family, Close Friends, School, Work and Acquaintances can't be renamed, and no circle can be renamed to one of those names (`fixed_circle_name`); the circle's screen says so in place of the name field. Circles people make stay renamable. Matched by name, so a starter someone already renamed stays theirs to name (`SocialFlowIT`) | Keep the starter circles the same for everyone |
| 2026-11-20 | **Paste a copied image into a post or chat** (owner; no new permissions): web app, Ctrl/Cmd+V while composing a post or in a chat (`lib/paste.web.ts`, the page's paste event). Phones: a Paste button beside the photo button while the clipboard holds an image (`components/paste-image`): on iPhone Apple's own Paste button (UIPasteControl via expo-clipboard's ClipboardPasteButton, so no "Allow Paste?" prompt), on Android ours (no permission; Android 13+ shows its own "pasted" note). Only whether there's an image is checked beforehand; the image is read only on a tap or paste. Pasted images go through the same pipeline as picked ones (re-encoded, metadata removed). In a post they join the photos (up to 4, not beside a video); in a chat they wait above the message box with any picked ones (next row). Replies stay text-only | A screenshot couldn't be pasted, only picked from the library |
| 2026-11-20 | **Chat: photos wait above the message box** (owner): picked or pasted photos (up to 4) or a video now wait in a strip above the composer, each with ✕, and go with whatever is typed as one message when Send is pressed ("Add a message" placeholder); nothing is sent the moment it's picked or pasted any more. Leaving the chat throws away what wasn't sent | Pasting sent a photo straight away, with no way to add words |
| 2026-11-20 | **Filter my profile by circle** (owner): on my own profile, chips under Posts and Media (All, Only me, Everyone, then each of my circles) show only the posts I shared with that audience; a post sent to several circles shows under each. The server filters (`audience` on `GET /v1/users/{id}/posts`: `onlyMe`, `everyone` or a circle id), so paging works, and refuses it on anyone else's posts | Quick way to find what I shared with one circle |
| 2026-11-27 | **Version 2.0 starts: Feeds, Todos, Logged, one at a time** (owner). Every server change stays additive so 1.x apps keep working (PLAN.md "Version 2.0") | 1.x apps can't be made to upgrade and the server ships first |
| 2026-11-27 | **Reading** (owner, 2.0 feature 1; branch `reading`): follow web feeds (RSS/Atom) from the drawer (Profile · Reading · Settings), with a quiet dot when something new arrived, no pushes or counts. The server fetches each feed once for all followers every 30 min (ROME + jsoup, conditional requests, back-off to 12 h), finds the feed behind a plain site address, keeps titles, plain-text summaries and links minus tracking parameters for 60 days; articles open on their own site in the in-app browser (expo-web-browser). Only public http(s) addresses are fetched, each redirect re-checked (`UrlGuard`; DNS rebinding accepted, firewall rule in HARDENING.md). What I follow is only mine, in my export, gone with my account. OPML import/export (expo-document-picker, expo-sharing; download on web). Send in a chat sends the link to one of my chats. V34; `/v1/reading/*` (`ReadingIT`, `UrlGuardTest`, `FeedParserTest`, `reading.test.tsx`). Add a source is a page, not a bottom sheet, so the keyboard never covers the field | Owner chose links out over a built-in reader view: simpler, and the publisher only sees someone who opens an article. New native modules, so it needs a new app build |
| 2026-11-27 | **Reading is called Feeds** (owner): YouTube channels and podcasts are followed too, and the people who use it know the word. Drawer, titles and copy say Feeds, the web app's path is `/feeds`, the icon is RSS; code, tables and `/v1/reading/*` keep `reading`, because `/v1/feed` and `feed-store` already mean the Home timeline. Feeds up to 25 MB (The Daily's is 20 MB), big ones parsed one at a time; YouTube descriptions from `media:description` | Clear to prosumers, and not just reading |
| 2026-11-27 | **Read articles in Circlo, images through Circlo** (owner: "what we promise and what we should try to keep"). The server keeps each item's fullest text (content:encoded, Atom content, description, YouTube's media:description) as blocks (`FeedContent`, V35 `reading_articles.content`/`has_content`, refetched in full once). Tapping an article with clearly more than its summary or with pictures opens `/feeds/<id>` (source, title, the text with bold/italic/links/lists/quotes/code/images, right-to-left per paragraph, then "Read on <site> ↗" / "Watch on YouTube"); headline-only ones still open on the site. Images: signed, expiring `/v1/reading/image` links (`ReadingImages`, HMAC from CIRCLO_JWT_KEY), fetched with the feed guards, image types only, cached an hour (`ReadingImageController`). Also: a site that refuses its page (Dense Discovery answers 403) still gets its feed found at /feed, /rss, ... in the page's folder and at the root | Dense Discovery's feed carries the whole essay but only a one-line description; publishers shouldn't learn who reads |
| 2026-11-27 | **Feeds show each source's logo** (owner: "instead of Dense Discovery's logo the app shows D"). `SourceIcons` (V36 `reading_sources.icon_url`/`icon_checked_at`): the feed's own image (Atom icon/logo, RSS image, iTunes cover), else the site page's apple-touch-icon / largest icon (no SVG; YouTube: the channel picture at 176 px), else /favicon.ico, each fetched to check it's an image. Looked for just after the first follow, then at most weekly on a full fetch; V36 refetches every feed so logos appear at once. API adds `icon` (sources, find) and `sourceIcon` (articles) as signed `/v1/reading/image` links; ICO is now served too. The app's tile shows it on white and falls back to the initial | Same no-tracking promise as article images: the site sees only Circlo |
| 2026-11-27 | **Feeds keep everything a feed carries** (owner: "load the full feed"; Jason Fried's HEY World feed, last post 28 August, showed nothing). No age cut-off when storing; the hourly sweep lets articles older than 60 days go only beyond each source's newest 100 (`ReadingStore.KEEP_NEWEST`). V37 rereads every feed in full once | Publishers cap their feeds and Circlo reads at most 100 items, so storage stays bounded; a quiet blog looked broken |
| 2026-11-27 | **Podcasts play in Circlo** (owner: option 1, "play from the podcast's own server"). Server: `FeedParser` reads each item's first audio enclosure (type audio/*, or an audio file name), itunes:duration (h:m:s or seconds) and itunes:image; V38 `reading_articles.audio_url/audio_type/duration_seconds/image_url` (every feed reread once); articles carry `audio {url, type, durationSeconds}` and `image` (signed). An episode always opens in Circlo. App: `lib/podcast-player` (one expo-audio player; doNotMix + background playback + lock-screen controls; positions of the last 30 episodes kept on the device, cleared at sign-out), `EpisodePlayer` on `/feeds/<id>` (artwork, position bar, −15/+30 s, speed, "Plays from the podcast's own server."), `MiniPlayer` at the bottom of Feeds, lengths on rows. expo-audio is a new native module: a fresh dev build is needed; Jest maps it to `jest.expo-audio-stub.js` | Creators' download counts depend on listeners' own addresses; streaming through Circlo would cost bandwidth and count everyone as one listener |
| 2026-11-27 | **YouTube thumbnails** (owner: option 1 of three; Shorts filtering and in-app playback wait). `FeedParser.itemImage`: itunes:image, else the largest media:thumbnail (on the item or in media:group), else a media:content image; V39 rereads feeds. Video rows (YouTube) show the thumbnail 16:9 with a play mark (`VideoThumbnail`), and a video's screen shows it as a link to YouTube; other items' pictures are kept but not shown in rows yet | Video rows looked like text articles |
| 2026-11-27 | **JSON Feed** (owner: add it; other source types later). `JsonFeed` reads versions 1 and 1.1 (Jackson tree, a body starting with "{"), into the same items as RSS/Atom through the shared `FeedParser.item` (one place for summary, content blocks, sane dates, audio and has-content); plain-text titles, summaries and content_text are escaped, never read as HTML. `feedLinks` finds `application/feed+json` (and `application/json`) alternates. Checked: jsonfeed.org, Daring Fireball's JSON feed | Some blogs and micro.blog offer JSON Feed |
| 2026-11-27 | **Feeds filters: a source picker and an Unread toggle** (owner: "All should be a filter ... unread should still be there as a toggle"). The chip row (All · Unread · each source) became `FilterBar`: "All feeds ▾" opens `SourcePicker` (All feeds, then each source with its logo, unread count and a check on the one shown; scrolls, for up to 200 sources) and an Unread switch; `ReadingFilter` is now `{ sourceId, unread }`, so "Veritasium, unread only" works (the API already took both). App only | One chip per source didn't scale and Unread couldn't combine with a source |
| 2026-11-27 | **Todos (2.0, feature 2)** (owner: personal only; Things' calm with Todoist's quick add; lists with General first; notes; Today / Upcoming / No date views instead of a filter menu; my order in a list; folded Completed; daily/weekly/monthly repeats; no times, reminders, subtasks, priorities, tags, search or widgets yet). Server `todos` package, V40 `todo_lists` (General unique per person via a persistent `general_of` column) and `todos` (calendar `due_date`, `repeat_rule`, `repeat_day` so monthly repeats keep the 31st, `position`, `completed_at`); the app sends its today when ticking; completed swept after 30 days (`TodosSweep`); export and account deletion. App: `/todos` (view picker, `TodoRow` with a check and light haptic that slides away after 1 s unless tapped again, quick add parsing dates in words in `lib/todos.parseQuickAdd` with a chip to keep the words, drag to reorder with react-native-reorderable-list, JS-only), `/todos/[id]` (saves itself 600 ms after a change; dates by shortcut or in words; notes with tappable links), store `lib/todos-store` (changes show at once and roll back on error), drawer item after Feeds | Owner's plan, 2026-11-27 |
| 2026-11-28 | **Feeds: no DNS rebinding** (CodeQL java/ssrf alerts on PR #77). Fetching a user-given address is the feature, so the alert can't go away by itself; what it pointed at was real: the JDK client looked hosts up again after `UrlGuard`'s check. `FeedHttp` now uses Apache HttpClient 5 (Boot-managed) with `PublicOnlyDns`, so connections go only to the checked, public addresses; no proxy, cookies, retries or automatic redirects; anything not read to the end is aborted. Threat model risk 10 closed. Redirects now have a test (a first version broke them) | Close the gap; dismiss the two alerts as won't-fix with the reason |
| 2026-11-28 | **Todos: All plus Today / Upcoming / No date / Completed** (owner: "by default the view should be All ... Today, Upcoming, No date and Completed under All or a selected list"). `TodoFilter = { listId, when }` replaces the single view: "All ▾" picks all lists or one (`ListPicker`), and one of the `TodoFilterBar` chips narrows it (tap again to clear). All with no chip groups open to-dos by list; one list with no chip keeps my order and drag. Completed replaces the folded section and works for All too (new `GET /v1/todos/completed`, additive). Quick add goes to the list shown (General under All) and says where it went when that's not on screen | Same pattern as Feeds' picker and Unread toggle |
| 2026-11-28 | **Todos: no dates from words** (owner: "remove the description due date concept like monday next ... confusing"). `parseQuickAdd`/`parseDateWords` and their chip are gone; quick add is a title plus a calendar button (`DateShortcuts` Today / Tomorrow / Next week / No date and a JS month `Calendar`, Monday first, today ringed), the date shown as a chip that can be tapped off; a to-do's screen has the same shortcuts and calendar instead of the typed-date field. Repeats are set on the to-do's screen. No native module | Typed dates didn't work reliably enough and confused |
| 2026-11-28 | **Todos like pen and paper** (owner: "I don't like the idea of repeats and the due date ... just todos and notes ... notes like comments with the timestamp when they were added"). V41 adds `todo_notes` (body, created_at), moves existing notes into it (dated when their to-do was made) and drops `todos.notes/due_date/repeat_rule/repeat_day`; `Repeat` is gone. API: a to-do is `{title, listId, noteCount, completedAt}`; `/v1/todos/{id}/notes` GET/POST and DELETE `.../notes/{noteId}`; complete takes no body. App: list picker (All or one) and a Completed toggle; a to-do's screen has its title, list and the notes log (oldest first, full timestamps, links tappable, long-press to delete) with a field at the bottom. The calendar, date chips and Today/Upcoming/No date went with the dates | Simpler; the dates confused |
| 2026-11-28 | **Todos: order everywhere, swipe to delete, tick on the to-do** (owner: ordering was gone since All is the default; no way to delete from the list; no way to complete from a to-do's screen). All is one reorderable list (`allItems`: every list's heading, empty ones too, then its to-dos); a drop under another heading moves the to-do there (`dropInAll`, then save + reorder). Rows get a ≡ handle (hold to drag) and swipe left for Delete (`ReanimatedSwipeable`, already in gesture-handler); deleting one with notes asks first. A to-do's screen has a box by its title: tick, a light haptic, then back to the list | Owner feedback |
| 2026-11-28 | **Todos: moving and deleting said they failed** (owner: "when moving I get an error"). Reorder and the deletes (to-do, note, list) are answered 204 No Content, and `lib/todos` passed them to `ok()`, which needs a body, so the app showed "Couldn't move it" and undid what the server had done. They now go through `done()` (as Feeds' `setRead` does); `todos-api.test.ts` runs them against 204s (the screen tests had replaced these calls, so they missed it). Also: the drag handle is gone (a long press moves), and the notes mark sits on the title's line | Owner feedback |
| 2026-11-28 | **Security pass on Feeds and Todos; version 1.2.0** (owner: check before release). Sound already: feed HTML never rendered (converted to blocks; scripts, frames, forms and pixels dropped; links http(s) only), no XML entities, SSRF guarded on every hop and at connect (no DNS rebinding), signed and expiring image links (timing-safe, no SVG, nosniff, CSP), Todos and articles only for their owner/followers (404), nothing logged. Fixed: no request-body cap anywhere (`BodySizeFilter`, 2 MB, also on signed-out endpoints); Todos writes unlimited (300/hour, notes 20,000 in all); OPML import unlimited (10/hour). App version 1.1.2 → 1.2.0 (owner; the original 2.0 waits for Logged; storage plans, once meant for 1.2.0, come later) | Before the 1.2.0 build |
| 2026-11-28 | **People: a personal CRM** (owner: "for people on Circlo and not on Circlo", towards a $5-9 a month plan with Todos and Feeds; replaces the Logged placeholder). Name: owner suggested Connections, but "connect" already means a Circlo friendship; then "use People there": it lives in the People tab's People section, which already listed connections. Owner: connections listed automatically; birthdays/dates, a catch-up rhythm and a dated log; no phone/email/address for now. Server: V42 (`contacts`, `contact_dates`, `contact_notes`), `ContactsController` (`/v1/contacts`, notes, link), `ContactLinks` (unfriend, decline, block and account deletion drop links and let empty entries go), export `people`; `ContactsIT` (7). App: `lib/people` (API, Coming up, row lines, dates and ages, reminders), `lib/people-store`, `PeopleList` in the People tab, `/people/[id]`, a Your notes card on a friend's profile, local reminders (`lib/people-reminders`, a switch in Settings → Notifications), sign-out cancels them; `Sheet`/`ChoiceChips` moved to `components/sheet`. Tests: `people-logic`, `people`, `people-reminders` | Reminders on the phone keep times and time zones off the server |
| 2026-11-28 | **The CRM is the Rolodex, its own page** (owner: "I wanted something on the sidebar like a separate feature rather than the People tab, because the People tab is all about circles and invites"; "use the feature name Rolodex ... we are using it as a noun for a feature only"). Flagged: Rolodex is a registered trademark (Newell Brands); the name is one constant (`ROLODEX`) so it can change in one place. People tab back as it was; side menu Profile · Feeds · Todos · Rolodex · Settings; `/rolodex` (Coming up, everyone, Add) and `/rolodex/[id]`; a friend's profile shows "In your Rolodex"; reminders open `/rolodex/<id>`; export key `rolodex`. V42 left as first applied (its comment was edited once and broke the owner's dev DB checksum; reverted) | Owner's call on the name |
| 2026-11-29 | **Anonymous usage counts in NeatStats** (owner: "see how much of the app is being used"; apps stay without analytics). The server counts a short list of successful actions (`usage.UsageActions`: account created/signed in/deleted, app opened, posts, replies, likes, messages, invites, requests, connections, circles, profile, Rolodex, Todos, Feeds, reports, blocks) and sends each to NeatStats once a minute as `/<ios|android|web|unknown>/<area>/<action>` plus a time and, for signed-in actions, a fixed user agent per platform so NeatStats' Platforms chart splits iOS / Android / web too (`UsageCounter.USER_AGENTS`; owner chose fixed over the browser's real one, and the platform in both path and user agent); account actions carry no platform. Nothing else: no ids, IP, user agent or content. Off unless `CIRCLO_NEATSTATS_KEY` and `CIRCLO_NEATSTATS_SITE` are set; tests force it off and `UsageCountsIT` uses a fake NeatStats. The website (circlo-web) counts page views with NeatStats' script, and its Privacy Policy says both | Usage numbers without tracking anyone: counts of actions, not people (no daily actives: that would need remembering who). Reads and polling aren't counted because the app polls them |
| 2026-11-30 | **Shelf** (owner: like Logged, but Circlo's own: "add items by going to my shelf and also through posts", conversation private to circles; Explore later). A Shelf item is talked about through a post, so the post's audience decides who sees it and its replies are the conversation. Server: V43 `shelf_items` (mine) and `post_shelf` (what a post is about, as posted); `ShelfCatalogs` searches Open Library, TMDB, MusicBrainz and IGDB from the server (cached a day, shared; covers through the signed image links); `ShelfItems`/`ShelfController` (`/v1/shelf/search`, `/v1/shelf`, `/v1/users/{id}/shelf`); others see my Shelf only through posts they may see (`PostAccess.VISIBLE`), newest post's state, removed items gone; `POST /v1/posts` takes `shelf`; apps send `X-Circlo-Features: shelf`, older ones get the line in the text ("Reading: Title, Author"); activity shows the title for a text-less post; export `shelf`; usage `shelf/added`. `ShelfIT` (7), `ShelfCatalogsTest` (6). App: `lib/shelf`, `components/shelf-ui`, `components/shelf-picker`, `/shelf` (side menu after Profile), compose's Shelf button and card, post cards, the profile Shelf tab. Tests `shelf-logic`, `shelf`, compose. Also `SafetyFlowIT.afterDeletingNoRowAnywhereStillPointsAtTheAccount` (owner asked whether deletion and export work for Google Play) | Free while Circlo earns nothing: TMDB, IGDB and MusicBrainz are free for non-commercial use only (PLAN.md Shelf) |
| 2026-12-01 | **Shelf seen by connections; covers first** (owner: "all my connections can see them with an ability to keep some items private"; "use the covers as the main thing"; profiles get the kind filters too). V45 `shelf_items.only_me` (default false: existing items become visible to connections; an item first added by a post for Only me starts Only me). `GET /v1/users/{id}/shelf` for a connection: every item not Only me, each with the newest post about it the viewer may see; strangers and unfriended people nothing. `PATCH /v1/shelf/{id}` takes `state` and/or `onlyMe`. App: `ShelfGrid`/`ShelfTile` (three across, posters 2:3, albums and songs square, a lock on Only me), the Only me switch when adding and in an item's sheet, the kind chips on the profile Shelf tab; `ChoiceChips` moved to `components/choice-chips` so post cards don't load the sheet. Privacy Policy (website) updated | Replaces 2026-11-30's "others see an item only through a post" |
| 2026-12-01 | **Animated GIFs stay animated** (owner: a GIF posted from the web showed as a still). Photos were re-encoded as JPEG to strip metadata, which keeps only the first frame. Now a GIF is uploaded as it is, minus comments and application data other than the loop setting (`stripGifMetadata`, byte-level, tested), with a first-frame JPEG thumbnail; up to 25 MB. Server accepts `image/gif`. Pickers ask iOS for the original (`preferredAssetRepresentationMode: Current`); Android keeps GIFs at quality 1 without editing | Older apps show the uploaded GIF animated too (expo-image) |
| 2026-12-01 | **Things on the Shelf** (owner: "a list for things I want or own… a car, a camera… inside Shelf… Wikidata to search for the images"; the third word "for stuff sold or thrown out or stopped working"). Kind `thing`, said Want / Have / Had (owner left the third word open; Had chosen, one word in `lib/shelf` and `ShelfItems.WORDS`). V46 adds `thing` and `cover_credit`. `ShelfCatalogs` searches Wikidata (`wbsearchentities`), reads each item's image (P18) and each Commons photo's artist and licence, giving "Photo: name, licence (Wikimedia Commons)", shown beside the photo on post cards, the add sheet and the item's sheet. Store APIs looked at and not used: Amazon (affiliate-only, sales minimums), eBay (contracts), IKEA (no official API) | Commons licences (CC BY-SA and the like) ask for credit |
| 2026-12-01 | **Apps are never sent a Shelf kind they don't know; Things hidden for now** (owner: the iPhone app crashed visiting the Shelf; then "build the things feature but for now hide the things tab… also hide anything users may have added… temporary"). An iPhone build from before Things crashed on a Thing (no words for the kind). The server now sends Things only to apps that announce `things` in X-Circlo-Features; older apps get the text line for posts and no Things in Shelf lists. The app never fails on an unknown kind. `THINGS_ENABLED = false` hides Thing in the picker and filters and drops `things` from the header, so the server holds every Thing back | Turning Things on is one line, once the server with Things is deployed |
| 2026-12-01 | **My own photo for Shelf items without a cover** (owner: "when I'm adding a thing or a book… which is not returned in the search… give me the ability to optionally upload a photo in both add and edit"). V47 `shelf_items.photo_key` and `post_shelf.photo_key`. Add by name has "Add a photo (optional)"; the item's sheet has Add a photo / Change photo / Remove photo (only without a catalogue cover, else `has_cover`). Uploaded with `uploadAvatar` (1024 px JPEG, metadata removed); covers from it are signed bucket links. `MediaSweeper` keeps a file while any item or post uses it. Copying a connection's item brings their photo | A post keeps the photo it was posted with |
| 2026-12-01 | **Shelf states in each kind's words, plus Dropped** (owner: "Want to Read, Reading, Read and new one Dropped… Watchlist, Watching, Watched, Dropped… Backlog, Playing, Played… Want to listen, listening, listened… Songs are just songs which are assumed you have heard them… filter… like Want to read, reading"). V48 adds `dropped` to both state enums and moves every song to `finished`; the server keeps songs `finished` and refuses Dropped for things. A second chip row (All + the kind's states) on my Shelf and on profiles. Feature `dropped` in X-Circlo-Features: older apps never get a Dropped item, and get a post about one as text | Songs have no state chips |
| 2026-12-01 | **Voice messages in chats** (owner: "add the recorded messages feature in chat now… also add app page to explain that app is going to request for permissions and when user clicks ok then ask for permissions… same as we do for the push notification permissions"). Server: V49 `attachments.type` adds `audio`, `preview_key` NULL-able; uploads take `audio/mp4` up to 10 MB; a voice message is one audio attachment (1 s to 5 min, no preview, no text), chats only (`invalid_voice_message`, `invalid_duration`, `wrong_media_type` on posts); every chat endpoint takes `?voice=1`, and without it older apps get "Voice message. Update Circlo to play it." and no attachment; `/v1/me/storage` adds `voiceBytes`/`voiceMessages`; `VoiceMessagesIT`. App: on an empty composer send is a microphone (where the device records `audio/mp4`: phones, Chrome and Safari); tap to record (red dot, timer, level meter, bin, send; stops at 5 min; under 1 s isn't sent); AAC mono 48 kbit/s, metadata boxes wiped, then uploaded; bubble with play/pause, tap-or-drag seek, time left, 1×/1.5×/2×; one thing plays at a time (`lib/audio-focus`: podcast, voice message, recording). Microphone: Circlo's own page `/enable-microphone` first, the system popup only after "Allow microphone"; turned off → alert with Open Settings. Config: every plugin gets the same microphone sentence (image-picker's `false` blocked Android's RECORD_AUDIO for all), expo-audio `recordAudioAndroid: true`; web `Permissions-Policy: microphone=(self)` | Native change: new dev and store builds; App Store / Play labels gain Audio data |
| 2026-12-01 | **Shelf items for one circle** (owner: "visibility on an item in a shelf as well so i can show to specific circles only… including only me", one circle only). V50 `shelf_items.circle_id`; `audience` {everyone, circle, onlyMe} on add, change and my items (owner only); viewers checked against the circle as it is now (`IN_CIRCLE`, also for copying); deleting the circle makes its items Only me; a new item from a post to one circle goes to that circle, to several circles Only me. App: "Who sees it" chips (Everyone, my circles, Only me) with who and how many, on the add, item and add-from-their-Shelf sheets; a people badge on circle items. Older apps' `onlyMe` still works | Circles as now, not as when added |
| 2026-12-01 | **Calls, stage 1: voice and video calls that ring while Circlo is open** (owner: "audio calling with ringing like whatsapp… then video calling including turning off the camera… very good low latency and does not add capacity and performance requirements on my existing vps… without docker… hide the group chat icon from chat and include call icon there… on profiles"). Replaces the LiveKit plan: **peer-to-peer WebRTC** (react-native-webrtc 155 + @config-plugins/react-native-webrtc; the browser's own on the web), signalling through the API and the live long-poll, **coturn** via apt for STUN and the occasional relay (docs/ops/coturn.md). Server `calls` (in memory; V51 `chat_messages.call_outcome/call_seconds/call_video`; TURN REST credentials; 45 s ringing, 40 s heartbeat loss, 4 h max; `CallsIT`). App: `lib/calls`, the call screen (mute, speaker via react-native-incall-manager, camera on/off, switch camera, end), an incoming-call screen over the app with the phone's ringtone, a bar back to the call, call rows with call back, Voice/Video call in a 1:1 chat's header (people icon only in groups) and on profiles, `/enable-camera` like `/enable-microphone` | Stage 2 (CallKit/Telecom ringing when closed) next; needs coturn set up and a new native build |
| 2026-12-01 | **Icons: Phosphor instead of Lucide** (owner: "Phosphor regular everywhere, fill for selected and active states, and duotone for empty states", after a side-by-side of five free sets). `components/ui/icon.tsx` keeps every icon name; each maps to one Phosphor icon imported on its own (`phosphor-react-native/src/icons/<Name>`, so only the ~90 used are bundled). Names without "-outline" (selected tabs, liked heart, play, checked boxes, End call) use the fill weight; `EmptyState` uses duotone; the call screen's active buttons fill. lucide-react-native removed. MIT | JS only: no new native build needed for it |
| 2026-12-02 | **Calls, stage 2: ringing with Circlo closed, and calls that keep going in the background** (owner: "the next persons phone does not ring… both users have to have the app open"; "when the app is in the background in the middle of a call the call kind of stops"; then "show the name of the user who is calling… its fine to show the names even google and apple would see"). `expo-callkit-telecom`: CallKit + PushKit on iPhones, Core-Telecom on Android (its incoming-call screen, full-screen on a locked phone). Server: V52 `devices.call_token_enc/call_service` (a PushKit token on iPhones, the FCM token on Android; apart from the activity push token, so calls ring with notifications off), `PUT/DELETE /v1/devices/current/call-token`, `CallRinger` sends `incomingCall` (call id as event id, caller's id and **name**, chat id; no photo) as a VoIP push / high-priority data message held 45 s, and `callEnded` to the callee's Android phones when it stops ringing (answeredElsewhere / declinedElsewhere except the phone that did it, remoteEnded, unanswered; iPhones learn it in the app the push woke). A connected call now ends after 90 s without a heartbeat (was 40 s): a phone's timers may be held back in the background. App: `lib/system-calls` (+ `.web`), every call on a phone is a phone call (rings on the phone's own screen, not Circlo's overlay; the phone's answer, decline, mute and end buttons work; answering on a locked phone uses only permissions already granted), `call-audio` leaves the sound session to the phone then. Builds without the native module ring in the app as before. Config: expo-video's `supportsBackgroundPlayback` false had been removing iOS's `audio` background mode (podcasts and calls); now true. `CallsIT` (2 new), `calls.test.ts` (7 new) | Owner tasks in Waiting on owner 12 |
| 2026-12-02 | **Links in my own chat bubbles were invisible** (owner, with a screenshot: the link colour was the bubble's). `ContentText` takes `linkClassName`; links are underlined, and in my bubbles they're bold in the bubble's text colour | |
| 2026-12-02 | **Pushes say who** (owner: "show the name of the user who is calling… its fine to show the names even google and apple would see the push notification names… do the same for other push notifications as well"). `Notifier`: "Ana sent you a message", "Ana sent a message in Picnic" (a group's name, which all its people see; "in a group" without one), "Ana replied to you", "Ana sent you a friend request", "Ana accepted your friend request", "Ana joined with your invite link". A name is the person's display name, or their username without one. Still never what anyone wrote, no counts, and no photo. `PushIT` (1 new) | Server only; older apps show the new texts |
| 2026-12-02 | **Notifications I've caught up on leave the phone** (owner: "when i click on notification i go and see all the new updates… but the phone notifications still are there"). `lib/delivered` (`clearDelivered`, matcher `push-route.coveredBy`): opening a chat takes away its message notifications (all of them once no chat has anything unread), a post's thread the replies to it, the Notifications tab replies, requests, new friends and the daily note; security alerts and Rolodex reminders stay. Only on that phone. Background-check notes now carry `type: activity` | |
| 2026-12-02 | **Chats open on the latest messages; placeholders and errors instead of empty screens** (owner: "Chat loads all messages… messages load and then ui scrolls down… there is no loading indicator or skeleton… at times the chat is empty maybe server didnt respond… this at times happens in replies to posts too"). A chat is an inverted list: it opens on the newest message with nothing scrolling into place, starts with the latest 50 (`messaging.PAGE`) and loads 50 older each time I scroll back (`loadOlder`, existing `before` paging; "Couldn’t load earlier messages" with Try again). Back after a long gap (200+ new) it starts again from the latest page rather than leaving a hole; a chat I'd only sent into from elsewhere now loads its history too (`refreshed`). Pulsing placeholders (`ui/skeleton`, still with Reduce Motion) until the server answers, in the chat, the replies under a post and the Messages inbox; a failed load says so with Try again (`load-failed`), and "Say hello", "No replies yet" and "No messages" show only when the server said so. A chat not in my inbox says "Chat not available" instead of a spinner forever. Reading further back, a new message doesn't move what I'm reading. `chat-loading.test.tsx`, `thread-loading.test.tsx` | App only |
| 2026-12-02 | **Shelf: age ratings, how much people liked it, explicit** (owner: "show the rating like PG, PG13, 18+… imdb ratings and rotten tomato ratings… explicit indicator… for books… some sort of ratings"; chose TMDB's rating and audience score, Open Library readers' ratings, Deezer's explicit flag). `GET /v1/shelf/facts` (`ShelfCatalogs.facts`): a film's or series' certification in my region (else the US one, shown "(US)"), TMDB score from 10+ votes, Open Library stars from 3+ readers, Deezer explicit for albums and songs matched on title and artist; cached a day for everyone, the region never sent to a catalogue. Shown as small badges under an item in its sheet (mine, a connection's, and before adding). IMDb and Rotten Tomatoes need paid licences, so not those. `expo-localization` added (the phone's region). Deezer credited in About. `ShelfCatalogsTest` (5 new), `ShelfIT` (1 new), `shelf-facts.test.tsx` | New native module: needs the v1.3 builds |
| 2026-12-02 | **Icons: Hugeicons** (owner: "lets use the Hugeicons"; chose the free Stroke Rounded set, MIT). `ui/icon.tsx` draws `@hugeicons/react-native` with icons imported one file each from `@hugeicons/core-free-icons` (the web bundle carries only the ~90 used); every icon name kept, so no screen changed. The free set is stroke only: active states (selected tab, checked box, active call button) draw a heavier stroke (2.2 vs 1.5), and a liked heart, a star, play and pause fill their shape. Empty states keep their soft circle. Phosphor removed. Credited in About. `icons.test.tsx` | JS only |
| 2026-12-02 | **Circle groups** (owner: "groups where people from the same circle cane be added"; chose "groups only within one circle"). V53: `chats.circle_owner_id/circle_id` and `chat_left`. `POST /v1/chats {circleId}` opens the group for one of my circles (made the first time, with my friends in it; one per circle). `CircleGroups.sync` keeps it in step whenever circle memberships or friendships change (putting someone in or out of the circle, a request accepted, an invite link, unfriend, block). Nobody is added by hand (`circle_group`); only the owner takes people out; whoever leaves or is taken out stays out. Deleting the circle, or the owner leaving, leaves an ordinary group. `circleId` only to the owner, `circleGroup` to everyone in it; never the circle's name. App: "Group chat with this circle" on the circle's screen (explained first), the chat's People sheet without Add people and with a line on who decides. `CircleGroupsIT` (5), `circle-group.test.tsx` | Group calls next |
| 2026-12-02 | **Group calls** (owner: "group calls can be made too"; chose peer-to-peer, up to 6, no SFU). `GroupCalls` (in memory): `POST /v1/calls` in a group chat starts its call (rings everyone not busy or blocked either way; pushes show the group's name or "Ana and 2 others") or joins it; 409 `call_full` at 6; one call per person across 1:1 and group. Signals gain `to`/`from` (passed only to `to`; none between people who blocked each other). `GET /v1/chats/{chatId}/call` for the chat's Join bar. Ends when nobody's in it, or one is and nobody's rung; silence (90 s) or leaving the chat drops someone; one message from the starter ("Group voice call · 12:04" / "Missed group voice call"). App: `lib/calls` now keeps one link per person (a 1:1 call is one link, same signalling), whoever joins later offers; group buttons in the header, Join bar, `CallGrid` tiles, titles on the incoming and phone screens. `GroupCallsIT` (5), app tests in `calls.test.ts`, `calls-chat.test.tsx`, `call-grid.test.tsx` | Device test with 3+ phones (upload with several videos) |
| 2026-12-03 | **Before merging v1.3** (CodeQL and osv-scanner on PR #95). Shelf's title matching (`matchKey`, `firstArtist`) no longer uses regexes that could take quadratic time on a long odd title. Patch updates for minimatch, node-forge, terser and ws in the app's lockfile. Group calls only for apps that send `groupcalls` in X-Circlo-Features: 1.2 apps in the stores can't start one (400 `group_call`, as before), never see one ring, and get its message as text only | Server is safe to deploy before the 1.3 store builds |
| 2026-12-03 | **Group chats are people from one of my circles; circle groups taken out** (owner: "remove the group chat from the circles screen... the only way to start a group chat is from new chat... I can add people from same circle (one, two or three and leave some out)... but I can't add two people from different circles in one group chat"). Circle groups (55254dd) reverted; V54 drops `chats.circle_owner_id`/`circle_id` and `chat_left`, so any already made carry on as ordinary groups. `POST /v1/chats` with two or more people, and `POST /v1/chats/{id}/members`, need everyone else in the chat to share one of my circles (400 `not_one_circle`); 1:1 chats with any friend. New message greys out people who share no circle with everyone picked (and, when adding, everyone in the group). `ChatFlowIT.aGroupIsPeopleFromOneOfMyCircles`, `new-message.test.tsx` | Groups made before this that mix circles stay as they are; nobody can be added to them |
| 2026-12-03 | **Todos scroll in a phone's browser** (owner: Chrome on iPhone, the Todos list wouldn't scroll). The drag-to-move list's gesture layer sets `touch-action: none` on the web, so the browser never scrolled it. In a browser with a coarse pointer (`lib/touch-web.ts`) All and one list are plain lists with no long-press pick-up; ticking, opening and swipe-to-delete are unchanged, and desktop browsers and the apps still move to-dos. `todos.test.tsx` | Moving to-dos isn't possible in a phone's browser (it wasn't by touch before either) |
| 2026-12-03 | **The apps are the size of the web app** (owner: the browser looked better than the app). NativeWind's rem is 14 on phones unless set and 16 on the web, so every text, size, padding and gap class drew at 14/16 in the apps (a 40pt avatar at 35). `metro.config.js` sets `inlineRem: 16`; checked in an iOS export (h-10 = 40, text-base = 16). Text still follows the phone's own text size. `metro-config.test.ts` | Everything in the apps is about 14% bigger from the next store build; tight layouts (call controls, compose bar, profile header) to check on a phone |
| 2026-12-03 | **Todos: every flick scrolls in a phone's browser; swipe to delete after a hold** (owner: only short, slow scrolls worked, and scrolling back up from the end didn't; "don't remove swipe to delete but keep the scroll intact... swipe to delete should look for if the user is holding"). The gesture library's swipeable rows held on to every finger. In a phone's browser a row now uses React Native's own touch handling (`HoldToSwipe` in todo-ui, rules in `lib/hold-swipe.ts`): it moves only after the finger has held it still for 300 ms, then follows a sideways swipe to show Delete; any other touch is the browser's scroll. Apps and desktop browsers keep the library's swipe. `hold-swipe.test.ts`, `todos.test.tsx` | Not checked on an iPhone here (no WebKit on the PC) |
| 2026-12-03 | **Delete a chat in one go** (owner: "delete or clear chat quickly... the group in one go if I am the group owner... not just messages one by one"; decided: a 1:1 chat for me only, a group's owner deletes it for everyone and is the only one who removes people, ownership passes to whoever has been in it longest, others clear it for themselves or leave). V55 adds `chat_members.cleared_seq` and `hidden`; `DELETE /v1/chats/{id}`, `POST /v1/chats/{id}/clear`, `Chat.ownerId`; what I cleared is out of every read, quote and my data export. App: long press in the inbox and ⋯ in a chat (`components/chat-menu.ts`; in a group ⋯ replaces the people icon and has People); each asks first, saying who loses what; People marks the owner and only the owner sees Remove. Chats gone from the server now leave the inbox (the open one stays, as no longer mine). `ChatDeleteIT`, `chat-delete.test.tsx`, `chat-delete-store.test.ts` | 1.2 apps in the stores still show Remove to everyone; for anyone but the owner it fails with "not_owner". The menus reach the phones with the 1.3 builds; the web app has them now |
| 2026-12-03 | **Security audit fixes** (owner: "do security audit… OWASP top 10 and ASVS"; then "for the app go ahead and do the fixes and ensure that the v1.2 that's already live on stores is not impacted"). Server: someone added to a group no longer reads what was said before (`cleared_seq` on add; also when added back); who liked a post or reply, and the counts, stay in the viewer's circle and skip blocks and ex-friends (they told one circle who else a post went to); group-call signals stop as soon as someone leaves the chat; the login lock counts username, email and signed-in checks apart (a username lock no longer confirms an email, and no one can lock me out of changing my password); a signed-out device's access token stops at once; unexpected errors log only their class and answer `server_error` (a refused email address was being logged); article images: 240 a minute per address, non-images refused before their body, 5 MB, failures cached 15 minutes, 16 fetches at once; MusicBrainz searches give up after 3 s waiting; at most 5 GB of uploads a day per account (429 `rate_limited`, which 1.2 apps already handle). Web app: videos lose their location and camera details like on phones (MP4/MOV boxes, WebM Tags), top-level `uuid` (XMP) boxes too; Content-Security-Policy, COOP, and the camera allowed for web calls and QR; tabs share one token refresh (Web Locks); sign-out forgets "people you may know" dismissals. Not changed (owner decision 2026-11-19, and 1.2 apps): a rotated refresh token still works while its replacement is unused. Tests: `ChatFlowIT`, `ReplyCirclesIT`, `GroupCallsIT`, `AuthFlowIT`, `NoPayloadLoggingIT`, `ReadingIT`, `MediaFlowIT`, app `media-web-video`, `strip-metadata`, `web-headers`, `refresh-lock`, `session-wipe`. |
| 2026-12-05 | **Replies are written Facebook style, in a box under the post** (owner: "Change the UI of that form to like a comment ui of facebook... Field to type the comment and then the reply button"). The post screen ends with a reply box (my photo, "Write a reply…", Reply), replacing X's reply screen (`reply/[id]`, removed) and the 2026-10-31 "no docked reply bar". A reply's reply icon answers it from the box ("Replying to Ana ✕"); a post's reply icon in a list opens the post, ready to type (`write=1`) when nobody has replied yet. A sent reply shows at once, highlighted. Also: imported posts show the network's logo beside the date instead of "from Facebook". | |
| 2026-12-05 | **Import from Snapchat (v1.4); Import has its own place in the side menu** (owner: "put the imports in one main link in the sidebar for both instagram and facebook... also now build the snapchat one"). The side menu's Import (after Feeds) opens one page listing Instagram, Facebook and Snapchat (`/import`, `/import/instagram` …); the two Settings rows are gone. Snapchat: saved Memories from a My Data download made with Export your Memories, at their saved times, a photo's caption and stickers (`-overlay.png`) drawn on before upload, a video's left out; a download that only links to the Memories asks for them again. Built from Snapchat's documented layout without a real download to check against. No server change (`snapchat` was already accepted). | |
| 2026-12-07 | **The web app has a left sidebar on tablets and computers** (owner: "on desktop web i still get the ui of the mobile… there should still be a max width… similar to how twitter does… tabs are part of the sidebar when sidebar is shown on larger devices and when tab is visible in mobile browser then those links are not shown in the left sidebar"). `lib/web-layout`: from 768px (Tailwind's md) the signed-in web app shows `components/web-sidebar` beside the 600px column: logo, tabs (with their dots), the drawer's links, Post, and me with Log out; icons only below 1024px (lg), names beside them from there. `AppFrame` centres the two, at most 688px (icons) or 880px (names), and keeps one tree at every width, so resizing never restarts navigation. A sidebar link closes the screens above the tabs first, so Back leads home. With the sidebar: no bottom tab bar, no avatar button, no swiping the drawer open, no compose FAB on Home and Profile, and Home's header says Home. The tabs' list moved to `lib/tabs`. Phones and narrow browsers unchanged | Checked in Edge at 390, 820, 1280 and 2560px wide with a made-up local account (sidebar_check, local dev database only) |
| 2026-12-07 | **Log out asks first** (owner: "when i click logout there should be confirmation box display to confirm the logout before actually logging the user out"). The drawer's and the web sidebar's Log out show "Log out of Circlo?" with Cancel and Log out (`lib/log-out`) | The phone apps get it in their next build |
| 2026-12-05 | **Import from Facebook (v1.4)** (owner: "lets build the facebook importer now… include similar very clear instructions as facebook (meta) makes it hard to find the place to download the data"). Web app, Settings → Import from Facebook: the same screen as Instagram's (`components/import-screen`, each network's name, page, steps and kinds in `lib/import-sources`), with a button straight to accountscenter.facebook.com/info_and_permissions/dyi/ and every step spelt out in both versions of Meta's wording ("Create export" is newer, "Download or transfer information" older; the Instagram steps now say both too). `lib/facebook-import` takes my posts (what I wrote, my photos and videos, a link I shared; words-only posts too), albums I made (photos not already in a post, up to 20 to a post with the album's name, at the newest photo's date), other photos and videos not in a post (Facebook's own albums, your_videos, uncategorised photos), stories (off to begin with) and friends' names to invite (on the device only). Left out: posts in groups, other people's posts on my timeline, check-ins' places, tags, and posts that only reshare something from Facebook or Instagram. Shared code moved to `lib/import-download`; over 20 photos makes several posts. No server change (`facebook` was already accepted) | Built from made-up downloads in the shape of today's and older Facebook layouts; not yet checked against a real download, which the owner is asking for |
| 2026-12-04 | **Import from Instagram (v1.4)** (owner: "go ahead and build the instagram importer"; "this would be v1.4"). Web app, Settings → Import from Instagram: the person picks their own download (JSON, one or more zip files), read in the browser (`lib/zip-reader`, no library: zip.js needs WebAssembly and workers) and never uploaded; `lib/instagram-import` takes only their posts, reels, stories and archived posts (photos, videos, captions, dates), never locations or other people's things; the review (`lib/import-plan`) has one audience for everything first (Only me to begin with), then per kind, year or post, with stories off, archived posts in as Only me (owner 2026-12-05: "archived_posts should go by default to only me"), and what fits in the 5 GB free ticked newest first; `lib/import-run` sends each post. Server: `POST /v1/imports/{source}/posts` (original date, no notifying, key unique per person so never twice, up to 20 photos and videos together and 5,000 characters), `GET`/`DELETE /v1/imports`, uploads with `forImport` must fit in 5 GB (413 `storage_full`), V57. 1.4 apps say `albums` and get every item; 1.2/1.3 get the first 4 photos (or the first video), never a mix. Posts show "from Instagram" beside the date | Checked 2026-12-05 against the owner's real download (2014–2020: 69 posts, 5 archived, 1 story, nothing skipped, captions clean; its posts.json is metadata without media and is rightly not read; archived photos sit in media/archived_posts although the JSON says media/posts, found by file name). The privacy policy needs an importer paragraph when it goes live |
| 2026-12-04 | **Importers planned: Instagram, Facebook, Snapchat** (owner: "add the instagram importer plan to PLAN.md for the three main importers"). PLAN.md "Importers": the person's own download, read on the device (web app first), only their own photos, videos, captions and dates, original dates kept, no notifications, undo per source. Owner's change to the rules: one default audience for the whole import chosen while importing (Only me, Everyone or circles), then changed per year, kind or post | Not built. Owner took the four recommendations: imported posts hold up to 20 items, photos and videos mixed (older apps get the first 4 photos, never a mix, via `?media=all`); imported text up to 5,000; imports count toward the 5 GB free storage, without waiting for plans; stories off by default |
| 2026-12-04 | **Answering on the phone's call screen asks for the microphone and camera** (owner: on Android, a call answered with Circlo minimised didn't connect until the microphone had been allowed; "it may be that the first call is video"). Android opens Circlo when a call is answered on its screen, so `allowAfterAnsweringOnPhone` waits for Circlo to come to the front (up to 8 s) and asks there with Circlo's page and the system popup, microphone then camera for a video call, then answers. An iPhone's lock screen keeps Circlo in the background, so there only what's allowed counts. When it still can't answer, Circlo says why (`answeredOnPhone`). And once per install, on a start after the notifications page, Home asks up front for the microphone and then the camera (`askForCallsUpFront`, phones with the call screens only; no camera page after "Not now" to the microphone). | done |
| 2026-12-04 | **A podcast can be stopped, and its bar is everywhere** (owner: "there is no way to stop the podcast completely… there should be a way to stop it not just pause it… i dont see any controls in other parts of the app"). The player bar has a Stop (×) and the episode's screen a Stop button: `closePodcast` saves where I was, then removes the player, which takes away the lock-screen controls and Android's media notification. A finished episode closes itself the same way. The bar shows above the tabs (TabLayout) and under every other screen except those with their own bottom (chat, a post, compose, reply, viewers, the call, the camera; `nowPlayingBarOn`), and not while the keyboard is up (`components/now-playing-bar`); standard screens drop their bottom padding while it shows. Android's notification itself still only pauses (expo-audio's notification has no stop and stays while the player is loaded). | done |
| 2026-12-05 | **Up to 10 circles** (owner: "can we increase the max circles to 10"). `MAX_CIRCLES` is 10 on the server and in the app (ids 1–10; `circles.id` is a TINYINT, so no migration), and a post can go to all ten. The five starters stay; people now have room for five of their own. | |
| 2026-12-03 | **Unfriending or blocking closes the chat; signup doesn't say whether an email has an account** (owner: "yes to both", after the security audit). A chat of two people no longer connected (unfriended, or blocked either way) is `closed`: it keeps what was said, but sending is 403 `not_connected` and a 1:1 call 404, until they connect again (`ChatController.closed`, `ChatView.closed`, `CallController.start`). Blocks now hide messages either way in every chat (`NOT_BLOCKED`), and no notification goes between people who blocked each other either way (`Notifier.count`). Signup with an email that has an account answers 201 like a new one and emails that address "You already have a Circlo account" with no code (`SecurityAlerts.signupWithYourEmail`; the password is still hashed so both take as long); usernames are still refused (they're public). App: a closed chat has no call buttons and says "You're no longer connected" in place of the composer, the send sheet leaves it out, and a refusal closes it. 1.2 apps ignore `closed` and show their generic "Couldn't send". | done |
| 2026-12-03 | **Pushes say first names only** (owner: "it should take the first name and not full name in push notifications, at least that's a bit better for privacy from Apple and Google"). `notify.PushNames.first` ("Zaheer Baloch" → "Zaheer"; a username stays; no name is "Someone") is used by every push: messages, replies, friend requests and new friends, missed calls, the call ringing (`CallRinger`), an unnamed group call's title ("Ana and 2 others", which the app shows too) and the Rolodex's reminders. Inside the app, whole names as before. Tests: `PushNamesTest`, `PushIT`, `CallsIT`, `GroupCallsIT`, `PeopleRemindersIT`. |
| 2026-12-03 | **The Rolodex's reminders are pushed by the server; missed calls say so; other dates have a calendar** (owner: "send push notifications for reminders of catch-up and dates"; decided: server push, with names; missed call "Missed voice call from Ana"). `notify.PeopleReminders` (V56: `users.people_hour`, `push_people`, `people_sent_on`; `devices.people_push`) runs every 5 minutes and, for everyone whose 9am it is, pushes the dates that fall today and the catch-ups due today (at most 10, once a day), worded as the phone did, opening that person. No time zone is kept: the app sends `peopleHour` (the UTC hour of 9am on its clock) at every launch. Only phones whose app sends `peoplePush` get them, so 1.2 apps' local reminders never double up; 1.3 drops the local scheduling and cancels what's left. Settings → Notifications: "Birthdays and catch-ups" is now an account switch (`pushPeople`) beside the other kinds; the phone note now says notifications name who, never what anyone wrote (it still said "never say who" after 2026-12-02). A missed call's push says "Missed voice call from Ana" (a named group: "Missed group voice call in Picnic") instead of "Ana sent you a message"; one you declined yourself isn't pushed. Rolodex dates other than birthdays show a calendar icon, not a cake. Tests: `PeopleRemindersTest`, `PeopleRemindersIT`, `CallsIT`, `GroupCallsIT`, notification settings, daily hour, people logic. |
| 2026-12-03 | **Shelf: All is a row per kind; covers say where they are** (owner: things are just had, unlike media being consumed, so don't mix them under All; "one row for each type... a See all link in the heading row... no more category by now or want to on All"; "a status of want to or watched on the cover"). `shelfRows` (up to `SHELF_ROW_MAX` = 10 covers a row, newest first, Things last) and `coverState`; See all opens the kind's tab (unchanged: states in its words, second row of chips). The same on someone's profile. `shelf-logic.test.ts`, `shelf.test.tsx` | Things are their own row under All (not left out of it); say if they should go |

## Waiting on owner

1. **iPhone build**: an Expo account (`npx eas-cli@latest login`) and an Apple Developer account, then
   `cd app && npx eas-cli@latest build --profile development --platform ios`. iOS has never been run.
2. **EAS builds need the Rust core**: add the Rust toolchain + cargo-ndk to the EAS build image (or a prebuilt
   library step) running `make core-android-release` / `core-ios`; built libraries are not in git.
3. **Push credentials**: FCM service account (CIRCLO_FCM_PROJECT_ID, CIRCLO_FCM_SERVICE_ACCOUNT in the server's secret
   store) and google-services.json / APNs key in EAS credentials. Without them pushes are off; everything else works.
4. **Certificate pins** for production: `CIRCLO_PIN_SHA256` (live key + offline backup key) and `EXPO_PUBLIC_API_URL`
   in EAS (docs/HARDENING.md).
5. Create the `circlo` MariaDB user (DEV_SETUP §3) and switch `server/.env` off `root`.
6. GitHub web settings (PLAN.md 0B step 5), incl. required check `secret-scan / gitleaks`.
7. **Legal review** of docs/LEGAL.md, including whether app stores require in-app reporting (removed by owner).
8. **External cryptography audit** of /core and docs/CRYPTO.md before any public launch.
9. Phone checks below.
10. **Shelf keys** (2026-11-30): `CIRCLO_TMDB_TOKEN` (themoviedb.org, free API read access token) for films and series,
    `CIRCLO_IGDB_CLIENT_ID` / `CIRCLO_IGDB_CLIENT_SECRET` (a free Twitch developer app) for games; without them those
    kinds are add-by-name only. Settings → About has the credits, TMDB's logo and its notice. Before Circlo takes money (a
    plan or ads): a TMDB commercial licence, an IGDB partnership and MetaBrainz support, or turn those kinds off.
11. **Deploy the server before the web app** with Shelf: the web app now sends `X-Circlo-Features`, which an older
    server's CORS rules refuse.
12. **Calls with Circlo closed (v1.3)**: (a) Apple: nothing new to create, the existing APNs .p8 key also sends VoIP
    pushes (topic `com.hellocirclo.app.voip`). (b) **App Store: apps using CallKit can't be sold in mainland China**:
    take China off the app's availability in App Store Connect before submitting 1.3, or review rejects it. (c) Play
    Console: declare `USE_FULL_SCREEN_INTENT` (calling app) and the `phoneCall` foreground service (App content →
    Foreground service permissions) with a short video of a call ringing on a locked phone. (d) New dev and store
    builds (native modules). (e) Test: call a locked iPhone and a locked Android phone with Circlo swiped away; answer
    from the lock screen; put a call in the background for a minute; answer on one phone while another of yours rings.

## Needs manual check

- (Phase 12) Release build with pins on a physical phone: the app works against the real HTTPS host; with a wrong
  pin it refuses to connect (Android and iOS). Root warning shows on a rooted test phone and not on a normal one.

- (Phase 11) Physical phones: block someone (they can no longer send requests or see new posts), unblock in Settings;
  export my data to a folder and open the JSON; delete a throwaway account and confirm it can't log in.

- (Phase 10) With push credentials configured: a chat message to a locked phone shows only "Circlo · You have new
  activity"; opening the app shows the decrypted message. Link a second physical phone by QR (compare the 6-digit
  codes) and revoke it from Devices.

- (Phase 9) Two physical phones: start a chat, message both ways, add a third person, remove them, and confirm the
  removed person stops receiving. Log in on a second phone as the same user and check new chats arrive there too.

- (Phase 8) On a mid-range Android phone with a release build: Home with ~500 posts from ~50 friends shows the first
  screen in < 2 s and scrolls smoothly (60 fps); pinch-zoom and swipe-down in the viewer.

- (Phase 7) On a physical phone over Wi-Fi: post 4 photos and a phone-recorded video (moov usually at the end); the
  video should start within a few seconds and seek; a friend sees it, a friend outside the circle doesn't. Check that
  a photo taken with location on shows no location in any exported copy.

- (Phase 4) On a physical phone: sign up, write down the phrase, confirm; log out; log in → Profile fingerprint matches;
  Devices shows 2. Try "Forgot password?" with the 24 words → set a new password → old password no longer works.

- (Phase 2) On a physical Android phone and an iPhone dev build: open drawer → "Crypto self-test" → Run checks (all PASS)
  and "Stream 200 MB" (PASS, app stays responsive). Also toggle system dark mode and confirm colours switch.

- (Phase 0) MinIO console opens at `http://<LAN_IP>:9001` from a phone on the same Wi-Fi.
- (Phase 0) Presigned PUT from the phone: on Windows run `.\infra\dev-up.ps1`, start the server
  (`cd server; mvn spring-boot:run "-Dspring-boot.run.profiles=local"`), then on the phone (same Wi-Fi) open an HTTP
  client app (e.g. "HTTP Shortcuts" / "API Tester"): `POST http://<LAN_IP>:8080/dev/presign-put`, copy `putUrl`,
  send `PUT <putUrl>` with any small body → expect 200; open `getUrl` in the phone browser → same body.
  If it times out, add the firewall rules in DEV_SETUP §2.

## Known issues

- (Phase 7) File encryption runs synchronously on the JS thread (`Core.encryptFile`); large videos freeze the UI for a
  few seconds while the progress card shows. Move to an async/worker export in Phase 12 performance work.
- (Phase 7) The full timeline (FlashList, paging, "New posts" pill, thread view, media viewer) is Phase 8; Home is a
  basic list for now. The expo dev-menu gear overlaps the Post button in dev builds only.
- (Phase 7) Account deletion must also delete the user's bucket objects (media_uploads rows cascade with the user);
  handle when account deletion is built.

- WSL can shut down when the emulator cold-boots (Hyper-V); `infra/dev-up.ps1`'s hidden keep-alive did not survive
  in one session. Workaround: run `wsl -d Debian -- sleep infinity` in a terminal while developing. Symptom: server
  logs "Connection refused" to localhost:3306 and the app shows "Something went wrong".

- zod 3 advisory (GHSA-mrhx-c7xc-m3w5) in Expo's build-time CLI; accepted until 2027-01-31 (`osv-scanner.toml`).
- Dev builds still use the debug core (`make core-android`); use `make core-android-release` for performance checks and
  release builds. EAS builds need the Rust toolchain + cargo-ndk in the build image (or a prebuilt library step).

- Flyway (managed by Boot 3.5) logs "MariaDB 11.8 is newer than this version of Flyway". Works; resolved by a Flyway/Boot upgrade.
- First commit `12fbddb` is authored with a personal email and is already public (can't be undone; future commits
  can use the GitHub noreply address if the owner wants).
