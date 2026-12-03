package com.circlo.server.chats;

import com.circlo.server.auth.TokenService;
import com.circlo.server.calls.CallController;
import com.circlo.server.calls.CallTexts;
import com.circlo.server.notify.Notifier;
import com.circlo.server.media.Attachments;
import com.circlo.server.media.MediaSweeper;
import com.circlo.server.social.People;
import com.circlo.server.web.ApiException;
import com.circlo.server.web.ClientFeatures;
import com.circlo.server.web.Ids;
import com.circlo.server.web.RateLimiter;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Chats: a 1:1 chat or a group of friends. Only members can read or post; people can only be added by a member they're
 * friends with. Read state is kept per member, so it follows them across their devices. Messages from people I blocked
 * are left out for me.
 */
@RestController
public class ChatController {

    static final int MAX_CHARS = 2000;
    static final int MAX_MEMBERS = 50;

    private final JdbcTemplate jdbc;
    private final People people;
    private final Attachments attachments;
    private final RateLimiter limiter;

    private final Notifier notifier;

    public ChatController(JdbcTemplate jdbc, People people, Attachments attachments, RateLimiter limiter, Notifier notifier) {
        this.notifier = notifier;
        this.jdbc = jdbc;
        this.people = people;
        this.attachments = attachments;
        this.limiter = limiter;
    }

    private static byte[] me(Jwt jwt) {
        return Ids.bytes(TokenService.userOf(jwt));
    }

    private static Timestamp now() {
        return Timestamp.from(Instant.now());
    }

    private void requireMember(byte[] chat, byte[] me) {
        if (jdbc.queryForList("SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?", chat, me).isEmpty()) {
            throw ApiException.notFound();
        }
    }

    private List<UUID> members(byte[] chat) {
        return jdbc.query("SELECT user_id FROM chat_members WHERE chat_id = ? ORDER BY joined_at", (rs, i) -> Ids.uuid(rs.getBytes(1)),
                (Object) chat);
    }

    /** Each person must be my accepted friend, and nobody may be blocked either way. */
    private void requireFriends(byte[] me, List<UUID> userIds) {
        for (UUID u : userIds) {
            byte[] other = Ids.bytes(u);
            if (!people.friends(me, other) || people.blockedEitherWay(me, other)) {
                throw ApiException.badRequest("not_a_friend");
            }
        }
    }

    // ---------- views ----------

    /**
     * The message a reply answers: its sender and the start of its text, or of what it is (`mediaType`) when it has
     * none. `available` is false, with nothing else but the id, once it's deleted or its sender is someone I blocked.
     */
    public record Quote(UUID messageId, boolean available, UUID senderId, String text, String mediaType) {}

    /**
     * How a call ended, on the chat message that records it (sent by the caller): `missed`, `declined` or `answered`, how
     * long it lasted (seconds, 0 unless answered) and whether it was a video call.
     */
    public record CallView(String outcome, int seconds, boolean video) {}

    /** `call`: null unless this message records a call (its text is then a fixed line such as "Voice call · 4:12"). */
    public record MessageView(long seq, UUID messageId, UUID senderId, String text, List<Attachments.AttachmentView> media,
            Quote replyTo, CallView call, Instant createdAt) {}

    static final int QUOTE_CHARS = 140;

    /** The first `QUOTE_CHARS` characters of a message, with "…" when there's more. */
    static String quoteText(String body) {
        String text = body.strip();
        if (text.codePointCount(0, text.length()) <= QUOTE_CHARS) {
            return text;
        }
        return text.substring(0, text.offsetByCodePoints(0, QUOTE_CHARS)).stripTrailing() + "…";
    }

    /**
     * `members`: everyone else in the chat. `circleGroup`: its people follow one of its owner's circles (nobody can be
     * added by hand); `circleId` says which, to the owner only (null for everyone else).
     */
    public record ChatView(UUID chatId, String name, List<People.Person> members, MessageView lastMessage, int unread, long readSeq,
            Instant updatedAt, boolean circleGroup, Integer circleId) {}

    /**
     * What apps that don't ask for voice messages (`?voice=1`) get instead of one: they'd draw the audio as a photo, so
     * the message comes without attachments and with this text.
     */
    static final String VOICE_PLACEHOLDER = "Voice message. Update Circlo to play it.";

    /** Whether the app asked for voice messages (`voice=1`); without it they come as {@link #VOICE_PLACEHOLDER}. */
    static boolean wantsVoice(String voice) {
        return "1".equals(voice) || "true".equals(voice);
    }

    /**
     * Messages as `viewer` sees them, with the quote of each reply. Without `voice`, a voice message comes as
     * {@link #VOICE_PLACEHOLDER} with no attachments.
     */
    private List<MessageView> messages(byte[] viewer, boolean voice, String where, Object... args) {
        record Row(long seq, UUID id, UUID sender, String body, UUID replyTo, CallView call, Instant at) {}
        List<Row> rows = jdbc.query("SELECT seq, id, sender_id, body, reply_to, created_at, call_outcome, call_seconds, call_video FROM chat_messages "
                        + where,
                (rs, i) -> new Row(rs.getLong(1), Ids.uuid(rs.getBytes(2)), Ids.uuid(rs.getBytes(3)), rs.getString(4),
                        rs.getBytes(5) == null ? null : Ids.uuid(rs.getBytes(5)),
                        rs.getString(7) == null ? null : new CallView(rs.getString(7), rs.getInt(8), rs.getBoolean(9)),
                        rs.getTimestamp(6).toInstant()), args);
        Map<UUID, List<Attachments.AttachmentView>> media = attachments.of("message_id", rows.stream().map(Row::id).toList());
        Map<UUID, Quote> quotes = quotes(viewer, voice, rows.stream().map(Row::replyTo).filter(java.util.Objects::nonNull).distinct().toList());
        boolean groupCalls = ClientFeatures.has(CallController.GROUP_CALLS);
        return rows.stream().map(r -> {
            List<Attachments.AttachmentView> files = media.getOrDefault(r.id(), List.of());
            boolean placeholder = !voice && files.stream().anyMatch(a -> a.type().equals("audio"));
            // A group call's record goes to apps from before group calls as words only: their call row offers "Call back".
            CallView call = r.call() != null && !groupCalls && CallTexts.isGroup(r.body()) ? null : r.call();
            return new MessageView(r.seq(), r.id(), r.sender(), placeholder ? VOICE_PLACEHOLDER : r.body(), placeholder ? List.of() : files,
                    r.replyTo() == null ? null : quotes.getOrDefault(r.replyTo(), new Quote(r.replyTo(), false, null, null, null)), call, r.at());
        }).toList();
    }

    /**
     * Quotes of the messages replied to, leaving out deleted ones and those from people `viewer` blocked. Without
     * `voice`, a voice message is quoted as {@link #VOICE_PLACEHOLDER} with no `mediaType`.
     */
    private Map<UUID, Quote> quotes(byte[] viewer, boolean voice, List<UUID> ids) {
        if (ids.isEmpty()) {
            return Map.of();
        }
        Map<UUID, Quote> out = new HashMap<>();
        List<Object> args = new ArrayList<>(ids.stream().map(Ids::bytes).toList());
        args.add(viewer);
        jdbc.query("""
                SELECT m.id, m.sender_id, m.body,
                       (SELECT a.type FROM attachments a WHERE a.message_id = m.id ORDER BY a.position LIMIT 1)
                FROM chat_messages m WHERE m.id IN (%s)""".formatted(String.join(",", Collections.nCopies(ids.size(), "?")))
                + NOT_BLOCKED.replace("sender_id", "m.sender_id"), rs -> {
                    UUID id = Ids.uuid(rs.getBytes(1));
                    String mediaType = rs.getString(4);
                    boolean placeholder = !voice && "audio".equals(mediaType);
                    out.put(id, new Quote(id, true, Ids.uuid(rs.getBytes(2)), placeholder ? VOICE_PLACEHOLDER : quoteText(rs.getString(3)),
                            placeholder ? null : mediaType));
                }, args.toArray());
        return out;
    }

    private static final String NOT_BLOCKED = " AND sender_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)";

    /** Answered calls are read for both people: never counted as unread. */
    public static final String NOT_ANSWERED_CALL = " AND (call_outcome IS NULL OR call_outcome <> 'answered')";

    private List<ChatView> chats(byte[] me, boolean voice, List<byte[]> chatIds) {
        if (chatIds.isEmpty()) {
            return List.of();
        }
        String marks = String.join(",", Collections.nCopies(chatIds.size(), "?"));
        Map<UUID, String> names = new HashMap<>();
        Map<UUID, Instant> created = new HashMap<>();
        Map<UUID, Integer> circleOf = new HashMap<>();
        Map<UUID, Boolean> ownedByMe = new HashMap<>();
        jdbc.query("SELECT id, name, created_at, circle_owner_id, circle_id FROM chats WHERE id IN (" + marks + ")", rs -> {
            UUID id = Ids.uuid(rs.getBytes(1));
            names.put(id, rs.getString(2));
            created.put(id, rs.getTimestamp(3).toInstant());
            int circle = rs.getInt(5);
            if (!rs.wasNull() && rs.getBytes(4) != null) {
                circleOf.put(id, circle);
                ownedByMe.put(id, java.util.Arrays.equals(rs.getBytes(4), me));
            }
        }, chatIds.toArray());
        Map<UUID, List<UUID>> others = new HashMap<>();
        Map<UUID, Long> readSeq = new HashMap<>();
        UUID self = Ids.uuid(me);
        jdbc.query("SELECT chat_id, user_id, read_seq FROM chat_members WHERE chat_id IN (" + marks + ") ORDER BY joined_at", rs -> {
            UUID chat = Ids.uuid(rs.getBytes(1));
            UUID user = Ids.uuid(rs.getBytes(2));
            if (user.equals(self)) {
                readSeq.put(chat, rs.getLong(3));
            } else {
                others.computeIfAbsent(chat, k -> new ArrayList<>()).add(user);
            }
        }, chatIds.toArray());
        Map<UUID, People.Person> persons = people.persons(others.values().stream().flatMap(List::stream).distinct().toList());
        List<ChatView> out = new ArrayList<>();
        for (byte[] chat : chatIds) {
            UUID id = Ids.uuid(chat);
            long read = readSeq.getOrDefault(id, 0L);
            List<MessageView> last = messages(me, voice, "WHERE chat_id = ?" + NOT_BLOCKED + " ORDER BY seq DESC LIMIT 1", chat, me);
            Integer unread = jdbc.queryForObject("SELECT COUNT(*) FROM chat_messages WHERE chat_id = ? AND seq > ? AND sender_id <> ?"
                            + NOT_ANSWERED_CALL + NOT_BLOCKED,
                    Integer.class, chat, read, me, me);
            List<People.Person> members = others.getOrDefault(id, List.of()).stream().filter(persons::containsKey).map(persons::get).toList();
            MessageView lastMessage = last.isEmpty() ? null : last.get(0);
            out.add(new ChatView(id, names.get(id), members, lastMessage, unread == null ? 0 : unread, read,
                    lastMessage != null ? lastMessage.createdAt() : created.get(id), circleOf.containsKey(id),
                    Boolean.TRUE.equals(ownedByMe.get(id)) ? circleOf.get(id) : null));
        }
        out.sort((a, b) -> b.updatedAt().compareTo(a.updatedAt()));
        return out;
    }

    // ---------- chats ----------

    /** `voice=1`: this app plays voice messages (see {@link #VOICE_PLACEHOLDER}); the same on every chat endpoint. */
    @GetMapping("/v1/chats")
    public List<ChatView> list(@AuthenticationPrincipal Jwt jwt, @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        return chats(me, wantsVoice(voice), jdbc.query("SELECT chat_id FROM chat_members WHERE user_id = ?", (rs, i) -> rs.getBytes(1), (Object) me));
    }

    @GetMapping("/v1/chats/{chatId}")
    public ChatView get(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId,
            @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        requireMember(Ids.bytes(chatId), me);
        return chats(me, wantsVoice(voice), List.of(Ids.bytes(chatId))).get(0);
    }

    /** `userIds` (my friends), or `circleId`: a group of the people in one of my circles (owner 2026-12-02). */
    public record NewChat(@Size(max = MAX_MEMBERS - 1) List<UUID> userIds, @Size(max = 50) String name,
            @Min(1) @jakarta.validation.constraints.Max(8) Integer circleId) {}

    /**
     * Starts a chat with friends. A 1:1 chat with someone I already have one with is reused. With `circleId`, a group
     * whose people follow that circle of mine (the one I already have for it is reused).
     */
    @PostMapping("/v1/chats")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public ChatView create(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody NewChat r,
            @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        if (r.circleId() != null) {
            return circleGroup(me, r.circleId(), r.name(), wantsVoice(voice));
        }
        if (r.userIds() == null) {
            throw ApiException.badRequest("no_members");
        }
        UUID self = Ids.uuid(me);
        List<UUID> others = new ArrayList<>(new LinkedHashSet<>(r.userIds()));
        others.remove(self);
        if (others.isEmpty()) {
            throw ApiException.badRequest("no_members");
        }
        requireFriends(me, others);
        String name = r.name() == null || r.name().isBlank() ? null : r.name().strip();
        if (others.size() == 1 && name == null) {
            List<byte[]> existing = jdbc.query("""
                    SELECT c.id FROM chats c
                    JOIN chat_members a ON a.chat_id = c.id AND a.user_id = ?
                    JOIN chat_members b ON b.chat_id = c.id AND b.user_id = ?
                    WHERE c.name IS NULL AND (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id = c.id) = 2 LIMIT 1""",
                    (rs, i) -> rs.getBytes(1), me, Ids.bytes(others.get(0)));
            if (!existing.isEmpty()) {
                return chats(me, wantsVoice(voice), existing).get(0);
            }
        }
        byte[] chat = Ids.bytes(Ids.newId());
        jdbc.update("INSERT INTO chats (id, name, created_by, created_at) VALUES (?, ?, ?, ?)", chat, name, me, now());
        jdbc.update("INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)", chat, me, now());
        for (UUID u : others) {
            jdbc.update("INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)", chat, Ids.bytes(u), now());
        }
        return chats(me, wantsVoice(voice), List.of(chat)).get(0);
    }

    private ChatView circleGroup(byte[] me, int circleId, String requestedName, boolean voice) {
        if (jdbc.queryForList("SELECT 1 FROM circles WHERE owner_id = ? AND id = ?", me, circleId).isEmpty()) {
            throw ApiException.notFound();
        }
        List<byte[]> existing = jdbc.query("""
                SELECT c.id FROM chats c JOIN chat_members m ON m.chat_id = c.id AND m.user_id = ?
                WHERE c.circle_owner_id = ? AND c.circle_id = ? LIMIT 1""", (rs, i) -> rs.getBytes(1), me, me, circleId);
        if (!existing.isEmpty()) {
            return chats(me, voice, existing).get(0);
        }
        List<byte[]> people = CircleGroups.people(jdbc, me, circleId);
        if (people.isEmpty()) {
            throw ApiException.badRequest("no_members");
        }
        if (people.size() > MAX_MEMBERS - 1) {
            throw ApiException.badRequest("too_many_members");
        }
        String name = requestedName == null || requestedName.isBlank() ? null : requestedName.strip();
        byte[] chat = Ids.bytes(Ids.newId());
        jdbc.update("INSERT INTO chats (id, name, created_by, created_at, circle_owner_id, circle_id) VALUES (?, ?, ?, ?, ?, ?)", chat, name, me,
                now(), me, circleId);
        jdbc.update("INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)", chat, me, now());
        for (byte[] p : people) {
            jdbc.update("INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)", chat, p, now());
        }
        return chats(me, voice, List.of(chat)).get(0);
    }

    /** The circle group's owner, or null when it isn't one. */
    private byte[] circleOwner(byte[] chat) {
        List<byte[]> owner = jdbc.query("SELECT circle_owner_id FROM chats WHERE id = ? AND circle_id IS NOT NULL AND circle_owner_id IS NOT NULL",
                (rs, i) -> rs.getBytes(1), (Object) chat);
        return owner.isEmpty() ? null : owner.get(0);
    }

    public record AddMembers(@NotNull @Size(min = 1, max = MAX_MEMBERS) List<UUID> userIds) {}

    /** Adds my friends to a chat I'm in. They see messages from then on. */
    @PostMapping("/v1/chats/{chatId}/members")
    @Transactional
    public ChatView addMembers(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId, @Valid @RequestBody AddMembers r,
            @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        if (circleOwner(chat) != null) {
            throw ApiException.badRequest("circle_group"); // its people are the circle's
        }
        List<UUID> current = members(chat);
        List<UUID> adding = r.userIds().stream().distinct().filter(u -> !current.contains(u)).toList();
        if (current.size() + adding.size() > MAX_MEMBERS) {
            throw ApiException.badRequest("too_many_members");
        }
        requireFriends(me, adding);
        Long last = jdbc.queryForObject("SELECT COALESCE(MAX(seq), 0) FROM chat_messages WHERE chat_id = ?", Long.class, (Object) chat);
        for (UUID u : adding) {
            jdbc.update("INSERT INTO chat_members (chat_id, user_id, joined_at, read_seq) VALUES (?, ?, ?, ?)", chat, Ids.bytes(u), now(), last);
        }
        return chats(me, wantsVoice(voice), List.of(chat)).get(0);
    }

    /**
     * Removes someone from a chat (any member may), or leaves it (my own id). An empty chat is deleted. In a circle
     * group only its owner takes people out, and whoever leaves or is taken out stays out; when the owner leaves, it
     * carries on as an ordinary group.
     */
    @DeleteMapping("/v1/chats/{chatId}/members/{userId}")
    @Transactional
    public Map<String, String> removeMember(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId,
            @PathVariable("userId") UUID userId) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        byte[] who = Ids.bytes(userId);
        requireMember(chat, me);
        byte[] owner = circleOwner(chat);
        boolean leaving = java.util.Arrays.equals(who, me);
        if (owner != null && !leaving && !java.util.Arrays.equals(owner, me)) {
            throw ApiException.badRequest("circle_group");
        }
        if (jdbc.update("DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?", chat, who) != 1) {
            throw ApiException.notFound();
        }
        if (owner != null && java.util.Arrays.equals(owner, who)) {
            jdbc.update("UPDATE chats SET circle_owner_id = NULL, circle_id = NULL WHERE id = ?", (Object) chat);
        } else if (owner != null) {
            jdbc.update("INSERT IGNORE INTO chat_left (chat_id, user_id) VALUES (?, ?)", chat, who);
        }
        if (members(chat).isEmpty()) {
            MediaSweeper.release(jdbc, "message_id IN (SELECT id FROM chat_messages WHERE chat_id = ?)", (Object) chat);
            jdbc.update("DELETE FROM chats WHERE id = ?", (Object) chat);
        }
        return Map.of("status", "removed");
    }

    // ---------- messages ----------

    /** Messages after `after` (oldest first), or the latest page before `before` (also oldest first). */
    @GetMapping("/v1/chats/{chatId}/messages")
    public List<MessageView> messages(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId,
            @RequestParam(value = "after", required = false) Long after, @RequestParam(value = "before", required = false) Long before,
            @RequestParam(value = "limit", defaultValue = "100") int limit, @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        int n = Math.max(1, Math.min(limit, 200));
        if (after != null) {
            return messages(me, wantsVoice(voice), "WHERE chat_id = ? AND seq > ?" + NOT_BLOCKED + " ORDER BY seq LIMIT ?", chat, after, me, n);
        }
        List<MessageView> page = new ArrayList<>(messages(me, wantsVoice(voice),
                "WHERE chat_id = ? AND seq < ?" + NOT_BLOCKED + " ORDER BY seq DESC LIMIT ?",
                chat, before == null ? Long.MAX_VALUE : before, me, n));
        Collections.reverse(page);
        return page;
    }

    /** `replyTo`: a message in the same chat this one answers. */
    public record NewMessage(@NotNull @Size(max = 4 * MAX_CHARS) String text,
            @Size(max = Attachments.MAX_PER_ITEM) List<Attachments.@Valid NewAttachment> media, UUID replyTo) {}

    /**
     * A message with words, photos or a video, or a voice message: exactly one `audio` attachment and no words. The
     * answer shows a voice message I sent as one even without `voice=1` (only apps that play them can send one).
     */
    @PostMapping("/v1/chats/{chatId}/messages")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public MessageView send(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId, @Valid @RequestBody NewMessage r,
            @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        if (!limiter.tryAcquire("messages", me, 300, 60_000)) {
            throw ApiException.rateLimited();
        }
        List<Attachments.NewAttachment> media = r.media() == null ? List.of() : r.media();
        String text = r.text() == null ? "" : r.text().strip();
        int chars = text.codePointCount(0, text.length());
        if (chars > MAX_CHARS || (chars == 0 && media.isEmpty())) {
            throw ApiException.badRequest("invalid_text");
        }
        boolean voiceMessage = Attachments.isVoice(media);
        if (voiceMessage && chars > 0) {
            throw ApiException.badRequest("invalid_voice_message");
        }
        byte[] replyTo = r.replyTo() == null ? null : Ids.bytes(r.replyTo());
        if (replyTo != null && jdbc.queryForList("SELECT 1 FROM chat_messages WHERE id = ? AND chat_id = ?", replyTo, chat).isEmpty()) {
            throw ApiException.badRequest("invalid_reply");
        }
        UUID id = Ids.newId();
        jdbc.update("INSERT INTO chat_messages (id, chat_id, sender_id, body, reply_to, created_at) VALUES (?, ?, ?, ?, ?, ?)", Ids.bytes(id),
                chat, me, text, replyTo, now());
        attachments.attach(me, null, Ids.bytes(id), media);
        MessageView sent = messages(me, voiceMessage || wantsVoice(voice), "WHERE id = ?", (Object) Ids.bytes(id)).get(0);
        delivered(chat, me, sent.seq(), true);
        return sent;
    }

    /** After a message is in: it's read for its sender; everyone's apps wake up and (`push`) the others are told. */
    private void delivered(byte[] chat, byte[] sender, long seq, boolean push) {
        jdbc.update("UPDATE chat_members SET read_seq = GREATEST(read_seq, ?) WHERE chat_id = ? AND user_id = ?", seq, chat, sender);
        List<UUID> everyone = members(chat);
        notifier.changed(everyone);
        if (push) {
            for (UUID u : everyone) {
                notifier.message(Ids.bytes(u), sender, Ids.uuid(chat));
            }
        }
    }

    /**
     * Records how a call ended as a message from the caller in its chat, with the fixed `text` (calls.CallTexts), like any
     * message: the others are told of a missed or declined call (a message push) and it's unread for them; an answered
     * call is read for whoever answered it (`answeredBy`: the callee, or everyone who joined a group call), moving their
     * read mark when they had read everything before it. Nothing happens if the caller is no longer in the chat.
     */
    @Transactional
    public void recordCall(UUID chatId, UUID caller, java.util.Collection<UUID> answeredBy, String outcome, int seconds, boolean video,
            String text) {
        byte[] chat = Ids.bytes(chatId);
        byte[] from = Ids.bytes(caller);
        if (jdbc.queryForList("SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?", chat, from).isEmpty()) {
            return;
        }
        Long before = jdbc.queryForObject("SELECT COALESCE(MAX(seq), 0) FROM chat_messages WHERE chat_id = ?", Long.class, (Object) chat);
        byte[] id = Ids.bytes(Ids.newId());
        jdbc.update("""
                INSERT INTO chat_messages (id, chat_id, sender_id, body, created_at, call_outcome, call_seconds, call_video)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)""", id, chat, from, text, now(), outcome, seconds, video);
        Long seq = jdbc.queryForObject("SELECT seq FROM chat_messages WHERE id = ?", Long.class, (Object) id);
        boolean answered = "answered".equals(outcome);
        if (answered) {
            for (UUID callee : answeredBy) {
                jdbc.update("UPDATE chat_members SET read_seq = ? WHERE chat_id = ? AND user_id = ? AND read_seq >= ?", seq, chat,
                        Ids.bytes(callee), before);
            }
        }
        delivered(chat, from, seq, !answered);
    }

    /** Deletes one of my messages for everyone in the chat. */
    @DeleteMapping("/v1/chats/{chatId}/messages/{messageId}")
    @Transactional
    public Map<String, String> deleteMessage(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId,
            @PathVariable("messageId") UUID messageId) {
        byte[] me = me(jwt);
        byte[] id = Ids.bytes(messageId);
        if (jdbc.update("DELETE FROM chat_messages WHERE id = ? AND chat_id = ? AND sender_id = ?", id, Ids.bytes(chatId), me) != 1) {
            throw ApiException.notFound();
        }
        MediaSweeper.release(jdbc, "message_id = ?", (Object) id);
        notifier.changed(members(Ids.bytes(chatId)));
        return Map.of("status", "deleted");
    }

    public record Read(@Min(0) long seq) {}

    @PostMapping("/v1/chats/{chatId}/read")
    public Map<String, Object> markRead(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId, @Valid @RequestBody Read r) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        jdbc.update("UPDATE chat_members SET read_seq = GREATEST(read_seq, ?) WHERE chat_id = ? AND user_id = ?", r.seq(), chat, me);
        notifier.changed(me);
        return Map.of("status", "read");
    }
}
