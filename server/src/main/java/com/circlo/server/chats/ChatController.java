package com.circlo.server.chats;

import com.circlo.server.posts.PostController;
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
import org.springframework.web.bind.annotation.PutMapping;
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

    /** Messages up to this one are gone for me (I deleted or cleared the chat). */
    private long clearedSeq(byte[] chat, byte[] me) {
        List<Long> seq = jdbc.queryForList("SELECT cleared_seq FROM chat_members WHERE chat_id = ? AND user_id = ?", Long.class, chat, me);
        return seq.isEmpty() ? 0 : seq.get(0);
    }

    /**
     * A group's owner (owner 2026-12-03): who started it while they're in it, otherwise whoever has been in it longest.
     * Only the owner removes people or deletes the group for everyone.
     */
    private UUID owner(byte[] chat) {
        List<UUID> o = jdbc.query("""
                SELECT m.user_id FROM chat_members m JOIN chats c ON c.id = m.chat_id WHERE m.chat_id = ?
                ORDER BY (m.user_id = c.created_by) DESC, m.joined_at, m.user_id LIMIT 1""", (rs, i) -> Ids.uuid(rs.getBytes(1)), (Object) chat);
        return o.isEmpty() ? null : o.get(0);
    }

    private static ApiException notOwner() {
        return new ApiException(HttpStatus.FORBIDDEN, "not_owner");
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

    /**
     * A chat of two whose people are no longer connected (owner 2026-12-03): unfriended, or blocked either way. It stays,
     * with what was said, but nobody can write or call in it until they're connected again. `others`: everyone in it but me.
     */
    private boolean closed(byte[] me, List<UUID> others) {
        if (others.size() != 1) {
            return false;
        }
        byte[] other = Ids.bytes(others.get(0));
        return !people.friends(me, other) || people.blockedEitherWay(me, other);
    }

    /**
     * A group's people (everyone in it but me) must all be in one of my circles together (owner 2026-12-03: "I can't
     * add two people from different circles in one group chat"). Says nothing about anyone's circles: it's my own.
     */
    private void requireOneCircle(byte[] me, List<UUID> others) {
        if (others.size() < 2) {
            return;
        }
        String marks = String.join(",", Collections.nCopies(others.size(), "?"));
        List<Object> args = new ArrayList<>();
        args.add(me);
        others.forEach(u -> args.add(Ids.bytes(u)));
        args.add(others.size());
        boolean shared = !jdbc.queryForList("SELECT circle_id FROM circle_members WHERE owner_id = ? AND member_id IN (" + marks
                + ") GROUP BY circle_id HAVING COUNT(*) = ? LIMIT 1", args.toArray()).isEmpty();
        if (!shared) {
            throw ApiException.badRequest("not_one_circle");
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

    /**
     * `call`: null unless this message records a call (its text is then a fixed line such as "Voice call · 4:12").
     * `editedAt`: when its sender last changed its words (null if never); `editSeq`: the chat's edit count it was given.
     */
    public record MessageView(long seq, UUID messageId, UUID senderId, String text, List<Attachments.AttachmentView> media,
            Quote replyTo, CallView call, Instant createdAt, Instant editedAt, Long editSeq) {}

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
     * `members`: everyone else in the chat. `ownerId`: who may remove people from a group or delete it for everyone.
     * `closed`: a chat of two people who are no longer connected; nobody can write or call in it (apps from before it
     * ignore it and are refused with 403 `not_connected`). `editSeq`: how many edits its messages have had; an app that
     * has seen fewer asks for the messages edited since (`GET .../messages?edited=`).
     */
    public record ChatView(UUID chatId, String name, List<People.Person> members, MessageView lastMessage, int unread, long readSeq,
            Instant updatedAt, UUID ownerId, boolean closed, long editSeq) {}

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
        record Row(long seq, UUID id, UUID sender, String body, UUID replyTo, CallView call, Instant at, Instant editedAt, Long editSeq) {}
        List<Row> rows = jdbc.query("SELECT seq, id, sender_id, body, reply_to, created_at, call_outcome, call_seconds, call_video, edited_at, edit_seq"
                        + " FROM chat_messages " + where,
                (rs, i) -> new Row(rs.getLong(1), Ids.uuid(rs.getBytes(2)), Ids.uuid(rs.getBytes(3)), rs.getString(4),
                        rs.getBytes(5) == null ? null : Ids.uuid(rs.getBytes(5)),
                        rs.getString(7) == null ? null : new CallView(rs.getString(7), rs.getInt(8), rs.getBoolean(9)),
                        rs.getTimestamp(6).toInstant(), rs.getTimestamp(10) == null ? null : rs.getTimestamp(10).toInstant(),
                        rs.getObject(11) == null ? null : rs.getLong(11)), args);
        Map<UUID, List<Attachments.AttachmentView>> media = attachments.of("message_id", rows.stream().map(Row::id).toList());
        Map<UUID, Quote> quotes = quotes(viewer, voice, rows.stream().map(Row::replyTo).filter(java.util.Objects::nonNull).distinct().toList());
        boolean groupCalls = ClientFeatures.has(CallController.GROUP_CALLS);
        return rows.stream().map(r -> {
            List<Attachments.AttachmentView> files = media.getOrDefault(r.id(), List.of());
            boolean placeholder = !voice && files.stream().anyMatch(a -> a.type().equals("audio"));
            // A group call's record goes to apps from before group calls as words only: their call row offers "Call back".
            CallView call = r.call() != null && !groupCalls && CallTexts.isGroup(r.body()) ? null : r.call();
            return new MessageView(r.seq(), r.id(), r.sender(), placeholder ? VOICE_PLACEHOLDER : r.body(), placeholder ? List.of() : files,
                    r.replyTo() == null ? null : quotes.getOrDefault(r.replyTo(), new Quote(r.replyTo(), false, null, null, null)), call, r.at(),
                    r.editedAt(), r.editSeq());
        }).toList();
    }

    /**
     * Quotes of the messages replied to, leaving out deleted ones (for me too) and those from people blocked either way. Without
     * `voice`, a voice message is quoted as {@link #VOICE_PLACEHOLDER} with no `mediaType`.
     */
    private Map<UUID, Quote> quotes(byte[] viewer, boolean voice, List<UUID> ids) {
        if (ids.isEmpty()) {
            return Map.of();
        }
        Map<UUID, Quote> out = new HashMap<>();
        List<Object> args = new ArrayList<>(ids.stream().map(Ids::bytes).toList());
        args.add(viewer);
        args.add(viewer);
        args.add(viewer);
        args.add(viewer);
        jdbc.query("""
                SELECT m.id, m.sender_id, m.body,
                       (SELECT a.type FROM attachments a WHERE a.message_id = m.id ORDER BY a.position LIMIT 1)
                FROM chat_messages m WHERE m.id IN (%s)
                AND m.seq > (SELECT cm.cleared_seq FROM chat_members cm WHERE cm.chat_id = m.chat_id AND cm.user_id = ?)"""
                .formatted(String.join(",", Collections.nCopies(ids.size(), "?"))) + seenBy("m."), rs -> {
                    UUID id = Ids.uuid(rs.getBytes(1));
                    String mediaType = rs.getString(4);
                    boolean placeholder = !voice && "audio".equals(mediaType);
                    out.put(id, new Quote(id, true, Ids.uuid(rs.getBytes(2)), placeholder ? VOICE_PLACEHOLDER : quoteText(rs.getString(3)),
                            placeholder ? null : mediaType));
                }, args.toArray());
        return out;
    }

    /**
     * Messages the viewer sees, for `chat_messages` as `m` ("m." or ""): not from someone blocked either way (owner
     * 2026-12-03: like posts, two people who blocked each other don't see each other's messages, in groups too), and not
     * one the viewer deleted for themselves (`chat_hidden`, owner 2026-12-11). Takes the viewer three times.
     */
    private static String seenBy(String m) {
        return notBlocked(m) + " AND " + m + "id NOT IN (SELECT message_id FROM chat_hidden WHERE user_id = ?)";
    }

    /** Not from someone blocked either way; takes the viewer twice. */
    private static String notBlocked(String m) {
        return " AND " + m + "sender_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)"
                + " AND " + m + "sender_id NOT IN (SELECT blocker_id FROM user_blocks WHERE blocked_id = ?)";
    }

    private static final String SEEN = seenBy("");

    /** Answered calls are read for both people: never counted as unread. */
    public static final String NOT_ANSWERED_CALL = " AND (call_outcome IS NULL OR call_outcome <> 'answered')";

    private List<ChatView> chats(byte[] me, boolean voice, List<byte[]> chatIds) {
        if (chatIds.isEmpty()) {
            return List.of();
        }
        String marks = String.join(",", Collections.nCopies(chatIds.size(), "?"));
        Map<UUID, String> names = new HashMap<>();
        Map<UUID, Instant> created = new HashMap<>();
        Map<UUID, Long> edits = new HashMap<>();
        jdbc.query("SELECT id, name, created_at, edit_seq FROM chats WHERE id IN (" + marks + ")", rs -> {
            names.put(Ids.uuid(rs.getBytes(1)), rs.getString(2));
            created.put(Ids.uuid(rs.getBytes(1)), rs.getTimestamp(3).toInstant());
            edits.put(Ids.uuid(rs.getBytes(1)), rs.getLong(4));
        }, chatIds.toArray());
        Map<UUID, List<UUID>> others = new HashMap<>();
        Map<UUID, Long> readSeq = new HashMap<>();
        Map<UUID, Long> clearedSeq = new HashMap<>();
        UUID self = Ids.uuid(me);
        jdbc.query("SELECT chat_id, user_id, read_seq, cleared_seq FROM chat_members WHERE chat_id IN (" + marks + ") ORDER BY joined_at", rs -> {
            UUID chat = Ids.uuid(rs.getBytes(1));
            UUID user = Ids.uuid(rs.getBytes(2));
            if (user.equals(self)) {
                readSeq.put(chat, rs.getLong(3));
                clearedSeq.put(chat, rs.getLong(4));
            } else {
                others.computeIfAbsent(chat, k -> new ArrayList<>()).add(user);
            }
        }, chatIds.toArray());
        Map<UUID, People.Person> persons = people.persons(others.values().stream().flatMap(List::stream).distinct().toList());
        List<ChatView> out = new ArrayList<>();
        for (byte[] chat : chatIds) {
            UUID id = Ids.uuid(chat);
            long cleared = clearedSeq.getOrDefault(id, 0L);
            long read = Math.max(readSeq.getOrDefault(id, 0L), cleared);
            List<MessageView> last = messages(me, voice, "WHERE chat_id = ? AND seq > ?" + SEEN + " ORDER BY seq DESC LIMIT 1", chat,
                    cleared, me, me, me);
            Integer unread = jdbc.queryForObject("SELECT COUNT(*) FROM chat_messages WHERE chat_id = ? AND seq > ? AND sender_id <> ?"
                            + NOT_ANSWERED_CALL + SEEN,
                    Integer.class, chat, read, me, me, me, me);
            List<People.Person> members = others.getOrDefault(id, List.of()).stream().filter(persons::containsKey).map(persons::get).toList();
            MessageView lastMessage = last.isEmpty() ? null : last.get(0);
            out.add(new ChatView(id, names.get(id), members, lastMessage, unread == null ? 0 : unread, read,
                    lastMessage != null ? lastMessage.createdAt() : created.get(id), owner(chat), closed(me, others.getOrDefault(id, List.of())),
                    edits.getOrDefault(id, 0L)));
        }
        out.sort((a, b) -> b.updatedAt().compareTo(a.updatedAt()));
        return out;
    }

    // ---------- chats ----------

    /** `voice=1`: this app plays voice messages (see {@link #VOICE_PLACEHOLDER}); the same on every chat endpoint. */
    @GetMapping("/v1/chats")
    public List<ChatView> list(@AuthenticationPrincipal Jwt jwt, @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        // A 1:1 chat I deleted stays out of my inbox until someone writes in it again.
        return chats(me, wantsVoice(voice), jdbc.query("""
                SELECT cm.chat_id FROM chat_members cm WHERE cm.user_id = ? AND (cm.hidden = FALSE OR EXISTS (
                    SELECT 1 FROM chat_messages m WHERE m.chat_id = cm.chat_id AND m.seq > cm.cleared_seq
                    """ + seenBy("m.") + "))", (rs, i) -> rs.getBytes(1), me, me, me, me));
    }

    @GetMapping("/v1/chats/{chatId}")
    public ChatView get(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId,
            @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        requireMember(Ids.bytes(chatId), me);
        return chats(me, wantsVoice(voice), List.of(Ids.bytes(chatId))).get(0);
    }

    public record NewChat(@NotNull @Size(min = 1, max = MAX_MEMBERS - 1) List<UUID> userIds, @Size(max = 50) String name) {}

    /**
     * Starts a chat with friends. A 1:1 chat with someone I already have one with is reused. A group's people must all be
     * in one of my circles (400 `not_one_circle`).
     */
    @PostMapping("/v1/chats")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public ChatView create(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody NewChat r,
            @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        UUID self = Ids.uuid(me);
        List<UUID> others = new ArrayList<>(new LinkedHashSet<>(r.userIds()));
        others.remove(self);
        if (others.isEmpty()) {
            throw ApiException.badRequest("no_members");
        }
        requireFriends(me, others);
        requireOneCircle(me, others);
        String name = r.name() == null || r.name().isBlank() ? null : r.name().strip();
        if (others.size() == 1 && name == null) {
            List<byte[]> existing = jdbc.query("""
                    SELECT c.id FROM chats c
                    JOIN chat_members a ON a.chat_id = c.id AND a.user_id = ?
                    JOIN chat_members b ON b.chat_id = c.id AND b.user_id = ?
                    WHERE c.name IS NULL AND (SELECT COUNT(*) FROM chat_members m WHERE m.chat_id = c.id) = 2 LIMIT 1""",
                    (rs, i) -> rs.getBytes(1), me, Ids.bytes(others.get(0)));
            if (!existing.isEmpty()) {
                // A 1:1 chat I deleted comes back to my inbox, still without what I deleted.
                jdbc.update("UPDATE chat_members SET hidden = FALSE WHERE chat_id = ? AND user_id = ?", existing.get(0), me);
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

    public record AddMembers(@NotNull @Size(min = 1, max = MAX_MEMBERS) List<UUID> userIds) {}

    /** Adds my friends to a chat I'm in; everyone else in it must then be in one of my circles. They see messages from then on. */
    @PostMapping("/v1/chats/{chatId}/members")
    @Transactional
    public ChatView addMembers(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId, @Valid @RequestBody AddMembers r,
            @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        List<UUID> current = members(chat);
        List<UUID> adding = r.userIds().stream().distinct().filter(u -> !current.contains(u)).toList();
        if (current.size() + adding.size() > MAX_MEMBERS) {
            throw ApiException.badRequest("too_many_members");
        }
        requireFriends(me, adding);
        List<UUID> everyone = new ArrayList<>(current);
        everyone.remove(Ids.uuid(me));
        everyone.addAll(adding);
        requireOneCircle(me, everyone);
        Long last = jdbc.queryForObject("SELECT COALESCE(MAX(seq), 0) FROM chat_messages WHERE chat_id = ?", Long.class, (Object) chat);
        for (UUID u : adding) {
            // From then on only: everything before is cleared for them (security audit 2026-12-03).
            jdbc.update("INSERT INTO chat_members (chat_id, user_id, joined_at, read_seq, cleared_seq) VALUES (?, ?, ?, ?, ?)", chat,
                    Ids.bytes(u), now(), last, last);
        }
        return chats(me, wantsVoice(voice), List.of(chat)).get(0);
    }

    /** Removes someone from a group (its owner only: 403 `not_owner`), or leaves it (my own id). An empty chat is deleted. */
    @DeleteMapping("/v1/chats/{chatId}/members/{userId}")
    @Transactional
    public Map<String, String> removeMember(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId,
            @PathVariable("userId") UUID userId) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        if (!userId.equals(Ids.uuid(me)) && !Ids.uuid(me).equals(owner(chat))) {
            throw notOwner();
        }
        if (jdbc.update("DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?", chat, Ids.bytes(userId)) != 1) {
            throw ApiException.notFound();
        }
        if (members(chat).isEmpty()) {
            MediaSweeper.release(jdbc, "message_id IN (SELECT id FROM chat_messages WHERE chat_id = ?)", (Object) chat);
            jdbc.update("DELETE FROM chats WHERE id = ?", (Object) chat);
        }
        return Map.of("status", "removed");
    }

    /**
     * Deletes a chat in one go (owner 2026-12-03). A 1:1 chat (two people or fewer) is deleted for me only: its messages
     * are gone for me and it leaves my inbox until someone writes in it again; the other person keeps theirs. A group
     * is deleted for everyone, with its messages and media, by its owner only (403 `not_owner`).
     */
    @DeleteMapping("/v1/chats/{chatId}")
    @Transactional
    public Map<String, String> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        List<UUID> everyone = members(chat);
        if (everyone.size() <= 2) {
            clear(chat, me, true);
            return Map.of("status", "deleted");
        }
        if (!Ids.uuid(me).equals(owner(chat))) {
            throw notOwner();
        }
        MediaSweeper.release(jdbc, "message_id IN (SELECT id FROM chat_messages WHERE chat_id = ?)", (Object) chat);
        jdbc.update("DELETE FROM chats WHERE id = ?", (Object) chat);
        notifier.changed(everyone);
        return Map.of("status", "deleted");
    }

    /** Clears a chat for me only: its messages so far are gone for me; I stay in it and see what's sent next. */
    @PostMapping("/v1/chats/{chatId}/clear")
    @Transactional
    public Map<String, String> clear(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        clear(chat, me, false);
        return Map.of("status", "cleared");
    }

    /** Everything so far is gone for me, and read; `hide` takes it out of my inbox until there's something new. */
    private void clear(byte[] chat, byte[] me, boolean hide) {
        Long last = jdbc.queryForObject("SELECT COALESCE(MAX(seq), 0) FROM chat_messages WHERE chat_id = ?", Long.class, (Object) chat);
        jdbc.update("UPDATE chat_members SET cleared_seq = ?, read_seq = GREATEST(read_seq, ?), hidden = ? WHERE chat_id = ? AND user_id = ?",
                last, last, hide, chat, me);
        notifier.changed(me);
    }

    // ---------- messages ----------

    /** Messages after `after` (oldest first), or the latest page before `before` (also oldest first). */
    @GetMapping("/v1/chats/{chatId}/messages")
    public List<MessageView> messages(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId,
            @RequestParam(value = "after", required = false) Long after, @RequestParam(value = "before", required = false) Long before,
            @RequestParam(value = "limit", defaultValue = "100") int limit, @RequestParam(value = "voice", required = false) String voice,
            @RequestParam(value = "edited", required = false) Long edited) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        long cleared = clearedSeq(chat, me);
        int n = Math.max(1, Math.min(limit, 200));
        // The messages edited since the chat's edit count I've seen (ChatView.editSeq), oldest edit first.
        if (edited != null) {
            return messages(me, wantsVoice(voice), "WHERE chat_id = ? AND edit_seq > ? AND seq > ?" + SEEN + " ORDER BY edit_seq LIMIT ?",
                    chat, edited, cleared, me, me, me, n);
        }
        if (after != null) {
            return messages(me, wantsVoice(voice), "WHERE chat_id = ? AND seq > ?" + SEEN + " ORDER BY seq LIMIT ?", chat,
                    Math.max(after, cleared), me, me, me, n);
        }
        List<MessageView> page = new ArrayList<>(messages(me, wantsVoice(voice),
                "WHERE chat_id = ? AND seq < ? AND seq > ?" + SEEN + " ORDER BY seq DESC LIMIT ?",
                chat, before == null ? Long.MAX_VALUE : before, cleared, me, me, me, n));
        Collections.reverse(page);
        return page;
    }

    /** `replyTo`: a message in the same chat this one answers. */
    public record NewMessage(@NotNull @Size(max = 4 * MAX_CHARS) String text,
            @Size(max = Attachments.MAX_PER_ITEM) List<Attachments.@Valid NewAttachment> media, UUID replyTo) {}

    /**
     * A message with words, photos or a video, or a voice message: exactly one `audio` attachment and no words. The
     * answer shows a voice message I sent as one even without `voice=1` (only apps that play them can send one). A closed
     * chat (see {@link ChatView}) refuses it: 403 `not_connected`.
     */
    @PostMapping("/v1/chats/{chatId}/messages")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public MessageView send(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId, @Valid @RequestBody NewMessage r,
            @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        List<UUID> others = members(chat);
        others.remove(Ids.uuid(me));
        if (closed(me, others)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "not_connected");
        }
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
     * message: it's unread for the others, and they're told of a missed call ("Missed voice call from Ana", owner
     * 2026-12-03; not of one they declined themselves); an answered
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
        delivered(chat, from, seq, false);
        if ("missed".equals(outcome)) {
            for (UUID u : members(chat)) {
                notifier.missedCall(Ids.bytes(u), from, chatId, text);
            }
        }
    }

    /**
     * Changes the words of one of my messages for everyone in the chat (owner 2026-12-08). Not a voice message or a
     * call's record (400 `not_editable`); not empty unless it has photos or a video; a closed chat refuses it like a new
     * message (403 `not_connected`); anyone else's message, 404. The chat's edit count goes up, so the others' apps fetch
     * it; nobody is pushed. The old words aren't kept.
     */
    @PutMapping("/v1/chats/{chatId}/messages/{messageId}/text")
    @Transactional
    public MessageView editMessage(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId,
            @PathVariable("messageId") UUID messageId, @Valid @RequestBody PostController.NewText t,
            @RequestParam(value = "voice", required = false) String voice) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        byte[] id = Ids.bytes(messageId);
        requireMember(chat, me);
        List<UUID> others = members(chat);
        others.remove(Ids.uuid(me));
        if (closed(me, others)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "not_connected");
        }
        record Mine(boolean call, boolean voice, boolean media) {}
        Mine m = jdbc.query("""
                SELECT m.call_outcome IS NOT NULL,
                       EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id AND a.type = 'audio'),
                       EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id)
                FROM chat_messages m WHERE m.id = ? AND m.chat_id = ? AND m.sender_id = ? AND m.seq > ?""",
                (rs, i) -> new Mine(rs.getBoolean(1), rs.getBoolean(2), rs.getBoolean(3)), id, chat, me, clearedSeq(chat, me))
                .stream().findFirst().orElseThrow(ApiException::notFound);
        if (m.call() || m.voice()) {
            throw ApiException.badRequest("not_editable");
        }
        if (!limiter.tryAcquire("messages", me, 300, 60_000)) {
            throw ApiException.rateLimited();
        }
        String text = t.text() == null ? "" : t.text().strip();
        int chars = text.codePointCount(0, text.length());
        if (chars > MAX_CHARS || (chars == 0 && !m.media())) {
            throw ApiException.badRequest("invalid_text");
        }
        jdbc.update("UPDATE chats SET edit_seq = edit_seq + 1 WHERE id = ?", (Object) chat);
        Long editSeq = jdbc.queryForObject("SELECT edit_seq FROM chats WHERE id = ?", Long.class, (Object) chat);
        jdbc.update("UPDATE chat_messages SET body = ?, edited_at = ?, edit_seq = ? WHERE id = ?", text, now(), editSeq, id);
        notifier.changed(members(chat));
        return messages(me, wantsVoice(voice), "WHERE id = ?", (Object) id).get(0);
    }

    public record NewName(@NotNull @Size(max = 50) String name) {}

    /**
     * Renames a group (its owner only: 403 `not_owner`; owner 2026-12-08). An empty name goes back to the people's names.
     * A 1:1 chat has no name (400 `not_a_group`), and a group of two keeps one (400 `invalid_name`), so it never turns into
     * one.
     */
    @PutMapping("/v1/chats/{chatId}/name")
    @Transactional
    public Map<String, String> rename(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId, @Valid @RequestBody NewName r) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        requireMember(chat, me);
        int people = members(chat).size();
        String current = jdbc.queryForObject("SELECT name FROM chats WHERE id = ?", String.class, (Object) chat);
        if (current == null && people <= 2) {
            throw ApiException.badRequest("not_a_group");
        }
        if (!Ids.uuid(me).equals(owner(chat))) {
            throw notOwner();
        }
        String name = r.name().isBlank() ? null : r.name().strip();
        if (name == null && people <= 2) {
            throw ApiException.badRequest("invalid_name");
        }
        jdbc.update("UPDATE chats SET name = ? WHERE id = ?", name, chat);
        notifier.changed(members(chat));
        return Map.of("status", "renamed");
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

    /**
     * Deletes a message for me only (owner 2026-12-11, "Delete for me"): mine or anyone's, it's gone for me in every read,
     * quote, unread count and my export, on all my devices; everyone else in the chat keeps it. Again is fine. A message I
     * can't see (not in the chat, cleared, or from someone blocked) is 404.
     */
    @PostMapping("/v1/chats/{chatId}/messages/{messageId}/delete-for-me")
    @Transactional
    public Map<String, String> deleteForMe(@AuthenticationPrincipal Jwt jwt, @PathVariable("chatId") UUID chatId,
            @PathVariable("messageId") UUID messageId) {
        byte[] me = me(jwt);
        byte[] chat = Ids.bytes(chatId);
        byte[] id = Ids.bytes(messageId);
        requireMember(chat, me);
        boolean seen = !jdbc.queryForList("SELECT 1 FROM chat_messages WHERE id = ? AND chat_id = ? AND seq > ?" + notBlocked(""), id, chat, clearedSeq(chat, me), me, me).isEmpty();
        if (!seen) {
            throw ApiException.notFound();
        }
        jdbc.update("INSERT IGNORE INTO chat_hidden (user_id, message_id) VALUES (?, ?)", me, id);
        notifier.changed(me);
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
